/**
 * OpenGravity v4.0 Standalone & Attachable Chrome DevTools Protocol (CDP) Engine
 * Drives headless or headed Chrome / Edge / Brave / Remote Cloud CDP endpoints directly
 * without requiring the Chrome Extension, injecting OpenGravity's content runtime seamlessly.
 */

import { spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { WebSocket } from 'ws';

interface CdpPending {
  resolve: (val: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

class RawCdpClient {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<number, CdpPending>();
  private listeners = new Map<string, Set<(params: any, sessionId?: string) => void>>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (typeof msg.id === 'number') {
          const p = this.pending.get(msg.id);
          if (p) {
            clearTimeout(p.timer);
            this.pending.delete(msg.id);
            if (msg.error) {
              p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            } else {
              p.resolve(msg.result);
            }
          }
        } else if (msg.method) {
          const set = this.listeners.get(msg.method);
          if (set) {
            for (const fn of set) {
              try {
                fn(msg.params || {}, msg.sessionId);
              } catch (_) {}
            }
          }
        }
      } catch (_) {}
    });

    ws.on('close', () => {
      for (const [, p] of this.pending.entries()) {
        clearTimeout(p.timer);
        p.reject(new Error('CDP WebSocket closed while command was in flight.'));
      }
      this.pending.clear();
    });
  }

  public static async connect(wsUrl: string, headers?: Record<string, string>, timeoutMs = 8000): Promise<RawCdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers });
      const timer = setTimeout(() => {
        try {
          ws.terminate();
        } catch (_) {}
        reject(new Error(`Timed out connecting to CDP WebSocket ${wsUrl}`));
      }, timeoutMs);

      ws.once('open', () => {
        clearTimeout(timer);
        resolve(new RawCdpClient(ws));
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  public isOpen(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  public send(method: string, params: Record<string, any> = {}, sessionId?: string, timeoutMs = 18000): Promise<any> {
    if (!this.isOpen()) {
      return Promise.reject(new Error('CDP WebSocket is not connected.'));
    }
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP method '${method}' timed out after ${Math.round(timeoutMs / 1000)}s.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const payload: Record<string, any> = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }

  public on(eventMethod: string, handler: (params: any, sessionId?: string) => void): () => void {
    if (!this.listeners.has(eventMethod)) {
      this.listeners.set(eventMethod, new Set());
    }
    this.listeners.get(eventMethod)!.add(handler);
    return () => this.listeners.get(eventMethod)?.delete(handler);
  }

  public close(): void {
    try {
      this.ws.close();
    } catch (_) {}
  }
}

export interface StandaloneLaunchOptions {
  headed?: boolean;
  executablePath?: string;
  profileDir?: string;
  proxy?: string;
  ignoreHttpsErrors?: boolean;
  extraArgs?: string[];
  cdpEndpoint?: string | number;
  cdpHeaders?: Record<string, string>;
  autoConnect?: boolean;
}

const DEVICE_PRESETS: Record<string, { width: number; height: number; deviceScaleFactor: number; mobile: boolean; userAgent: string }> = {
  'iPhone 15 Pro': {
    width: 393,
    height: 852,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
  },
  'iPhone 14': {
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1'
  },
  'Pixel 8': {
    width: 412,
    height: 915,
    deviceScaleFactor: 2.625,
    mobile: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
  },
  'iPad Pro': {
    width: 1024,
    height: 1366,
    deviceScaleFactor: 2,
    mobile: true,
    userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
  },
  'Desktop 1080p': {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
    userAgent: ''
  }
};

export function findBrowserExecutable(explicitPath?: string): string | null {
  const candidates = [
    explicitPath,
    process.env.OPENGRAVITY_CHROME_PATH,
    process.env.AGENT_BROWSER_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export class StandaloneCdpEngine {
  private client: RawCdpClient | null = null;
  private childProc: ChildProcess | null = null;
  private tempProfileDir: string | null = null;
  private wsEndpoint: string | null = null;
  private ownedProcess = false;
  private targetSessions = new Map<string, string>(); // targetId -> cdpSessionId
  private tabNumericIds = new Map<number, string>(); // numeric tabId -> targetId
  private reverseTabIds = new Map<string, number>(); // targetId -> numeric tabId
  private tabLabels = new Map<string, number>(); // label -> numeric tabId
  private pinnedTabId: number | null = null;
  private activeTabNum: number | null = null;
  private nextTabNum = 1000;
  private routeRules: { pattern: string; operation: 'abort' | 'mock'; status?: number; body?: string; headers?: Record<string, string>; resourceTypes?: string[] }[] = [];
  private trackedRequests: any[] = [];
  private harRecording = false;
  private lastDialog: { open: boolean; type?: string; message?: string; defaultPrompt?: string } = { open: false };
  private autoAcceptDialogs = true;
  private tracingEvents: any[] = [];
  private tracingActive = false;
  private repoRoot: string;

  constructor(repoRoot: string) {
    this.repoRoot = repoRoot;
    process.once('exit', () => {
      this.killOwnedProcessSync();
    });
  }

  public isActive(): boolean {
    return Boolean(this.client && this.client.isOpen());
  }

  public getInfo() {
    return {
      active: this.isActive(),
      ownedProcess: this.ownedProcess,
      wsEndpoint: this.wsEndpoint,
      activeTabId: this.activeTabNum,
      pinnedTabId: this.pinnedTabId,
      labels: Object.fromEntries(this.tabLabels.entries())
    };
  }

  public async ensureStarted(opts: StandaloneLaunchOptions = {}): Promise<void> {
    if (this.isActive() && !opts.cdpEndpoint && !opts.autoConnect) return;
    if (opts.cdpEndpoint) {
      await this.connectEndpoint(opts.cdpEndpoint, opts.cdpHeaders);
      return;
    }
    if (opts.autoConnect) {
      await this.autoConnect(opts.cdpHeaders);
      return;
    }
    await this.launchLocal(opts);
  }

  public async connectEndpoint(endpoint: string | number, headers?: Record<string, string>): Promise<void> {
    await this.close();
    let wsUrl = '';
    if (typeof endpoint === 'number' || /^\d+$/.test(String(endpoint))) {
      const port = Number(endpoint);
      const ver: any = await fetch(`http://127.0.0.1:${port}/json/version`, { headers }).then((r) => r.json());
      wsUrl = ver.webSocketDebuggerUrl;
    } else if (String(endpoint).startsWith('ws://') || String(endpoint).startsWith('wss://')) {
      wsUrl = String(endpoint);
    } else {
      const verUrl = new URL('/json/version', String(endpoint)).href;
      const ver: any = await fetch(verUrl, { headers }).then((r) => r.json());
      wsUrl = ver.webSocketDebuggerUrl;
    }

    this.client = await RawCdpClient.connect(wsUrl, headers);
    this.wsEndpoint = wsUrl;
    this.ownedProcess = false;
    this.wireGlobalEvents();
    await this.syncTargets();
  }

  public async autoConnect(headers?: Record<string, string>): Promise<void> {
    const userDataDirs = [
      path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\User Data'),
      path.join(process.env.LOCALAPPDATA || '', 'Microsoft\\Edge\\User Data'),
      path.join(os.homedir(), 'Library/Application Support/Google/Chrome'),
      path.join(os.homedir(), '.config/google-chrome')
    ];

    for (const dir of userDataDirs) {
      const activePortFile = path.join(dir, 'DevToolsActivePort');
      if (fs.existsSync(activePortFile)) {
        const lines = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
        const port = Number(lines[0]);
        const wsPath = lines[1] || '/devtools/browser';
        if (port > 0) {
          try {
            await this.connectEndpoint(`ws://127.0.0.1:${port}${wsPath}`, headers);
            return;
          } catch (_) {}
        }
      }
    }

    for (const port of [9222, 9229]) {
      try {
        await this.connectEndpoint(port, headers);
        return;
      } catch (_) {}
    }

    throw new Error(
      'Auto-connect could not find a running Chrome debugging port. Enable chrome://inspect/#remote-debugging or launch Chrome with --remote-debugging-port=9222.'
    );
  }

  public async launchLocal(opts: StandaloneLaunchOptions = {}): Promise<void> {
    await this.close();
    const exe = findBrowserExecutable(opts.executablePath);
    if (!exe) {
      throw new Error('No local Chrome or Edge executable found. Set OPENGRAVITY_CHROME_PATH.');
    }

    const userDataDir = opts.profileDir
      ? path.resolve(opts.profileDir)
      : fs.mkdtempSync(path.join(os.tmpdir(), 'opengravity-cdp-'));
    if (!opts.profileDir) {
      this.tempProfileDir = userDataDir;
    }

    const args = [
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--enable-automation',
      '--disable-search-engine-choice-screen',
      ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--window-size=1440,900'
    ];
    if (!opts.headed) {
      args.push('--headless=new', '--hide-scrollbars');
    }
    if (opts.proxy) {
      args.push(`--proxy-server=${opts.proxy}`);
    }
    if (opts.ignoreHttpsErrors) {
      args.push('--ignore-certificate-errors');
    }
    if (opts.extraArgs?.length) {
      args.push(...opts.extraArgs);
    }
    args.push('about:blank');

    const child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.childProc = child;
    this.ownedProcess = true;

    const wsUrl = await new Promise<string>((resolve, reject) => {
      let stderrBuf = '';
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for Chrome CDP endpoint. Stderr: ${stderrBuf.slice(0, 300)}`));
      }, 12000);

      const onData = (chunk: Buffer) => {
        stderrBuf += chunk.toString();
        const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s\r\n]+)/);
        if (match?.[1]) {
          clearTimeout(timer);
          child.stderr?.off('data', onData);
          resolve(match[1]);
        }
      };

      child.stderr?.on('data', onData);
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited early with code ${code}. Stderr: ${stderrBuf.slice(0, 300)}`));
      });
    });

    this.client = await RawCdpClient.connect(wsUrl);
    this.wsEndpoint = wsUrl;
    this.wireGlobalEvents();
    await this.syncTargets();
  }

  private wireGlobalEvents() {
    if (!this.client) return;

    this.client.on('Network.requestWillBeSent', (params) => {
      this.trackedRequests.push({
        requestId: params.requestId,
        url: params.request?.url,
        method: params.request?.method,
        requestHeaders: params.request?.headers,
        postData: params.request?.postData,
        resourceType: params.type,
        startedAt: Date.now(),
        status: null,
        mimeType: null
      });
      if (this.trackedRequests.length > 300) {
        this.trackedRequests.shift();
      }
    });

    this.client.on('Network.responseReceived', (params) => {
      const rec = this.trackedRequests.find((r) => r.requestId === params.requestId);
      if (rec) {
        rec.status = params.response?.status;
        rec.statusText = params.response?.statusText;
        rec.mimeType = params.response?.mimeType;
        rec.responseHeaders = params.response?.headers;
        rec.completedAt = Date.now();
      }
    });

    this.client.on('Fetch.requestPaused', async (params, sessionId) => {
      if (!this.client || !sessionId) return;
      const reqUrl: string = params.request?.url || '';
      const resType: string = (params.resourceType || '').toLowerCase();

      const matched = this.routeRules.find((rule) => {
        if (rule.resourceTypes?.length && !rule.resourceTypes.map((r) => r.toLowerCase()).includes(resType)) {
          return false;
        }
        if (rule.pattern === '*') return true;
        const regexStr = '^' + rule.pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$';
        return new RegExp(regexStr, 'i').test(reqUrl) || reqUrl.includes(rule.pattern);
      });

      try {
        if (matched?.operation === 'abort') {
          await this.client.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'BlockedByClient' }, sessionId);
        } else if (matched?.operation === 'mock') {
          const bodyBuf = Buffer.from(matched.body ?? '{}', 'utf8');
          const responseHeaders = Object.entries({
            'content-type': 'application/json',
            'access-control-allow-origin': '*',
            ...(matched.headers || {})
          }).map(([name, value]) => ({ name, value }));
          await this.client.send(
            'Fetch.fulfillRequest',
            {
              requestId: params.requestId,
              responseCode: matched.status || 200,
              responseHeaders,
              body: bodyBuf.toString('base64')
            },
            sessionId
          );
        } else {
          await this.client.send('Fetch.continueRequest', { requestId: params.requestId }, sessionId);
        }
      } catch (_) {}
    });

    this.client.on('Page.javascriptDialogOpening', async (params, sessionId) => {
      this.lastDialog = {
        open: true,
        type: params.type,
        message: params.message,
        defaultPrompt: params.defaultPrompt
      };
      if (this.autoAcceptDialogs && (params.type === 'alert' || params.type === 'beforeunload') && this.client && sessionId) {
        await this.client.send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {});
        this.lastDialog = { open: false };
      }
    });

    this.client.on('Tracing.dataCollected', (params) => {
      if (Array.isArray(params.value)) {
        this.tracingEvents.push(...params.value);
      }
    });
  }

  private registerTarget(targetId: string): number {
    if (this.reverseTabIds.has(targetId)) {
      return this.reverseTabIds.get(targetId)!;
    }
    const id = ++this.nextTabNum;
    this.tabNumericIds.set(id, targetId);
    this.reverseTabIds.set(targetId, id);
    return id;
  }

  private async syncTargets() {
    if (!this.client) return [];
    const { targetInfos } = await this.client.send('Target.getTargets');
    const pages = (targetInfos || []).filter((t: any) => t.type === 'page');
    for (const p of pages) {
      const numId = this.registerTarget(p.targetId);
      if (!this.activeTabNum) {
        this.activeTabNum = numId;
      }
    }
    return pages;
  }

  private resolveTabRef(tabRef?: number | string): number {
    if (typeof tabRef === 'string') {
      if (this.tabLabels.has(tabRef)) return this.tabLabels.get(tabRef)!;
      const num = Number(tabRef.replace(/^t/i, ''));
      if (Number.isFinite(num) && this.tabNumericIds.has(num)) return num;
    }
    if (typeof tabRef === 'number' && this.tabNumericIds.has(tabRef)) {
      return tabRef;
    }
    if (this.pinnedTabId !== null) {
      if (!this.tabNumericIds.has(this.pinnedTabId)) {
        throw new Error(`tab_gone: Pinned tab ${this.pinnedTabId} was closed.`);
      }
      return this.pinnedTabId;
    }
    if (this.activeTabNum && this.tabNumericIds.has(this.activeTabNum)) {
      return this.activeTabNum;
    }
    throw new Error('No active page tab found in standalone CDP browser.');
  }

  private async getPageSession(tabId?: number | string): Promise<{ tabId: number; targetId: string; sessionId: string }> {
    if (!this.client) throw new Error('Standalone CDP browser is not running.');
    await this.syncTargets();
    const resolvedTabId = this.resolveTabRef(tabId);
    const targetId = this.tabNumericIds.get(resolvedTabId);
    if (!targetId) throw new Error(`Tab ${resolvedTabId} does not exist.`);

    let sessionId = this.targetSessions.get(targetId);
    if (!sessionId) {
      const attached = await this.client.send('Target.attachToTarget', { targetId, flatten: true });
      sessionId = attached.sessionId as string;
      this.targetSessions.set(targetId, sessionId);
      await this.client.send('Page.enable', {}, sessionId);
      await this.client.send('Runtime.enable', {}, sessionId);
      await this.client.send('Network.enable', {}, sessionId);
      await this.client.send('DOM.enable', {}, sessionId);
      if (this.routeRules.length > 0) {
        await this.client.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId).catch(() => {});
      }
    }

    return { tabId: resolvedTabId, targetId, sessionId };
  }

  private getContentScriptSource(): string {
    const p = path.join(this.repoRoot, 'extension', 'content', 'content.js');
    return fs.readFileSync(p, 'utf8');
  }

  private async injectContentRuntime(sessionId: string): Promise<void> {
    if (!this.client) return;
    const check = await this.client.send(
      'Runtime.evaluate',
      { expression: 'typeof window.__OPENGRAVITY_DISPATCH__ === "function"', returnByValue: true },
      sessionId
    );
    if (check?.result?.value === true) return;

    const src = this.getContentScriptSource();
    await this.client.send('Runtime.evaluate', { expression: src, returnByValue: false }, sessionId);
  }

  private async dispatchInPage(sessionId: string, action: string, params: Record<string, any> = {}): Promise<any> {
    if (!this.client) throw new Error('CDP client unavailable.');
    await this.injectContentRuntime(sessionId);
    const expr = `window.__OPENGRAVITY_DISPATCH__(${JSON.stringify(action)}, ${JSON.stringify(params)})`;
    const evalRes = await this.client.send(
      'Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true },
      sessionId
    );
    if (evalRes?.exceptionDetails) {
      const desc = evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text || 'In-page action failed';
      throw new Error(desc);
    }
    return evalRes?.result?.value;
  }

  public async executeAction(action: string, params: Record<string, any> = {}, extras: { axeSource?: string } = {}): Promise<any> {
    await this.ensureStarted();
    if (!this.client) throw new Error('Standalone CDP browser unavailable.');

    switch (action) {
      case 'LIST_TABS': {
        const pages = await this.syncTargets();
        const labelByTab = new Map<number, string>();
        for (const [lbl, tid] of this.tabLabels.entries()) labelByTab.set(tid, lbl);
        return pages.map((p: any) => {
          const tid = this.registerTarget(p.targetId);
          return {
            tabId: tid,
            targetId: p.targetId,
            label: labelByTab.get(tid),
            title: p.title,
            url: p.url,
            active: tid === this.activeTabNum,
            pinned: tid === this.pinnedTabId
          };
        });
      }

      case 'GET_ACTIVE_TAB': {
        const { tabId, sessionId } = await this.getPageSession();
        const summary = await this.dispatchInPage(sessionId, 'INSPECT_DOM', {}).catch(() => null);
        return {
          tabId,
          title: summary?.title || '',
          url: summary?.url || '',
          domSummary: summary
        };
      }

      case 'OPEN_TAB': {
        const url = params.url || 'about:blank';
        const { targetId } = await this.client.send('Target.createTarget', { url });
        const tabId = this.registerTarget(targetId);
        if (params.active !== false) this.activeTabNum = tabId;
        if (params.label) this.tabLabels.set(String(params.label), tabId);
        const { sessionId } = await this.getPageSession(tabId);
        await this.waitForLoad(sessionId, 5000);
        const info = await this.client.send('Runtime.evaluate', { expression: '({title: document.title, url: location.href})', returnByValue: true }, sessionId);
        return {
          success: true,
          tabId,
          label: params.label,
          title: info?.result?.value?.title || '',
          url: info?.result?.value?.url || url
        };
      }

      case 'SWITCH_TAB': {
        const { tabId, targetId } = await this.getPageSession(params.tabId ?? params.label);
        await this.client.send('Target.activateTarget', { targetId }).catch(() => {});
        this.activeTabNum = tabId;
        return { success: true, tabId, targetId };
      }

      case 'CLOSE_TAB': {
        const resolved = this.resolveTabRef(params.tabId ?? params.label);
        const targetId = this.tabNumericIds.get(resolved)!;
        await this.client.send('Target.closeTarget', { targetId });
        this.tabNumericIds.delete(resolved);
        this.reverseTabIds.delete(targetId);
        this.targetSessions.delete(targetId);
        if (this.activeTabNum === resolved) {
          const next = Array.from(this.tabNumericIds.keys())[0] || null;
          this.activeTabNum = next;
        }
        return { success: true, closedTabId: resolved };
      }

      case 'TAB_CONTROL': {
        const op = String(params.operation || 'list').toLowerCase();
        if (op === 'label' && params.label) {
          const tid = this.resolveTabRef(params.tabId);
          this.tabLabels.set(String(params.label), tid);
          return { success: true, tabId: tid, label: params.label };
        }
        if (op === 'pin') {
          const tid = this.resolveTabRef(params.tabId);
          this.pinnedTabId = tid;
          return { success: true, pinnedTabId: tid };
        }
        if (op === 'unpin') {
          this.pinnedTabId = null;
          return { success: true, pinnedTabId: null };
        }
        if (op === 'keep') {
          const { tabId, sessionId } = await this.getPageSession(params.tabId ?? params.label);
          const mode = String(params.keepMode || 'live');
          if (mode === 'live') {
            await this.client.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {});
            await this.client.send('Page.setWebLifecycleState', { state: 'active' }, sessionId).catch(() => {});
          } else if (mode === 'frozen') {
            await this.client.send('Emulation.setFocusEmulationEnabled', { enabled: false }, sessionId).catch(() => {});
            await this.client.send('Page.setWebLifecycleState', { state: 'frozen' }, sessionId).catch(() => {});
          } else {
            await this.client.send('Emulation.setFocusEmulationEnabled', { enabled: false }, sessionId).catch(() => {});
            await this.client.send('Page.setWebLifecycleState', { state: 'active' }, sessionId).catch(() => {});
          }
          return { success: true, tabId, keepMode: mode };
        }
        return this.executeAction('LIST_TABS', {});
      }

      case 'NAVIGATE': {
        const { tabId, sessionId } = await this.getPageSession(params.tabId);
        const navigation = await this.client.send('Page.navigate', { url: params.url }, sessionId);
        if (navigation.errorText) throw new Error('Navigation failed: ' + navigation.errorText);
        await this.waitForLoad(sessionId, 10000, navigation.loaderId);
        const info = await this.client.send('Runtime.evaluate', { expression: '({title: document.title, url: location.href})', returnByValue: true }, sessionId);
        return {
          tabId,
          title: info?.result?.value?.title || '',
          url: info?.result?.value?.url || params.url
        };
      }

      case 'RELOAD_PAGE': {
        const { tabId, sessionId } = await this.getPageSession(params.tabId);
        await this.client.send('Page.reload', { ignoreCache: Boolean(params.bypassCache) }, sessionId);
        await this.waitForLoad(sessionId, 5000);
        return { success: true, reloadedTabId: tabId };
      }

      case 'HISTORY_BACK':
      case 'HISTORY_FORWARD': {
        const delta = action === 'HISTORY_BACK' ? -1 : 1;
        const { tabId, sessionId } = await this.getPageSession(params.tabId);
        await this.client.send('Runtime.evaluate', { expression: `history.go(${delta})` }, sessionId);
        return { success: true, tabId, historyDelta: delta };
      }

      case 'SCREENSHOT': {
        const { tabId, sessionId } = await this.getPageSession(params.tabId);
        let annotatedElements = null;
        if (params.annotate) {
          const ann = await this.dispatchInPage(sessionId, 'ANNOTATE_ELEMENTS', {});
          annotatedElements = ann?.elements || null;
        }
        let clip: any = undefined;
        if (params.elementId) {
          const b = await this.dispatchInPage(sessionId, 'GET_ELEMENT_BOUNDS', { elementId: params.elementId });
          clip = {
            x: Math.max(0, b.bounds.x),
            y: Math.max(0, b.bounds.y),
            width: Math.max(1, b.bounds.width),
            height: Math.max(1, b.bounds.height),
            scale: 1
          };
        }
        const shot = await this.client.send(
          'Page.captureScreenshot',
          {
            format: 'png',
            captureBeyondViewport: Boolean(params.fullPage),
            clip
          },
          sessionId
        );
        if (params.annotate && !params.keepAnnotations) {
          await this.dispatchInPage(sessionId, 'CLEAR_ANNOTATIONS', {}).catch(() => {});
        }
        return {
          tabId,
          dataUrl: `data:image/png;base64,${shot.data}`,
          annotated: Boolean(params.annotate),
          fullPage: Boolean(params.fullPage),
          elementId: params.elementId,
          elements: annotatedElements,
          capturedAt: Date.now()
        };
      }

      case 'EXPORT_PDF': {
        const { tabId, sessionId } = await this.getPageSession(params.tabId);
        const pdfRes = await this.client.send(
          'Page.printToPDF',
          {
            printBackground: params.printBackground !== false,
            landscape: Boolean(params.landscape)
          },
          sessionId
        );
        return {
          tabId,
          pdfBase64: pdfRes.data
        };
      }

      case 'NETWORK_ROUTE': {
        const op = String(params.operation || 'mock').toLowerCase();
        const { sessionId } = await this.getPageSession(params.tabId);
        if (op === 'clear' || op === 'unroute') {
          if (params.pattern) {
            this.routeRules = this.routeRules.filter((r) => r.pattern !== params.pattern);
          } else {
            this.routeRules = [];
          }
          if (this.routeRules.length === 0) {
            await this.client.send('Fetch.disable', {}, sessionId).catch(() => {});
          }
          return { success: true, activeRoutes: this.routeRules.length };
        }
        this.routeRules.push({
          pattern: params.pattern || '*',
          operation: op === 'abort' ? 'abort' : 'mock',
          status: params.status || 200,
          body: typeof params.body === 'string' ? params.body : JSON.stringify(params.body ?? {}),
          headers: params.headers,
          resourceTypes: params.resourceTypes
        });
        await this.client.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);
        return { success: true, activeRoutes: this.routeRules.length, addedPattern: params.pattern || '*' };
      }

      case 'NETWORK_INSPECT': {
        const op = String(params.operation || 'list').toLowerCase();
        const { sessionId } = await this.getPageSession(params.tabId);
        if (op === 'clear') {
          this.trackedRequests = [];
          return { cleared: true };
        }
        if (op === 'har_start') {
          this.trackedRequests = [];
          this.harRecording = true;
          return { harRecording: true };
        }
        if (op === 'har_stop') {
          this.harRecording = false;
          const har = buildHarFromRequests(this.trackedRequests);
          if (params.outputPath) {
            const out = path.resolve(params.outputPath);
            fs.mkdirSync(path.dirname(out), { recursive: true });
            fs.writeFileSync(out, JSON.stringify(har, null, 2), 'utf8');
            return { saved: true, outputPath: out, entriesCount: har.log.entries.length };
          }
          return { har, entriesCount: har.log.entries.length };
        }
        if (op === 'detail' && params.requestId) {
          const item = this.trackedRequests.find((r) => r.requestId === params.requestId);
          let bodyInfo: any = null;
          try {
            bodyInfo = await this.client.send('Network.getResponseBody', { requestId: params.requestId }, sessionId);
          } catch (_) {}
          return { request: item || null, responseBody: bodyInfo };
        }
        const filter = (params.filter || '').toLowerCase();
        const filtered = this.trackedRequests.filter((r) => !filter || String(r.url || '').toLowerCase().includes(filter));
        return { count: filtered.length, harRecording: this.harRecording, requests: filtered.slice(-100) };
      }

      case 'COOKIES_STORAGE': {
        const { sessionId } = await this.getPageSession(params.tabId);
        const target = String(params.target || 'cookies').toLowerCase();
        const op = String(params.operation || 'get').toLowerCase();

        if (target === 'cookies') {
          if (op === 'get') {
            const { cookies } = await this.client.send('Network.getCookies', {}, sessionId);
            return { count: cookies.length, cookies };
          }
          if (op === 'set') {
            const list = Array.isArray(params.cookies)
              ? params.cookies
              : [{ name: params.name, value: params.value, domain: params.domain, path: params.path || '/', httpOnly: params.httpOnly, secure: params.secure, sameSite: params.sameSite }];
            const loc = await this.client.send('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, sessionId);
            const fallbackUrl = loc?.result?.value;
            let setCount = 0;
            for (const c of list) {
              if (!c?.name) continue;
              await this.client.send(
                'Network.setCookie',
                {
                  name: c.name,
                  value: String(c.value ?? ''),
                  domain: c.domain,
                  url: c.domain ? undefined : fallbackUrl,
                  path: c.path || '/',
                  httpOnly: c.httpOnly,
                  secure: c.secure,
                  sameSite: c.sameSite
                },
                sessionId
              );
              setCount++;
            }
            return { success: true, setCount };
          }
          if (op === 'clear') {
            await this.client.send('Network.clearBrowserCookies', {}, sessionId);
            return { cleared: true };
          }
        }

        const storageObj = target === 'session' ? 'sessionStorage' : 'localStorage';
        if (op === 'get') {
          const expr = params.key
            ? `${storageObj}.getItem(${JSON.stringify(params.key)})`
            : `Object.fromEntries(Object.entries(${storageObj}))`;
          const r = await this.client.send('Runtime.evaluate', { expression: expr, returnByValue: true }, sessionId);
          return { storage: target, data: r?.result?.value };
        }
        if (op === 'set') {
          await this.client.send(
            'Runtime.evaluate',
            { expression: `${storageObj}.setItem(${JSON.stringify(params.key)}, ${JSON.stringify(String(params.value ?? ''))})` },
            sessionId
          );
          return { success: true, storage: target, key: params.key };
        }
        if (op === 'clear') {
          await this.client.send('Runtime.evaluate', { expression: `${storageObj}.clear()` }, sessionId);
          return { cleared: true, storage: target };
        }
        throw new Error(`Unsupported COOKIES_STORAGE operation '${op}'.`);
      }

      case 'EMULATE_ENVIRONMENT': {
        const { sessionId } = await this.getPageSession(params.tabId);
        const applied: string[] = [];

        if (params.device && DEVICE_PRESETS[params.device]) {
          const preset = DEVICE_PRESETS[params.device];
          await this.client.send(
            'Emulation.setDeviceMetricsOverride',
            { width: preset.width, height: preset.height, deviceScaleFactor: preset.deviceScaleFactor, mobile: preset.mobile },
            sessionId
          );
          if (preset.userAgent) {
            await this.client.send('Emulation.setUserAgentOverride', { userAgent: preset.userAgent }, sessionId);
          }
          await this.client.send('Emulation.setTouchEmulationEnabled', { enabled: preset.mobile }, sessionId);
          applied.push(`device:${params.device}`);
        } else if (params.width && params.height) {
          await this.client.send(
            'Emulation.setDeviceMetricsOverride',
            {
              width: Number(params.width),
              height: Number(params.height),
              deviceScaleFactor: Number(params.deviceScaleFactor || 1),
              mobile: Boolean(params.mobile)
            },
            sessionId
          );
          applied.push(`viewport:${params.width}x${params.height}`);
        }

        if (params.userAgent) {
          await this.client.send('Emulation.setUserAgentOverride', { userAgent: String(params.userAgent) }, sessionId);
          applied.push('userAgent');
        }

        if (typeof params.latitude === 'number' && typeof params.longitude === 'number') {
          await this.client.send(
            'Emulation.setGeolocationOverride',
            { latitude: params.latitude, longitude: params.longitude, accuracy: params.accuracy || 25 },
            sessionId
          );
          applied.push('geolocation');
        }

        if (typeof params.offline === 'boolean') {
          await this.client.send(
            'Network.emulateNetworkConditions',
            {
              offline: params.offline,
              latency: params.offline ? 0 : 10,
              downloadThroughput: params.offline ? 0 : -1,
              uploadThroughput: params.offline ? 0 : -1
            },
            sessionId
          );
          applied.push(`offline:${params.offline}`);
        }

        if (params.colorScheme || params.reducedMotion) {
          const features: { name: string; value: string }[] = [];
          if (params.colorScheme) features.push({ name: 'prefers-color-scheme', value: params.colorScheme });
          if (params.reducedMotion) features.push({ name: 'prefers-reduced-motion', value: 'reduce' });
          await this.client.send('Emulation.setEmulatedMedia', { features }, sessionId);
          applied.push('media');
        }

        if (params.timezone) {
          await this.client.send('Emulation.setTimezoneOverride', { timezoneId: String(params.timezone) }, sessionId);
          applied.push(`timezone:${params.timezone}`);
        }

        if (params.extraHeaders && typeof params.extraHeaders === 'object') {
          await this.client.send('Network.setExtraHTTPHeaders', { headers: params.extraHeaders }, sessionId);
          applied.push('extraHeaders');
        }

        return { success: true, applied };
      }

      case 'FRAME_DIALOG': {
        const { sessionId } = await this.getPageSession(params.tabId);
        const op = String(params.operation || 'dialog_status').toLowerCase();
        if (op === 'dialog_status') {
          return this.lastDialog;
        }
        if (op === 'dialog_accept' || op === 'dialog_dismiss') {
          await this.client.send(
            'Page.handleJavaScriptDialog',
            { accept: op === 'dialog_accept', promptText: params.promptText },
            sessionId
          );
          this.lastDialog = { open: false };
          return { handled: true, accepted: op === 'dialog_accept' };
        }
        if (op === 'list_frames') {
          const tree = await this.client.send('Page.getFrameTree', {}, sessionId);
          return { frameTree: tree.frameTree };
        }
        return { status: 'noop' };
      }

      case 'AUDIT_ACCESSIBILITY': {
        const { sessionId } = await this.getPageSession(params.tabId);
        if (params.url) {
          await this.executeAction('NAVIGATE', { url: params.url, tabId: params.tabId });
        }
        if (!extras.axeSource) {
          throw new Error('axe-core source bundle not provided to AUDIT_ACCESSIBILITY.');
        }
        const runOptions: Record<string, any> = {};
        if (Array.isArray(params.tags) && params.tags.length > 0) {
          runOptions.runOnly = { type: 'tag', values: params.tags };
        }
        const contextExpr = params.selector ? `document.querySelector(${JSON.stringify(params.selector)}) || document` : 'document';
        const expr = `(async () => {
          const prevAxe = window.axe;
          try {
            ${extras.axeSource}
            const res = await window.axe.run(${contextExpr}, ${JSON.stringify(runOptions)});
            return {
              url: location.href,
              counts: {
                violations: res.violations.length,
                passes: res.passes.length,
                incomplete: res.incomplete.length
              },
              violations: res.violations.map(v => ({
                id: v.id,
                impact: v.impact,
                help: v.help,
                helpUrl: v.helpUrl,
                tags: v.tags,
                nodeCount: v.nodes.length,
                nodes: v.nodes.slice(0, 10).map(n => ({
                  target: n.target,
                  html: String(n.html || '').slice(0, 220),
                  failureSummary: n.failureSummary
                }))
              }))
            };
          } finally {
            window.axe = prevAxe;
          }
        })()`;
        const auditRes = await this.client.send(
          'Runtime.evaluate',
          { expression: expr, awaitPromise: true, returnByValue: true },
          sessionId
        );
        if (auditRes?.exceptionDetails) {
          throw new Error(auditRes.exceptionDetails.text || 'axe-core execution failed');
        }
        return auditRes?.result?.value;
      }

      case 'PERFORMANCE_PROFILER': {
        const { sessionId } = await this.getPageSession(params.tabId);
        const op = String(params.operation || 'cpu_start').toLowerCase();
        if (op === 'cpu_start') {
          await this.client.send('Profiler.enable', {}, sessionId);
          await this.client.send('Profiler.start', {}, sessionId);
          return { profiling: 'cpu', started: true };
        }
        if (op === 'cpu_stop') {
          const { profile } = await this.client.send('Profiler.stop', {}, sessionId);
          await this.client.send('Profiler.disable', {}, sessionId).catch(() => {});
          const outPath = params.outputPath ? path.resolve(params.outputPath) : path.join(os.tmpdir(), `opengravity-cpu-${Date.now()}.cpuprofile`);
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, JSON.stringify(profile), 'utf8');
          return { profiling: 'cpu', stopped: true, nodesCount: profile?.nodes?.length || 0, outputPath: outPath };
        }
        if (op === 'trace_start') {
          this.tracingEvents = [];
          this.tracingActive = true;
          const categories = params.categories || 'devtools.timeline,v8.execute,blink.user_timing,latencyInfo,toplevel';
          await this.client.send('Tracing.start', { categories, transferMode: 'ReportEvents' });
          return { profiling: 'trace', started: true, categories };
        }
        if (op === 'trace_stop') {
          if (!this.tracingActive) throw new Error('No active trace recording.');
          await new Promise<void>((resolve) => {
            const off = this.client!.on('Tracing.tracingComplete', () => {
              off();
              resolve();
            });
            this.client!.send('Tracing.end').catch(() => {
              off();
              resolve();
            });
          });
          this.tracingActive = false;
          const tracePayload = { traceEvents: this.tracingEvents, metadata: { generator: 'OpenGravity v4.0' } };
          const outPath = params.outputPath ? path.resolve(params.outputPath) : path.join(os.tmpdir(), `opengravity-trace-${Date.now()}.json`);
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, JSON.stringify(tracePayload), 'utf8');
          return { profiling: 'trace', stopped: true, eventsCount: this.tracingEvents.length, outputPath: outPath };
        }
        throw new Error(`Unsupported PERFORMANCE_PROFILER operation '${op}'.`);
      }

      case 'EXECUTE_SCRIPT': {
        const { sessionId } = await this.getPageSession(params.tabId);
        const evalRes = await this.client.send(
          'Runtime.evaluate',
          {
            expression: `(async () => { ${params.script} })()`,
            awaitPromise: true,
            returnByValue: true
          },
          sessionId
        );
        if (evalRes?.exceptionDetails) {
          throw new Error(evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text);
        }
        return evalRes?.result?.value;
      }

      case 'UPLOAD_FILE': {
        const { sessionId } = await this.getPageSession(params.tabId);
        if (params.filePath) {
          await this.injectContentRuntime(sessionId);
          const doc = await this.client.send('DOM.getDocument', { depth: -1 }, sessionId);
          const rawId = String(params.elementId || '').replace(/^@e(\d+)$/i, 'og_el_$1');
          const sel = rawId ? `[data-opengravity-id="${rawId}"]` : 'input[type="file"]';
          const q = await this.client.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel }, sessionId);
          if (!q?.nodeId) throw new Error(`File input not found for selector ${sel}`);
          await this.client.send('DOM.setFileInputFiles', { nodeId: q.nodeId, files: [path.resolve(params.filePath)] }, sessionId);
          return { success: true, trusted: true, filePath: path.resolve(params.filePath) };
        }
        return this.dispatchInPage(sessionId, action, params);
      }

      case 'BATCH_EXECUTE': {
        const steps = Array.isArray(params.steps) ? params.steps : [];
        const stopOnError = params.stopOnError !== false;
        const results: any[] = [];
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i];
          try {
            const data = await this.executeAction(String(step.action).toUpperCase(), step.params || {}, extras);
            results.push({ stepIndex: i, action: step.action, success: true, data });
          } catch (err: any) {
            results.push({ stepIndex: i, action: step.action, success: false, error: err.message });
            if (stopOnError) {
              return { success: false, completedSteps: i, totalSteps: steps.length, results };
            }
          }
        }
        return { success: true, completedSteps: results.filter((r) => r.success).length, totalSteps: steps.length, results };
      }

      default: {
        const { sessionId } = await this.getPageSession(params.tabId);
        if (params.trusted && (action === 'CLICK_ELEMENT' || action === 'CLICK_COORDINATES')) {
          let x = params.x;
          let y = params.y;
          if (action === 'CLICK_ELEMENT') {
            const b = await this.dispatchInPage(sessionId, 'GET_ELEMENT_BOUNDS', { elementId: params.elementId });
            x = b.bounds.centerX;
            y = b.bounds.centerY;
          }
          await this.client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sessionId);
          await this.client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, sessionId);
          await this.client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, sessionId);
          return { success: true, trusted: true, coordinates: { x, y } };
        }
        return this.dispatchInPage(sessionId, action, params);
      }
    }
  }

  private async waitForLoad(sessionId: string, timeoutMs = 4000, loaderId?: string): Promise<void> {
    if (!this.client) return;
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const r = await this.client.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sessionId);
        if (r?.result?.value === 'complete') {
          if (!loaderId) return;
          const tree = await this.client.send('Page.getFrameTree', {}, sessionId);
          if (tree.frameTree.frame.loaderId === loaderId) return;
        }
      } catch (_) {}
      await new Promise((res) => setTimeout(res, 120));
    }
  }

  private killOwnedProcessSync() {
    if (this.ownedProcess && this.childProc && !this.childProc.killed) {
      try {
        this.childProc.kill('SIGKILL');
      } catch (_) {}
    }
    if (this.tempProfileDir && fs.existsSync(this.tempProfileDir)) {
      try {
        fs.rmSync(this.tempProfileDir, { recursive: true, force: true });
      } catch (_) {}
    }
  }

  public async close(): Promise<void> {
    if (this.client) {
      if (this.ownedProcess) {
        await this.client.send('Browser.close').catch(() => {});
      }
      this.client.close();
      this.client = null;
    }
    this.killOwnedProcessSync();
    this.childProc = null;
    this.tempProfileDir = null;
    this.wsEndpoint = null;
    this.targetSessions.clear();
    this.tabNumericIds.clear();
    this.reverseTabIds.clear();
    this.activeTabNum = null;
    this.pinnedTabId = null;
  }
}

export function buildHarFromRequests(requests: any[]) {
  return {
    log: {
      version: '1.2',
      creator: { name: 'OpenGravity', version: '4.0.0' },
      entries: requests.map((r) => ({
        startedDateTime: new Date(r.startedAt || Date.now()).toISOString(),
        time: r.completedAt && r.startedAt ? r.completedAt - r.startedAt : 0,
        request: {
          method: r.method || 'GET',
          url: r.url || '',
          httpVersion: 'HTTP/1.1',
          headers: Object.entries(r.requestHeaders || {}).map(([name, value]) => ({ name, value: String(value) })),
          queryString: [],
          cookies: [],
          headersSize: -1,
          bodySize: r.postData ? Buffer.byteLength(String(r.postData)) : 0
        },
        response: {
          status: r.status || 0,
          statusText: r.statusText || '',
          httpVersion: 'HTTP/1.1',
          headers: Object.entries(r.responseHeaders || {}).map(([name, value]) => ({ name, value: String(value) })),
          cookies: [],
          content: {
            size: 0,
            mimeType: r.mimeType || 'application/octet-stream'
          },
          redirectURL: '',
          headersSize: -1,
          bodySize: -1
        },
        cache: {},
        timings: {
          send: 0,
          wait: r.completedAt && r.startedAt ? r.completedAt - r.startedAt : 0,
          receive: 0
        }
      }))
    }
  };
}
