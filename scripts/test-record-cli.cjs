const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const exec = require('node:util').promisify(require('node:child_process').execFile);
const { createHttpApp } = require('../server/dist/index');
const { OpenGravityRelayServer } = require('../server/dist/relay-server');
const { startFixture } = require('../examples/failed-form/server.cjs');
const { generate } = require('../bin/playwright-export');

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-record-test-'));
  process.env.OPENGRAVITY_HOME = dir;
  const relay = new OpenGravityRelayServer(0, 0);
  const api = http.createServer(createHttpApp(relay));
  const fixture = await startFixture();
  const out = path.join(dir, 'preferences.spec.cjs');
  try {
    await relay.start(false);
    await new Promise((resolve, reject) => { api.once('error', reject); api.listen(0, '127.0.0.1', resolve); });
    const cli = (...args) => exec(process.execPath, [path.resolve(__dirname,'../bin/opengravity.js'), ...args], {
      cwd: dir, env: { ...process.env, PORT: String(api.address().port) }
    });
    await relay.sendCommand('SESSION_VAULT', { operation:'launch_standalone' });
    await relay.sendCommand('NAVIGATE', { url:fixture.url });
    await relay.sendCommand('WAIT_FOR_ELEMENT',{selector:'#digest',timeoutMs:8000});
    await cli('record-test','start');
    const { elements } = await relay.sendCommand('FIND_ELEMENTS',{});
    for (const tag of ['input','button']) {
      const element = elements.find(el=>el.tagName.toLowerCase()===tag);
      assert.ok(element, 'Missing fixture control ' + tag + ' at '+ fixture.url + ' (' + (await relay.sendCommand('GET_PAGE_TEXT',{})).content.slice(0,220) + ')');
      await relay.sendCommand('CLICK_ELEMENT',{elementId:element.elementId,trusted:true});
    }
    await relay.sendCommand('WAIT_FOR_TEXT',{text:'Could not save preferences'});
    fs.writeFileSync(out,'keep');
    await assert.rejects(cli('record-test','export','--expect','Preferences saved','--out',out),/already exists/);
    assert.equal(fs.readFileSync(out,'utf8'),'keep');
    const next = path.join(dir,'export.spec.cjs');
    const result = await cli('record-test','export','--expect','Preferences saved','--out',next);
    assert.equal(JSON.parse(result.stdout).steps,2);
    assert.equal(fs.readFileSync(next,'utf8').trim(),fs.readFileSync(path.join(__dirname,'../examples/failed-form/regression.spec.cjs'),'utf8').replaceAll('\r\n','\n').trim());
    const sample = {testCapture:true,steps:[{action:'fill',locator:{by:'label',name:'Project'},value:'private-canary'}],headers:{cookie:'private-canary'},url:'http://localhost/?private-canary'};
    const source = generate(sample,'Saved');
    assert.match(source,/process.env.OG_INPUT_1/);
    assert.doesNotMatch(source,/private-canary/);
    assert.throws(()=>generate({testCapture:true,steps:[{action:'fill'}]},'Saved'),/stable accessible/);
    assert.throws(()=>generate({testCapture:true,steps:[]},'Saved'),/No test steps/);
    console.log('PASS: CLI browser capture, protected output, retry, portable spec, synthetic input and omitted private fields.');
  } finally {
    await relay.sendCommand('SESSION_VAULT',{operation:'close_standalone'}).catch(()=>{});
    await relay.stop();
    await new Promise(resolve=>api.close(resolve)); await fixture.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
