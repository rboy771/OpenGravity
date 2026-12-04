/**
 * OpenGravity v4.0 HTTP-Promoted Saved Flows Engine
 * Records UI interactions + first-party JSON API requests, redacts auth/CSRF secrets,
 * parameterizes inputs, and replays over Direct HTTP -> In-Page Fetch -> UI Batch Replay,
 * verifying response JSON shape to detect API drift.
 */

import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { getOpenGravityHome } from './security.js';

export interface RecordedApiCall {
  id: string;
  url: string;
  method: string;
  requestHeaders?: Record<string, string>;
  requestBody?: string;
  status?: number;
  responseContentType?: string;
  responseJsonSample?: any;
}

export interface SavedFlowSpec {
  version: 1;
  name: string;
  description?: string;
  origin: string;
  startUrl: string;
  reach: 'public' | 'loopback' | 'local';
  verified: boolean;
  preferredTier: 'http' | 'in_page' | 'ui_replay';
  params: string[];
  writes: { id: string; method: string; url: string }[];
  apiSteps: {
    id: string;
    method: string;
    urlTemplate: string;
    headers: Record<string, string>;
    bodyTemplate?: string;
    isWrite: boolean;
    expectedKeys: string[];
  }[];
  uiSteps: { action: string; params: Record<string, any> }[];
  createdAt: string;
  updatedAt: string;
}

const SECRET_HEADER_RE = /^(authorization|cookie|set-cookie|x-csrf-token|x-xsrf-token|x-api-key|proxy-authorization)$/i;
const SECRET_KEY_RE = /(password|passwd|secret|apikey|api_key|csrf|xsrf|access_token|refresh_token|signature|private_key)/i;

function classifyHostReach(hostname: string): 'public' | 'loopback' | 'local' {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return 'loopback';
  if (
    h.endsWith('.local') ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
  ) {
    return 'local';
  }
  return 'public';
}

function isLinkLocalOrMetadataIp(ip: string): boolean {
  return /^169\.254\./.test(ip) || /^fe80:/i.test(ip) || ip === '100.100.100.200';
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (ip === '127.0.0.1' || ip === '::1' || /^127\./.test(ip)) return true;
  if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (/^fc00:/i.test(ip) || /^fd00:/i.test(ip)) return true;
  return false;
}

async function verifyTargetReach(urlStr: string, allowedReach: 'public' | 'loopback' | 'local'): Promise<void> {
  const u = new URL(urlStr);
  const host = u.hostname;

  if (net.isIP(host)) {
    if (isLinkLocalOrMetadataIp(host)) {
      throw new Error(`address_refused: Target ${host} is a link-local or cloud metadata address.`);
    }
    if (allowedReach === 'public' && isPrivateOrLoopbackIp(host)) {
      throw new Error(`address_refused: Public flow refused non-public address ${host}.`);
    }
    return;
  }

  if (host === 'localhost') {
    if (allowedReach !== 'loopback') {
      throw new Error('address_refused: Public flow cannot target localhost.');
    }
    return;
  }

  const records = await dns.lookup(host, { all: true }).catch(() => []);
  for (const rec of records) {
    if (isLinkLocalOrMetadataIp(rec.address)) {
      throw new Error(`address_refused: Host ${host} resolved to link-local/metadata IP ${rec.address}.`);
    }
    if (allowedReach === 'public' && isPrivateOrLoopbackIp(rec.address)) {
      throw new Error(`address_refused: Host ${host} resolved to non-public address ${rec.address}.`);
    }
  }
}

function extractTopLevelKeys(val: any): string[] {
  if (Array.isArray(val)) {
    return val.length > 0 && val[0] && typeof val[0] === 'object' ? Object.keys(val[0]).sort() : [];
  }
  if (val && typeof val === 'object') {
    return Object.keys(val).sort();
  }
  return [];
}

function redactAndParameterize(rawStr: string, paramMap: Record<string, string>): string {
  let out = rawStr;
  for (const [paramName, literalVal] of Object.entries(paramMap)) {
    if (literalVal && literalVal.length >= 2) {
      out = out.split(literalVal).join(`{{${paramName}}}`);
      out = out.split(encodeURIComponent(literalVal)).join(`{{${paramName}}}`);
    }
  }
  out = out.replace(/([?&])(token|csrf|auth|apikey|api_key|signature|password)=([^&#]+)/gi, '$1$2=<redacted>');
  return out;
}

function substituteTemplate(template: string, params: Record<string, any>): string {
  return template.replace(/\{\{([a-zA-Z0-9_.-]+)\}\}/g, (_m, key) => {
    if (params[key] === undefined) {
      throw new Error(`Missing required flow parameter: '${key}'`);
    }
    return String(params[key]);
  });
}

function getByDotPath(obj: any, dotPath: string): any {
  return dotPath.split('.').reduce((acc, part) => (acc != null ? acc[part] : undefined), obj);
}

function projectFlowOutput(data: any, options: { where?: string; fields?: string[]; limit?: number }) {
  let target = data;
  if (!Array.isArray(target) && target && typeof target === 'object') {
    const arrayKey = Object.keys(target).find((k) => Array.isArray(target[k]));
    if (arrayKey && (options.where || options.limit || options.fields)) {
      target = target[arrayKey];
    }
  }

  if (Array.isArray(target)) {
    let items = [...target];
    if (options.where) {
      const eq = options.where.indexOf('=');
      if (eq > 0) {
        const field = options.where.slice(0, eq).trim();
        const expected = options.where.slice(eq + 1).trim();
        items = items.filter((row) => String(getByDotPath(row, field) ?? '') === expected);
      }
    }
    if (typeof options.limit === 'number' && options.limit > 0) {
      items = items.slice(0, options.limit);
    }
    if (options.fields && options.fields.length > 0) {
      items = items.map((row) => {
        const picked: Record<string, any> = {};
        for (const f of options.fields!) {
          picked[f] = getByDotPath(row, f);
        }
        return picked;
      });
    }
    return items;
  }

  if (options.fields && options.fields.length > 0 && target && typeof target === 'object') {
    const picked: Record<string, any> = {};
    for (const f of options.fields) {
      picked[f] = getByDotPath(target, f);
    }
    return picked;
  }

  return target;
}

export class FlowEngine {
  private getFlowsRoot(): string {
    const dir = path.join(getOpenGravityHome(), 'flows');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    return dir;
  }

  private getFlowFilePath(originHost: string, name: string): string {
    const safeHost = originHost.replace(/[^a-zA-Z0-9.-]/g, '_');
    const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.getFlowsRoot(), safeHost, `${safeName}.json`);
  }

  public saveFlow(input: {
    name: string;
    startUrl: string;
    description?: string;
    params?: Record<string, string>;
    apiCalls?: RecordedApiCall[];
    uiSteps?: { action: string; params: Record<string, any> }[];
  }): SavedFlowSpec {
    if (!input.name || !input.startUrl) {
      throw new Error('FlowEngine.saveFlow requires name and startUrl.');
    }
    const parsedStart = new URL(input.startUrl);
    const origin = parsedStart.origin;
    const hostReach = classifyHostReach(parsedStart.hostname);
    const paramMap = input.params || {};

    const writes: { id: string; method: string; url: string }[] = [];
    const apiSteps = (input.apiCalls || [])
      .filter((call) => {
        try {
          return new URL(call.url).origin === origin;
        } catch (_) {
          return false;
        }
      })
      .map((call, idx) => {
        const id = call.id || `s${idx + 1}`;
        const method = (call.method || 'GET').toUpperCase();
        const isWrite =
          method !== 'GET' && method !== 'HEAD'
            ? true
            : /\/(logout|signout|unsubscribe|delete|remove)(\/|$)/i.test(call.url);

        const cleanHeaders: Record<string, string> = {};
        for (const [hk, hv] of Object.entries(call.requestHeaders || {})) {
          if (SECRET_HEADER_RE.test(hk)) continue;
          if (/^(accept|content-type)$/i.test(hk)) {
            cleanHeaders[hk.toLowerCase()] = hv;
          }
        }

        const urlTemplate = redactAndParameterize(call.url, paramMap);
        let bodyTemplate: string | undefined;
        if (call.requestBody) {
          try {
            const parsedBody = JSON.parse(call.requestBody);
            for (const k of Object.keys(parsedBody)) {
              if (SECRET_KEY_RE.test(k)) {
                parsedBody[k] = '<redacted>';
              }
            }
            bodyTemplate = redactAndParameterize(JSON.stringify(parsedBody), paramMap);
          } catch (_) {
            bodyTemplate = redactAndParameterize(call.requestBody, paramMap);
          }
        }

        if (isWrite) {
          writes.push({ id, method, url: urlTemplate });
        }

        return {
          id,
          method,
          urlTemplate,
          headers: cleanHeaders,
          bodyTemplate,
          isWrite,
          expectedKeys: extractTopLevelKeys(call.responseJsonSample)
        };
      });

    const sanitizedUiSteps = (input.uiSteps || []).map((step) => {
      const p = { ...step.params };
      if (typeof p.text === 'string') {
        if (SECRET_KEY_RE.test(String(p.label || p.elementId || ''))) {
          p.text = '<redacted>';
        } else {
          p.text = redactAndParameterize(p.text, paramMap);
        }
      }
      return { action: step.action, params: p };
    });

    const discoveredParams = new Set<string>(Object.keys(paramMap));
    const fullSerialized = JSON.stringify({ apiSteps, sanitizedUiSteps });
    const paramTokenRe = /\{\{([a-zA-Z0-9_.-]+)\}\}/g;
    let m: RegExpExecArray | null;
    while ((m = paramTokenRe.exec(fullSerialized)) !== null) {
      discoveredParams.add(m[1]);
    }

    const now = new Date().toISOString();
    const spec: SavedFlowSpec = {
      version: 1,
      name: input.name,
      description: input.description,
      origin,
      startUrl: redactAndParameterize(input.startUrl, paramMap),
      reach: hostReach,
      verified: true,
      preferredTier: apiSteps.length > 0 ? 'http' : 'ui_replay',
      params: Array.from(discoveredParams),
      writes,
      apiSteps,
      uiSteps: sanitizedUiSteps,
      createdAt: now,
      updatedAt: now
    };

    const filePath = this.getFlowFilePath(parsedStart.hostname, input.name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(filePath, JSON.stringify(spec, null, 2), 'utf8');
    return spec;
  }

  public listFlows(originFilter?: string): SavedFlowSpec[] {
    const root = this.getFlowsRoot();
    if (!fs.existsSync(root)) return [];
    const results: SavedFlowSpec[] = [];
    for (const hostDir of fs.readdirSync(root)) {
      if (originFilter && !hostDir.toLowerCase().includes(originFilter.toLowerCase())) continue;
      const fullHostDir = path.join(root, hostDir);
      if (!fs.statSync(fullHostDir).isDirectory()) continue;
      for (const f of fs.readdirSync(fullHostDir)) {
        if (!f.endsWith('.json')) continue;
        try {
          const spec = JSON.parse(fs.readFileSync(path.join(fullHostDir, f), 'utf8')) as SavedFlowSpec;
          if (spec.version === 1) results.push(spec);
        } catch (_) {}
      }
    }
    return results;
  }

  public findFlow(name: string, originFilter?: string): { spec: SavedFlowSpec; filePath: string } {
    const all = this.listFlows(originFilter);
    const found = all.find((f) => f.name === name);
    if (!found) {
      throw new Error(`Saved flow '${name}' not found.`);
    }
    const host = new URL(found.origin).hostname;
    return { spec: found, filePath: this.getFlowFilePath(host, found.name) };
  }

  public deleteFlow(name: string, originFilter?: string) {
    const { filePath } = this.findFlow(name, originFilter);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return { deleted: true, name };
  }

  public async runFlow(
    name: string,
    options: {
      origin?: string;
      params?: Record<string, any>;
      allowWrite?: string | string[];
      where?: string;
      fields?: string[];
      limit?: number;
      timeoutMs?: number;
      inPageFetch?: (url: string, init: Record<string, any>) => Promise<{ status: number; json: any }>;
      uiReplay?: (steps: { action: string; params: Record<string, any> }[]) => Promise<any>;
    } = {}
  ) {
    const { spec, filePath } = this.findFlow(name, options.origin);
    const params = options.params || {};
    const timeoutMs = options.timeoutMs || 15000;

    // Gate writes unless explicitly authorized via allowWrite
    const allowedWriteIds = new Set<string>(
      options.allowWrite === 'all'
        ? spec.writes.map((w) => w.id)
        : Array.isArray(options.allowWrite)
        ? options.allowWrite
        : options.allowWrite
        ? [options.allowWrite]
        : []
    );

    for (const step of spec.apiSteps) {
      if (step.isWrite && !allowedWriteIds.has(step.id)) {
        throw new Error(
          `flow_write_blocked: Flow '${name}' contains write step '${step.id}' (${step.method} ${step.urlTemplate}). Pass allowWrite="all" or ["${step.id}"] to authorize.`
        );
      }
    }

    const markUnverified = () => {
      spec.verified = false;
      spec.updatedAt = new Date().toISOString();
      fs.writeFileSync(filePath, JSON.stringify(spec, null, 2), 'utf8');
    };

    const validateShape = (expectedKeys: string[], json: any): string[] => {
      if (!expectedKeys || expectedKeys.length === 0) return [];
      const actualKeys = new Set(extractTopLevelKeys(json));
      return expectedKeys.filter((k) => !actualKeys.has(k));
    };

    // Tier 1: Direct HTTP execution
    if (spec.apiSteps.length > 0) {
      let tier1FailedReason: string | null = null;
      let lastResponseData: any = null;

      for (const step of spec.apiSteps) {
        const resolvedUrl = substituteTemplate(step.urlTemplate, params);
        if (new URL(resolvedUrl).origin !== spec.origin) {
          throw new Error(`Origin mismatch in flow '${name}': ${resolvedUrl} leaves ${spec.origin}`);
        }
        await verifyTargetReach(resolvedUrl, spec.reach);

        const body = step.bodyTemplate ? substituteTemplate(step.bodyTemplate, params) : undefined;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const res = await fetch(resolvedUrl, {
            method: step.method,
            headers: step.headers,
            body,
            redirect: 'manual',
            signal: controller.signal
          });

          if (res.status === 429) {
            throw new Error(`rate_limited: HTTP 429 from ${resolvedUrl}`);
          }
          if (res.status === 401 || res.status === 403) {
            tier1FailedReason = 'auth_required';
            break;
          }
          if (!res.ok) {
            if (step.isWrite) {
              throw new Error(`outcome_unknown: Write step '${step.id}' returned HTTP ${res.status}; halting without retry.`);
            }
            tier1FailedReason = `http_${res.status}`;
            break;
          }

          const json = await res.json();
          const missingKeys = validateShape(step.expectedKeys, json);
          if (missingKeys.length > 0) {
            markUnverified();
            throw new Error(`drifted: Flow '${name}' response missing expected keys [${missingKeys.join(', ')}].`);
          }
          lastResponseData = json;
        } catch (err: any) {
          if (
            String(err.message).startsWith('address_refused:') ||
            String(err.message).startsWith('rate_limited:') ||
            String(err.message).startsWith('outcome_unknown:') ||
            String(err.message).startsWith('drifted:')
          ) {
            throw err;
          }
          tier1FailedReason = err.message || 'network_error';
          break;
        } finally {
          clearTimeout(timer);
        }
      }

      if (!tier1FailedReason) {
        return {
          flow: spec.name,
          tierUsed: 'http',
          verified: spec.verified,
          data: projectFlowOutput(lastResponseData, options)
        };
      }

      // Tier 2: In-page fetch fallback (reuses browser session cookies)
      if (options.inPageFetch) {
        let tier2Failed = false;
        let lastTier2Data: any = null;
        for (const step of spec.apiSteps) {
          const resolvedUrl = substituteTemplate(step.urlTemplate, params);
          const body = step.bodyTemplate ? substituteTemplate(step.bodyTemplate, params) : undefined;
          try {
            const res = await options.inPageFetch(resolvedUrl, {
              method: step.method,
              headers: step.headers,
              body
            });
            if (res.status === 401 || res.status === 403) {
              throw new Error(`auth_expired: Session returned HTTP ${res.status} on ${resolvedUrl}`);
            }
            if (res.status < 200 || res.status >= 300) {
              tier2Failed = true;
              break;
            }
            const missingKeys = validateShape(step.expectedKeys, res.json);
            if (missingKeys.length > 0) {
              markUnverified();
              throw new Error(`drifted: In-page response missing keys [${missingKeys.join(', ')}].`);
            }
            lastTier2Data = res.json;
          } catch (err: any) {
            if (String(err.message).startsWith('auth_expired:') || String(err.message).startsWith('drifted:')) {
              throw err;
            }
            tier2Failed = true;
            break;
          }
        }

        if (!tier2Failed) {
          return {
            flow: spec.name,
            tierUsed: 'in_page',
            verified: spec.verified,
            data: projectFlowOutput(lastTier2Data, options)
          };
        }
      }
    }

    // Tier 3: UI Step Replay Fallback
    if (spec.uiSteps.length > 0 && options.uiReplay) {
      const hydratedSteps = spec.uiSteps.map((s) => {
        const p = { ...s.params };
        if (typeof p.text === 'string' && p.text.includes('{{')) {
          p.text = substituteTemplate(p.text, params);
        }
        return { action: s.action, params: p };
      });
      const replayResult = await options.uiReplay(hydratedSteps);
      return {
        flow: spec.name,
        tierUsed: 'ui_replay',
        verified: spec.verified,
        data: replayResult
      };
    }

    throw new Error(`Flow '${name}' could not complete across HTTP, in-page, or UI replay tiers.`);
  }
}
