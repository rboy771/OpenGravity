/**
 * OpenGravity v4.0 Unified Execution Orchestrator & WebSocket Relay Server
 * - Combines Live Chromium MV3 Extension Sessions + Standalone Headless/Attached CDP Engine
 * - Enforces Domain Containment, Declarative Action Policies & Confirmation Tokens
 * - Powers AES-256-GCM Auth Vault, Encrypted Session States, Snapshot/Pixel Diffs & HTTP Flows
 */

import { WebSocketServer, WebSocket } from 'ws';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import {
  AuthVault,
  SessionStateStore,
  ActionPolicyGate,
  parseCookiesFromFile,
  isDomainAllowed,
  getOpenGravityHome
} from './security.js';
import { SnapshotDiffManager, ScreenshotDiffManager, readUrlMarkdown } from './diff-and-read.js';
import { FlowEngine } from './flow-engine.js';
import { StandaloneCdpEngine, findBrowserExecutable } from './standalone-cdp.js';
import { MCP_PROFILES, OPENGRAVITY_TOOLS } from './tools-schema.js';

export interface PendingRequest {
  resolve: (data: any) => void;
  reject: (err: any) => void;
  timer: NodeJS.Timeout;
  startedAt: number;
  sessionId: string;
  logEntry: CommandLogEntry;
}

export interface CommandLogEntry {
  requestId: string;
  sessionId: string;
  action: string;
  params: Record<string, any>;
  status: 'pending' | 'success' | 'error';
  startedAt: string;
  durationMs: number | null;
  error?: string;
}

export interface BrowserSession {
  sessionId: string;
  socket: WebSocket;
  connectedAt: number;
  lastPingAt: number;
  extensionVersion: string;
  userAgent: string;
}

let cachedAxeSource: string | null = null;
function loadVendoredAxeSource(): string {
  if (cachedAxeSource) return cachedAxeSource;
  const axeEntry = require.resolve('axe-core');
  const axeDir = path.dirname(axeEntry);
  const minPath = path.join(axeDir, 'axe.min.js');
  cachedAxeSource = fs.existsSync(minPath) ? fs.readFileSync(minPath, 'utf8') : fs.readFileSync(axeEntry, 'utf8');
  return cachedAxeSource;
}

export class OpenGravityRelayServer extends EventEmitter {
  private wss: WebSocketServer | null = null;
  private sessions = new Map<string, BrowserSession>();
  private activeSessionId: string | null = null;
  private sessionCounter = 0;
  private pendingRequests = new Map<string, PendingRequest>();
  private commandHistory: CommandLogEntry[] = [];
  private readonly maxHistory = 120;
  private requestCounter = 0;
  private port: number;
  private httpPort: number;
  private proxyMode = false;
  private repoRoot: string;

  public readonly vault = new AuthVault();
  public readonly stateStore = new SessionStateStore();
  public readonly policyGate = new ActionPolicyGate();
  public readonly snapshotDiffs = new SnapshotDiffManager();
  public readonly screenshotDiffs = new ScreenshotDiffManager();
  public readonly flowEngine = new FlowEngine();
  public readonly standaloneCdp: StandaloneCdpEngine;
  private backendMode: 'auto' | 'extension' | 'standalone' = 'auto';

  constructor(port = 9223, httpPort = 9224, repoRoot?: string) {
    super();
    this.port = port;
    this.httpPort = httpPort;
    this.repoRoot = repoRoot || path.resolve(__dirname, '..', '..');
    this.standaloneCdp = new StandaloneCdpEngine(this.repoRoot);
    if (process.env.OPENGRAVITY_BACKEND === 'standalone') {
      this.backendMode = 'standalone';
    } else if (process.env.OPENGRAVITY_BACKEND === 'extension') {
      this.backendMode = 'extension';
    }
  }

  public isProxyMode(): boolean {
    return this.proxyMode;
  }

  public start(allowProxyFallback = true): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        const wss = new WebSocketServer({ host: '127.0.0.1', port: this.port });
        this.wss = wss;

        const onStartupError = (err: any) => {
          if (allowProxyFallback && err?.code === 'EADDRINUSE') {
            console.log(
              `[OpenGravity] Port ${this.port} already bound by primary instance; operating in HTTP proxy mode (-> 127.0.0.1:${this.httpPort})`
            );
            this.proxyMode = true;
            this.wss = null;
            resolve();
            return;
          }
          reject(err);
        };

        wss.once('error', onStartupError);

        wss.on('listening', () => {
          wss.removeListener('error', onStartupError);
          wss.on('error', (err) => {
            console.error('[OpenGravity] WebSocket server error:', err);
          });
          console.log(`[OpenGravity] WebSocket relay listening on ws://127.0.0.1:${this.port}`);
          resolve();
        });

        wss.on('connection', (ws: WebSocket) => {
          const sessionId = `session_${++this.sessionCounter}`;
          const now = Date.now();
          const session: BrowserSession = {
            sessionId,
            socket: ws,
            connectedAt: now,
            lastPingAt: now,
            extensionVersion: '4.0.0',
            userAgent: 'Chromium'
          };

          this.sessions.set(sessionId, session);
          this.activeSessionId = sessionId;

          console.log(`[OpenGravity] Browser extension connected (${sessionId}, active sessions: ${this.sessions.size})`);
          this.emit('extension-connected', { sessionId });
          this.emit('telemetry-update', this.getStatus());

          ws.on('message', (data: Buffer | string) => {
            try {
              const msg = JSON.parse(data.toString());
              this.handleExtensionMessage(session, msg);
            } catch (err) {
              console.error('[OpenGravity] Failed to parse message from extension:', err);
            }
          });

          ws.on('close', () => {
            this.sessions.delete(sessionId);
            console.log(`[OpenGravity] Browser extension disconnected (${sessionId}, remaining: ${this.sessions.size})`);
            this.rejectPendingForSession(sessionId, 'Browser extension disconnected while command was in flight');

            if (this.activeSessionId === sessionId) {
              const remaining = Array.from(this.sessions.keys());
              this.activeSessionId = remaining.length > 0 ? remaining[remaining.length - 1] : null;
            }

            this.emit('extension-disconnected', { sessionId });
            this.emit('telemetry-update', this.getStatus());
          });

          ws.on('error', (err) => {
            console.error(`[OpenGravity] WebSocket connection error (${sessionId}):`, err);
          });
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  private getTargetSession(requestedSessionId?: string): BrowserSession | null {
    if (requestedSessionId && this.sessions.has(requestedSessionId)) {
      const s = this.sessions.get(requestedSessionId)!;
      if (s.socket.readyState === WebSocket.OPEN) return s;
    }

    if (this.activeSessionId && this.sessions.has(this.activeSessionId)) {
      const s = this.sessions.get(this.activeSessionId)!;
      if (s.socket.readyState === WebSocket.OPEN) return s;
    }

    for (const s of this.sessions.values()) {
      if (s.socket.readyState === WebSocket.OPEN) {
        this.activeSessionId = s.sessionId;
        return s;
      }
    }

    return null;
  }

  public isConnected(): boolean {
    return this.getTargetSession() !== null || this.standaloneCdp.isActive();
  }

  public getSessions() {
    const extSessions = Array.from(this.sessions.values()).map((s) => ({
      sessionId: s.sessionId,
      type: 'extension',
      active: s.sessionId === this.activeSessionId && this.backendMode !== 'standalone',
      connectedAt: new Date(s.connectedAt).toISOString(),
      uptimeSeconds: Math.floor((Date.now() - s.connectedAt) / 1000),
      lastPingAt: new Date(s.lastPingAt).toISOString(),
      extensionVersion: s.extensionVersion,
      userAgent: s.userAgent
    }));

    if (this.standaloneCdp.isActive()) {
      const info = this.standaloneCdp.getInfo();
      extSessions.push({
        sessionId: 'standalone_cdp',
        type: 'standalone_cdp',
        active: this.backendMode === 'standalone' || this.sessions.size === 0,
        connectedAt: new Date().toISOString(),
        uptimeSeconds: 0,
        lastPingAt: new Date().toISOString(),
        extensionVersion: '4.0.0-cdp',
        userAgent: info.wsEndpoint || 'CDP'
      });
    }

    return extSessions;
  }

  public getStatus() {
    const active = this.getTargetSession();
    const cdpInfo = this.standaloneCdp.getInfo();
    return {
      connected: active !== null || cdpInfo.active,
      extensionConnected: active !== null,
      standaloneCdpActive: cdpInfo.active,
      standaloneInfo: cdpInfo,
      backendMode: this.backendMode,
      proxyMode: this.proxyMode,
      wsPort: this.port,
      httpPort: this.httpPort,
      activeSessionId: active?.sessionId || (cdpInfo.active ? 'standalone_cdp' : null),
      connectedSessionsCount: this.sessions.size + (cdpInfo.active ? 1 : 0),
      sessions: this.getSessions(),
      connectedAt: active ? new Date(active.connectedAt).toISOString() : null,
      uptimeSeconds: active ? Math.floor((Date.now() - active.connectedAt) / 1000) : 0,
      lastPingAt: active ? new Date(active.lastPingAt).toISOString() : null,
      extensionVersion: active?.extensionVersion || null,
      pendingRequestsCount: this.pendingRequests.size,
      totalCommandsExecuted: this.requestCounter
    };
  }

  public getHistory(): CommandLogEntry[] {
    return this.commandHistory;
  }

  public clearHistory(): void {
    this.commandHistory = [];
    this.emit('telemetry-update', this.getStatus());
  }

  private recordHistoryEntry(sessionId: string, action: string, params: Record<string, any>): CommandLogEntry {
    const safeParams = { ...params };
    if (safeParams.password) safeParams.password = '<redacted>';
    if (safeParams._axeSource) safeParams._axeSource = '[vendored axe-core]';

    const entry: CommandLogEntry = {
      requestId: `og_req_${++this.requestCounter}`,
      sessionId,
      action,
      params: safeParams,
      status: 'pending',
      startedAt: new Date().toISOString(),
      durationMs: null
    };
    this.commandHistory.unshift(entry);
    if (this.commandHistory.length > this.maxHistory) {
      this.commandHistory.pop();
    }
    this.emit('command-updated', entry);
    return entry;
  }

  public async sendCommand<T = any>(
    rawAction: string,
    rawParams: Record<string, any> = {},
    timeoutMs = 25000
  ): Promise<T> {
    const action = String(rawAction || '').toUpperCase();
    let params = { ...rawParams };

    if (this.proxyMode) {
      return this.forwardViaHttpProxy<T>(action, params, timeoutMs);
    }

    // 1. Enforce Security Policy, Domain Allowlist & Confirmation Gate
    if (action !== 'SESSION_VAULT' || !['confirm', 'deny', 'pending_confirmations', 'doctor', 'profiles'].includes(String(params.operation || ''))) {
      const check = this.policyGate.checkAction(action, params);
      if (!check.allowed) {
        if (check.confirmationRequired) {
          return {
            confirmationRequired: true,
            token: check.confirmationRequired.token,
            action: check.confirmationRequired.action,
            category: check.confirmationRequired.category,
            expiresInSeconds: 60,
            message: check.reason
          } as unknown as T;
        }
        throw new Error(check.reason);
      }
    }

    // 2. Server-Side Native Actions (Zero-Browser Reader, Vault/Doctor/Standalone Control, Diffs, Flows)
    if (action === 'READ_URL_MARKDOWN') {
      const t0 = Date.now();
      const log = this.recordHistoryEntry('server', action, params);
      try {
        const res = await readUrlMarkdown({
          url: params.url,
          llms: params.llms,
          outline: params.outline,
          filter: params.filter,
          timeoutMs: params.timeoutMs,
          allowedDomains: this.policyGate.getAllowedDomains()
        });
        log.status = 'success';
        log.durationMs = Date.now() - t0;
        this.emit('command-updated', log);
        return res as unknown as T;
      } catch (err: any) {
        log.status = 'error';
        log.durationMs = Date.now() - t0;
        log.error = err.message;
        this.emit('command-updated', log);
        throw err;
      }
    }

    if (action === 'SESSION_VAULT') {
      return (await this.handleSessionVault(params, timeoutMs)) as T;
    }

    if (action === 'FLOW_MANAGER') {
      return (await this.handleFlowManager(params, timeoutMs)) as T;
    }

    if (action === 'DIFF_STATE') {
      return (await this.handleDiffState(params, timeoutMs)) as T;
    }

    // 3. Pre-Dispatch Hydration (cURL Cookies, File Uploads, Vendored axe-core)
    if (action === 'COOKIES_STORAGE' && params.curlFile && String(params.operation || '').toLowerCase() === 'set') {
      const parsedCookies = parseCookiesFromFile(String(params.curlFile), params.domain);
      params = { ...params, cookies: parsedCookies };
      delete params.curlFile;
    }

    if (action === 'AUDIT_ACCESSIBILITY') {
      params = { ...params, _axeSource: loadVendoredAxeSource() };
    }

    // 4. Execute on Target Browser Backend (Extension vs Standalone CDP)
    const rawResult: any = await this.dispatchToBrowserBackend(action, params, timeoutMs);

    // 5. Post-Dispatch Enrichment (Snapshot Deltas, Screenshot Deduping/Saving, PDF/Trace Saving)
    const scopeKey = `${this.activeSessionId || 'cdp'}:${rawResult?.tabId || params.tabId || 'active'}`;

    if (action === 'GET_DOM_TREE' && typeof rawResult?.tree === 'string') {
      if (params.delta) {
        const deltaInfo = this.snapshotDiffs.computeDelta(scopeKey, rawResult.tree, rawResult.url, Boolean(params.forceFull));
        return { ...rawResult, ...deltaInfo } as T;
      } else {
        const revision = this.snapshotDiffs.recordBaseline(scopeKey, rawResult.tree, rawResult.url);
        return { ...rawResult, mode: 'full', revision } as T;
      }
    }

    if (action === 'SCREENSHOT' && rawResult?.dataUrl) {
      const evalRes = this.screenshotDiffs.evaluateCapture(
        scopeKey,
        rawResult.dataUrl,
        Boolean(params.ifChanged),
        typeof params.threshold === 'number' ? params.threshold : 0.01
      );

      if (params.savePath && evalRes.changed) {
        const outPath = path.resolve(String(params.savePath));
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        const buf = Buffer.from(rawResult.dataUrl.replace(/^data:image\/\w+;base64,/, ''), 'base64');
        fs.writeFileSync(outPath, buf);
        rawResult.savedPath = outPath;
      }

      if (params.ifChanged && !evalRes.changed) {
        return {
          tabId: rawResult.tabId,
          changed: false,
          skippedUnchanged: true,
          revision: evalRes.revision,
          pixelChangeRatio: evalRes.pixelChangeRatio,
          threshold: evalRes.threshold
        } as unknown as T;
      }

      return {
        ...rawResult,
        changed: true,
        revision: evalRes.revision,
        pixelChangeRatio: evalRes.pixelChangeRatio
      } as T;
    }

    if (action === 'EXPORT_PDF' && rawResult?.pdfBase64 && params.outputPath) {
      const outPath = path.resolve(String(params.outputPath));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const buf = Buffer.from(rawResult.pdfBase64, 'base64');
      fs.writeFileSync(outPath, buf);
      return {
        tabId: rawResult.tabId,
        saved: true,
        outputPath: outPath,
        byteLength: buf.byteLength
      } as unknown as T;
    }

    if (action === 'PERFORMANCE_PROFILER' && params.outputPath && (rawResult?.trace || rawResult?.profile)) {
      const outPath = path.resolve(String(params.outputPath));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify(rawResult.trace || rawResult.profile), 'utf8');
      return {
        ...rawResult,
        trace: undefined,
        profile: undefined,
        outputPath: outPath
      } as T;
    }

    if (action === 'NETWORK_INSPECT' && params.outputPath && rawResult?.har) {
      const outPath = path.resolve(String(params.outputPath));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify(rawResult.har, null, 2), 'utf8');
      return {
        saved: true,
        outputPath: outPath,
        entriesCount: rawResult.entriesCount
      } as unknown as T;
    }

    return rawResult as T;
  }

  private async dispatchToBrowserBackend(action: string, params: Record<string, any>, timeoutMs: number): Promise<any> {
    const requestedBackend = params.backend || this.backendMode;
    const extSession = requestedBackend === 'standalone' ? null : this.getTargetSession(params.sessionId);

    const shouldUseStandalone =
      requestedBackend === 'standalone' ||
      params.sessionId === 'standalone_cdp' ||
      (!extSession && (this.standaloneCdp.isActive() || process.env.OPENGRAVITY_AUTO_STANDALONE === '1'));

    if (shouldUseStandalone) {
      const t0 = Date.now();
      const log = this.recordHistoryEntry('standalone_cdp', action, params);
      try {
        const axeSource = action === 'AUDIT_ACCESSIBILITY' ? params._axeSource || loadVendoredAxeSource() : undefined;
        const cleanParams = { ...params };
        delete cleanParams._axeSource;
        const data = await this.standaloneCdp.executeAction(action, cleanParams, { axeSource });
        log.status = 'success';
        log.durationMs = Date.now() - t0;
        this.emit('command-updated', log);
        return data;
      } catch (err: any) {
        log.status = 'error';
        log.durationMs = Date.now() - t0;
        log.error = err.message;
        this.emit('command-updated', log);
        throw err;
      }
    }

    if (!extSession) {
      throw new Error(
        'OpenGravity browser extension is not connected. Load the Chrome extension, or call browser_session_vault with operation="launch_standalone" to run headless/standalone Chrome via CDP.'
      );
    }

    return this.dispatchOverExtensionSocket(extSession, action, params, timeoutMs);
  }

  private dispatchOverExtensionSocket(
    session: BrowserSession,
    action: string,
    rawParams: Record<string, any>,
    timeoutMs: number
  ): Promise<any> {
    const hydrateFileUpload = (p: Record<string, any>): Record<string, any> => {
      if (!p?.filePath || p?.base64Data) return p;
      try {
        const resolvedPath = String(p.filePath);
        if (fs.existsSync(resolvedPath)) {
          const buf = fs.readFileSync(resolvedPath);
          const ext = path.extname(resolvedPath).toLowerCase();
          const mimeMap: Record<string, string> = {
            '.pdf': 'application/pdf',
            '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            '.doc': 'application/msword',
            '.txt': 'text/plain',
            '.csv': 'text/csv',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg'
          };
          const hydrated: Record<string, any> = {
            ...p,
            fileName: p.fileName || path.basename(resolvedPath),
            mimeType: p.mimeType || mimeMap[ext] || 'application/octet-stream',
            base64Data: buf.toString('base64')
          };
          delete hydrated.filePath;
          return hydrated;
        }
      } catch (_) {}
      return p;
    };

    let params = { ...rawParams };
    if (action === 'UPLOAD_FILE') {
      params = hydrateFileUpload(params);
    } else if (action === 'BATCH_EXECUTE') {
      const list = Array.isArray(params?.steps) ? params.steps : Array.isArray(params?.tasks) ? params.tasks : null;
      if (list) {
        params = {
          ...params,
          steps: list.map((step: any) =>
            String(step?.action || '').toUpperCase() === 'UPLOAD_FILE'
              ? { ...step, params: hydrateFileUpload(step.params || step) }
              : step
          )
        };
      }
    }

    const startedAt = Date.now();
    const logEntry = this.recordHistoryEntry(session.sessionId, action, params);
    const requestId = logEntry.requestId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        logEntry.status = 'error';
        logEntry.durationMs = Date.now() - startedAt;
        logEntry.error = `Timed out after ${Math.round(timeoutMs / 1000)}s`;
        this.emit('command-updated', logEntry);
        reject(new Error(`OpenGravity command '${action}' timed out after ${Math.round(timeoutMs / 1000)} seconds.`));
      }, timeoutMs);

      this.pendingRequests.set(requestId, {
        resolve,
        reject,
        timer,
        startedAt,
        sessionId: session.sessionId,
        logEntry
      });

      session.socket.send(
        JSON.stringify({
          requestId,
          action,
          params
        })
      );
    });
  }

  /* --------------------------------------------------------------------------
     Server-Orchestrated v4.0 Subsystems (Diffs, Flows, Vault & Doctor)
     -------------------------------------------------------------------------- */

  private async handleDiffState(params: Record<string, any>, timeoutMs: number): Promise<any> {
    const mode = String(params.mode || 'snapshot').toLowerCase();

    if (mode === 'snapshot') {
      const snap: any = await this.dispatchToBrowserBackend(
        'GET_DOM_TREE',
        { selector: params.selector, interactiveOnly: params.interactiveOnly, tabId: params.tabId },
        timeoutMs
      );
      const scopeKey = `${this.activeSessionId || 'cdp'}:${snap?.tabId || params.tabId || 'active'}`;
      return this.snapshotDiffs.diffAgainstBaseline(scopeKey, snap.tree || '', params.baselinePath);
    }

    if (mode === 'screenshot') {
      const shot: any = await this.dispatchToBrowserBackend(
        'SCREENSHOT',
        { fullPage: params.fullPage, elementId: params.selector, tabId: params.tabId },
        timeoutMs
      );
      const scopeKey = `${this.activeSessionId || 'cdp'}:${shot?.tabId || params.tabId || 'active'}`;
      return this.screenshotDiffs.diffAgainstBaseline(scopeKey, shot.dataUrl, {
        baselinePath: params.baselinePath,
        outputPath: params.outputPath,
        colorThreshold: params.threshold
      });
    }

    if (mode === 'url') {
      if (!params.url1 || !params.url2) {
        throw new Error('DIFF_STATE mode="url" requires url1 and url2.');
      }
      await this.sendCommand('NAVIGATE', { url: params.url1, tabId: params.tabId }, timeoutMs);
      const tree1: any = await this.dispatchToBrowserBackend('GET_DOM_TREE', { tabId: params.tabId }, timeoutMs);
      const shot1: any = params.visual
        ? await this.dispatchToBrowserBackend('SCREENSHOT', { tabId: params.tabId }, timeoutMs)
        : null;

      await this.sendCommand('NAVIGATE', { url: params.url2, tabId: params.tabId }, timeoutMs);
      const tree2: any = await this.dispatchToBrowserBackend('GET_DOM_TREE', { tabId: params.tabId }, timeoutMs);

      const scopeKey = `url_diff_${Date.now()}`;
      this.snapshotDiffs.recordBaseline(scopeKey, tree1.tree || '');
      const snapshotDiff = this.snapshotDiffs.diffAgainstBaseline(scopeKey, tree2.tree || '');

      let visualDiff = undefined;
      if (params.visual && shot1?.dataUrl) {
        const shot2: any = await this.dispatchToBrowserBackend('SCREENSHOT', { tabId: params.tabId }, timeoutMs);
        this.screenshotDiffs.evaluateCapture(scopeKey, shot1.dataUrl, false);
        visualDiff = this.screenshotDiffs.diffAgainstBaseline(scopeKey, shot2.dataUrl, {
          outputPath: params.outputPath,
          colorThreshold: params.threshold
        });
      }

      return {
        url1: params.url1,
        url2: params.url2,
        snapshotDiff,
        visualDiff
      };
    }

    throw new Error(`Unsupported DIFF_STATE mode '${mode}'.`);
  }

  private async handleFlowManager(params: Record<string, any>, timeoutMs: number): Promise<any> {
    const op = String(params.operation || 'list').toLowerCase();

    if (op === 'start') {
      return this.dispatchToBrowserBackend('GET_RECORDED_WORKFLOW', { mode: 'start' }, timeoutMs);
    }
    if (op === 'stop') {
      return this.dispatchToBrowserBackend('GET_RECORDED_WORKFLOW', { mode: 'stop' }, timeoutMs);
    }
    if (op === 'list') {
      return { flows: this.flowEngine.listFlows(params.origin) };
    }
    if (op === 'delete') {
      return this.flowEngine.deleteFlow(String(params.name), params.origin);
    }
    if (op === 'save') {
      const recorded: any = params.apiCalls || params.uiSteps
        ? { url: params.startUrl, apiCalls: params.apiCalls, steps: params.uiSteps }
        : await this.dispatchToBrowserBackend('GET_RECORDED_WORKFLOW', { mode: 'get' }, timeoutMs);
      const startUrl = params.startUrl || recorded.url;
      const saved = this.flowEngine.saveFlow({
        name: String(params.name),
        startUrl,
        description: params.description,
        params: params.params,
        apiCalls: recorded.apiCalls || [],
        uiSteps: recorded.steps || []
      });
      return { saved: true, flow: saved };
    }
    if (op === 'run') {
      return this.flowEngine.runFlow(String(params.name), {
        origin: params.origin,
        params: params.params,
        allowWrite: params.allowWrite,
        where: params.where,
        fields: params.fields,
        limit: params.limit,
        timeoutMs,
        inPageFetch: this.isConnected()
          ? async (url, init) => {
              const script = `const r = await fetch(${JSON.stringify(url)}, ${JSON.stringify(init)}); const j = await r.json().catch(() => null); return { status: r.status, json: j };`;
              return this.dispatchToBrowserBackend('EXECUTE_SCRIPT', { script }, timeoutMs);
            }
          : undefined,
        uiReplay: this.isConnected()
          ? async (steps) => this.dispatchToBrowserBackend('BATCH_EXECUTE', { stopOnError: true, steps }, timeoutMs)
          : undefined
      });
    }

    throw new Error(`Unsupported FLOW_MANAGER operation '${op}'.`);
  }

  private async handleSessionVault(params: Record<string, any>, timeoutMs: number): Promise<any> {
    const op = String(params.operation || 'doctor').toLowerCase();

    switch (op) {
      case 'auth_save':
        return this.vault.saveProfile({
          name: params.name,
          url: params.url,
          username: params.username,
          password: params.password,
          usernameSelector: params.usernameSelector,
          passwordSelector: params.passwordSelector,
          submitSelector: params.submitSelector
        });

      case 'auth_list':
        return { profiles: this.vault.listProfiles() };

      case 'auth_show':
        return this.vault.showProfile(params.name);

      case 'auth_delete':
        return this.vault.deleteProfile(params.name);

      case 'auth_login': {
        const secret = this.vault.getSecretProfile(params.name);
        const expectedUrl = params.url || secret.url;
        if (!isDomainAllowed(expectedUrl, this.policyGate.getAllowedDomains())) {
          throw new Error(`auth_login blocked: ${expectedUrl} is outside allowedDomains.`);
        }

        if (!params.noNavigate) {
          await this.dispatchToBrowserBackend('NAVIGATE', { url: expectedUrl, tabId: params.tabId }, timeoutMs);
        } else {
          const active: any = await this.dispatchToBrowserBackend('GET_ACTIVE_TAB', {}, timeoutMs);
          if (new URL(active.url).origin !== new URL(expectedUrl).origin) {
            throw new Error(`Origin mismatch on noNavigate auth_login: active tab is ${active.url}, expected ${new URL(expectedUrl).origin}`);
          }
        }

        const found: any = await this.dispatchToBrowserBackend('FIND_ELEMENTS', {}, timeoutMs);
        const elements: any[] = found.elements || [];
        const userEl = elements.find(
          (e) => !e.disabled && (e.type === 'email' || /email|user|login/i.test(`${e.name} ${e.id} ${e.labelText} ${e.placeholder}`))
        );
        const passEl = elements.find((e) => !e.disabled && e.type === 'password');
        const submitEl = elements.find((e) => !e.disabled && (e.type === 'submit' || /sign in|log in|continue|submit/i.test(`${e.innerText} ${e.labelText}`)));

        if (!userEl || !passEl) {
          throw new Error('auth_login could not locate visible, enabled username and password fields on the page.');
        }

        await this.dispatchToBrowserBackend('TYPE_TEXT', { elementId: userEl.elementId, text: secret.username, clearBefore: true }, timeoutMs);
        await this.dispatchToBrowserBackend('TYPE_TEXT', { elementId: passEl.elementId, text: secret.password, clearBefore: true }, timeoutMs);
        if (submitEl) {
          await this.dispatchToBrowserBackend('CLICK_ELEMENT', { elementId: submitEl.elementId }, timeoutMs);
        } else {
          await this.dispatchToBrowserBackend('PRESS_KEY', { elementId: passEl.elementId, key: 'Enter' }, timeoutMs);
        }

        return {
          authenticatedDispatch: true,
          profile: secret.name,
          origin: new URL(expectedUrl).origin,
          secretRedacted: true
        };
      }

      case 'state_save': {
        const cookiesRes: any = await this.dispatchToBrowserBackend('COOKIES_STORAGE', { target: 'cookies', operation: 'get' }, timeoutMs);
        const localRes: any = await this.dispatchToBrowserBackend('COOKIES_STORAGE', { target: 'local', operation: 'get' }, timeoutMs).catch(() => ({ data: {} }));
        const tabRes: any = await this.dispatchToBrowserBackend('GET_ACTIVE_TAB', {}, timeoutMs).catch(() => ({ url: '' }));
        const origin = tabRes.url && tabRes.url.startsWith('http') ? new URL(tabRes.url).origin : 'unknown';
        return this.stateStore.save(params.name || 'default', {
          savedAt: new Date().toISOString(),
          cookies: cookiesRes.cookies || [],
          origins: origin !== 'unknown' ? { [origin]: { localStorage: localRes.data || {} } } : {}
        });
      }

      case 'state_load': {
        const state = this.stateStore.load(params.name || 'default');
        if (Array.isArray(state.cookies) && state.cookies.length > 0) {
          await this.dispatchToBrowserBackend(
            'COOKIES_STORAGE',
            { target: 'cookies', operation: 'set', cookies: state.cookies },
            timeoutMs
          );
        }
        const skippedOrigins: string[] = [];
        for (const [origin, data] of Object.entries<any>(state.origins || {})) {
          try {
            const active: any = await this.dispatchToBrowserBackend('GET_ACTIVE_TAB', {}, timeoutMs);
            if (active?.url && new URL(active.url).origin === origin && data.localStorage) {
              for (const [k, v] of Object.entries(data.localStorage)) {
                await this.dispatchToBrowserBackend('COOKIES_STORAGE', { target: 'local', operation: 'set', key: k, value: String(v) }, timeoutMs);
              }
            } else {
              skippedOrigins.push(origin);
            }
          } catch (_) {
            skippedOrigins.push(origin);
          }
        }
        return {
          loaded: true,
          cookiesRestored: Array.isArray(state.cookies) ? state.cookies.length : 0,
          skippedOrigins
        };
      }

      case 'state_list':
        return { states: this.stateStore.list() };

      case 'state_delete':
        return this.stateStore.delete(params.name || 'default');

      case 'launch_standalone': {
        await this.standaloneCdp.launchLocal({
          headed: Boolean(params.headed),
          profileDir: params.profileDir,
          executablePath: params.executablePath,
          proxy: params.proxy,
          ignoreHttpsErrors: Boolean(params.ignoreHttpsErrors)
        });
        this.backendMode = 'standalone';
        this.emit('telemetry-update', this.getStatus());
        return {
          launched: true,
          backendMode: this.backendMode,
          info: this.standaloneCdp.getInfo()
        };
      }

      case 'connect_cdp': {
        if (!params.cdpEndpoint) throw new Error('connect_cdp requires cdpEndpoint (port number or ws:// URL).');
        await this.standaloneCdp.connectEndpoint(params.cdpEndpoint, params.cdpHeaders);
        this.backendMode = 'standalone';
        this.emit('telemetry-update', this.getStatus());
        return { connected: true, backendMode: this.backendMode, info: this.standaloneCdp.getInfo() };
      }

      case 'auto_connect': {
        await this.standaloneCdp.autoConnect(params.cdpHeaders);
        this.backendMode = 'standalone';
        this.emit('telemetry-update', this.getStatus());
        return { connected: true, backendMode: this.backendMode, info: this.standaloneCdp.getInfo() };
      }

      case 'close_standalone': {
        await this.standaloneCdp.close();
        if (this.backendMode === 'standalone') this.backendMode = 'auto';
        this.emit('telemetry-update', this.getStatus());
        return { closed: true, backendMode: this.backendMode };
      }

      case 'set_backend': {
        const mode = params.backend;
        if (!['auto', 'extension', 'standalone'].includes(mode)) {
          throw new Error('backend must be "auto", "extension", or "standalone".');
        }
        this.backendMode = mode;
        return { backendMode: this.backendMode };
      }

      case 'confirm': {
        const approved = this.policyGate.consumeApproval(String(params.token));
        const res = await this.sendCommand(approved.action, { ...approved.params, _confirmedByToken: true }, timeoutMs);
        return { confirmed: true, token: approved.token, action: approved.action, result: res };
      }

      case 'deny':
        return this.policyGate.denyToken(String(params.token));

      case 'pending_confirmations':
        return { pending: this.policyGate.listPending() };

      case 'set_allowed_domains':
        this.policyGate.setAllowedDomains(Array.isArray(params.domains) ? params.domains : []);
        return { allowedDomains: this.policyGate.getAllowedDomains() };

      case 'profiles':
        return {
          profiles: MCP_PROFILES,
          totalTools: OPENGRAVITY_TOOLS.length
        };

      case 'doctor': {
        const browserExe = findBrowserExecutable();
        let axeAvailable = false;
        try {
          axeAvailable = loadVendoredAxeSource().length > 1000;
        } catch (_) {}

        return {
          healthy: Boolean(browserExe && axeAvailable),
          version: '4.0.0',
          nodeVersion: process.version,
          homeDir: getOpenGravityHome(),
          localBrowserExecutable: browserExe,
          vendoredAxeCore: axeAvailable,
          extensionConnected: this.getTargetSession() !== null,
          extensionSessionsCount: this.sessions.size,
          standaloneCdpActive: this.standaloneCdp.isActive(),
          backendMode: this.backendMode,
          allowedDomains: this.policyGate.getAllowedDomains(),
          savedAuthProfiles: this.vault.listProfiles().length,
          savedFlows: this.flowEngine.listFlows().length
        };
      }

      default:
        throw new Error(`Unsupported SESSION_VAULT operation '${op}'.`);
    }
  }

  private async forwardViaHttpProxy<T>(
    action: string,
    params: Record<string, any>,
    timeoutMs: number
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (process.env.OPENGRAVITY_TOKEN) {
        headers['Authorization'] = `Bearer ${process.env.OPENGRAVITY_TOKEN}`;
      }
      const res = await fetch(`http://127.0.0.1:${this.httpPort}/api/command`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, params }),
        signal: controller.signal
      });

      const payload: any = await res.json();
      if (!res.ok || !payload.success) {
        throw new Error(payload.error || `HTTP proxy failed with status ${res.status}`);
      }
      return payload.result as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private rejectPendingForSession(sessionId: string, reason: string) {
    for (const [reqId, pending] of this.pendingRequests.entries()) {
      if (pending.sessionId === sessionId) {
        clearTimeout(pending.timer);
        pending.logEntry.status = 'error';
        pending.logEntry.durationMs = Date.now() - pending.startedAt;
        pending.logEntry.error = reason;
        this.emit('command-updated', pending.logEntry);
        pending.reject(new Error(reason));
        this.pendingRequests.delete(reqId);
      }
    }
  }

  private rejectAllPending(reason: string) {
    for (const [reqId, pending] of this.pendingRequests.entries()) {
      clearTimeout(pending.timer);
      pending.logEntry.status = 'error';
      pending.logEntry.durationMs = Date.now() - pending.startedAt;
      pending.logEntry.error = reason;
      pending.reject(new Error(reason));
      this.pendingRequests.delete(reqId);
    }
  }

  private handleExtensionMessage(session: BrowserSession, msg: any) {
    session.lastPingAt = Date.now();
    this.activeSessionId = session.sessionId;

    if (msg.type === 'PING') {
      session.socket.send(JSON.stringify({ type: 'PONG', timestamp: session.lastPingAt }));
      return;
    }

    if (msg.type === 'RESPONSE' && msg.requestId) {
      const pending = this.pendingRequests.get(msg.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingRequests.delete(msg.requestId);
        pending.logEntry.durationMs = Date.now() - pending.startedAt;

        if (msg.success) {
          pending.logEntry.status = 'success';
          this.emit('command-updated', pending.logEntry);
          pending.resolve(msg.data);
        } else {
          const errMsg = msg.error || 'Command failed in browser extension';
          pending.logEntry.status = 'error';
          pending.logEntry.error = errMsg;
          this.emit('command-updated', pending.logEntry);
          pending.reject(new Error(errMsg));
        }
      }
    } else if (msg.type === 'HANDSHAKE') {
      session.extensionVersion = msg.extensionVersion || '4.0.0';
      session.userAgent = msg.userAgent || 'Chromium';
      console.log(`[OpenGravity] Handshake established (${session.sessionId}, Extension v${session.extensionVersion})`);
      this.emit('telemetry-update', this.getStatus());
    }
  }

  public async stop(): Promise<void> {
    this.rejectAllPending('Relay server shutting down');
    await this.standaloneCdp.close().catch(() => {});
    return new Promise((resolve) => {
      if (this.wss) {
        const wss = this.wss;
        this.wss = null;
        for (const s of this.sessions.values()) {
          try {
            s.socket.terminate();
          } catch (_) {}
        }
        this.sessions.clear();
        wss.close(() => resolve());
      } else {
        resolve();
      }
    });
  }
}
