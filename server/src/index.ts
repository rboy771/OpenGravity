/**
 * OpenGravity Server Entry Point v4.0.0
 * Starts Unified Relay & Standalone CDP Engine (WS Port 9223) + HTTP API / Control Center (Port 9224) + Scoped MCP Server.
 */

import express from 'express';
import http from 'http';
import { OpenGravityRelayServer } from './relay-server.js';
import { setupMcpServer } from './mcp-server.js';
import { OPENGRAVITY_TOOLS, MCP_PROFILES, filterToolsByProfiles } from './tools-schema.js';
import { OPENGRAVITY_AGENT_MANUAL, OPENGRAVITY_CORE_SKILL, generateHtmlDashboard } from './agent-manual.js';

const IS_MCP = process.argv.includes('--mcp');
const toolsFlagIdx = process.argv.indexOf('--tools');
const MCP_TOOLS_PROFILE = toolsFlagIdx >= 0 ? process.argv[toolsFlagIdx + 1] : undefined;

if (IS_MCP) {
  console.log = (...args: any[]) => console.error(...args);
}

const HTTP_PORT = Number(process.env.PORT) || 9224;
const WS_PORT = Number(process.env.WS_PORT) || 9223;
const API_TOKEN = process.env.OPENGRAVITY_TOKEN || '';

export function isTrustedOrigin(origin?: string): boolean {
  if (!origin) return true;
  if (origin.startsWith('chrome-extension://')) return true;
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return true;
  return false;
}

export function createHttpApp(relayServer: OpenGravityRelayServer, httpPort = HTTP_PORT, wsPort = WS_PORT) {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (!isTrustedOrigin(origin)) {
      return res.status(403).json({
        success: false,
        error: `Forbidden origin '${origin}'. OpenGravity Relay only accepts local or chrome-extension origins.`
      });
    }

    if (origin) {
      res.header('Access-Control-Allow-Origin', origin);
    }
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(200);

    if (API_TOKEN) {
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${API_TOKEN}`) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized: Missing or invalid OPENGRAVITY_TOKEN bearer token.'
        });
      }
    }

    next();
  });

  app.get('/', (_req, res) => {
    const relayStatus = relayServer.getStatus();
    res.send(
      generateHtmlDashboard({
        isConnected: relayStatus.connected,
        extensionConnected: relayStatus.extensionConnected,
        standaloneCdpActive: relayStatus.standaloneCdpActive,
        backendMode: relayStatus.backendMode,
        wsPort,
        httpPort,
        uptimeSeconds: relayStatus.uptimeSeconds,
        totalCommandsExecuted: relayStatus.totalCommandsExecuted,
        connectedSessionsCount: relayStatus.connectedSessionsCount
      })
    );
  });

  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: any) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('init', {
      status: relayServer.getStatus(),
      history: relayServer.getHistory().slice(0, 25)
    });

    const onTelemetry = (status: any) => sendEvent('status', status);
    const onCommand = (entry: any) => sendEvent('command', entry);

    relayServer.on('telemetry-update', onTelemetry);
    relayServer.on('command-updated', onCommand);

    req.on('close', () => {
      relayServer.off('telemetry-update', onTelemetry);
      relayServer.off('command-updated', onCommand);
    });
  });

  app.get('/api/sessions', (_req, res) => {
    const status = relayServer.getStatus();
    res.json({
      activeSessionId: status.activeSessionId,
      backendMode: status.backendMode,
      count: status.connectedSessionsCount,
      sessions: status.sessions
    });
  });

  app.get('/api/agent-guide', (_req, res) => {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.send(OPENGRAVITY_AGENT_MANUAL);
  });

  app.get('/api/skills/core', (_req, res) => {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.send(OPENGRAVITY_CORE_SKILL);
  });

  app.get('/api/tools', (req, res) => {
    const profileQuery = typeof req.query.profile === 'string' ? req.query.profile : undefined;
    const tools = filterToolsByProfiles(profileQuery);
    res.json({
      service: 'OpenGravity Unified Browser Engine',
      version: '4.0.0',
      profiles: MCP_PROFILES,
      totalTools: tools.length,
      tools
    });
  });

  app.get('/api/schema', (_req, res) => {
    const schemas: Record<string, any> = {};
    for (const tool of OPENGRAVITY_TOOLS) {
      schemas[tool.action] = {
        name: tool.name,
        description: tool.description,
        category: tool.category,
        profile: tool.profile,
        inputSchema: tool.inputSchema,
        example: tool.example
      };
    }
    res.json({ version: '4.0.0', schemas });
  });

  app.get('/api/openapi.json', (_req, res) => {
    res.json({
      openapi: '3.0.0',
      info: {
        title: 'OpenGravity Unified Browser Engine API',
        version: '4.0.0',
        description: 'Live MV3 Extension Relay + Standalone Headless CDP + Network/DevTools/Flows/Vault Engine for AI Agents.'
      },
      servers: [{ url: `http://127.0.0.1:${httpPort}` }],
      paths: {
        '/api/command': {
          post: {
            summary: 'Execute a browser or vault/flow/diff action',
            responses: { 200: { description: 'Command execution result' } }
          }
        },
        '/api/status': { get: { summary: 'Engine & session telemetry', responses: { 200: { description: 'Status' } } } },
        '/api/sessions': { get: { summary: 'Connected extension & CDP sessions', responses: { 200: { description: 'Sessions' } } } },
        '/api/events': { get: { summary: 'SSE live telemetry stream', responses: { 200: { description: 'SSE' } } } },
        '/api/history': { get: { summary: 'Command execution history', responses: { 200: { description: 'History' } } } }
      }
    });
  });

  app.get(['/status', '/api/status'], (_req, res) => {
    const relayStatus = relayServer.getStatus();
    res.json({
      status: 'online',
      service: 'OpenGravity Unified Browser Engine',
      version: '4.0.0',
      extensionConnected: relayStatus.extensionConnected,
      standaloneCdpActive: relayStatus.standaloneCdpActive,
      backendMode: relayStatus.backendMode,
      extensionVersion: relayStatus.extensionVersion,
      activeSessionId: relayStatus.activeSessionId,
      connectedSessionsCount: relayStatus.connectedSessionsCount,
      sessions: relayStatus.sessions,
      uptimeSeconds: relayStatus.uptimeSeconds,
      totalCommandsExecuted: relayStatus.totalCommandsExecuted,
      pendingRequestsCount: relayStatus.pendingRequestsCount,
      wsPort,
      httpPort,
      availableActions: OPENGRAVITY_TOOLS.map((t) => t.action),
      timestamp: new Date().toISOString()
    });
  });

  app.get('/api/history', (_req, res) => {
    res.json({
      count: relayServer.getHistory().length,
      history: relayServer.getHistory()
    });
  });

  app.delete('/api/history', (_req, res) => {
    relayServer.clearHistory();
    res.json({ success: true });
  });

  app.post('/api/command', async (req, res) => {
    try {
      let { action, params } = req.body || {};
      if (!action) {
        action = req.body?.command;
      }
      if (!action) {
        return res.status(400).json({
          success: false,
          error: 'Missing "action" field in request body.',
          availableActions: OPENGRAVITY_TOOLS.map((t) => t.action)
        });
      }
      if (!params) {
        params = { ...req.body };
        delete params.action;
        delete params.command;
      }

      const toolDef = OPENGRAVITY_TOOLS.find(
        (t) => t.action.toUpperCase() === String(action).toUpperCase() || t.name.toLowerCase() === String(action).toLowerCase()
      );
      const normalizedAction = toolDef ? toolDef.action : String(action).toUpperCase();

      const result = await relayServer.sendCommand(normalizedAction, params || {});
      res.json({ success: true, action: normalizedAction, result });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err.message || String(err)
      });
    }
  });

  return app;
}

async function main() {
  console.log('[OpenGravity] Starting Unified Browser Engine v4.0.0...');

  const relayServer = new OpenGravityRelayServer(WS_PORT, HTTP_PORT);
  await relayServer.start(true);

  if (!relayServer.isProxyMode()) {
    const app = createHttpApp(relayServer, HTTP_PORT, WS_PORT);
    const server = http.createServer(app);
    server.on('error', (err: any) => {
      if (err?.code === 'EADDRINUSE') {
        console.log(`[OpenGravity] HTTP port ${HTTP_PORT} already bound by primary instance`);
      } else {
        console.error('[OpenGravity] HTTP server error:', err);
      }
    });
    server.listen(HTTP_PORT, '127.0.0.1', () => {
      console.log(`[OpenGravity] Control Center & HTTP API live at http://127.0.0.1:${HTTP_PORT}`);
    });
  }

  if (IS_MCP) {
    const mcp = setupMcpServer(relayServer, MCP_TOOLS_PROFILE);
    await mcp.startStdio();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[OpenGravity] Fatal initialization error:', err);
    process.exit(1);
  });
}
