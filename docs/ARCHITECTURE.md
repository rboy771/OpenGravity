# OpenGravity System Architecture & Protocol Specification (v3.0)

OpenGravity bridges local AI agent runtimes with active Chromium browser sessions over a local loopback WebSocket link and Chrome DevTools Protocol (`chrome.debugger`).

---

## 1. Component Topology

1. **Relay & MCP Server (`server/src/`)**:
   - **Multi-Session WebSocket Server (`127.0.0.1:9223`)**: Maintains persistent bidirectional connections with one or more Chromium extension service workers (`Map<string, BrowserSession>`), correlating command payloads via unique `requestId` tokens (`og_req_1`, `og_req_2`, ...) and recording execution latency in an in-memory ring buffer.
   - **HTTP API, SSE Stream & Control Center (`127.0.0.1:9224`)**: Exposes REST endpoints (`POST /api/command`, `GET /api/status`, `GET /api/sessions`, `GET /api/history`, `GET /api/tools`, `GET /api/openapi.json`), a real-time Server-Sent Events stream (`GET /api/events`), and an interactive web dashboard.
   - **MCP Stdio Bridge (`--mcp`)**: Exposes all 34 browser actions as native Model Context Protocol tools over `stdio`, with automatic HTTP proxy fallback if a primary relay instance is already bound to port 9223.

2. **MV3 Background Service Worker & CDP Hybrid Engine (`extension/background/background.js`)**:
   - Manages tab creation, switching, reloading, history navigation, and `chrome.tabs.captureVisibleTab` screenshots.
   - Integrates `chrome.debugger` (CDP 1.3) via `withDebugger()` to dispatch hardware-trusted mouse clicks (`Input.dispatchMouseEvent`), keyboard input (`Input.insertText` / `Input.dispatchKeyEvent`), native local file uploads (`DOM.setFileInputFiles`), and full-page / element-cropped screenshots (`Page.captureScreenshot`).
   - Executes multi-step command pipelines (`BATCH_EXECUTE`) and routes DOM-level commands across sub-frames (`frameElementMap`).

3. **Content Script, Semantic Tree & HUD (`extension/content/content.js`, `content.css`)**:
   - Recursively walks standard DOM nodes and open Web Component Shadow Roots (`collectInteractiveNodes`) to assign deterministic `data-opengravity-id` attributes (`og_el_N`) and store self-healing semantic fingerprints (`elementFingerprints`).
   - Builds hierarchical landmark-grouped accessibility snapshots (`GET_DOM_TREE`).
   - Observes post-action DOM mutations (`waitForDomSettleAndDiff`) to return automatic state-transition diffs (`effects`).
   - Renders hardware-accelerated SVG cursor overlays, target focus frames, Set-of-Marks (SoM) numeric badges, and the in-page Destructive Action Approval Banner.

---

## 2. Wire Protocol (Server <-> Extension)

### Handshake (Extension -> Server)
```json
{
  "type": "HANDSHAKE",
  "extensionVersion": "3.0.0",
  "userAgent": "Mozilla/5.0 ...",
  "timestamp": 1730000000000,
  "capabilities": ["LIST_TABS", "FIND_ELEMENTS", "GET_DOM_TREE", "CLICK_ELEMENT", "BATCH_EXECUTE", "..."]
}
```

### Command Dispatch (Server -> Extension)
```json
{
  "requestId": "og_req_42",
  "action": "CLICK_ELEMENT",
  "params": {
    "elementId": "og_el_14",
    "trusted": true,
    "confirmDestructive": true
  }
}
```

### Command Response (Extension -> Server)
```json
{
  "type": "RESPONSE",
  "requestId": "og_req_42",
  "success": true,
  "data": {
    "elementId": "og_el_14",
    "healed": false,
    "success": true,
    "coordinates": { "x": 412, "y": 580 },
    "effects": {
      "settleTimeMs": 142,
      "mutationsObserved": 6,
      "urlChanged": false,
      "dialogOpened": true,
      "interactiveCountDelta": 4,
      "validationErrors": []
    }
  }
}
```

---

## 3. Security Model

- **Loopback Binding Only**: Both the HTTP server (`127.0.0.1:9224`) and WebSocket server (`127.0.0.1:9223`) bind strictly to `127.0.0.1`, preventing external network access.
- **Strict Origin Validation**: `isTrustedOrigin()` rejects HTTP requests carrying untrusted third-party website `Origin` headers with `403 Forbidden`, preventing malicious web pages from issuing cross-origin localhost commands.
- **Optional Bearer Authentication**: Setting `OPENGRAVITY_TOKEN` requires `Authorization: Bearer <token>` on all HTTP requests.
- **Restricted Domain Blocklist & Destructive Action Gate**: Blocks script execution and form autofill on password-manager domains (`1password.com`, `bitwarden.com`, `lastpass.com`, `dashlane.com`, `chrome://`) and provides an in-page user confirmation banner (`confirmDestructive: true`).
