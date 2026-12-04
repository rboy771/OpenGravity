'use strict';
const fs = require('node:fs');

function generate(recording, expected) {
  if (!expected || typeof expected !== 'string') throw new Error('Supply the expected status text with --expect.');
  if (!recording?.testCapture || !recording.steps?.length) throw new Error('No test steps. Start a test recording and interact with the form first.');
  const lines = [
    "const { test, expect } = require('@playwright/test');", '',
    "test('form submission', async ({ page }) => {",
    "  const url = process.env.OG_TEST_URL;",
    "  if (!url) throw new Error('Set OG_TEST_URL to the form under test');",
    '  await page.goto(url);'
  ];
  let input = 0;
  for (const { action, locator, checked } of recording.steps) {
    if (!locator || typeof locator.name !== 'string' || !locator.name.trim()) throw new Error('An interaction has no stable accessible label or test ID. Label the control and record again.');
    const name = JSON.stringify(locator.name);
    let ref;
    if (locator.by === 'testid') ref = 'page.getByTestId(' + name + ')';
    else if (locator.by === 'label') ref = 'page.getByLabel(' + name + ', { exact: true })';
    else if (locator.by === 'button') ref = "page.getByRole('button', { name: " + name + ', exact: true })';
    else throw new Error('Unsupported locator in recording.');
    if (action === 'click') lines.push('  await ' + ref + '.click();');
    else if (action === 'check' && typeof checked === 'boolean') lines.push('  await ' + ref + '.setChecked(' + checked + ');');
    else if (action === 'fill') {
      const variable = 'OG_INPUT_' + ++input;
      lines.push('  if (!process.env.' + variable + ") throw new Error('Set " + variable + " to synthetic test data');", '  await ' + ref + '.fill(process.env.' + variable + ');');
    } else throw new Error('Unsupported form interaction. Capture a button, checkbox, or labeled text field.');
  }
  lines.push("  await expect(page.getByRole('status')).toHaveText(" + JSON.stringify(expected) + ');', '});', '');
  return lines.join('\n');
}

function save(recording, expected, output) {
  fs.writeFileSync(output, generate(recording, expected), { flag: 'wx', mode: 0o600 });
  return { output, steps: recording.steps.length, failures: recording.failures || [] };
}
module.exports = { generate, save };
