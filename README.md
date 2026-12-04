# OpenGravity

Turn a browser interaction into a Playwright regression test. The demo records a failed form submission and writes a test you can run in a separate project.

![Failed and fixed form running in Chromium](docs/failed-form.gif)

## Try the release

With Node 20+ and Chrome or Edge installed, run this from a directory where you want the generated test:

```sh
npx --yes --package=https://github.com/rboy771/OpenGravity/releases/download/v4.0.0/opengravity-4.0.0.tgz opengravity demo failed-form --out regression.spec.cjs
```

The command starts a private local fixture and a fresh browser profile, records two clicks and prints the failed HTTP status. It closes the browser afterwards. [Generated test](examples/failed-form/regression.spec.cjs) · [Run it red and green, benchmark results and known limits](docs/release-trials.md) · [Report first-run feedback](https://github.com/rboy771/OpenGravity/issues/new?template=first-run.md)

## Capabilities in v4.0

- Dual execution backends: drive your open Chrome, Brave, or Edge tabs (keeping live SSO cookies, extensions, in-page SVG cursor overlays, and destructive approval banners) or launch/attach standalone headless and remote CDP browsers (`launch_standalone`, `connect_cdp`, `auto_connect`) without loading an extension.
- Dual `@eN` and `og_el_N` element references plus semantic locators (`browser_find_locator` by ARIA role, text, label, placeholder, or `data-testid`) with self-healing fingerprints across React and Vue re-renders.
- Incremental deltas and visual regression diffing: `browser_get_dom_tree` supports `interactiveOnly` (`-i`) and line-level `delta` patches; `browser_take_screenshot` skips unchanged frames (`ifChanged`); `browser_diff` runs snapshot diffs, red-highlighted `pngjs` pixel diffs, and two-URL staging-vs-prod comparisons; `browser_export_pdf` saves CDP PDFs.
- Network interception, storage CRUD, and device emulation: `browser_network_route` blocks resource types or mocks JSON responses via CDP `Fetch`; `browser_network_inspect` reads response bodies and exports HAR 1.2 files; `browser_cookies_storage` imports DevTools Copy-as-cURL files without leaking secrets into chat; `browser_emulate` sets iPhone/Pixel/iPad presets, geolocation, offline mode, dark/light media, timezone, and headers.
- Frontend diagnostics and profiling: `browser_audit_a11y` runs an embedded `axe-core` WCAG audit over CDP bypassing page CSP; `browser_react_vitals` inspects React 16-19 Fiber component trees, props, Suspense boundaries, Core Web Vitals (`LCP`, `CLS`, `FCP`, `TTFB`, `INP`), and Next.js `pushstate` navigation; `browser_profiler` records Perfetto traces and V8 `.cpuprofile` files.
- HTTP-promoted flows, WebMCP, and fast Markdown reading: `browser_flow` captures first-party JSON APIs alongside UI steps, redacts secrets, parameterizes inputs, and replays over direct HTTP first (falling back to in-page `fetch` and UI replay on drift); `browser_webmcp` discovers and invokes page-announced WebMCP tools; `browser_read_url` fetches `/llms.txt` and Markdown over plain HTTP without launching a browser.
- Encrypted Auth Vault and prompt-injection containment: AES-256-GCM encrypted credentials (`auth_save`, `auth_login`) and session state snapshots (`state_save`, `state_load`), nonce content boundaries (`OPENGRAVITY_CONTENT_BOUNDARIES=1`), domain allowlists (`OPENGRAVITY_ALLOWED_DOMAINS`), confirmation tokens (`c_<id>`), and scoped MCP tool profiles (`--tools core,network,react`).

## Quickstart

### 1. Build and Test

```bash
cd server
npm install
npm run build
npm test
```

### 2. Run Relay, MCP Server, or Shell CLI

```bash
# Start WebSocket Relay (127.0.0.1:9223) + Control Center UI (http://127.0.0.1:9224)
npm start

# Start stdio MCP Server (all 50 tools, or scoped profiles)
node server/dist/index.js --mcp
node server/dist/index.js --mcp --tools core,network,react

# Drive from the shell CLI
node bin/opengravity.js doctor
node bin/opengravity.js open https://example.com --headless
node bin/opengravity.js snapshot -i
node bin/opengravity.js click @e1
node bin/opengravity.js a11y
```

### 3. Load Chrome MV3 Extension (Optional Live Browser Mode)

1. Open `chrome://extensions/` in Chrome, Brave, or Edge and enable Developer mode.
2. Click Load unpacked and select the `extension/` folder.
3. Confirm the badge reads `ON`.

## Lower-context MCP mode

Start MCP with `--lean` to expose three tools instead of all 50 definitions:

```bash
node server/dist/index.js --mcp --lean
node server/dist/index.js --mcp --lean --tools core,debug
```

For clients configured through environment variables, set `OPENGRAVITY_MCP_LEAN=1`. Restart that MCP connection after changing its configuration. Existing full-mode clients keep their tool names.

1. Call `browser_tools` with `{"query":"snapshot"}` to find relevant tools. Search results contain summaries only.
2. Call `browser_tools` with `{"name":"browser_get_dom_tree"}` to get its schema and example.
3. Call `browser_call` with `{"name":"browser_get_dom_tree","arguments":{"interactiveOnly":true}}`.
4. When a text response contains `resultId` and `nextOffset`, call `browser_result` with those values (`offset` takes `nextOffset`). Stop when `nextOffset` is null. Do not repeat a mutating action to retrieve its output.

Large text responses use pages of at most 6,000 UTF-16 characters, or the configured `OPENGRAVITY_MAX_OUTPUT` limit if smaller. JSON escaping and continuation metadata add overhead. Page fragments can split JSON or a surrogate pair; concatenate their `text` values before parsing the complete original result. Results remain in this MCP connection's memory for five minutes, capped at 32 entries and two million UTF-16 characters. Old entries are evicted when capacity is reached. Oversized results return an explicit truncation notice; narrow the inspection or save its output to a file. Images keep their existing MCP image format.

The automated MCP test measures 28,420 characters for the full tool catalog and 1,045 for the lean catalog, a 96% reduction in initial schema text. This is a character measurement, not a tokenizer measurement or a guarantee of total session savings. Schema lookups and result pages add calls when needed.

Profile selection now limits direct MCP calls and nested batch actions as well as tool discovery. Profiles organize available tools; domain policies and confirmation checks still run in the relay.

## Scoped MCP Profiles (50 Actions)

- `core` (28 tools): tabs, navigation, HTTP Markdown/`llms.txt` reader, `@eN`/`og_el_N` snapshots, semantic locators, screenshots, interactions, autofill, batch pipelines, JS eval.
- `tabs`: tab switching, memorable labels, `--pin-tab` locking, `live`/`frozen` background throttling, iframes, and dialogs.
- `network`: CDP request mocking, resource blocking, request/response body inspection, HAR 1.2 export.
- `state`: cookies (`--curl` file import), `localStorage`/`sessionStorage`, device/geo/media emulation, AES-256-GCM Auth Vault, encrypted session states, standalone CDP lifecycle, doctor.
- `debug`: snapshot/pixel/URL diffing, PDF export, embedded `axe-core` WCAG audits, Perfetto trace & V8 CPU profiling, runtime diagnostics.
- `react`: React Fiber tree, props/hooks inspection, Suspense boundaries, Core Web Vitals, SPA `pushstate`.
- `flow`: HTTP-promoted saved flows, human workflow recorder, WebMCP page tool discovery and invocation.

## License

MIT
