---
name: opengravity
description: >-
  Live browser relay, Chrome DevTools Protocol (CDP) hybrid automation, and
  semantic DOM engine. Use whenever the task involves inspecting open browser
  tabs, navigating web pages, capturing Set-of-Marks or full-page screenshots,
  filling forms, or interacting with web applications.
---

# OpenGravity Browser Relay Skill (v3.0)

OpenGravity connects to the user's open Chromium browser over `http://127.0.0.1:9224/api/command` (WebSocket relay on `ws://127.0.0.1:9223`) and via the `opengravity` MCP server.

## Operating Guidelines

1. **Execute Directly**: Perform requested web interactions directly using OpenGravity MCP tools (`browser_*`) or HTTP requests rather than asking the user to perform manual clicks or navigation.
2. **Discover Before Acting**:
   - Call `LIST_TABS` or `GET_ACTIVE_TAB` to identify the target tab.
   - Call `GET_DOM_TREE` for a compact hierarchical landmark tree, or `FIND_ELEMENTS` (optionally with `query` or `annotate: true`) to obtain deterministic element IDs (`og_el_1`, `og_el_2`, ...).
   - Call `SCREENSHOT` with `{ "annotate": true }`, `{ "fullPage": true }`, or `{ "elementId": "og_el_4" }` when visual grounding is needed.
3. **Use Hardware-Trusted CDP When Needed**:
   - Pass `trusted: true` to `CLICK_ELEMENT`, `CLICK_COORDINATES`, or `TYPE_TEXT` when interacting with strict UI widgets that require `isTrusted: true` hardware events.
   - Use `BATCH_EXECUTE` to run multi-step action sequences in a single call.
4. **Verify Transitions**: Inspect the `effects` diff returned automatically by mutating actions (`settleTimeMs`, `mutationsObserved`, `urlChanged`, `dialogOpened`, `validationErrors`), or call `WAIT_FOR_ELEMENT`, `WAIT_FOR_TEXT`, or `SCREENSHOT`.

## HTTP Dispatch Format

```javascript
const res = await fetch('http://127.0.0.1:9224/api/command', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    action: 'FIND_ELEMENTS',
    params: { query: 'search' }
  })
}).then((r) => r.json());
```

## Available Actions (34 Tools)

- **Tabs**: `LIST_TABS`, `GET_ACTIVE_TAB`, `SWITCH_TAB`, `OPEN_TAB`, `CLOSE_TAB`
- **Navigation**: `NAVIGATE`, `RELOAD_PAGE`, `HISTORY_BACK`, `HISTORY_FORWARD`
- **Vision, Semantic DOM & Diagnostics**: `SCREENSHOT` (`annotate`, `fullPage`, `elementId`), `FIND_ELEMENTS` (`query`, `annotate`, `viewportOnly`), `GET_DOM_TREE` (`maxDepth`), `GET_PAGE_TEXT`, `EXTRACT_STRUCTURED_DATA`, `GET_PAGE_DIAGNOSTICS`, `INSPECT_DOM`, `WAIT_FOR_ELEMENT`, `WAIT_FOR_TEXT`, `HIGHLIGHT_REGION`
- **Interaction & Pipelines**: `ROAM_SCREEN`, `HOVER_ELEMENT`, `CLICK_ELEMENT` (`trusted`, `confirmDestructive`), `CLICK_COORDINATES` (`trusted`), `TYPE_TEXT` (`trusted`, `delayMs`), `PRESS_KEY`, `SELECT_OPTION`, `SET_CHECKBOX`, `UPLOAD_FILE` (`filePath`, `base64Data`), `DRAG_AND_DROP`, `AUTOFILL_FORM` (`fields`), `SCROLL`, `BATCH_EXECUTE` (`steps`), `GET_RECORDED_WORKFLOW` (`mode`), `EXECUTE_SCRIPT`
