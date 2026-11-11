# OpenGravity Integration Guide (v3.0)

This guide explains how to connect OpenGravity v3.0 to Google Antigravity, Claude Code, Cursor, or any MCP-compatible AI agent.

---

## 1. MCP Server Registration

Build and verify the TypeScript server first:

```bash
cd server
npm install
npm run build
npm test
```

Configure your MCP client to invoke `server/dist/index.js` with the `--mcp` flag:

```json
{
  "mcpServers": {
    "opengravity": {
      "command": "node",
      "args": ["O:/GITHUB-Repo/OPENGravity/server/dist/index.js", "--mcp"]
    }
  }
}
```

To regenerate the standalone JSON tool schema files for Antigravity's lazy-loaded MCP directory (`~/.gemini/antigravity/mcp/opengravity`), run from the repository root:

```bash
node generate_mcp_schemas.js
```

---

## 2. Direct HTTP & SSE Integration

Any local agent or script can dispatch actions to `http://127.0.0.1:9224/api/command`:

```javascript
const response = await fetch('http://127.0.0.1:9224/api/command', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    action: 'SCREENSHOT',
    params: { annotate: true, fullPage: false }
  })
}).then((r) => r.json());
```

### Introspection & Streaming Endpoints
- `GET http://127.0.0.1:9224/api/status` — Check extension connection status, active session ID, and uptime/command counters.
- `GET http://127.0.0.1:9224/api/sessions` — List all connected Chromium browser sessions.
- `GET http://127.0.0.1:9224/api/events` — Subscribe to real-time Server-Sent Events (SSE) for status and command execution updates.
- `GET http://127.0.0.1:9224/api/agent-guide` — Retrieve the Markdown operational manual for LLM context injection.
- `GET http://127.0.0.1:9224/api/tools` — Retrieve JSON schemas for all 34 browser tools.
