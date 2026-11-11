# OpenGravity

**Live Browser Relay, CDP Hybrid Automation, Semantic DOM Vision & MCP Execution Engine for AI Agents**

[![Version](https://img.shields.io/badge/version-3.0.0-0284c7.svg)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-slate.svg)](LICENSE)
[![Manifest Version](https://img.shields.io/badge/Chrome_Extension-Manifest_V3-10b981.svg)](extension/manifest.json)

OpenGravity connects AI coding and research agents (Google Antigravity, Claude Code, Cursor, custom MCP clients) directly to active desktop Chromium browser sessions over a local loopback WebSocket bridge (`ws://127.0.0.1:9223`) and HTTP/MCP server (`http://127.0.0.1:9224`).

Unlike headless Playwright or Puppeteer instances that lose user session state, extensions, and authentication cookies, OpenGravity operates directly inside your open browser tabs with visual in-page telemetry overlays and optional Chrome DevTools Protocol (`chrome.debugger`) hardware event dispatch.

---

## Key Capabilities (v3.0)

- **Security Hardening & Approval Gates**: Strict HTTP origin lockdown (rejects untrusted external website origins with `403 Forbidden`), optional `OPENGRAVITY_TOKEN` bearer authentication, sensitive password-manager domain blocklists, and an in-page **Destructive Action Approval Banner** (`confirmDestructive: true`).
- **Chrome DevTools Protocol (`chrome.debugger`) Hybrid Engine**: Optional `trusted: true` hardware-level mouse/keyboard dispatch (`isTrusted: true`), full-page scrollable screenshots (`fullPage: true`), element-cropped screenshots (`elementId`), and direct local file path uploads (`DOM.setFileInputFiles`).
- **Automatic Post-Action DOM Settle & State Diffs**: Mutating interactions (`CLICK_ELEMENT`, `TYPE_TEXT`, `SELECT_OPTION`, `SET_CHECKBOX`) automatically wait for DOM mutations to quiet down and return structured `effects` telemetry (`settleTimeMs`, `mutationsObserved`, `urlChanged`, `dialogOpened`, `interactiveCountDelta`, `validationErrors`).
- **Hierarchical Semantic DOM Tree & Self-Healing Selectors**: `GET_DOM_TREE` compresses pages into landmark-grouped (`nav`, `main`, `form`, `dialog`) semantic trees, while `FIND_ELEMENTS` records semantic fingerprints that automatically heal stale element IDs after React/Vue re-renders.
- **Batch Execution Pipeline & Human Workflow Recorder**: Execute multi-step action sequences in a single round-trip via `BATCH_EXECUTE`, or record human clicks and typing directly from the extension popup into replayable JSON macros (`GET_RECORDED_WORKFLOW`).
- **Multi-Browser Session Management & SSE Live Telemetry**: Connect multiple Chromium profiles simultaneously (`GET /api/sessions`) and stream real-time command execution telemetry via Server-Sent Events (`GET /api/events`) in the Control Center.

---

## Architecture

```
+-------------------------------------------------------------------------+
|                              LOCAL MACHINE                              |
|                                                                         |
|   +-----------------------+                 +-----------------------+   |
|   |   Chromium Browsers   |                 |   AI Agent Runtime    |   |
|   | (Chrome / Edge / Brave|                 | (Antigravity / Claude)|   |
|   +-----------+-----------+                 +-----------+-----------+   |
|               |                                         |               |
|               | Content Script, HUD & CDP Debugger      | MCP (stdio)   |
|               v                                         | or HTTP POST  |
|   +-----------------------+                             |               |
|   | OpenGravity MV3       |      ws://127.0.0.1:9223    |               |
|   | Background Worker     |<--------------------------->+               |
|   +-----------------------+                             |               |
|                                                         v               |
|                                             +-----------------------+   |
|                                             | OpenGravity Server    |   |
|                                             | http://127.0.0.1:9224 |   |
|                                             | (REST + SSE Stream)   |   |
|                                             +-----------------------+   |
+-------------------------------------------------------------------------+
```

---

## Quickstart

### 1. Build & Start the Relay Server

```bash
cd server
npm install
npm run build
npm start
```

- **Control Center UI (SSE Live Stream)**: `http://127.0.0.1:9224/`
- **Agent Operational Guide**: `http://127.0.0.1:9224/api/agent-guide`
- **Connected Browser Sessions**: `http://127.0.0.1:9224/api/sessions`
- **Tool Definitions (JSON)**: `http://127.0.0.1:9224/api/tools`
- **WebSocket Relay**: `ws://127.0.0.1:9223`

### 2. Load the Chrome Extension

1. Open `chrome://extensions/` in Chrome, Brave, or Edge.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the [`extension/`](extension/) folder.
4. Confirm the extension badge reads **ON**.

---

## Tool Catalog (34 Actions)

### Tab & Window Management
| Action | MCP Tool Name | Description |
| :--- | :--- | :--- |
| `LIST_TABS` | `browser_list_tabs` | List all open tabs across browser windows |
| `GET_ACTIVE_TAB` | `browser_get_active_tab` | Get active tab metadata and initial DOM summary |
| `SWITCH_TAB` | `browser_switch_tab` | Focus a specific tab by `tabId` |
| `OPEN_TAB` | `browser_open_tab` | Open a new tab with `url` and wait for load |
| `CLOSE_TAB` | `browser_close_tab` | Close a tab by `tabId` (or active tab) |

### Navigation
| Action | MCP Tool Name | Description |
| :--- | :--- | :--- |
| `NAVIGATE` | `browser_navigate` | Navigate tab to `url` and wait for load |
| `RELOAD_PAGE` | `browser_reload_page` | Reload active or specified tab |
| `HISTORY_BACK` | `browser_history_back` | Navigate backward in tab history |
| `HISTORY_FORWARD` | `browser_history_forward` | Navigate forward in tab history |

### Vision, Semantic DOM & Diagnostics
| Action | MCP Tool Name | Description |
| :--- | :--- | :--- |
| `SCREENSHOT` | `browser_take_screenshot` | Capture viewport, full-page (`fullPage: true`), element-cropped (`elementId`), or Set-of-Marks (`annotate: true`) PNG |
| `FIND_ELEMENTS` | `browser_find_elements` | Index interactive elements across DOM, Shadow DOM, and iframes with self-healing fingerprints |
| `GET_DOM_TREE` | `browser_get_dom_tree` | Extract compact hierarchical semantic DOM & accessibility landmark tree |
| `GET_PAGE_TEXT` | `browser_get_page_text` | Extract structured markdown text from visible page |
| `EXTRACT_STRUCTURED_DATA` | `browser_extract_structured_data` | Extract HTML tables as JSON objects, forms with validation state, headings, and links |
| `GET_PAGE_DIAGNOSTICS` | `browser_get_page_diagnostics` | Retrieve uncaught JS errors, failed HTTP resources, and invalid form fields |
| `INSPECT_DOM` | `browser_inspect_dom` | Return viewport dimensions, scroll position, and top elements |
| `WAIT_FOR_ELEMENT` | `browser_wait_for_element` | Poll until element matching query or selector is visible |
| `WAIT_FOR_TEXT` | `browser_wait_for_text` | Poll until specific text appears (`visible`) or disappears (`hidden`) |
| `HIGHLIGHT_REGION` | `browser_highlight_region` | Render temporary inspection frame at `(x, y, width, height)` |

### Interaction, CDP Hardware Dispatch & Pipelines
| Action | MCP Tool Name | Description |
| :--- | :--- | :--- |
| `ROAM_SCREEN` | `browser_roam_screen` | Move virtual SVG cursor to `(x, y)` |
| `HOVER_ELEMENT` | `browser_hover_element` | Scroll element into view and trigger pointer/mouse hover events |
| `CLICK_ELEMENT` | `browser_click_element` | Click element (`trusted: true` for CDP hardware click, `confirmDestructive: true` for user approval gate) |
| `CLICK_COORDINATES` | `browser_click_coordinates` | Click directly at viewport coordinates `(x, y)` (supports `trusted: true`) |
| `TYPE_TEXT` | `browser_type_text` | Type text into input/textarea/contenteditable (supports `trusted: true` CDP typing & `delayMs`) |
| `PRESS_KEY` | `browser_press_key` | Dispatch keyboard event (`Enter`, `Tab`, `Escape`, etc.) |
| `SELECT_OPTION` | `browser_select_option` | Select option in `<select>` or custom ARIA combobox |
| `SET_CHECKBOX` | `browser_set_checkbox` | Deterministically check or uncheck a checkbox, radio, or switch |
| `UPLOAD_FILE` | `browser_upload_file` | Attach file via local `filePath` (CDP `DOM.setFileInputFiles`) or `base64Data`/`textContent` |
| `DRAG_AND_DROP` | `browser_drag_and_drop` | Drag and drop between elements or coordinates |
| `AUTOFILL_FORM` | `browser_autofill_form` | Populate form fields matching a key-value `fields` object |
| `SCROLL` | `browser_scroll` | Scroll viewport or container (`up`, `down`, `top`, `bottom`) |
| `BATCH_EXECUTE` | `browser_batch_execute` | Execute an ordered multi-step pipeline of browser actions in a single round-trip |
| `GET_RECORDED_WORKFLOW` | `browser_get_recorded_workflow` | Start, stop, or retrieve human demonstration workflow steps |
| `EXECUTE_SCRIPT` | `browser_execute_script` | Run JavaScript snippet in the tab context |

---

## Dispatching Commands via HTTP

```bash
curl -X POST http://127.0.0.1:9224/api/command \
  -H "Content-Type: application/json" \
  -d '{"action": "FIND_ELEMENTS", "params": {"query": "search", "annotate": true}}'
```

## License

MIT
