// Deterministic browser-task benchmark. Counts protocol text, excluding model reasoning and transport framing.
const { encode } = require('./benchmark/node_modules/gpt-tokenizer/cjs/encoding/o200k_base.js');
const count = text => encode(text).length;
const { compare } = require('./benchmark/playwright.cjs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { startFixture } = require('../examples/failed-form/server.cjs');
const { StandaloneCdpEngine } = require('../server/dist/standalone-cdp');
const { setupMcpServer } = require('../server/dist/mcp-server');
const { createRequire } = require('node:module');
const fromServer = createRequire(require.resolve('../server/package.json'));
const { Client } = fromServer('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = fromServer('@modelcontextprotocol/sdk/inMemory.js');
async function measure(mode, url) {
  const lean = mode === 'lean';
  process.env.OPENGRAVITY_MCP_LEAN = lean ? '1' : '0';
  const browser = new StandaloneCdpEngine(path.resolve(__dirname, '..'));
  const { server } = setupMcpServer({ sendCommand: (action, args) => browser.executeAction(action, args) }, 'all');
  const client = new Client({ name: 'fixture-benchmark', version: '1' });
  const [left,right] = InMemoryTransport.createLinkedPair();
  const rows = [];
  try {
    await server.connect(left); await client.connect(right);
    const catalog = await client.listTools();
    const schemaChars = JSON.stringify(catalog.tools).length;
    await browser.launchLocal();
    for (const [task, name, args, check] of [
      ['open form','browser_navigate',{url},t => t.includes('127.0.0.1')],
      ['inspect controls','browser_get_dom_tree',{interactiveOnly:true},t => t.includes('Save preferences')],
      ['enable digest','browser_find_locator',{by:'label',value:'Weekly digest',subAction:'check'},t => !t.includes('"success":false')],
      ['submit','browser_find_locator',{by:'role',value:'button',name:'Save preferences',subAction:'click'},t => !t.includes('"success":false')],
      ['read failure','browser_get_page_text',{},t => t.includes('Could not save preferences')]
    ]) {
      const started = performance.now();
      let chars = 0, calls = 0, tokens = 0;
      async function invoke(tool, input) {
        const request = { name:tool, arguments:input };
        const response = await client.callTool(request);
        chars += JSON.stringify(request).length + JSON.stringify(response.content).length;
        tokens += count(JSON.stringify(request)) + count(JSON.stringify(response.content));
        calls++;
        assert.ok(!response.isError, JSON.stringify(response.content));
        return response.content[0].text;
      }
      if (lean) await invoke('browser_tools',{name});
      const result = await invoke(lean ? 'browser_call' : name, lean ? {name,arguments:args} : args);
      assert.ok(check(result), task + ': ' + result);
      if(task === 'enable digest') assert.equal((await browser.executeAction('EXECUTE_SCRIPT',{script:"return document.querySelector('#digest').checked"})),true);
      rows.push({task,calls,chars,tokens,ms:Math.round(performance.now()-started)});
    }
    return {mode,schemaChars,schemaTokens:count(JSON.stringify(catalog.tools)),rows};
  } finally { await client.close(); await server.close(); await browser.close(); }
}
(async () => {
  const fixture = await startFixture();
  try { for (const mode of ['full','lean']) console.log(JSON.stringify(await measure(mode, fixture.url))); console.log(JSON.stringify(await compare(fixture.url,count))); }
  finally { await fixture.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
