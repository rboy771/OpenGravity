/**
 * OpenGravity v4.0 Security, Encrypted Auth Vault, Session State Store & Policy Engine
 * - AES-256-GCM encrypted credential vault & session state files
 * - Nonce-delimited untrusted content boundaries (indirect prompt-injection defense)
 * - Domain allowlist containment & max-output truncation
 * - Declarative action policy & orchestrator confirmation tokens (c_<id>)
 * - Secret-safe cURL / Cookie header / JSON cookie file parser
 */

import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface AuthProfile {
  name: string;
  url: string;
  username: string;
  password: string;
  usernameSelector?: string;
  passwordSelector?: string;
  submitSelector?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ActionPolicyConfig {
  default: 'allow' | 'deny';
  allow?: string[];
  deny?: string[];
}

export interface PendingConfirmation {
  token: string;
  action: string;
  category: string;
  params: Record<string, any>;
  createdAt: number;
  expiresAt: number;
  status: 'pending' | 'approved' | 'denied';
}

export interface ParsedCookieInput {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
  expires?: number;
}

export function getOpenGravityHome(): string {
  const custom = process.env.OPENGRAVITY_HOME;
  const dir = custom ? path.resolve(custom) : path.join(os.homedir(), '.opengravity');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function resolveMasterKey(): Buffer {
  const envKey = process.env.OPENGRAVITY_ENCRYPTION_KEY || process.env.AGENT_BROWSER_ENCRYPTION_KEY;
  if (envKey) {
    if (/^[0-9a-fA-F]{64}$/.test(envKey.trim())) {
      return Buffer.from(envKey.trim(), 'hex');
    }
    return crypto.createHash('sha256').update(envKey).digest();
  }

  const keyPath = path.join(getOpenGravityHome(), 'master.key');
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, 'utf8').trim();
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
  }

  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return generated;
}

export function encryptJson(payload: unknown): string {
  const key = resolveMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: authTag.toString('base64'),
    data: encrypted.toString('base64')
  });
}

export function decryptJson<T = any>(serialized: string): T {
  const parsed = JSON.parse(serialized);
  if (parsed && parsed.v === 1 && parsed.alg === 'aes-256-gcm') {
    const key = resolveMasterKey();
    const iv = Buffer.from(parsed.iv, 'base64');
    const tag = Buffer.from(parsed.tag, 'base64');
    const ciphertext = Buffer.from(parsed.data, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as T;
  }
  return parsed as T;
}

/* --------------------------------------------------------------------------
   AES-256-GCM Encrypted Auth Vault
   -------------------------------------------------------------------------- */

export class AuthVault {
  private getVaultPath(): string {
    return path.join(getOpenGravityHome(), 'auth-vault.enc');
  }

  private readAll(): Record<string, AuthProfile> {
    const vaultPath = this.getVaultPath();
    if (!fs.existsSync(vaultPath)) return {};
    try {
      return decryptJson<Record<string, AuthProfile>>(fs.readFileSync(vaultPath, 'utf8'));
    } catch (err: any) {
      throw new Error(`Failed to decrypt OpenGravity Auth Vault: ${err.message}`);
    }
  }

  private writeAll(profiles: Record<string, AuthProfile>): void {
    const vaultPath = this.getVaultPath();
    fs.writeFileSync(vaultPath, encryptJson(profiles), { encoding: 'utf8', mode: 0o600 });
  }

  public saveProfile(input: {
    name: string;
    url: string;
    username: string;
    password: string;
    usernameSelector?: string;
    passwordSelector?: string;
    submitSelector?: string;
  }) {
    if (!input.name || !input.url || !input.username || !input.password) {
      throw new Error('AuthVault.saveProfile requires name, url, username, and password.');
    }
    const all = this.readAll();
    const now = new Date().toISOString();
    all[input.name] = {
      name: input.name,
      url: input.url,
      username: input.username,
      password: input.password,
      usernameSelector: input.usernameSelector,
      passwordSelector: input.passwordSelector,
      submitSelector: input.submitSelector,
      createdAt: all[input.name]?.createdAt || now,
      updatedAt: now
    };
    this.writeAll(all);
    return {
      saved: true,
      name: input.name,
      url: input.url,
      username: input.username,
      encrypted: true
    };
  }

  public listProfiles() {
    const all = this.readAll();
    return Object.values(all).map((p) => ({
      name: p.name,
      url: p.url,
      username: p.username,
      updatedAt: p.updatedAt
    }));
  }

  public showProfile(name: string) {
    const p = this.readAll()[name];
    if (!p) throw new Error(`Auth profile '${name}' not found in vault.`);
    return {
      name: p.name,
      url: p.url,
      username: p.username,
      passwordRedacted: true,
      usernameSelector: p.usernameSelector,
      passwordSelector: p.passwordSelector,
      submitSelector: p.submitSelector,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt
    };
  }

  public deleteProfile(name: string) {
    const all = this.readAll();
    if (!all[name]) {
      return { deleted: false, name };
    }
    delete all[name];
    this.writeAll(all);
    return { deleted: true, name };
  }

  public getSecretProfile(name: string): AuthProfile {
    const p = this.readAll()[name];
    if (!p) throw new Error(`Auth profile '${name}' not found in vault.`);
    return p;
  }
}

/* --------------------------------------------------------------------------
   Encrypted Session State Store (Cookies + Origin Storage)
   -------------------------------------------------------------------------- */

export class SessionStateStore {
  private getStatesDir(): string {
    const dir = path.join(getOpenGravityHome(), 'states');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    return dir;
  }

  private resolveStatePath(nameOrPath: string): string {
    if (nameOrPath.includes('/') || nameOrPath.includes('\\') || nameOrPath.endsWith('.json') || nameOrPath.endsWith('.enc')) {
      return path.resolve(nameOrPath);
    }
    const safeName = nameOrPath.replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.getStatesDir(), `${safeName}.enc`);
  }

  public save(nameOrPath: string, statePayload: Record<string, any>, encrypt = true) {
    const filePath = this.resolveStatePath(nameOrPath);
    const parent = path.dirname(filePath);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    }
    const serialized = encrypt ? encryptJson(statePayload) : JSON.stringify(statePayload, null, 2);
    fs.writeFileSync(filePath, serialized, { encoding: 'utf8', mode: 0o600 });
    return {
      saved: true,
      path: filePath,
      encrypted: encrypt,
      cookiesCount: Array.isArray(statePayload.cookies) ? statePayload.cookies.length : 0,
      originsCount: statePayload.origins ? Object.keys(statePayload.origins).length : 0
    };
  }

  public load(nameOrPath: string): Record<string, any> {
    const filePath = this.resolveStatePath(nameOrPath);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Saved state file not found: ${filePath}`);
    }
    return decryptJson<Record<string, any>>(fs.readFileSync(filePath, 'utf8'));
  }

  public list(): string[] {
    return fs.readdirSync(this.getStatesDir()).map((f) => f.replace(/\.enc$/, ''));
  }

  public delete(nameOrPath: string) {
    const filePath = this.resolveStatePath(nameOrPath);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return { deleted: true, path: filePath };
    }
    return { deleted: false, path: filePath };
  }
}

/* --------------------------------------------------------------------------
   Secret-Safe cURL / Cookie Header / JSON Cookie Parser
   -------------------------------------------------------------------------- */

export function parseCookiesFromFile(filePath: string, defaultDomain?: string): ParsedCookieInput[] {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Cookie import file not found: ${resolved}`);
  }
  const raw = fs.readFileSync(resolved, 'utf8').trim();
  if (!raw) {
    throw new Error('Cookie import file is empty.');
  }

  let inferredDomain = defaultDomain;
  if (!inferredDomain) {
    const urlMatch = raw.match(/curl\s+(?:-[^\s]+\s+)*['"]?(https?:\/\/[^'"\s]+)/i);
    if (urlMatch?.[1]) {
      try {
        inferredDomain = new URL(urlMatch[1]).hostname;
      } catch (_) {}
    }
  }

  // 1. JSON array format
  if (raw.startsWith('[')) {
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return arr
          .filter((c) => c && typeof c.name === 'string' && c.value !== undefined)
          .map((c) => ({
            name: c.name,
            value: String(c.value),
            domain: c.domain || inferredDomain,
            path: c.path || '/',
            secure: c.secure,
            httpOnly: c.httpOnly,
            sameSite: c.sameSite
          }));
      }
    } catch (_) {
      throw new Error('Invalid JSON cookie array in cookie import file.');
    }
  }

  // 2. cURL dump (-H 'Cookie: ...' or -b '...' / --cookie '...')
  const cookieHeaderSegments: string[] = [];
  const headerRe = /(?:-H|--header)\s+['"]cookie:\s*([^'"]+)['"]/gi;
  let m: RegExpExecArray | null;
  while ((m = headerRe.exec(raw)) !== null) {
    cookieHeaderSegments.push(m[1]);
  }
  const flagRe = /(?:-b|--cookie)\s+['"]([^'"]+)['"]/gi;
  while ((m = flagRe.exec(raw)) !== null) {
    cookieHeaderSegments.push(m[1]);
  }

  // 3. Bare Cookie header or semicolon-delimited string
  if (cookieHeaderSegments.length === 0) {
    const cleaned = raw.replace(/^cookie:\s*/i, '').trim();
    cookieHeaderSegments.push(cleaned);
  }

  const parsed: ParsedCookieInput[] = [];
  for (const seg of cookieHeaderSegments) {
    for (const pair of seg.split(';')) {
      const trimmed = pair.trim();
      if (!trimmed) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = trimmed.slice(0, eqIdx).trim();
      const value = trimmed.slice(eqIdx + 1).trim();
      if (name) {
        parsed.push({
          name,
          value,
          domain: inferredDomain,
          path: '/'
        });
      }
    }
  }

  if (parsed.length === 0) {
    throw new Error('No valid cookies found in import file.');
  }

  return parsed;
}

/* --------------------------------------------------------------------------
   Untrusted Content Boundaries, Output Truncation & Domain Containment
   -------------------------------------------------------------------------- */

const SESSION_NONCE = crypto.randomBytes(8).toString('hex');

export function shouldWrapBoundaries(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  const env = (process.env.OPENGRAVITY_CONTENT_BOUNDARIES || process.env.AGENT_BROWSER_CONTENT_BOUNDARIES || '').toLowerCase();
  return env === '1' || env === 'true';
}

export function getMaxOutputChars(override?: number): number {
  if (typeof override === 'number' && override > 0) return override;
  const envVal = Number(process.env.OPENGRAVITY_MAX_OUTPUT || process.env.AGENT_BROWSER_MAX_OUTPUT);
  return Number.isFinite(envVal) && envVal > 0 ? envVal : 50000;
}

export function truncateOutput(text: string, maxChars?: number): string {
  const limit = getMaxOutputChars(maxChars);
  if (text.length <= limit) return text;
  const omitted = text.length - limit;
  return `${text.slice(0, limit)}\n...[truncated ${omitted} chars by OpenGravity maxOutput]`;
}

export function wrapUntrustedContent(text: string, source: string, forceEnable?: boolean, maxChars?: number): string {
  const truncated = truncateOutput(text, maxChars);
  if (!shouldWrapBoundaries(forceEnable)) return truncated;
  return `<<<UNTRUSTED_PAGE_CONTENT nonce="${SESSION_NONCE}" source="${source}">>>\n${truncated}\n<<<END_UNTRUSTED_PAGE_CONTENT nonce="${SESSION_NONCE}">>>`;
}

export function getConfiguredAllowedDomains(): string[] {
  const raw = process.env.OPENGRAVITY_ALLOWED_DOMAINS || process.env.AGENT_BROWSER_ALLOWED_DOMAINS || '';
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isDomainAllowed(urlStr: string, runtimePatterns?: string[]): boolean {
  const patterns = (runtimePatterns && runtimePatterns.length > 0 ? runtimePatterns : getConfiguredAllowedDomains()).map((p) =>
    p.toLowerCase()
  );
  if (patterns.length === 0) return true;
  if (!urlStr || urlStr === 'about:blank') return true;

  let host = '';
  try {
    const parsed = new URL(urlStr.includes('://') ? urlStr : `https://${urlStr}`);
    if (parsed.protocol === 'about:') return true;
    host = parsed.hostname.toLowerCase();
  } catch (_) {
    return false;
  }

  return patterns.some((pattern) => {
    if (pattern === '*') return true;
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(2);
      return host === suffix || host.endsWith(`.${suffix}`);
    }
    return host === pattern;
  });
}

/* --------------------------------------------------------------------------
   Declarative Action Policy & Confirmation Token Engine
   -------------------------------------------------------------------------- */

const ACTION_CATEGORY_MAP: Record<string, string> = {
  NAVIGATE: 'navigate',
  OPEN_TAB: 'navigate',
  RELOAD_PAGE: 'navigate',
  HISTORY_BACK: 'navigate',
  HISTORY_FORWARD: 'navigate',
  CLICK_ELEMENT: 'click',
  CLICK_COORDINATES: 'click',
  TYPE_TEXT: 'fill',
  SELECT_OPTION: 'fill',
  SET_CHECKBOX: 'fill',
  AUTOFILL_FORM: 'fill',
  UPLOAD_FILE: 'upload',
  EXECUTE_SCRIPT: 'eval',
  NETWORK_ROUTE: 'network',
  NETWORK_INSPECT: 'network',
  COOKIES_STORAGE: 'state',
  SESSION_VAULT: 'vault',
  FLOW_MANAGER: 'flow'
};

export class ActionPolicyGate {
  private pending = new Map<string, PendingConfirmation>();
  private runtimeAllowedDomains: string[] = [];
  private runtimeConfirmCategories = new Set<string>();

  constructor() {
    const envConfirm = process.env.OPENGRAVITY_CONFIRM_ACTIONS || process.env.AGENT_BROWSER_CONFIRM_ACTIONS || '';
    for (const item of envConfirm.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
      this.runtimeConfirmCategories.add(item);
    }
  }

  public setAllowedDomains(domains: string[]) {
    this.runtimeAllowedDomains = domains.map((d) => d.trim().toLowerCase()).filter(Boolean);
  }

  public getAllowedDomains(): string[] {
    return this.runtimeAllowedDomains.length > 0 ? this.runtimeAllowedDomains : getConfiguredAllowedDomains();
  }

  public setConfirmCategories(categories: string[]) {
    this.runtimeConfirmCategories = new Set(categories.map((c) => c.trim().toLowerCase()).filter(Boolean));
  }

  public getCategory(action: string): string {
    return ACTION_CATEGORY_MAP[action.toUpperCase()] || 'read';
  }

  private loadPolicyFile(): ActionPolicyConfig | null {
    const policyPath = process.env.OPENGRAVITY_ACTION_POLICY || process.env.AGENT_BROWSER_ACTION_POLICY;
    if (!policyPath) return null;
    const resolved = path.resolve(policyPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Action policy file missing at ${resolved}; commands are blocked until resolved.`);
    }
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    if (!parsed || (parsed.default !== 'allow' && parsed.default !== 'deny')) {
      throw new Error(`Invalid action policy file at ${resolved}: expected {"default": "allow"|"deny"}.`);
    }
    return parsed as ActionPolicyConfig;
  }

  public checkAction(
    action: string,
    params: Record<string, any>
  ): { allowed: true } | { allowed: false; reason: string; confirmationRequired?: PendingConfirmation } {
    const normalized = action.toUpperCase();
    if (normalized === 'CONFIRM_ACTION') return { allowed: true };

    // 1. Domain containment check for URL-accepting actions
    const candidateUrls = [params?.url, params?.url1, params?.url2].filter((u) => typeof u === 'string' && u.length > 0);
    const allowedDomains = this.getAllowedDomains();
    for (const u of candidateUrls) {
      if (!isDomainAllowed(u, allowedDomains)) {
        return {
          allowed: false,
          reason: `Navigation blocked by allowedDomains containment: '${u}' is outside [${allowedDomains.join(', ')}].`
        };
      }
    }

    // 2. Declarative Policy Check
    const category = this.getCategory(normalized);
    const policy = this.loadPolicyFile();
    if (policy) {
      const allowSet = new Set((policy.allow || []).map((s) => s.toLowerCase()));
      const denySet = new Set((policy.deny || []).map((s) => s.toLowerCase()));
      if (denySet.has(category) || denySet.has(normalized.toLowerCase())) {
        return { allowed: false, reason: `Action '${normalized}' (category '${category}') denied by action policy.` };
      }
      if (policy.default === 'deny' && allowSet.size > 0 && !allowSet.has(category) && !allowSet.has(normalized.toLowerCase())) {
        return { allowed: false, reason: `Action '${normalized}' (category '${category}') is not in policy allowlist.` };
      }
    }

    // 3. Confirmation Token Check
    if (
      !params?._confirmedByToken &&
      (this.runtimeConfirmCategories.has(category) || this.runtimeConfirmCategories.has(normalized.toLowerCase()))
    ) {
      this.cleanupExpired();
      const token = `c_${crypto.randomBytes(4).toString('hex')}`;
      const now = Date.now();
      const entry: PendingConfirmation = {
        token,
        action: normalized,
        category,
        params: { ...params },
        createdAt: now,
        expiresAt: now + 60_000,
        status: 'pending'
      };
      this.pending.set(token, entry);
      return {
        allowed: false,
        reason: `Confirmation required for '${normalized}' (category '${category}'). Approve with token '${token}' within 60s.`,
        confirmationRequired: entry
      };
    }

    return { allowed: true };
  }

  private cleanupExpired() {
    const now = Date.now();
    for (const [token, item] of this.pending.entries()) {
      if (now > item.expiresAt && item.status === 'pending') {
        item.status = 'denied';
        this.pending.delete(token);
      }
    }
  }

  public consumeApproval(token: string): PendingConfirmation {
    this.cleanupExpired();
    const item = this.pending.get(token);
    if (!item || item.status !== 'pending') {
      throw new Error(`Confirmation token '${token}' is invalid, expired, or already resolved.`);
    }
    item.status = 'approved';
    this.pending.delete(token);
    return item;
  }

  public denyToken(token: string) {
    const item = this.pending.get(token);
    if (!item) {
      return { denied: false, token };
    }
    item.status = 'denied';
    this.pending.delete(token);
    return { denied: true, token, action: item.action };
  }

  public listPending(): PendingConfirmation[] {
    this.cleanupExpired();
    return Array.from(this.pending.values());
  }
}
