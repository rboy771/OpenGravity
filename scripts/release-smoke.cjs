// Install the packed release and run its exported spec in a separate Playwright project.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'opengravity-release-'));
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run npm run test:release.');
const node = process.execPath;
function run(args, cwd, env = {}) {
  const result = spawnSync(node, args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 180000 });
  if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr + result.stdout);
  return result.stdout;
}
async function verify() {
  const client = path.join(scratch, 'cli'), consumer = path.join(scratch, 'tests');
  for (const dir of [client, consumer]) fs.mkdirSync(dir);
  const pkg = require('../package.json');
  const archive = path.join(scratch, pkg.name + '-' + pkg.version + '.tgz');
  run([npm, 'pack', '--pack-destination', scratch], root);
  run([npm, 'install', '--no-audit', '--no-fund', archive], client);
  run([npm, 'install', '--no-audit', '--no-fund', '@playwright/test@1.65.2'], consumer);
  const installed = path.join(client, 'node_modules', 'opengravity');
  const entry = path.join(installed, 'bin', 'opengravity.js');
  const { findBrowserExecutable } = require(path.join(installed, 'server/dist/standalone-cdp'));
  const executablePath = findBrowserExecutable();
  if (!executablePath) throw new Error('Chrome or Edge required. Set OPENGRAVITY_CHROME_PATH.');
  const spec = path.join(consumer, 'regression.spec.cjs');
  const exported = JSON.parse(run([entry, 'demo', 'failed-form', '--out', spec], client));
  assert.deepEqual(exported.failures, [{ method: 'POST', status: 422 }]);
  assert.equal(exported.steps, 2);
  assert.match(fs.readFileSync(spec, 'utf8'), /Save preferences/);
  fs.writeFileSync(path.join(consumer, 'playwright.config.cjs'), 'module.exports = ' + JSON.stringify({
    retries: 0, timeout: 15000, expect: { timeout: 1800 }, use: { launchOptions: { executablePath } }
  }));
  const { startFixture } = require(path.join(installed, 'examples/failed-form/server.cjs'));
  for (const fixed of [false, true]) {
    const fixture = await startFixture({ fixed });
    try {
      const report = await new Promise((resolve, reject) => {
        const processTest = spawn(node, [path.join(consumer, 'node_modules/@playwright/test/cli.js'), 'test', '--reporter=json'], {
          cwd: consumer, env: { ...process.env, OG_TEST_URL: fixture.url }, stdio: ['ignore','pipe','inherit']
        });
        let out = '';
        processTest.stdout.on('data', chunk => { out += chunk; });
        processTest.once('error', reject);
        processTest.once('close', code => {
          try { assert.equal(code, fixed ? 0 : 1); resolve(JSON.parse(out)); } catch (e) { reject(new Error(e.message + '\n' + out)); }
        });
      });
      assert.equal(report.stats[fixed ? 'expected' : 'unexpected'], 1);
      if (!fixed) assert.match(JSON.stringify(report.suites), /Could not save preferences/);
      console.log(fixed ? 'FIXED: same spec passed.' : 'BROKEN: spec failed on the expected status assertion.');
    } finally { await fixture.close(); }
  }
  console.log('Clean install verified. Artifact and independent test project:', scratch);
}
verify().catch(err => { console.error(err); process.exitCode = 1; });
