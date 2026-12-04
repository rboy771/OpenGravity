const path = require('node:path');
const { StandaloneCdpEngine } = require('../server/dist/standalone-cdp.js');
const { startFixture } = require('../examples/failed-form/server.cjs');
const { save } = require('./playwright-export');

async function runDemo(output, headed = false) {
  const fixture = await startFixture();
  const browser = new StandaloneCdpEngine(path.resolve(__dirname, '..'));
  try {
    await browser.launchLocal({ headed });
    await browser.executeAction('NAVIGATE', { url: fixture.url });
    await browser.executeAction('WAIT_FOR_ELEMENT', { selector: '#digest', timeoutMs: 8000 });
    await browser.executeAction('GET_RECORDED_WORKFLOW', { mode: 'test_start' });
    const { elements } = await browser.executeAction('FIND_ELEMENTS', {});
    for (const tag of ['input', 'button']) {
      const target = elements.find(el => el.tagName.toLowerCase() === tag);
      if (!target) throw new Error('Missing demo control: ' + tag);
      await browser.executeAction('CLICK_ELEMENT', { elementId: target.elementId, trusted: true });
    }
    await browser.executeAction('WAIT_FOR_TEXT', { text: 'Could not save preferences' });
    const capture = await browser.executeAction('GET_RECORDED_WORKFLOW', { mode: 'test_stop' });
    if (!capture.failures.some(f => f.status === 422)) throw new Error('Fixture failed without the expected HTTP 422 observation.');
    return save(capture, 'Preferences saved', output);
  } finally {
    try { await browser.close(); } finally { await fixture.close(); }
  }
}
module.exports = { runDemo };
