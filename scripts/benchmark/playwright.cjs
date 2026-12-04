const path = require('node:path');
const { performance } = require('node:perf_hooks');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { findBrowserExecutable } = require('../../server/dist/standalone-cdp');
const local = createRequire(require.resolve('../../server/package.json'));
const { Client } = local('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = local('@modelcontextprotocol/sdk/client/stdio.js');

async function compare(url, count) {
  const client = new Client({ name: 'fixture-benchmark', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [
    path.join(__dirname,'node_modules/@playwright/mcp/cli.js'), '--headless','--isolated',
    '--output-dir', require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(), 'og-bench-')), '--executable-path',findBrowserExecutable()
  ] });
  try {
    await client.connect(transport);
    const catalog = JSON.stringify((await client.listTools()).tools);
    const rows = [];
    let controls = '';
    for (const [task,name,label] of [
      ['open form','browser_navigate'], ['inspect controls','browser_snapshot'],
      ['enable digest','browser_click','Weekly digest'], ['submit','browser_click','Save preferences'],
      ['read failure','browser_snapshot']
    ]) {
      let args = {};
      if (name === 'browser_navigate') args = {url};
      if (label) {
        const line = controls.split('\n').find(s => s.includes(label) && s.includes('[ref='));
        const ref = line?.match(/\[ref=([^\]]+)\]/)?.[1];
        assert.ok(ref, 'Missing accessible ref for ' + label);
        args = {target:ref};
      }
      const started = performance.now();
      const request = { name, arguments: args };
      const result = await client.callTool(request);
      const snapshot = result.content.map(item=>item.text || '').join('\n');
      assert.ok(!result.isError, snapshot);
      if (task === 'read failure') assert.match(snapshot,/Could not save preferences/);
      if (task === 'inspect controls') controls = snapshot;
      if (task === 'read failure') assert.match(snapshot,/checkbox[^\n]*\[checked\]/);
      const input = JSON.stringify(request), output = JSON.stringify(result.content);
      rows.push({ task,calls:1,chars:input.length+output.length,tokens:count(input)+count(output),ms:Math.round(performance.now()-started) });
    }
    return {mode:'playwright-mcp',schemaChars:catalog.length,schemaTokens:count(catalog),rows};
  } finally { await client.close(); }
}
module.exports = { compare };
