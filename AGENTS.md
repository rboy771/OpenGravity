# Agent Operating Instructions — OpenGravity (v3.0)

When operating within this repository or using the OpenGravity Browser Relay:

1. **Direct Browser Execution**:
   - Execute browser navigation, inspection, and form interactions directly through the OpenGravity MCP server (`opengravity`) or HTTP API (`POST http://127.0.0.1:9224/api/command`).
   - Do not instruct the user to manually click, copy-paste, or navigate when the action can be performed via the relay.

2. **Standard Operating Loop**:
   - **Orient**: Use `LIST_TABS` or `GET_ACTIVE_TAB` to verify the active browser tab.
   - **Discover**: Use `GET_DOM_TREE` for a compact landmark-grouped semantic tree, `FIND_ELEMENTS` (with an optional `query` filter) to index interactive elements (`og_el_1`, `og_el_2`, ...), or `GET_PAGE_TEXT` to extract readable page content.
   - **Visual Grounding**: Use `SCREENSHOT` with `{ "annotate": true }`, `{ "fullPage": true }`, or `{ "elementId": "og_el_4" }` when visual layout or Set-of-Marks (SoM) badge verification is needed.
   - **Interact**: Use `CLICK_ELEMENT` (optionally `trusted: true` or `confirmDestructive: true`), `TYPE_TEXT` (optionally `trusted: true`), `SELECT_OPTION`, `SET_CHECKBOX`, `UPLOAD_FILE`, `PRESS_KEY`, `AUTOFILL_FORM`, or `BATCH_EXECUTE`.
   - **Verify**: Inspect the automatic post-action `effects` diff returned by mutating actions (`settleTimeMs`, `mutationsObserved`, `urlChanged`, `dialogOpened`, `validationErrors`), or call `WAIT_FOR_ELEMENT`, `WAIT_FOR_TEXT`, or `SCREENSHOT`.

3. **Architecture & Build**:
   - Relay Server source: `server/src/` (compile with `npm run build` inside `server/`).
   - Automated Verification Suite: `npm test` (runs `server/dist/test.js`).
   - Chrome MV3 Extension source: `extension/`.
   - MCP Schema generator: `node generate_mcp_schemas.js`.
