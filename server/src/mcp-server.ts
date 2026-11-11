/**
 * OpenGravity Model Context Protocol (MCP) Server v3.0.0
 * Exposes live browser relay tools over stdio to MCP-compatible agents.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { OpenGravityRelayServer } from './relay-server.js';
import { OPENGRAVITY_TOOLS } from './tools-schema.js';
import { formatDomSummary } from './dom-utils.js';

export function setupMcpServer(relayServer: OpenGravityRelayServer) {
  const server = new Server(
    {
      name: 'opengravity',
      version: '3.0.0'
    },
    {
      capabilities: {
        tools: {}
      }
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: OPENGRAVITY_TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema
      }))
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
      const toolDef = OPENGRAVITY_TOOLS.find((t) => t.name === name);
      if (!toolDef) {
        throw new Error(`Unknown OpenGravity MCP tool: '${name}'`);
      }

      const result = await relayServer.sendCommand(toolDef.action, (args as Record<string, any>) || {});

      if (toolDef.action === 'SCREENSHOT' && result?.dataUrl) {
        const content: any[] = [
          {
            type: 'text',
            text: `Screenshot captured for tabId ${result.tabId}${result.fullPage ? ' (fullPage CDP)' : ''}${result.elementId ? ` (cropped to ${result.elementId})` : ''}${result.annotated ? ` (${result.elements?.length || 0} Set-of-Marks badges overlaid)` : ''}`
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
            text: formatDomSummary(result.elements)
          });
        }

        return { content };
      }

      if (toolDef.action === 'FIND_ELEMENTS' && result?.elements) {
        const formatted = formatDomSummary(result.elements);
        return {
          content: [{ type: 'text', text: `Found ${result.count} interactive elements:\n${formatted}` }]
        };
      }

      if (toolDef.action === 'GET_DOM_TREE' && result?.tree) {
        return {
          content: [{ type: 'text', text: `${result.title} (${result.url})\n${result.tree}` }]
        };
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(result) }]
      };
    } catch (err: any) {
      return {
        isError: true,
        content: [{ type: 'text', text: `OpenGravity Relay Error: ${err.message || String(err)}` }]
      };
    }
  });

  return {
    startStdio: async () => {
      const transport = new StdioServerTransport();
      await server.connect(transport);
      console.error('[OpenGravity MCP] Listening over stdio (v3.0.0)');
    }
  };
}
