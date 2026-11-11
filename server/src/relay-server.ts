/**
 * OpenGravity Relay WebSocket Server v3.0.0
 * Listens on ws://127.0.0.1:9223 for incoming Chrome Extension connections,
 * supports multiple concurrent browser profiles/sessions, manages request-response correlation,
 * emits real-time telemetry events for SSE streaming, and automatically falls back
 * to HTTP proxy mode when a primary relay is already active.
 */

import { WebSocketServer, WebSocket } from 'ws';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';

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

export class OpenGravityRelayServer extends EventEmitter {
  private wss: WebSocketServer | null = null;
  private sessions = new Map<string, BrowserSession>();
  private activeSessionId: string | null = null;
  private sessionCounter = 0;
  private pendingRequests = new Map<string, PendingRequest>();
  private commandHistory: CommandLogEntry[] = [];
  private readonly maxHistory = 100;
  private requestCounter = 0;
  private port: number;
  private httpPort: number;
  private proxyMode = false;

  constructor(port = 9223, httpPort = 9224) {
    super();
    this.port = port;
    this.httpPort = httpPort;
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
            extensionVersion: '3.0.0',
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
    return this.getTargetSession() !== null;
  }

  public getSessions() {
    return Array.from(this.sessions.values()).map((s) => ({
      sessionId: s.sessionId,
      active: s.sessionId === this.activeSessionId,
      connectedAt: new Date(s.connectedAt).toISOString(),
      uptimeSeconds: Math.floor((Date.now() - s.connectedAt) / 1000),
      lastPingAt: new Date(s.lastPingAt).toISOString(),
      extensionVersion: s.extensionVersion,
      userAgent: s.userAgent
    }));
  }

  public getStatus() {
    const active = this.getTargetSession();
    return {
      connected: active !== null,
      proxyMode: this.proxyMode,
      wsPort: this.port,
      httpPort: this.httpPort,
      activeSessionId: active?.sessionId || null,
      connectedSessionsCount: this.sessions.size,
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

  public async sendCommand<T = any>(
    action: string,
    params: Record<string, any> = {},
    timeoutMs = 20000
  ): Promise<T> {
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

    if (action === 'UPLOAD_FILE') {
      params = hydrateFileUpload(params);
    } else if (action === 'BATCH_EXECUTE') {
      const list = Array.isArray(params?.steps) ? params.steps : Array.isArray(params?.tasks) ? params.tasks : null;
      if (list) {
        const hydratedList = list.map((step: any) => {
          if (String(step?.action || '').toUpperCase() === 'UPLOAD_FILE') {
            return { ...step, params: hydrateFileUpload(step.params || step) };
          }
          return step;
        });
        params = { ...params, steps: hydratedList };
      }
    }

    if (this.proxyMode) {
      return this.forwardViaHttpProxy<T>(action, params, timeoutMs);
    }

    const session = this.getTargetSession(params?.sessionId);
    if (!session) {
      return Promise.reject(
        new Error('OpenGravity browser extension is not connected. Verify the extension is loaded and active in Chrome.')
      );
    }

    const requestId = `og_req_${++this.requestCounter}`;
    const startedAt = Date.now();

    const logEntry: CommandLogEntry = {
      requestId,
      sessionId: session.sessionId,
      action,
      params: { ...params },
      status: 'pending',
      startedAt: new Date(startedAt).toISOString(),
      durationMs: null
    };

    this.commandHistory.unshift(logEntry);
    if (this.commandHistory.length > this.maxHistory) {
      this.commandHistory.pop();
    }
    this.emit('command-updated', logEntry);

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

  private async forwardViaHttpProxy<T>(
    action: string,
    params: Record<string, any>,
    timeoutMs: number
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`http://127.0.0.1:${this.httpPort}/api/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
      session.extensionVersion = msg.extensionVersion || '3.0.0';
      session.userAgent = msg.userAgent || 'Chromium';
      console.log(`[OpenGravity] Handshake established (${session.sessionId}, Extension v${session.extensionVersion})`);
      this.emit('telemetry-update', this.getStatus());
    }
  }

  public stop(): Promise<void> {
    this.rejectAllPending('Relay server shutting down');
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
