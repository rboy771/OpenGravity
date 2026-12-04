/**
 * OpenGravity Model Context Protocol (MCP) Server v4.0.0
 * Supports Scoped Tool Profiles (--tools core,network,react), Conditional Screenshots,
 * Visual Diff Images, and Nonce Content Boundaries against Indirect Prompt Injection.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { OpenGravityRelayServer } from './relay-server.js';
import { filterToolsByProfiles } from './tools-schema.js';
import { AGENT_TOOLS, discoverTools, ResultPages } from './agent-tools.js';
import { formatDomSummary } from './dom-utils.js';
import { wrapUntrustedContent, truncateOutput, getMaxOutputChars } from './security.js';

const UNTRUSTED_ACTIONS = new Set([
  'GET_DOM_TREE',
  'GET_PAGE_TEXT',
  'READ_URL_MARKDOWN',
  'FIND_ELEMENTS',
  'EXTRACT_STRUCTURED_DATA',
  'GET_PAGE_DIAGNOSTICS',
  'WEBMCP_TOOLS',
  'INSPECT_REACT_VITALS'
]);

export function setupMcpServer(relayServer: OpenGravityRelayServer, profileSpec?: string) {
  const effectiveProfiles = profileSpec || process.env.OPENGRAVITY_MCP_TOOLS || 'all';
  const lean = process.argv.includes('--lean') || process.env.OPENGRAVITY_MCP_LEAN === '1';
  const activeTools = filterToolsByProfiles(effectiveProfiles);
  const pages = new ResultPages(Math.max(1, Math.min(6000, Math.floor(getMaxOutputChars()))));
  // Page content is already bounded. Preserve the JSON envelope and continuation offset.
  const wrapPage = (text: string, source: string) => wrapUntrustedContent(text, source, undefined, text.length);
  const textResult = (text: string, source: string) => ({ content: [{ type: 'text' as const, text: lean ? wrapPage(pages.capture(text), source) : wrapUntrustedContent(text, source) }] });

  const server = new Server(
    {
      name: 'opengravity',
      version: '4.0.0'
    },
    {
      capabilities: {
        tools: {}
      }
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: lean ? AGENT_TOOLS : activeTools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema
      }))
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    let { name, arguments: args } = request.params;

    try {
      if (lean && name === 'browser_tools') return { content: [{ type: 'text', text: JSON.stringify(discoverTools(activeTools, args || {})) }] };
      if (lean && name === 'browser_result') return { content: [{ type: 'text', text: wrapPage(pages.read(String(args?.resultId || ''), args?.offset as number | undefined), 'CACHED_TOOL_RESULT') }] };
      if (lean) {
        if (name !== 'browser_call') throw new Error('Use browser_tools to discover a tool, then browser_call to execute it.');
        if (typeof args?.name !== 'string') throw new Error('name must be a discovered tool name');
        name = args.name;
        args = args.arguments as Record<string, unknown> | undefined;
      }
      if (args !== undefined && (!args || typeof args !== 'object' || Array.isArray(args))) throw new Error('arguments must be an object');
      const toolDef = activeTools.find((t) => t.name === name);
      if (!toolDef) {
        throw new Error(`Unknown OpenGravity MCP tool: '${name}'`);
      }

      // Validate nested batches too: a scoped profile must not dispatch hidden actions.
      const checkBatch = (steps: any, depth = 0) => {
        if (depth > 8 || !Array.isArray(steps) || steps.length > 100) throw new Error('Batch requires at most 100 steps and 8 nesting levels');
        for (const step of steps) {
          if (!step || !activeTools.some(t => t.action === step.action)) throw new Error('Batch action unavailable in this profile');
          if (step.action === 'BATCH_EXECUTE') checkBatch(step.params?.steps, depth + 1);
        }
      };
      if (toolDef.action === 'BATCH_EXECUTE') checkBatch(args?.steps);
      const result: any = await relayServer.sendCommand(toolDef.action, (args as Record<string, any>) || {});

      if (toolDef.action === 'SCREENSHOT') {
        if (result?.skippedUnchanged) {
          return {
            content: [
              {
                type: 'text',
                text: `Screenshot unchanged (pixelChangeRatio=${result.pixelChangeRatio} <= threshold=${result.threshold}, revision=${result.revision}); image omitted to save tokens.`
              }
            ]
          };
        }
        if (result?.dataUrl) {
          const content: any[] = [
            {
              type: 'text',
              text: `Screenshot captured for tabId ${result.tabId} (rev ${result.revision || 1})${result.fullPage ? ' (fullPage CDP)' : ''}${result.elementId ? ` (cropped to ${result.elementId})` : ''}${result.annotated ? ` (${result.elements?.length || 0} Set-of-Marks badges overlaid)` : ''}`
            },
            {
              type: 'image',
              data: result.dataUrl.replace(/^data:image\/\w+;base64,/, ''),
              mimeType: 'image/png'
            }
          ];

          if (result.annotated && result.elements?.length) {
            content.push({
              type: 'text',
              text: wrapUntrustedContent(formatDomSummary(result.elements), 'SCREENSHOT_ANNOTATIONS')
            });
          }

          return { content };
        }
      }

      if (toolDef.action === 'DIFF_STATE' && result?.diffDataUrl) {
        const copy = { ...result };
        const rawB64 = String(copy.diffDataUrl).replace(/^data:image\/\w+;base64,/, '');
        delete copy.diffDataUrl;
        return {
          content: [
            { type: 'text', text: JSON.stringify(copy) },
            { type: 'image', data: rawB64, mimeType: 'image/png' }
          ]
        };
      }

      if (toolDef.action === 'FIND_ELEMENTS' && result?.elements) {
        const formatted = formatDomSummary(result.elements);
        if (lean) return textResult(`Found ${result.count} interactive elements:\n${formatted}`, 'FIND_ELEMENTS');
        return {
          content: [
            {
              type: 'text',
              text: wrapUntrustedContent(`Found ${result.count} interactive elements:\n${formatted}`, 'FIND_ELEMENTS')
            }
          ]
        };
      }

      if (toolDef.action === 'GET_DOM_TREE' && typeof result?.tree === 'string') {
        const header = `${result.title || ''} (${result.url || ''}) [mode=${result.mode || 'full'} rev=${result.revision || 1}]`;
        if (lean) return textResult(`${header}\n${result.tree}`, 'GET_DOM_TREE');
        return {
          content: [
            {
              type: 'text',
              text: wrapUntrustedContent(`${header}\n${result.tree}`, 'GET_DOM_TREE')
            }
          ]
        };
      }

      const rawText = JSON.stringify(result) ?? 'null';
      if (lean) return textResult(rawText, toolDef.action);
      const finalText = UNTRUSTED_ACTIONS.has(toolDef.action)
        ? wrapUntrustedContent(rawText, toolDef.action)
        : truncateOutput(rawText);

      return {
        content: [{ type: 'text', text: finalText }]
      };
    } catch (err: any) {
      return {
        isError: true,
        content: [{ type: 'text', text: `OpenGravity Error: ${err.message || String(err)}` }]
      };
    }
  });

  return {
    activeToolsCount: lean ? AGENT_TOOLS.length : activeTools.length,
    server,
    startStdio: async () => {
      const transport = new StdioServerTransport();
      await server.connect(transport);
      console.error(`[OpenGravity MCP] Listening over stdio (v4.0.0, profiles=${effectiveProfiles}, tools=${lean ? AGENT_TOOLS.length : activeTools.length}, lean=${lean})`);
    }
  };
}
