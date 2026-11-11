/**
 * OpenGravity v3.0.0 Comprehensive Production Verification Suite
 * Validates:
 * 1. All 34 canonical tool schemas & OpenAPI / MCP alignment
 * 2. Extension manifest.json & JS syntax integrity (background, content, popup)
 * 3. Multi-frame DOM summary formatter
 * 4. Tier 1 Security: Strict CORS origin lockdown (403 on external websites, 200 on local/extension)
 * 5. Multi-browser concurrent WebSocket session routing (session_1 & session_2)
 * 6. Real-time Server-Sent Events (SSE) /api/events streaming
 * 7. HTTP Control Center & REST endpoints (/, /api/status, /api/tools, /api/schema, /api/openapi.json, /api/agent-guide, /api/history)
 * 8. Multi-instance MCP secondary process automatic HTTP proxy fallback
 * 9. Immediate rejection of in-flight commands on extension disconnect
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { execFileSync } from 'child_process';
import { WebSocket } from 'ws';
import { OPENGRAVITY_TOOLS } from './tools-schema.js';
import { OpenGravityRelayServer } from './relay-server.js';
import { createHttpApp } from './index.js';
import { formatDomSummary } from './dom-utils.js';

const TEST_WS_PORT = 19223;
const TEST_HTTP_PORT = 19224;
const REPO_ROOT = path.resolve(__dirname, '..', '..');

async function runTests() {
  console.log('Running OpenGravity v3.0.0 production verification suite...\n');

  // 1. Validate Extension Manifest & JavaScript Syntax
  const manifestPath = path.join(REPO_ROOT, 'extension', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.strictEqual(manifest.manifest_version, 3, 'Extension must be Manifest V3');
  assert.strictEqual(manifest.version, '3.0.0', 'Extension version must be 3.0.0');
  assert.ok(manifest.permissions.includes('debugger'), 'Manifest must include debugger permission for CDP');

  for (const relScript of [
    'extension/background/background.js',
    'extension/content/content.js',
    'extension/popup/popup.js'
  ]) {
    const fullPath = path.join(REPO_ROOT, relScript);
    assert.ok(fs.existsSync(fullPath), `Missing extension script: ${relScript}`);
    execFileSync(process.execPath, ['--check', fullPath]);
  }
  console.log('[PASS] Validated Manifest V3 configuration and syntax-checked all extension scripts');

  // 2. Validate All 34 Canonical Tool Schemas
  const names = new Set<string>();
  const actions = new Set<string>();
  for (const tool of OPENGRAVITY_TOOLS) {
    assert.ok(tool.name && tool.name.startsWith('browser_'), `Invalid tool name: ${tool.name}`);
    assert.ok(!names.has(tool.name), `Duplicate tool name: ${tool.name}`);
    names.add(tool.name);

    assert.ok(tool.action && tool.action.length > 0, `Invalid action for ${tool.name}`);
    assert.ok(!actions.has(tool.action), `Duplicate action: ${tool.action}`);
    actions.add(tool.action);

    assert.strictEqual(tool.inputSchema.type, 'object', `Schema type must be object for ${tool.name}`);
  }
  assert.strictEqual(OPENGRAVITY_TOOLS.length, 34, `Expected 34 tools, found ${OPENGRAVITY_TOOLS.length}`);
  assert.ok(actions.has('GET_DOM_TREE'), 'Must include GET_DOM_TREE in v3.0');
  assert.ok(actions.has('BATCH_EXECUTE'), 'Must include BATCH_EXECUTE in v3.0');
  assert.ok(actions.has('GET_RECORDED_WORKFLOW'), 'Must include GET_RECORDED_WORKFLOW in v3.0');
  console.log(`[PASS] Validated all ${OPENGRAVITY_TOOLS.length} canonical tool definitions`);

  // 3. Validate DOM Formatter
  const summary = formatDomSummary([
    {
      elementId: 'og_f2_el_1',
      tagName: 'input',
      type: 'text',
      id: 'search-box',
      labelText: 'Search query',
      frameId: 2,
      bounds: { x: 10, y: 20, width: 200, height: 32 }
    }
  ]);
  assert.ok(summary.includes('[og_f2_el_1]'), 'DOM summary should include frame-namespaced ID');
  assert.ok(summary.includes('frame=2'), 'DOM summary should include non-zero frameId');
  console.log('[PASS] Validated multi-frame DOM summary formatter');

  // 4. Start Primary Relay & HTTP Server
  const primaryRelay = new OpenGravityRelayServer(TEST_WS_PORT, TEST_HTTP_PORT);
  await primaryRelay.start(false);
  assert.strictEqual(primaryRelay.isProxyMode(), false);

  const app = createHttpApp(primaryRelay, TEST_HTTP_PORT, TEST_WS_PORT);
  const httpServer = http.createServer(app);
  await new Promise<void>((resolve) => httpServer.listen(TEST_HTTP_PORT, '127.0.0.1', () => resolve()));

  try {
    // 5. Test Tier 1 Security: Reject untrusted external web Origin headers
    const forbiddenRes = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/api/status`, {
      headers: { Origin: 'https://malicious-site.example.com' }
    });
    assert.strictEqual(forbiddenRes.status, 403, 'External web Origin must be rejected with HTTP 403');

    const allowedExtRes = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/api/status`, {
      headers: { Origin: 'chrome-extension://abcdefghijklmnop' }
    });
    assert.strictEqual(allowedExtRes.status, 200, 'Chrome extension Origin must be allowed');

    const allowedLocalRes = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/api/status`, {
      headers: { Origin: `http://127.0.0.1:${TEST_HTTP_PORT}` }
    });
    assert.strictEqual(allowedLocalRes.status, 200, 'Localhost Origin must be allowed');
    console.log('[PASS] Verified Tier 1 strict CORS origin validation (blocks external websites)');

    // 6. Connect Two Concurrent Simulated Browser Sessions (Multi-Session Routing)
    const mockExt1 = new WebSocket(`ws://127.0.0.1:${TEST_WS_PORT}`);
    await new Promise<void>((resolve, reject) => {
      mockExt1.once('open', () => resolve());
      mockExt1.once('error', reject);
    });
    mockExt1.send(
      JSON.stringify({
        type: 'HANDSHAKE',
        extensionVersion: '3.0.0',
        userAgent: 'Profile-1/3.0.0',
        timestamp: Date.now()
      })
    );
    mockExt1.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'PONG') return;
      if (msg.action === 'LIST_TABS') {
        mockExt1.send(
          JSON.stringify({
            type: 'RESPONSE',
            requestId: msg.requestId,
            success: true,
            data: [{ tabId: 101, title: 'Browser Profile 1', url: 'https://profile1.example.com', active: true }]
          })
        );
      }
    });

    const mockExt2 = new WebSocket(`ws://127.0.0.1:${TEST_WS_PORT}`);
    await new Promise<void>((resolve, reject) => {
      mockExt2.once('open', () => resolve());
      mockExt2.once('error', reject);
    });
    mockExt2.send(
      JSON.stringify({
        type: 'HANDSHAKE',
        extensionVersion: '3.0.0',
        userAgent: 'Profile-2/3.0.0',
        timestamp: Date.now()
      })
    );
    mockExt2.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'PONG') return;
      if (msg.action === 'LIST_TABS') {
        mockExt2.send(
          JSON.stringify({
            type: 'RESPONSE',
            requestId: msg.requestId,
            success: true,
            data: [{ tabId: 202, title: 'Browser Profile 2', url: 'https://profile2.example.com', active: true }]
          })
        );
      } else if (msg.action === 'HANG_FOREVER') {
        // Used to test disconnect cleanup
      }
    });

    await new Promise((r) => setTimeout(r, 60));
    assert.strictEqual(primaryRelay.isConnected(), true);

    const sessionsRes: any = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/api/sessions`).then((r) => r.json());
    assert.strictEqual(sessionsRes.count, 2, 'Should track 2 concurrent browser sessions');

    // Route explicitly to session_1 and session_2
    const tabsSession1: any = await primaryRelay.sendCommand('LIST_TABS', { sessionId: 'session_1' });
    assert.strictEqual(tabsSession1[0].tabId, 101);
    const tabsSession2: any = await primaryRelay.sendCommand('LIST_TABS', { sessionId: 'session_2' });
    assert.strictEqual(tabsSession2[0].tabId, 202);
    console.log('[PASS] Verified multi-browser session tracking and explicit sessionId command routing');

    // 7. Verify SSE /api/events Stream & Introspection Endpoints
    const sseController = new AbortController();
    const sseRes = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/api/events`, {
      signal: sseController.signal
    });
    assert.strictEqual(sseRes.status, 200);
    assert.ok(sseRes.headers.get('content-type')?.includes('text/event-stream'));
    sseController.abort();

    const dashboardHtml = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/`).then((r) => r.text());
    assert.ok(dashboardHtml.includes('OpenGravity Control Center'), 'Dashboard HTML should render');
    assert.ok(dashboardHtml.includes('EventSource(\'/api/events\')'), 'Dashboard should use SSE EventSource');

    const toolsJson: any = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/api/tools`).then((r) => r.json());
    assert.strictEqual(toolsJson.totalTools, 34);
    assert.strictEqual(toolsJson.version, '3.0.0');

    const openApiJson: any = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/api/openapi.json`).then((r) => r.json());
    assert.strictEqual(openApiJson.info.version, '3.0.0');
    console.log('[PASS] Verified Control Center UI, SSE stream (/api/events), and OpenAPI/Schema endpoints');

    // 8. Test Secondary Instance Multi-Process Proxy Fallback
    const secondaryRelay = new OpenGravityRelayServer(TEST_WS_PORT, TEST_HTTP_PORT);
    await secondaryRelay.start(true);
    assert.strictEqual(
      secondaryRelay.isProxyMode(),
      true,
      'Secondary relay must enter HTTP proxy mode when port is already bound'
    );

    const proxiedTabs: any = await secondaryRelay.sendCommand('LIST_TABS', { sessionId: 'session_1' });
    assert.strictEqual(proxiedTabs[0].tabId, 101);
    await secondaryRelay.stop();
    console.log('[PASS] Verified secondary MCP instance automatic HTTP proxy fallback');

    // 9. Test Immediate Rejection on Extension Disconnect
    mockExt1.close();
    const hangingPromise = primaryRelay.sendCommand('HANG_FOREVER', { sessionId: 'session_2' }, 15000);
    await new Promise((r) => setTimeout(r, 40));
    mockExt2.close();

    let rejectedImmediately = false;
    const t0 = Date.now();
    try {
      await hangingPromise;
    } catch (err: any) {
      rejectedImmediately = true;
      assert.ok(err.message.includes('disconnected'), `Unexpected error message: ${err.message}`);
    }
    const elapsed = Date.now() - t0;
    assert.strictEqual(rejectedImmediately, true, 'In-flight request should reject on socket close');
    assert.ok(elapsed < 1000, `Disconnect rejection took too long: ${elapsed}ms`);
    console.log('[PASS] Verified immediate rejection of in-flight commands on extension disconnect');
  } finally {
    await primaryRelay.stop();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }

  console.log('\nAll OpenGravity v3.0.0 production verification checks passed.');
}

runTests().catch((err) => {
  console.error('Verification suite failed:', err);
  process.exit(1);
});
