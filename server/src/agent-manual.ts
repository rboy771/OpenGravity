/**
 * OpenGravity Agent Specification & Interactive Control Center Dashboard v3.0.0
 */

import { OPENGRAVITY_TOOLS } from './tools-schema.js';

export const OPENGRAVITY_AGENT_MANUAL = `# OpenGravity Browser Relay — Agent Operational Guide (v3.0)

OpenGravity provides direct, programmatic browser control over live Chromium sessions via MCP tools, Chrome DevTools Protocol (CDP), or the local HTTP/WebSocket relay.

## 1. Endpoints & Transport

- **HTTP Command API**: \`POST http://127.0.0.1:9224/api/command\`
- **Live Status & Telemetry**: \`GET http://127.0.0.1:9224/api/status\`
- **Connected Browser Sessions**: \`GET http://127.0.0.1:9224/api/sessions\`
- **Real-Time SSE Telemetry Stream**: \`GET http://127.0.0.1:9224/api/events\`
- **Command Execution History**: \`GET http://127.0.0.1:9224/api/history\`
- **WebSocket Extension Link**: \`ws://127.0.0.1:9223\`
- **MCP Server (stdio)**: \`node server/dist/index.js --mcp\`

### HTTP Dispatch Payload
\`\`\`http
POST http://127.0.0.1:9224/api/command
Content-Type: application/json

{
  "action": "FIND_ELEMENTS",
  "params": {
    "query": "search",
    "annotate": true
  }
}
\`\`\`

---

## 2. Recommended Execution Workflow

1. **Inspect Context**:
   - Call \`LIST_TABS\` or \`GET_ACTIVE_TAB\` to identify the target \`tabId\` and current URL.
   - Call \`GET_DOM_TREE\` for a compact hierarchical semantic & accessibility tree grouped by landmarks (\`nav\`, \`main\`, \`form\`, \`dialog\`), or \`GET_PAGE_TEXT\` for markdown text.
2. **Discover Interactive Targets**:
   - Call \`FIND_ELEMENTS\` (optionally with \`query\` or \`viewportOnly: true\`) to index buttons, links, inputs, and comboboxes across the main document, open Shadow DOM roots, and iframes.
   - Each element receives a deterministic session identifier (\`og_el_1\`, \`og_el_2\`, etc.), a viewport bounding box, and a self-healing semantic fingerprint that automatically recovers if React/Vue re-renders detach the node.
   - For visual grounding, call \`SCREENSHOT\` with \`{ "annotate": true }\` (or \`{ "fullPage": true }\` / \`{ "elementId": "og_el_4" }\`).
3. **Execute Interactions (Synthetic or Hardware-Trusted CDP)**:
   - Use \`CLICK_ELEMENT\`, \`TYPE_TEXT\`, \`SELECT_OPTION\`, \`SET_CHECKBOX\`, \`UPLOAD_FILE\`, \`DRAG_AND_DROP\`, \`PRESS_KEY\`, or \`AUTOFILL_FORM\`.
   - Pass \`"trusted": true\` on \`CLICK_ELEMENT\`, \`CLICK_COORDINATES\`, or \`TYPE_TEXT\` to dispatch hardware-level \`isTrusted: true\` events via Chrome DevTools Protocol (\`chrome.debugger\`).
   - Pass \`"confirmDestructive": true\` on \`CLICK_ELEMENT\` to prompt the user with an in-page approval banner before executing destructive actions (delete, pay, purchase, revoke).
   - Use \`BATCH_EXECUTE\` to run multi-step action pipelines in a single round-trip.
4. **Verify Automatic State-Transition Diffs**:
   - Mutating actions (\`CLICK_ELEMENT\`, \`TYPE_TEXT\`, \`SELECT_OPTION\`, \`SET_CHECKBOX\`) automatically wait for DOM mutations to settle and return an \`effects\` object (\`settleTimeMs\`, \`mutationsObserved\`, \`urlChanged\`, \`dialogOpened\`, \`interactiveCountDelta\`, \`validationErrors\`).

---

## 3. Action Reference (31 Actions)

| Action | Category | Description | Key Parameters |
| :--- | :--- | :--- | :--- |
| \`LIST_TABS\` | tabs | List all open browser tabs across windows | \`sessionId\` |
| \`GET_ACTIVE_TAB\` | tabs | Get active tab metadata and initial DOM summary | — |
| \`SWITCH_TAB\` | tabs | Focus a specific tab | \`tabId\` |
| \`OPEN_TAB\` | tabs | Open URL in a new tab and wait for load | \`url\`, \`active\` |
| \`CLOSE_TAB\` | tabs | Close a tab by ID (or active tab) | \`tabId\` |
| \`NAVIGATE\` | navigation | Navigate tab to URL and wait for load | \`url\`, \`tabId\` |
| \`RELOAD_PAGE\` | navigation | Reload tab | \`tabId\`, \`bypassCache\` |
| \`HISTORY_BACK\` | navigation | Navigate back in tab history | \`tabId\` |
| \`HISTORY_FORWARD\` | navigation | Navigate forward in tab history | \`tabId\` |
| \`SCREENSHOT\` | vision | Capture viewport, full-page (CDP), or element-cropped PNG | \`tabId\`, \`annotate\`, \`fullPage\`, \`elementId\` |
| \`FIND_ELEMENTS\` | vision | Index interactive controls across DOM, Shadow DOM, and iframes | \`query\`, \`annotate\`, \`viewportOnly\` |
| \`GET_DOM_TREE\` | vision | Hierarchical semantic DOM & accessibility landmark tree | \`maxDepth\` |
| \`GET_PAGE_TEXT\` | vision | Extract structured markdown text from visible page | \`maxLength\` |
| \`EXTRACT_STRUCTURED_DATA\` | vision | Extract HTML tables as JSON objects, forms, headings, and links | \`maxTables\`, \`maxLinks\` |
| \`GET_PAGE_DIAGNOSTICS\` | vision | Retrieve uncaught JS errors, failed HTTP resources, and invalid fields | — |
| \`INSPECT_DOM\` | vision | Get viewport dimensions, scroll offsets, and top elements | — |
| \`WAIT_FOR_ELEMENT\` | vision | Poll until matching element or CSS selector is visible | \`query\`, \`timeoutMs\` |
| \`WAIT_FOR_TEXT\` | vision | Poll until specific text becomes \`visible\` or \`hidden\` | \`text\`, \`state\`, \`timeoutMs\` |
| \`HIGHLIGHT_REGION\` | vision | Render temporary inspection box at coordinates | \`x\`, \`y\`, \`width\`, \`height\`, \`label\` |
| \`ROAM_SCREEN\` | interaction | Move virtual SVG cursor to \`(x, y)\` | \`x\`, \`y\`, \`label\` |
| \`HOVER_ELEMENT\` | interaction | Scroll element into view and dispatch pointer/mouse hover events | \`elementId\` |
| \`CLICK_ELEMENT\` | interaction | Click element (synthetic or CDP \`trusted\`) with DOM settle diff | \`elementId\`, \`trusted\`, \`confirmDestructive\` |
| \`CLICK_COORDINATES\` | interaction | Click viewport coordinates \`(x, y)\` (synthetic or CDP \`trusted\`) | \`x\`, \`y\`, \`trusted\` |
| \`TYPE_TEXT\` | interaction | Type text (synthetic or CDP \`trusted\`) with DOM settle diff | \`elementId\`, \`text\`, \`delayMs\`, \`clearBefore\`, \`submitAfter\`, \`trusted\` |
| \`PRESS_KEY\` | interaction | Dispatch keyboard key event (\`Enter\`, \`Tab\`, \`Escape\`, etc.) | \`key\`, \`elementId\` |
| \`SELECT_OPTION\` | interaction | Select option in native \`<select>\` or custom ARIA combobox | \`elementId\`, \`value\` |
| \`SET_CHECKBOX\` | interaction | Deterministically check or uncheck a checkbox/switch | \`elementId\`, \`checked\` |
| \`UPLOAD_FILE\` | interaction | Attach file via local \`filePath\` (CDP) or \`base64Data\`/\`textContent\` | \`elementId\`, \`filePath\`, \`fileName\`, \`mimeType\`, \`base64Data\` |
| \`DRAG_AND_DROP\` | interaction | Drag and drop between elements or coordinates | \`sourceElementId\`, \`targetElementId\` |
| \`AUTOFILL_FORM\` | interaction | Batch-populate form inputs matching a key-value map | \`fields\` |
| \`SCROLL\` | interaction | Scroll viewport or container (\`up\`, \`down\`, \`top\`, \`bottom\`) | \`direction\`, \`distance\`, \`elementId\` |
| \`BATCH_EXECUTE\` | utility | Execute an ordered multi-step pipeline in a single round-trip | \`steps\`, \`stopOnError\` |
| \`GET_RECORDED_WORKFLOW\` | utility | Start, stop, or retrieve recorded human workflow macro steps | \`mode\` |
| \`EXECUTE_SCRIPT\` | utility | Execute JavaScript function body in tab context | \`script\`, \`tabId\` |
`;

export function generateHtmlDashboard(status: {
  isConnected: boolean;
  wsPort: number;
  httpPort: number;
  uptimeSeconds?: number;
  totalCommandsExecuted?: number;
  connectedSessionsCount?: number;
}): string {
  const toolsJson = JSON.stringify(OPENGRAVITY_TOOLS);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>OpenGravity Control Center v3.0</title>
  <style>
    :root {
      --bg: #090d16;
      --surface: #0f172a;
      --surface-elevated: #1e293b;
      --border: rgba(255, 255, 255, 0.08);
      --border-strong: rgba(255, 255, 255, 0.15);
      --text: #f8fafc;
      --text-muted: #94a3b8;
      --text-dim: #64748b;
      --accent: #38bdf8;
      --emerald: #10b981;
      --rose: #f43f5e;
      --amber: #f59e0b;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding: 24px;
    }
    .container { max-width: 1280px; margin: 0 auto; }
    .mono { font-family: var(--mono); }

    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 18px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 20px;
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand-icon {
      width: 36px;
      height: 36px;
      border-radius: 8px;
      background: rgba(56, 189, 248, 0.08);
      border: 1px solid rgba(56, 189, 248, 0.25);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .brand h1 { font-size: 18px; font-weight: 700; letter-spacing: -0.3px; }
    .brand-sub { font-size: 12px; color: var(--text-muted); }

    .header-actions { display: flex; align-items: center; gap: 12px; }
    .status-badge {
      padding: 5px 12px;
      border-radius: 999px;
      font-family: var(--mono);
      font-size: 11px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .status-badge.online {
      background: rgba(16, 185, 129, 0.12);
      color: #34d399;
      border: 1px solid rgba(16, 185, 129, 0.35);
    }
    .status-badge.offline {
      background: rgba(244, 63, 94, 0.12);
      color: #fb7185;
      border: 1px solid rgba(244, 63, 94, 0.35);
    }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }

    .metrics-bar {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 12px;
      margin-bottom: 20px;
    }
    .metric-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px 16px;
    }
    .metric-label { font-size: 10px; font-weight: 600; color: var(--text-dim); text-transform: uppercase; letter-spacing: 0.5px; }
    .metric-val { font-size: 15px; font-weight: 700; margin-top: 4px; color: var(--text); }

    .layout {
      display: grid;
      grid-template-columns: 1.15fr 0.85fr;
      gap: 20px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 18px;
      margin-bottom: 20px;
    }
    .card-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 14px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border);
    }
    .card-title { font-size: 14px; font-weight: 700; color: var(--text); letter-spacing: -0.2px; }

    .btn {
      background: #0284c7;
      color: #fff;
      border: 1px solid transparent;
      padding: 7px 14px;
      border-radius: 6px;
      font-weight: 600;
      font-size: 12px;
      cursor: pointer;
      transition: background 0.15s;
    }
    .btn:hover { background: #0369a1; }
    .btn-ghost {
      background: var(--bg);
      color: var(--text-muted);
      border-color: var(--border);
    }
    .btn-ghost:hover { background: var(--surface-elevated); color: var(--text); }

    /* Interactive Runner */
    .runner-grid { display: flex; flex-direction: column; gap: 10px; }
    label { font-size: 11px; font-weight: 600; color: var(--text-muted); }
    select, textarea, input[type="text"] {
      width: 100%;
      background: var(--bg);
      border: 1px solid var(--border-strong);
      color: var(--text);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 12px;
      outline: none;
    }
    select:focus, textarea:focus, input[type="text"]:focus { border-color: var(--accent); }
    textarea { font-family: var(--mono); min-height: 92px; resize: vertical; }
    pre {
      background: #05080f;
      padding: 12px;
      border-radius: 6px;
      font-family: var(--mono);
      font-size: 11px;
      color: #cbd5e1;
      overflow-x: auto;
      border: 1px solid var(--border);
      max-height: 260px;
    }
    #screenshotPreview {
      margin-top: 10px;
      display: none;
      border: 1px solid var(--border);
      border-radius: 6px;
      max-width: 100%;
    }

    /* Command Log Table */
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th {
      text-align: left;
      font-size: 10px;
      text-transform: uppercase;
      color: var(--text-dim);
      padding: 6px 8px;
      border-bottom: 1px solid var(--border);
    }
    td {
      padding: 8px;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }
    .pill {
      font-family: var(--mono);
      font-size: 10px;
      font-weight: 600;
      padding: 2px 6px;
      border-radius: 4px;
      text-transform: uppercase;
    }
    .pill.success { background: rgba(16, 185, 129, 0.15); color: #34d399; }
    .pill.error { background: rgba(244, 63, 94, 0.15); color: #fb7185; }
    .pill.pending { background: rgba(245, 158, 11, 0.15); color: #fbbf24; }

    /* Tool Catalog */
    .filter-row { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
    .tool-list { max-height: 440px; overflow-y: auto; padding-right: 4px; }
    .tool-row {
      padding: 10px;
      border: 1px solid var(--border);
      border-radius: 6px;
      margin-bottom: 8px;
      background: var(--bg);
      cursor: pointer;
      transition: border-color 0.15s;
    }
    .tool-row:hover { border-color: rgba(56, 189, 248, 0.45); }
    .tool-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
    .tool-action { font-family: var(--mono); font-weight: 700; font-size: 12px; color: var(--accent); }
    .tool-mcp { font-family: var(--mono); font-size: 11px; color: var(--text-dim); }
    .tool-desc { font-size: 12px; color: var(--text-muted); }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="brand">
        <div class="brand-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="9" stroke="#38BDF8" stroke-width="1.75" stroke-dasharray="4 2" />
            <path d="M8 7L17.5 11.8L12.6 13.3L10.8 18L8 7Z" fill="#10B981" />
          </svg>
        </div>
        <div>
          <h1>OpenGravity Control Center</h1>
          <div class="brand-sub">CDP Hybrid Engine, Semantic DOM & Multi-Session MCP Bridge v3.0</div>
        </div>
      </div>
      <div class="header-actions">
        <button class="btn btn-ghost" id="copyGuideBtn">Copy Agent Guide</button>
        <div id="connBadge" class="status-badge ${status.isConnected ? 'online' : 'offline'}">
          <span class="dot"></span>
          <span id="connText">${status.isConnected ? 'EXTENSION ONLINE' : 'WAITING FOR EXTENSION'}</span>
        </div>
      </div>
    </header>

    <section class="metrics-bar">
      <div class="metric-card">
        <div class="metric-label">WebSocket Relay</div>
        <div class="metric-val mono">ws://127.0.0.1:${status.wsPort}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">HTTP Gateway</div>
        <div class="metric-val mono">http://127.0.0.1:${status.httpPort}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">Browser Sessions</div>
        <div class="metric-val mono" id="sessionsMetric">${status.connectedSessionsCount ?? 0}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">Session Uptime</div>
        <div class="metric-val mono" id="uptimeMetric">${status.uptimeSeconds ?? 0}s</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">Commands Dispatched</div>
        <div class="metric-val mono" id="totalCmdsMetric">${status.totalCommandsExecuted ?? 0}</div>
      </div>
    </section>

    <div class="layout">
      <div>
        <div class="card">
          <div class="card-header">
            <span class="card-title">Live Command Execution Log (SSE Stream)</span>
            <button class="btn btn-ghost" id="clearHistoryBtn" style="padding: 4px 10px; font-size: 11px;">Clear Log</button>
          </div>
          <div style="max-height: 290px; overflow-y: auto;">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Action</th>
                  <th>Params</th>
                  <th>Duration</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody id="historyBody">
                <tr><td colspan="5" style="color: var(--text-dim); text-align: center; padding: 20px;">No commands dispatched yet.</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-title">Interactive Tool Catalog (${OPENGRAVITY_TOOLS.length} Actions)</span>
            <span style="font-size: 11px; color: var(--text-dim);">Click any tool to load into runner</span>
          </div>
          <div class="filter-row">
            <input type="text" id="toolSearch" placeholder="Filter tools by action, name, or description..." />
          </div>
          <div class="tool-list" id="toolList"></div>
        </div>
      </div>

      <div>
        <div class="card">
          <div class="card-header">
            <span class="card-title">Command Playground</span>
            <button class="btn" id="runCmdBtn">Execute Action</button>
          </div>
          <div class="runner-grid">
            <div>
              <label for="actionSelect">Action</label>
              <select id="actionSelect"></select>
            </div>
            <div>
              <label for="paramsInput">Parameters (JSON)</label>
              <textarea id="paramsInput">{}</textarea>
            </div>
            <div>
              <label>Response Output</label>
              <pre id="cmdOutput">// Select an action and click Execute Action</pre>
              <img id="screenshotPreview" alt="Captured viewport screenshot" />
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-title">Introspection Endpoints</span>
          </div>
          <div style="display: flex; flex-direction: column; gap: 8px; font-size: 12px;">
            <div><span class="mono" style="color: var(--accent);">POST /api/command</span> — Execute browser action</div>
            <div><span class="mono" style="color: var(--accent);">GET  /api/events</span> — Real-time SSE telemetry stream</div>
            <div><span class="mono" style="color: var(--accent);">GET  /api/sessions</span> — Connected browser profiles</div>
            <div><span class="mono" style="color: var(--accent);">GET  /api/status</span> — Extension state & metrics</div>
            <div><span class="mono" style="color: var(--accent);">GET  /api/history</span> — Recent command log</div>
            <div><span class="mono" style="color: var(--accent);">GET  /api/agent-guide</span> — Markdown operational specification</div>
            <div><span class="mono" style="color: var(--accent);">GET  /api/tools</span> — Canonical JSON tool schemas</div>
            <div><span class="mono" style="color: var(--accent);">GET  /api/openapi.json</span> — OpenAPI 3.0 specification</div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <script>
    const TOOLS = ${toolsJson};
    const actionSelect = document.getElementById('actionSelect');
    const paramsInput = document.getElementById('paramsInput');
    const cmdOutput = document.getElementById('cmdOutput');
    const screenshotPreview = document.getElementById('screenshotPreview');
    const toolList = document.getElementById('toolList');
    const toolSearch = document.getElementById('toolSearch');
    let commandHistory = [];

    function initRunner() {
      TOOLS.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t.action;
        opt.textContent = t.action + ' (' + t.name + ')';
        actionSelect.appendChild(opt);
      });
      actionSelect.addEventListener('change', () => {
        const found = TOOLS.find(t => t.action === actionSelect.value);
        if (found) {
          paramsInput.value = JSON.stringify(found.example || {}, null, 2);
        }
      });
      if (TOOLS[0]) {
        paramsInput.value = JSON.stringify(TOOLS[0].example || {}, null, 2);
      }
    }

    function renderTools(filter = '') {
      const q = filter.toLowerCase();
      toolList.innerHTML = '';
      TOOLS.filter(t =>
        !q ||
        t.action.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
      ).forEach(t => {
        const row = document.createElement('div');
        row.className = 'tool-row';
        row.innerHTML =
          '<div class="tool-top">' +
            '<span class="tool-action">' + t.action + '</span>' +
            '<span class="tool-mcp">' + t.name + ' · ' + t.category + '</span>' +
          '</div>' +
          '<div class="tool-desc">' + t.description + '</div>';
        row.addEventListener('click', () => {
          actionSelect.value = t.action;
          paramsInput.value = JSON.stringify(t.example || {}, null, 2);
        });
        toolList.appendChild(row);
      });
    }

    function renderStatus(statusData) {
      const badge = document.getElementById('connBadge');
      const connText = document.getElementById('connText');
      const isConn = statusData.connected ?? statusData.extensionConnected;
      if (isConn) {
        badge.className = 'status-badge online';
        connText.textContent = 'EXTENSION ONLINE';
      } else {
        badge.className = 'status-badge offline';
        connText.textContent = 'WAITING FOR EXTENSION';
      }
      document.getElementById('sessionsMetric').textContent = String(statusData.connectedSessionsCount ?? 0);
      document.getElementById('uptimeMetric').textContent = (statusData.uptimeSeconds || 0) + 's';
      document.getElementById('totalCmdsMetric').textContent = String(statusData.totalCommandsExecuted || 0);
    }

    function renderHistory() {
      const tbody = document.getElementById('historyBody');
      if (commandHistory.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="color: var(--text-dim); text-align: center; padding: 20px;">No commands dispatched yet.</td></tr>';
        return;
      }
      tbody.innerHTML = commandHistory.slice(0, 25).map(item => {
        const pStr = JSON.stringify(item.params || {});
        const shortParams = pStr.length > 48 ? pStr.slice(0, 48) + '…' : pStr;
        return '<tr>' +
          '<td class="mono" style="color: var(--text-dim);">' + item.requestId + '</td>' +
          '<td class="mono" style="font-weight: 600; color: var(--accent);">' + item.action + '</td>' +
          '<td class="mono" style="color: var(--text-muted); font-size: 11px;">' + shortParams.replace(/</g, '&lt;') + '</td>' +
          '<td class="mono">' + (item.durationMs !== null ? item.durationMs + 'ms' : '—') + '</td>' +
          '<td><span class="pill ' + item.status + '">' + item.status + '</span></td>' +
        '</tr>';
      }).join('');
    }

    function connectEventStream() {
      try {
        const es = new EventSource('/api/events');
        es.addEventListener('init', (e) => {
          const payload = JSON.parse(e.data);
          if (payload.status) renderStatus(payload.status);
          if (payload.history) {
            commandHistory = payload.history;
            renderHistory();
          }
        });
        es.addEventListener('status', (e) => {
          renderStatus(JSON.parse(e.data));
        });
        es.addEventListener('command', (e) => {
          const entry = JSON.parse(e.data);
          const idx = commandHistory.findIndex(x => x.requestId === entry.requestId);
          if (idx >= 0) {
            commandHistory[idx] = entry;
          } else {
            commandHistory.unshift(entry);
          }
          renderHistory();
        });
      } catch (_) {}
    }

    document.getElementById('runCmdBtn').addEventListener('click', async () => {
      const action = actionSelect.value;
      let params = {};
      try {
        params = JSON.parse(paramsInput.value || '{}');
      } catch (e) {
        cmdOutput.textContent = 'Invalid JSON in parameters: ' + e.message;
        return;
      }

      cmdOutput.textContent = 'Executing ' + action + '...';
      screenshotPreview.style.display = 'none';

      try {
        const res = await fetch('/api/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, params })
        });
        const data = await res.json();
        if (data.result && data.result.dataUrl) {
          screenshotPreview.src = data.result.dataUrl;
          screenshotPreview.style.display = 'block';
          const copy = { ...data, result: { ...data.result, dataUrl: '[base64 PNG image]' } };
          cmdOutput.textContent = JSON.stringify(copy, null, 2);
        } else {
          cmdOutput.textContent = JSON.stringify(data, null, 2);
        }
        refreshTelemetry();
      } catch (err) {
        cmdOutput.textContent = 'Request error: ' + err.message;
      }
    });

    document.getElementById('copyGuideBtn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const res = await fetch('/api/agent-guide');
      const text = await res.text();
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied to Clipboard';
      setTimeout(() => { btn.textContent = 'Copy Agent Guide'; }, 1800);
    });

    document.getElementById('clearHistoryBtn').addEventListener('click', async () => {
      await fetch('/api/history', { method: 'DELETE' });
      commandHistory = [];
      renderHistory();
      refreshTelemetry();
    });

    toolSearch.addEventListener('input', (e) => renderTools(e.target.value));

    async function refreshTelemetry() {
      try {
        const [statusRes, histRes] = await Promise.all([
          fetch('/api/status').then(r => r.json()),
          fetch('/api/history').then(r => r.json())
        ]);
        renderStatus(statusRes);
        commandHistory = histRes.history || [];
        renderHistory();
      } catch (_) {}
    }

    initRunner();
    renderTools();
    connectEventStream();
    refreshTelemetry();
    setInterval(refreshTelemetry, 5000);
  </script>
</body>
</html>`;
}
