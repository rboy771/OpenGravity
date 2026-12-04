#!/usr/bin/env node
/**
 * OpenGravity v4.0 Shell CLI (agent-browser syntax compatible + live MV3 relay aware)
 * Drives either the running OpenGravity HTTP daemon (127.0.0.1:9224) or an ephemeral
 * in-process Standalone CDP session when no daemon is running.
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const HTTP_PORT = Number(process.env.PORT) || 9224;
const BASE_URL = `http://127.0.0.1:${HTTP_PORT}`;

function parseFlags(argv) {
  const positional = [];
  const flags = {};
  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (afterDoubleDash) {
      positional.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg.startsWith('-') && arg.length === 2) {
      const short = arg[1];
      if (short === 'i') flags.interactive = true;
      else if (short === 'c') flags.compact = true;
      else if (short === 's' && argv[i + 1]) flags.selector = argv[++i];
      else if (short === 'd' && argv[i + 1]) flags.depth = Number(argv[++i]);
      else flags[short] = true;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

async function getDaemonStatus() {
  try {
    const headers = process.env.OPENGRAVITY_TOKEN ? { Authorization: `Bearer ${process.env.OPENGRAVITY_TOKEN}` } : {};
    const res = await fetch(`${BASE_URL}/api/status`, { headers });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function ensureDaemonStarted() {
  const status = await getDaemonStatus();
  if (status) {
    if (status.version && !String(status.version).startsWith('4.')) {
      throw new Error(
        `Port ${HTTP_PORT} is still running an older OpenGravity v${status.version} process in memory. Refresh 'opengravity' in your MCP Servers panel (or restart the old server) so v4.0.0 loads.`
      );
    }
    return;
  }
  const serverEntry = path.resolve(__dirname, '..', 'server', 'dist', 'index.js');
  const child = spawn(process.execPath, [serverEntry], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, OPENGRAVITY_AUTO_STANDALONE: '1' }
  });
  child.unref();

  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 150));
    if (await getDaemonStatus()) return;
  }
  throw new Error('Failed to start background OpenGravity v4.0 daemon.');
}

async function sendDaemonCommand(action, params = {}) {
  await ensureDaemonStarted();
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.OPENGRAVITY_TOKEN) {
    headers.Authorization = `Bearer ${process.env.OPENGRAVITY_TOKEN}`;
  }
  const res = await fetch(`${BASE_URL}/api/command`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action, params })
  });
  const payload = await res.json();
  if (!res.ok || !payload.success) {
    throw new Error(payload.error || `Command ${action} failed with HTTP ${res.status}`);
  }
  return payload.result;
}

function printOutput(data, asJson) {
  if (asJson) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  if (typeof data === 'string') {
    console.log(data);
    return;
  }
  if (data && typeof data.tree === 'string') {
    if (data.title || data.url) {
      console.log(`Page: ${data.title || ''}\nURL: ${data.url || ''}\n`);
    }
    console.log(data.tree);
    return;
  }
  if (data && typeof data.diffText === 'string') {
    console.log(data.diffText);
    return;
  }
  if (data && typeof data.content === 'string') {
    console.log(data.content);
    return;
  }
  console.log(JSON.stringify(data, null, 2));
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const { positional, flags } = parseFlags(rawArgs);
  const cmd = (positional[0] || 'help').toLowerCase();
  const asJson = Boolean(flags.json);

  if (cmd === 'help' || flags.help || flags.h) {
    console.log(`OpenGravity v4.0 Unified Browser CLI
Usage: opengravity <command> [args] [flags]

Core:
  open <url> [--headed] [--cdp <port>] [--auto-connect]  Open URL (uses live extension or standalone CDP)
  snapshot [-i] [-c] [-s <sel>] [--delta]                Semantic accessibility tree (@eN & og_el_N refs)
  click <@eN|og_el_N> [--trusted] [--button right]       Click element with DOM settle diff
  fill <@eN> <text> / type <@eN> <text>                  Fill or type into input
  press <key> / select <@eN> <val> / check / uncheck     Keyboard & form controls
  find <role|text|label|testid> <val> [click|fill]       Semantic locator without prior snapshot
  read <url> [--llms index|full] [--outline] [--filter]  Zero-browser HTTP Markdown & llms.txt reader

Capture & Diff:
  screenshot [path.png] [--full] [--annotate] [--if-changed]
  pdf <output.pdf>
  diff snapshot|screenshot|url [args]

Network, State & DevTools:
  network route|unroute|requests|har ...
  cookies [get|set|clear] [--curl <file>]
  storage local|session [get|set|clear] [key] [val]
  set device|viewport|geo|offline|media ...
  a11y [url] [--selector <sel>]
  vitals / react tree|inspect|suspense
  profiler start|stop [out.cpuprofile] / trace start|stop [trace.json]

Flows, Vault & MCP:
  flow start|stop|save|run|list ...
  webmcp list|invoke ...
  auth save|login|list|delete ...
  state save|load|list ...
  demo failed-form [--out regression.spec.cjs] [--headed]
  fixture [--fixed] [--port 4173]
  record-test start | export --expect "Saved" --out regression.spec.cjs
  doctor
  skills get core
  mcp [--tools core,network,react]`);
    return;
  }

  if (cmd === 'mcp') {
    const serverEntry = path.resolve(__dirname, '..', 'server', 'dist', 'index.js');
    const mcpArgs = [serverEntry, '--mcp'];
    if (flags.lean) mcpArgs.push('--lean');
    if (flags.tools) mcpArgs.push('--tools', String(flags.tools));
    const child = spawn(process.execPath, mcpArgs, { stdio: 'inherit' });
    child.on('exit', (code) => process.exit(code || 0));
    return;
  }

  if (cmd === 'skills') {
    const { OPENGRAVITY_CORE_SKILL } = require('../server/dist/agent-manual.js');
    console.log(OPENGRAVITY_CORE_SKILL);
    return;
  }

  let res;
  switch (cmd) {
    case 'demo':
      if (positional[1] !== 'failed-form') throw new Error('Use demo failed-form.');
      res = await require('./failed-form').runDemo(flags.out || 'regression.spec.cjs', Boolean(flags.headed));
      break;
    case 'fixture': {
      const fixture = await require('../examples/failed-form/server.cjs').startFixture({ fixed: Boolean(flags.fixed), port: Number(flags.port || 4173) });
      console.log(fixture.url);
      return;
    }
    case 'record-test': {
      if (positional[1] === 'start') {
        res = await sendDaemonCommand('GET_RECORDED_WORKFLOW', { mode: 'test_start' });
      } else if (positional[1] === 'export') {
        if (!flags.expect || typeof flags.out !== 'string') throw new Error('Supply --expect and --out.');
        if (fs.existsSync(flags.out)) throw new Error('Output already exists. Choose a new path.');
        const capture = await sendDaemonCommand('GET_RECORDED_WORKFLOW', { mode: 'test_stop' });
        res = require('./playwright-export').save(capture, flags.expect, flags.out);
      } else throw new Error('Use record-test start or record-test export.');
      break;
    }
    case 'open':
    case 'goto':
    case 'navigate': {
      if (flags.cdp) {
        await sendDaemonCommand('SESSION_VAULT', { operation: 'connect_cdp', cdpEndpoint: flags.cdp });
      } else if (flags['auto-connect']) {
        await sendDaemonCommand('SESSION_VAULT', { operation: 'auto_connect' });
      } else if (flags.headed || flags.headless) {
        await sendDaemonCommand('SESSION_VAULT', {
          operation: 'launch_standalone',
          headed: Boolean(flags.headed),
          profileDir: typeof flags.profile === 'string' ? flags.profile : undefined
        });
      }
      const url = positional[1] || 'about:blank';
      res = await sendDaemonCommand('NAVIGATE', {
        url: url.includes('://') || url === 'about:blank' ? url : `https://${url}`
      });
      break;
    }

    case 'snapshot':
      res = await sendDaemonCommand('GET_DOM_TREE', {
        interactiveOnly: Boolean(flags.interactive),
        compact: Boolean(flags.compact),
        selector: flags.selector,
        maxDepth: flags.depth ? Number(flags.depth) : undefined,
        delta: Boolean(flags.delta),
        forceFull: Boolean(flags.full)
      });
      break;

    case 'read':
      res = await sendDaemonCommand('READ_URL_MARKDOWN', {
        url: positional[1],
        llms: flags.llms,
        outline: Boolean(flags.outline),
        filter: flags.filter
      });
      break;

    case 'click':
    case 'dblclick':
      res = await sendDaemonCommand('CLICK_ELEMENT', {
        elementId: positional[1],
        trusted: Boolean(flags.trusted),
        button: flags.button || 'left',
        doubleClick: cmd === 'dblclick',
        strictOcclusion: Boolean(flags['strict-occlusion'])
      });
      break;

    case 'fill':
    case 'type':
      res = await sendDaemonCommand('TYPE_TEXT', {
        elementId: positional[1],
        text: positional[2] ?? '',
        clearBefore: cmd === 'fill' || Boolean(flags.clear),
        delayMs: flags.delay ? Number(flags.delay) : 0,
        trusted: Boolean(flags.trusted)
      });
      break;

    case 'press':
      res = await sendDaemonCommand('PRESS_KEY', { key: positional[1], elementId: positional[2] });
      break;

    case 'select':
      res = await sendDaemonCommand('SELECT_OPTION', { elementId: positional[1], value: positional[2] });
      break;

    case 'check':
    case 'uncheck':
      res = await sendDaemonCommand('SET_CHECKBOX', { elementId: positional[1], checked: cmd === 'check' });
      break;

    case 'find':
      res = await sendDaemonCommand('FIND_LOCATOR', {
        by: positional[1],
        value: positional[2],
        subAction: positional[3] || 'none',
        fillText: positional[4],
        name: flags.name,
        exact: Boolean(flags.exact)
      });
      break;

    case 'screenshot':
      res = await sendDaemonCommand('SCREENSHOT', {
        savePath: positional[1],
        fullPage: Boolean(flags.full),
        annotate: Boolean(flags.annotate),
        ifChanged: Boolean(flags['if-changed'] || flags.threshold),
        threshold: flags.threshold ? Number(flags.threshold) : undefined
      });
      break;

    case 'pdf':
      res = await sendDaemonCommand('EXPORT_PDF', { outputPath: positional[1] || './output.pdf' });
      break;

    case 'diff': {
      const sub = positional[1] || 'snapshot';
      if (sub === 'url') {
        res = await sendDaemonCommand('DIFF_STATE', {
          mode: 'url',
          url1: positional[2],
          url2: positional[3],
          visual: Boolean(flags.screenshot || flags.visual),
          outputPath: flags.output
        });
      } else {
        res = await sendDaemonCommand('DIFF_STATE', {
          mode: sub,
          baselinePath: flags.baseline,
          outputPath: flags.output,
          threshold: flags.threshold ? Number(flags.threshold) : undefined,
          selector: flags.selector
        });
      }
      break;
    }

    case 'network': {
      const sub = positional[1] || 'requests';
      if (sub === 'route') {
        res = await sendDaemonCommand('NETWORK_ROUTE', {
          operation: flags.abort ? 'abort' : 'mock',
          pattern: positional[2] || '*',
          body: flags.body || '{}',
          resourceTypes: flags['resource-type'] ? String(flags['resource-type']).split(',') : undefined
        });
      } else if (sub === 'unroute') {
        res = await sendDaemonCommand('NETWORK_ROUTE', { operation: 'unroute', pattern: positional[2] });
      } else if (sub === 'har') {
        res = await sendDaemonCommand('NETWORK_INSPECT', {
          operation: positional[2] === 'stop' ? 'har_stop' : 'har_start',
          outputPath: positional[3]
        });
      } else {
        res = await sendDaemonCommand('NETWORK_INSPECT', { operation: 'list', filter: flags.filter });
      }
      break;
    }

    case 'cookies': {
      const op = positional[1] || (flags.curl ? 'set' : 'get');
      res = await sendDaemonCommand('COOKIES_STORAGE', {
        target: 'cookies',
        operation: op,
        name: positional[2],
        value: positional[3],
        domain: flags.domain,
        curlFile: flags.curl
      });
      break;
    }

    case 'storage': {
      const target = positional[1] || 'local';
      const op = positional[2] === 'set' || positional[2] === 'clear' ? positional[2] : 'get';
      res = await sendDaemonCommand('COOKIES_STORAGE', {
        target,
        operation: op,
        key: op === 'get' ? positional[2] : positional[3],
        value: positional[4]
      });
      break;
    }

    case 'set': {
      const kind = positional[1];
      if (kind === 'device') res = await sendDaemonCommand('EMULATE_ENVIRONMENT', { device: positional[2] });
      else if (kind === 'viewport')
        res = await sendDaemonCommand('EMULATE_ENVIRONMENT', {
          width: Number(positional[2]),
          height: Number(positional[3]),
          deviceScaleFactor: positional[4] ? Number(positional[4]) : 1
        });
      else if (kind === 'geo')
        res = await sendDaemonCommand('EMULATE_ENVIRONMENT', {
          latitude: Number(positional[2]),
          longitude: Number(positional[3])
        });
      else if (kind === 'offline')
        res = await sendDaemonCommand('EMULATE_ENVIRONMENT', { offline: positional[2] === 'on' || positional[2] === 'true' });
      else if (kind === 'media')
        res = await sendDaemonCommand('EMULATE_ENVIRONMENT', {
          colorScheme: positional[2],
          reducedMotion: positional[3] === 'reduced-motion'
        });
      else throw new Error(`Unknown set target '${kind}'`);
      break;
    }

    case 'a11y':
      res = await sendDaemonCommand('AUDIT_ACCESSIBILITY', {
        url: positional[1],
        selector: flags.selector,
        tags: flags.tags ? String(flags.tags).split(',') : undefined
      });
      break;

    case 'vitals':
      res = await sendDaemonCommand('INSPECT_REACT_VITALS', { mode: 'vitals' });
      break;

    case 'react': {
      const sub = positional[1] || 'tree';
      const map = { tree: 'react_tree', inspect: 'react_inspect', suspense: 'react_suspense' };
      res = await sendDaemonCommand('INSPECT_REACT_VITALS', {
        mode: map[sub] || 'react_tree',
        componentQuery: positional[2]
      });
      break;
    }

    case 'profiler':
    case 'trace': {
      const sub = positional[1] || 'start';
      const prefix = cmd === 'trace' ? 'trace' : 'cpu';
      res = await sendDaemonCommand('PERFORMANCE_PROFILER', {
        operation: `${prefix}_${sub}`,
        outputPath: positional[2]
      });
      break;
    }

    case 'flow':
      res = await sendDaemonCommand('FLOW_MANAGER', {
        operation: positional[1] || 'list',
        name: positional[2],
        where: flags.where,
        limit: flags.limit ? Number(flags.limit) : undefined,
        allowWrite: flags['allow-write']
      });
      break;

    case 'webmcp':
      res = await sendDaemonCommand('WEBMCP_TOOLS', {
        operation: positional[1] || 'list',
        toolName: positional[2],
        toolArgs: positional[3] ? JSON.parse(positional[3]) : undefined
      });
      break;

    case 'auth':
      res = await sendDaemonCommand('SESSION_VAULT', {
        operation: `auth_${positional[1] || 'list'}`,
        name: positional[2],
        url: flags.url,
        username: flags.username,
        password: flags.password,
        noNavigate: Boolean(flags['no-navigate'])
      });
      break;

    case 'state':
      res = await sendDaemonCommand('SESSION_VAULT', {
        operation: `state_${positional[1] || 'list'}`,
        name: positional[2]
      });
      break;

    case 'confirm':
    case 'deny':
      res = await sendDaemonCommand('SESSION_VAULT', { operation: cmd, token: positional[1] });
      break;

    case 'doctor':
      res = await sendDaemonCommand('SESSION_VAULT', { operation: 'doctor' });
      break;

    case 'close':
      res = await sendDaemonCommand('SESSION_VAULT', { operation: 'close_standalone' });
      break;

    default:
      throw new Error(`Unknown command '${cmd}'. Run 'opengravity --help' for usage.`);
  }

  printOutput(res, asJson);
}

main().catch((err) => {
  console.error(`Error: ${err.message || String(err)}`);
  process.exitCode = 1;
});
