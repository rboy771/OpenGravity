# Contributing to OpenGravity

Thank you for contributing to OpenGravity.

## Development Setup

1. **Install Dependencies & Build Server**:
   ```bash
   cd server
   npm install
   npm run build
   ```

2. **Run the Verification Suite**:
   ```bash
   cd server
   npm test
   ```

3. **Load the Chrome Extension**:
   - Open `chrome://extensions/` in Chromium / Chrome / Brave / Edge.
   - Enable **Developer mode**.
   - Click **Load unpacked** and select the `extension/` directory.

## Adding or Modifying Browser Actions

1. Add or update the canonical tool definition in `server/src/tools-schema.ts`.
2. Implement the action handler in `extension/background/background.js` (for tab/navigation/CDP actions) or `extension/content/content.js` (for DOM/vision/interaction actions).
3. Rebuild the server (`npm run build` inside `server/`) and regenerate MCP tool schemas (`node generate_mcp_schemas.js`).
4. Add verification coverage in `server/src/test.ts` and ensure `npm test` passes.
