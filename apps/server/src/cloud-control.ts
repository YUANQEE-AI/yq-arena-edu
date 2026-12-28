import crypto from 'node:crypto';
import type { LookupAddress, LookupOptions } from 'node:dns';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { canonicalJson } from '@yq-edu/shared';
import { verifyCanonical, verifySignedLicenseFile, verifySignedTeacherRoster } from './crypto.js';
import type { ArenaDatabase } from './db.js';

export const DEFAULT_OFFICIAL_HQ_API_URL = 'https://edu.arena.yuanqee.cn/master/api/v1';
export const DEFAULT_ALLOWED_HQ_HOSTS = ['edu.arena.yuanqee.cn'] as const;

export function getAllowedHqHosts(): string[] {
  const allowed = new Set<string>(DEFAULT_ALLOWED_HQ_HOSTS);
  const extra = (process.env.YQ_ALLOWED_HQ_HOSTS ?? '').trim();
  if (extra) {
    for (const part of extra.split(',')) {
      const normalized = part.trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');
      if (normalized) allowed.add(normalized);
    }
  }
  return Array.from(allowed);
}

export function isAllowedOfficialHqHost(urlOrHost: string): boolean {
  let host = String(urlOrHost ?? '').trim();
  if (!host) return false;
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname;
    } catch {
      return false;
    }
  }
  const normalized = host.trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');
  if (!normalized) return false;
  return getAllowedHqHosts().includes(normalized);
}

function isPrivateIpv4Octets(a: number, b: number, c = 0, d = 0): boolean {
  if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) return true;
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT RFC6598)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a >= 224) return true; // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved/broadcast)
  return false;
}

function parseIpv6ToGroups(raw: string): number[] | null {
  let s = raw.split('%')[0].trim().toLowerCase();
  if (!s) return null;

  // Handle embedded dotted-quad IPv4 suffix (e.g. ::ffff:127.0.0.1, ::127.0.0.1, 64:ff9b::10.0.0.1)
  const lastColon = s.lastIndexOf(':');
  if (lastColon !== -1 && s.slice(lastColon + 1).includes('.')) {
    const ipv4Part = s.slice(lastColon + 1);
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ipv4Part);
    if (!m) return null;
    const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (octets.some((n) => n > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const dblIdx = s.indexOf('::');
  if (dblIdx !== -1) {
    if (s.indexOf('::', dblIdx + 2) !== -1) return null; // multiple :: invalid
    const leftRaw = s.slice(0, dblIdx);
    const rightRaw = s.slice(dblIdx + 2);
    const left = leftRaw ? leftRaw.split(':') : [];
    const right = rightRaw ? rightRaw.split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    const all = [...left, ...Array<string>(missing).fill('0'), ...right];
    const groups: number[] = [];
    for (const part of all) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
    return groups.length === 8 ? groups : null;
  }

  const parts = s.split(':');
  if (parts.length !== 8) return null;
  const groups: number[] = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

export function isPrivateOrLoopbackHost(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }

  // IPv4 dotted-quad check (WHATWG URL normalizes decimal/octal/hex IPv4 into dotted-quad)
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    return isPrivateIpv4Octets(
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4]),
    );
  }

  // Full IPv6 classification (loopback / unspecified / link-local / site-local / ULA / multicast / NAT64 / v4-mapped / v4-translated / v4-compatible)
  if (host.includes(':')) {
    const g = parseIpv6ToGroups(host);
    if (!g) return true; // fail-closed on malformed IPv6 literal
    const allZero = g.every((x) => x === 0);
    if (allZero) return true; // ::
    const isLoopback = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 1;
    if (isLoopback) return true; // ::1
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (g[0] === 0x2002) return true; // 2002::/16 6to4 (may embed private IPv4)
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 RFC 6666 discard-only
    // NAT64 well-known prefix 64:ff9b::/96 & local-use 64:ff9b:1::/48
    if (g[0] === 0x0064 && g[1] === 0xff9b && ((g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) || g[2] === 1)) {
      return true;
    }
    const isV4Mapped = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff;
    const isV4Translated = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0;
    const isV4Compatible = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
    if (isV4Mapped || isV4Translated || isV4Compatible) {
      const a = (g[6] >> 8) & 0xff;
      const b = g[6] & 0xff;
      const c = (g[7] >> 8) & 0xff;
      const d = g[7] & 0xff;
      return isPrivateIpv4Octets(a, b, c, d);
    }
  }

  return false;
}

export function validateHqApiUrl(
  rawUrl: string,
  productionMode: boolean,
): { ok: true; url: string } | { ok: false; message: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F\s]/.test(trimmed)) {
    return { ok: false, message: '官网总部总控地址包含空白或控制字符' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: '官网总部总控地址格式不正确，请填写有效的 http:// 或 https:// 地址' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: '官网总部总控地址仅允许使用 http:// 或 https:// 协议' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: '官网总部总控地址不允许包含内嵌账号密码凭据' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, message: '官网总部总控地址不允许包含查询参数或片段' };
  }

  const allowInsecure = process.env.YQ_ALLOW_INSECURE_HQ_URL === '1';
  if (productionMode && !allowInsecure) {
    if (parsed.protocol !== 'https:') {
      return { ok: false, message: '正式生产模式要求总部总控地址必须使用 HTTPS（https://）' };
    }
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return { ok: false, message: '正式生产模式禁止将总部总控地址指向本机回环、私网或内网域名' };
    }
    if (!isAllowedOfficialHqHost(parsed.hostname)) {
      return {
        ok: false,
        message: `正式生产模式仅允许连接官方白名单总部域名（${getAllowedHqHosts().join(' / ')}）`,
      };
    }
  }

  return { ok: true, url: parsed.toString().replace(/\/+$/, '') };
}

export interface ResolvedHostAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<ResolvedHostAddress[]>;

const defaultDnsLookup: DnsLookupFn = (hostname) =>
  dns.lookup(hostname, { all: true, verbatim: true }) as Promise<ResolvedHostAddress[]>;

export async function assertPublicResolvedHost(
  urlStr: string,
  productionMode: boolean,
  lookupFn: DnsLookupFn = defaultDnsLookup,
): Promise<{ ok: true; addresses: ResolvedHostAddress[] } | { ok: false; message: string }> {
  const allowInsecure = process.env.YQ_ALLOW_INSECURE_HQ_URL === '1';
  if (!productionMode || allowInsecure) {
    return { ok: true, addresses: [] };
  }
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return { ok: false, message: '总部总控地址格式无效' };
  }
  const host = parsed.hostname.trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (!host || isPrivateOrLoopbackHost(host)) {
    return { ok: false, message: '正式生产模式禁止连接回环、私网或保留地址' };
  }
  let records: ResolvedHostAddress[];
  try {
    records = await lookupFn(host);
  } catch {
    return { ok: false, message: `无法解析总部总控域名：${host}` };
  }
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, message: `总部总控域名未返回有效 IP 记录：${host}` };
  }
  const validated: ResolvedHostAddress[] = [];
  for (const rec of records) {
    if (!rec?.address || isPrivateOrLoopbackHost(rec.address)) {
      return {
        ok: false,
        message: `总部总控域名解析到受限私网或保留地址（${rec?.address ?? 'unknown'}），已触发 SSRF 防护拦截`,
      };
    }
    validated.push({ address: rec.address, family: rec.family === 6 ? 6 : 4 });
  }
  return { ok: true, addresses: validated };
}

export interface PinnedHttpRequestOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  redirect?: 'error';
  pinnedAddresses?: ResolvedHostAddress[];
}

export interface PinnedHttpResponse {
  ok: boolean;
  status: number;
  text: string;
  json(): unknown;
}

const MAX_HQ_RESPONSE_BYTES = 8 * 1024 * 1024;

/**
 * P1-12：使用已验证的 IP 列表绑定 node:http/node:https 连接（自定义 lookup + TLS SNI servername），
 * 彻底消除 dns.lookup -> fetch 二次解析导致的 DNS 重绑定 TOCTOU，同时禁止 3xx 重定向跟随。
 */
export function pinnedHttpRequest(
  urlStr: string,
  opts: PinnedHttpRequestOptions = {},
): Promise<PinnedHttpResponse> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(urlStr);
    } catch {
      reject(new Error('无效的 HQ 请求地址'));
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      reject(new Error(`不支持的协议：${parsed.protocol}`));
      return;
    }

    const isHttps = parsed.protocol === 'https:';
    const rawHost = parsed.hostname.replace(/^\[/, '').replace(/\]$/, '');
    const port = parsed.port ? Number(parsed.port) : isHttps ? 443 : 80;
    const reqHeaders: Record<string, string> = { ...(opts.headers ?? {}) };
    const bodyBuf = opts.body !== undefined ? Buffer.from(opts.body, 'utf8') : undefined;
    if (bodyBuf !== undefined && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-length')) {
      reqHeaders['Content-Length'] = String(bodyBuf.byteLength);
    }

    const pinned = opts.pinnedAddresses && opts.pinnedAddresses.length > 0 ? opts.pinnedAddresses : null;
    const customLookup: http.RequestOptions['lookup'] = pinned
      ? (
          _hostname: string,
          lookupOpts: LookupOptions,
          callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
        ) => {
          const cb = typeof lookupOpts === 'function' ? (lookupOpts as unknown as typeof callback) : callback;
          const wantAll = typeof lookupOpts === 'object' && lookupOpts !== null && Boolean(lookupOpts.all);
          if (wantAll) {
            cb(
              null,
              pinned.map((a) => ({ address: a.address, family: a.family })),
            );
            return;
          }
          const reqFamily = typeof lookupOpts === 'object' && lookupOpts !== null ? lookupOpts.family : undefined;
          const chosen =
            (reqFamily === 4 || reqFamily === 6 ? pinned.find((a) => a.family === reqFamily) : undefined) ?? pinned[0];
          cb(null, chosen.address, chosen.family);
        }
      : undefined;

    const reqOpts: https.RequestOptions = {
      protocol: parsed.protocol,
      hostname: rawHost,
      port,
      path: `${parsed.pathname}${parsed.search}`,
      method: opts.method ?? 'GET',
      headers: reqHeaders,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 6000),
      ...(customLookup ? { lookup: customLookup } : {}),
      ...(isHttps && net.isIP(rawHost) === 0 ? { servername: rawHost } : {}),
    };

    const transport = isHttps ? https : http;
    const req = transport.request(reqOpts, (res) => {
      const status = res.statusCode ?? 0;
      // 严禁自动跟随 3xx 重定向，防止重定向跳转到内网元数据或私网地址
      if (status >= 300 && status < 400) {
        res.destroy();
        reject(new Error(`HQ 请求收到禁止的重定向响应（HTTP ${status}）`));
        return;
      }
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      res.on('data', (chunk: Buffer | string) => {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        totalBytes += buf.byteLength;
        if (totalBytes > MAX_HQ_RESPONSE_BYTES) {
          res.destroy(new Error('HQ 响应体超出最大长度限制'));
          return;
        }
        chunks.push(buf);
      });
      res.on('error', (err) => reject(err));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          ok: status >= 200 && status < 300,
          status,
          text,
          json: () => JSON.parse(text),
        });
      });
    });

    req.on('error', (err) => reject(err));
    if (bodyBuf !== undefined) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

export const hqHttpTransport = {
  request: pinnedHttpRequest,
};

export function buildDeviceAuthHeaders(
  method: string,
  apiPath: string,
  serverSerial: string,
  secret: string | null,
  bodyJson?: string,
): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  let bodySha256: string | undefined;
  if (bodyJson !== undefined) {
    bodySha256 = crypto.createHash('sha256').update(bodyJson, 'utf8').digest('hex');
    headers['X-YQ-Body-SHA256'] = bodySha256;
  }
  if (secret) {
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = crypto.randomBytes(12).toString('hex');
    const canonical =
      bodySha256 !== undefined
        ? `${method.toUpperCase()}\n${apiPath}\n${ts}\n${nonce}\n${serverSerial.toUpperCase()}\n${bodySha256}`
        : `${method.toUpperCase()}\n${apiPath}\n${ts}\n${nonce}\n${serverSerial.toUpperCase()}`;
    const sig = crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
    headers['X-YQ-Timestamp'] = ts;
    headers['X-YQ-Nonce'] = nonce;
    headers['X-YQ-Signature'] = sig;
  }
  return headers;
}

export function verifyHqPublicKeySignature(
  pem: string,
  sigB64: unknown,
  rootPublicKeyPem: string,
): boolean {
  if (typeof sigB64 !== 'string' || !sigB64.trim()) return false;
  const cleanPem = pem.trim();
  const cleanSig = sigB64.trim();
  try {
    const rawOk = crypto.verify(
      null,
      Buffer.from(cleanPem, 'utf8'),
      rootPublicKeyPem,
      Buffer.from(cleanSig, 'base64'),
    );
    if (rawOk) return true;
  } catch {
    // fall through to canonical JSON check
  }
  return verifyCanonical({ hq_public_key_pem: cleanPem }, cleanSig, rootPublicKeyPem);
}

export interface CloudRenewalAlert {
  level: string;
  days_remaining: number;
  expire_at: string;
  sku?: string;
  license_type?: string;
  message?: string | null;
}

export interface CloudPolicyState {
  hq_connected: boolean;
  registered: boolean;
  locked: boolean;
  lock_reason: string | null;
  announcement: string | null;
  renewal_alert?: CloudRenewalAlert | null;
  synced_at: string | null;
  roster_requires_hmac: boolean;
  last_command_ack: {
    command_id: string;
    command_type: string;
    acked_at: string;
    message: string;
  } | null;
}

export interface CloudConfigSummary {
  hq_api_url: string;
  hq_sync_enabled: boolean;
  has_device_secret: boolean;
  device_secret_hint: string | null;
  has_hq_public_key: boolean;
  source: 'db' | 'env' | 'none';
}

export interface CloudSyncResult {
  ok: true;
  hq_connected: boolean;
  registered: boolean;
  synced_at: string;
  message: string;
  executed_commands: Array<{ command_id: string; command_type: string; status: string; message: string }>;
  license_updated: boolean;
  teachers_changed: number;
  cloud_policy: CloudPolicyState;
  hq_data: Record<string, unknown> | null;
}

export interface CloudControlHooks {
  onLockdownActivated?: (reason: string) => void;
  onPolicyChanged?: () => void;
  onUsersRevoked?: (uids: string[]) => void;
}

export function createCloudControlClient(
  db: ArenaDatabase,
  getOnlineSeatsCount: () => number,
  hooks?: CloudControlHooks,
) {
  const persisted = db.getPersistedCloudPolicy();
  const state: CloudPolicyState = {
    hq_connected: false,
    registered: persisted.registered,
    locked: persisted.locked,
    lock_reason: persisted.lock_reason,
    announcement: persisted.announcement,
    renewal_alert: null,
    synced_at: persisted.synced_at,
    roster_requires_hmac: false,
    last_command_ack: persisted.last_command_ack,
  };
  let lastSignedPolicyAt: string | null = persisted.last_signed_policy_at;
  let loginSyncCooldownUntil = 0;
  let inflightLoginSync: Promise<boolean> | null = null;
  let reloadEpoch = 0;
  let syncQueue: Promise<unknown> = Promise.resolve();
  let lastSyncedMeterLedgerId = (() => {
    try {
      const row = db.db
        .prepare("SELECT detail FROM audit_logs WHERE action = 'cloud_meter_reconciled' ORDER BY id DESC LIMIT 1")
        .get() as { detail?: string } | undefined;
      const m = row?.detail?.match(/ledger_(\d+)/);
      return m ? Number(m[1]) || 0 : 0;
    } catch {
      return 0;
    }
  })();

  const advanceLastSignedPolicyAt = (candidateIso: string) => {
    const candMs = Date.parse(candidateIso);
    if (!Number.isFinite(candMs)) return;
    const curMs = lastSignedPolicyAt ? Date.parse(lastSignedPolicyAt) : Number.NaN;
    if (!Number.isFinite(curMs) || candMs > curMs) {
      lastSignedPolicyAt = new Date(candMs).toISOString();
    }
  };

  const reloadFromDb = () => {
    reloadEpoch += 1;
    const fresh = db.getPersistedCloudPolicy();
    state.hq_connected = false;
    state.registered = fresh.registered;
    state.locked = fresh.locked;
    state.lock_reason = fresh.lock_reason;
    state.announcement = fresh.announcement;
    state.renewal_alert = null;
    state.synced_at = fresh.synced_at;
    state.roster_requires_hmac = false;
    state.last_command_ack = fresh.last_command_ack;
    lastSignedPolicyAt = fresh.last_signed_policy_at;
    loginSyncCooldownUntil = 0;
    try {
      const row = db.db
        .prepare("SELECT detail FROM audit_logs WHERE action = 'cloud_meter_reconciled' ORDER BY id DESC LIMIT 1")
        .get() as { detail?: string } | undefined;
      const m = row?.detail?.match(/ledger_(\d+)/);
      lastSyncedMeterLedgerId = m ? Number(m[1]) || 0 : 0;
    } catch {
      lastSyncedMeterLedgerId = 0;
    }
  };

  const persistState = () => {
    try {
      db.savePersistedCloudPolicy({
        registered: state.registered,
        locked: state.locked,
        lock_reason: state.lock_reason,
        announcement: state.announcement,
        synced_at: state.synced_at,
        last_signed_policy_at: lastSignedPolicyAt,
        last_command_ack: state.last_command_ack,
      });
    } catch {
      // ignore if db momentarily closed during backup restore
    }
  };

  const getEffectiveConnection = () => {
    const cfg = db.getCloudConfig();
    return {
      ...cfg,
      configured: Boolean(cfg.hq_sync_enabled && cfg.hq_api_url),
    };
  };

  const getConfigSummary = (): CloudConfigSummary => {
    const cfg = db.getCloudConfig();
    return {
      hq_api_url: cfg.hq_api_url,
      hq_sync_enabled: cfg.hq_sync_enabled,
      has_device_secret: cfg.has_device_secret,
      device_secret_hint: cfg.device_secret_hint,
      has_hq_public_key: cfg.has_hq_public_key,
      source: cfg.source,
    };
  };

  const ackRemoteCommand = async (
    hqBase: string,
    serverSerial: string,
    secret: string | null,
    commandId: string,
    status: 'acked' | 'failed',
    message: string,
    timeoutMs = 4000,
  ) => {
    try {
      const dnsCheck = await assertPublicResolvedHost(hqBase, db.productionMode);
      if (!dnsCheck.ok) return;
      const apiPath = `/api/v1/online/commands/${encodeURIComponent(commandId)}/ack`;
      const bodyJson = canonicalJson({ server_serial: serverSerial, status, message });
      await hqHttpTransport.request(`${hqBase}/online/commands/${encodeURIComponent(commandId)}/ack`, {
        method: 'POST',
        headers: buildDeviceAuthHeaders('POST', apiPath, serverSerial, secret, bodyJson),
        body: bodyJson,
        redirect: 'error',
        timeoutMs,
        pinnedAddresses: dnsCheck.addresses,
      });
    } catch {
      // Ignore transient network errors; next heartbeat will retry if needed
    }
  };

  const syncWithHqInner = async (opts?: {
    silent?: boolean;
    actor?: string;
    role?: 'teacher' | 'admin' | 'system';
    timeoutMs?: number;
  }): Promise<CloudSyncResult> => {
    const startEpoch = reloadEpoch;
    const conn = getEffectiveConnection();
    const executed: Array<{ command_id: string; command_type: string; status: string; message: string }> = [];
    const timeoutMs = opts?.timeoutMs ?? 5000;
    if (!conn.hq_sync_enabled) {
      state.hq_connected = false;
      return {
        ok: true,
        hq_connected: false,
        registered: state.registered,
        synced_at: new Date().toISOString(),
        message: '当前处于纯离线模式，已关闭联网同步总部（继续使用本机缓存授权）',
        executed_commands: executed,
        license_updated: false,
        teachers_changed: 0,
        cloud_policy: { ...state },
        hq_data: null,
      };
    }
    if (!conn.hq_api_url) {
      state.hq_connected = false;
      return {
        ok: true,
        hq_connected: false,
        registered: state.registered,
        synced_at: new Date().toISOString(),
        message: '尚未配置官网总部总控端地址，当前使用本机离线授权',
        executed_commands: executed,
        license_updated: false,
        teachers_changed: 0,
        cloud_policy: { ...state },
        hq_data: null,
      };
    }

    const cfg = db.getConfig();
    const urlCheck = validateHqApiUrl(conn.hq_api_url, db.productionMode);
    if (!urlCheck.ok) {
      state.hq_connected = false;
      return {
        ok: true,
        hq_connected: false,
        registered: state.registered,
        synced_at: new Date().toISOString(),
        message: urlCheck.message,
        executed_commands: executed,
        license_updated: false,
        teachers_changed: 0,
        cloud_policy: { ...state },
        hq_data: null,
      };
    }
    const hqBase = urlCheck.url;
    const dnsCheck = await assertPublicResolvedHost(hqBase, db.productionMode);
    if (!dnsCheck.ok) {
      state.hq_connected = false;
      return {
        ok: true,
        hq_connected: false,
        registered: state.registered,
        synced_at: new Date().toISOString(),
        message: dnsCheck.message,
        executed_commands: executed,
        license_updated: false,
        teachers_changed: 0,
        cloud_policy: { ...state },
        hq_data: null,
      };
    }

    const installedSignature = db.getCurrentLicense()?.signature ?? '';
    const onlineSeats = getOnlineSeatsCount();
    const wasLocked = state.locked;
    let licenseUpdated = false;
    let teachersSyncedByCmd = false;
    let teachersChanged = 0;
    const revokedUids = new Set<string>();

    try {
      const hbBodyJson = canonicalJson({
        server_serial: cfg.server_serial,
        client_version: cfg.client_version,
        online_seats: onlineSeats,
        school_name: cfg.school_name,
        silent: Boolean(opts?.silent),
        installed_license_signature: installedSignature,
      });
      const resp = await hqHttpTransport.request(`${hqBase}/online/heartbeat`, {
        method: 'POST',
        headers: buildDeviceAuthHeaders('POST', '/api/v1/online/heartbeat', cfg.server_serial, conn.device_secret_plain, hbBodyJson),
        body: hbBodyJson,
        redirect: 'error',
        timeoutMs,
        pinnedAddresses: dnsCheck.addresses,
      });
      const data = resp.json() as Record<string, unknown>;
      const now = String(data.synced_at ?? new Date().toISOString());
      if (reloadEpoch !== startEpoch) {
        return {
          ok: true,
          hq_connected: false,
          registered: state.registered,
          synced_at: now,
          message: '同步期间数据库已恢复，已忽略过期心跳响应',
          executed_commands: executed,
          license_updated: false,
          teachers_changed: 0,
          cloud_policy: { ...state },
          hq_data: null,
        };
      }

      if (!resp.ok || data.ok === false) {
        state.hq_connected = true;
        // P3：非 2xx（如 429 限流）或 { ok: false } 响应未显式携带布尔 registered 字段时，绝不误清已注册状态
        if (typeof data.registered === 'boolean') {
          state.registered = data.registered;
        }
        state.synced_at = now;
        if (reloadEpoch !== startEpoch) {
          return {
            ok: true,
            hq_connected: false,
            registered: state.registered,
            synced_at: now,
            message: '同步期间数据库已恢复，已跳过过期状态落盘',
            executed_commands: executed,
            license_updated: false,
            teachers_changed: 0,
            cloud_policy: { ...state },
            hq_data: null,
          };
        }
        persistState();
        return {
          ok: true,
          hq_connected: true,
          registered: state.registered,
          synced_at: now,
          message: String(data.message ?? '总部授权中心未找到本机序列号档案'),
          executed_commands: executed,
          license_updated: false,
          teachers_changed: 0,
          cloud_policy: { ...state },
          hq_data: data,
        };
      }

      // P0-3：严格固定与轮换总部验签公钥
      // - 首次固定（productionMode && !allowInsecure）：仅当厂商根签名通过 OR 来自官方 HTTPS 白名单域名
      // - 密钥轮换（existingPem && existingPem !== incomingPem）：在 productionMode 下无论是否设置 YQ_ALLOW_INSECURE_HQ_URL 均强制要求厂商根签名
      if (typeof data.hq_public_key_pem === 'string' && data.hq_public_key_pem.includes('BEGIN PUBLIC KEY')) {
        const incomingPem = data.hq_public_key_pem.trim();
        const existingPem = db.getPinnedHqPublicKeyPem();
        const allowInsecure = process.env.YQ_ALLOW_INSECURE_HQ_URL === '1';
        const hasValidRootSig = verifyHqPublicKeySignature(incomingPem, data.hq_public_key_sig, db.publicKeyPem);
        let isOfficialHttpsHq = false;
        try {
          const parsedBase = new URL(hqBase);
          isOfficialHttpsHq =
            parsedBase.protocol === 'https:' &&
            !isPrivateOrLoopbackHost(parsedBase.hostname) &&
            isAllowedOfficialHqHost(parsedBase.hostname);
        } catch {
          isOfficialHttpsHq = false;
        }

        if (db.productionMode) {
          if (existingPem && existingPem !== incomingPem) {
            if (hasValidRootSig) {
              db.updateCloudConfig({ hq_public_key_pem: incomingPem });
              db.logAudit('hq_cloud', 'system', 'hq_public_key_rotated', '已通过厂商根私钥委托签名校验并轮换总部验签公钥');
            } else {
              db.logAudit('hq_cloud', 'system', 'hq_public_key_rotation_rejected', '拒绝未经厂商根私钥签名的总部公钥替换');
            }
          } else if (!existingPem) {
            if (hasValidRootSig || isOfficialHttpsHq || allowInsecure) {
              db.updateCloudConfig({ hq_public_key_pem: incomingPem });
            } else {
              db.logAudit('hq_cloud', 'system', 'hq_public_key_rejected', '生产模式拒绝来自非官方 HTTPS 白名单域名的未签名总部公钥');
            }
          }
        } else if (existingPem !== incomingPem) {
          db.updateCloudConfig({ hq_public_key_pem: incomingPem });
        }
      }

      const rawPolicy = data.cloud_policy;
      const policy = (rawPolicy && typeof rawPolicy === 'object' ? rawPolicy : {}) as {
        server_serial?: unknown;
        locked?: boolean;
        lock_reason?: string | null;
        announcement?: string | null;
        synced_at?: unknown;
      };

      const allowInsecure = process.env.YQ_ALLOW_INSECURE_HQ_URL === '1';
      const requireSignedUnlock = db.productionMode && !allowInsecure;
      const policySig = typeof data.cloud_policy_sig === 'string' ? data.cloud_policy_sig.trim() : '';
      const policySerial = typeof policy.server_serial === 'string' ? policy.server_serial.trim().toUpperCase() : '';
      const policySyncedAt = typeof policy.synced_at === 'string' ? policy.synced_at.trim() : '';
      const policySyncedMs = policySyncedAt ? Date.parse(policySyncedAt) : Number.NaN;
      const prevSignedMs = lastSignedPolicyAt ? Date.parse(lastSignedPolicyAt) : Number.NaN;
      const isPolicyTimestampFresh =
        Number.isFinite(policySyncedMs) && (!Number.isFinite(prevSignedMs) || policySyncedMs >= prevSignedMs);
      // P1-14：严格要求 rawPolicy 包含布尔类型 locked 字段，封堵跨消息类型（如 signed_teacher_roster）Ed25519 签名混淆
      const hasValidPolicySig = Boolean(
        rawPolicy &&
          typeof rawPolicy === 'object' &&
          typeof policy.locked === 'boolean' &&
          policySig &&
          policySerial === cfg.server_serial.trim().toUpperCase() &&
          isPolicyTimestampFresh &&
          db.getTrustedPublicKeys().some((k) => verifyCanonical(rawPolicy, policySig, k)),
      );
      if (hasValidPolicySig && policySyncedAt) {
        advanceLastSignedPolicyAt(policySyncedAt);
      }

      // P2-17：暴露并维护 roster_requires_hmac 状态（收到 signed_teacher_roster 或 device_auth_verified=true 时立即清零）
      state.roster_requires_hmac =
        Boolean(data.signed_teacher_roster) || data.device_auth_verified === true
          ? false
          : Boolean(data.roster_requires_hmac);

      const incomingLocked = Boolean(policy.locked ?? data.org_suspended);
      state.hq_connected = true;
      state.registered = true;
      if (state.locked && !incomingLocked && requireSignedUnlock && !(hasValidPolicySig && policy.locked === false)) {
        db.logAudit(
          'hq_cloud',
          'system',
          'cloud_unlock_rejected',
          '生产模式拒绝未签名、字段缺失、序列号不符或过期的总部解锁策略（cloud_policy_sig 校验未通过）',
        );
      } else {
        state.locked = incomingLocked;
        state.lock_reason = incomingLocked ? (policy.lock_reason ?? state.lock_reason ?? null) : null;
        if (incomingLocked) {
          // P2-7：未验签锁机响应绝不信任响应内可能伪造的未来 synced_at，最多推进至本机当前时间
          if (hasValidPolicySig && policySyncedAt) {
            advanceLastSignedPolicyAt(policySyncedAt);
          } else {
            advanceLastSignedPolicyAt(new Date().toISOString());
          }
        }
      }
      state.announcement = policy.announcement ?? null;
      const incomingAlert =
        (policy as Record<string, unknown>).renewal_alert ?? data.renewal_alert ?? null;
      state.renewal_alert =
        incomingAlert && typeof incomingAlert === 'object'
          ? (incomingAlert as CloudRenewalAlert)
          : null;
      state.synced_at = now;

      const pendingCommands = Array.isArray(data.pending_commands)
        ? (data.pending_commands as Array<{
            command_id: string;
            command_type: string;
            payload?: Record<string, unknown>;
          }>)
        : [];

      const expectedRegion = (process.env.YQ_REGION_CODE || 'CN').trim().toUpperCase();

      for (const cmd of pendingCommands) {
        let ackStatus: 'acked' | 'failed' = 'acked';
        let ackMsg = '校端节点已执行总部控制指令';
        try {
          if (cmd.command_type === 'SET_LOCKDOWN') {
            state.locked = true;
            state.lock_reason = String(cmd.payload?.reason ?? '总部已远程暂停本校服务');
            // P2-7：仅在已验签策略时使用响应时间戳，未验签时仅推进至本机当前时间
            if (hasValidPolicySig && policySyncedAt) {
              advanceLastSignedPolicyAt(policySyncedAt);
            } else {
              advanceLastSignedPolicyAt(new Date().toISOString());
            }
            ackMsg = `校端已立即生效远程锁定：${state.lock_reason}`;
          } else if (cmd.command_type === 'RELEASE_LOCKDOWN') {
            if (state.locked && requireSignedUnlock && (!hasValidPolicySig || policy.locked !== false)) {
              ackStatus = 'failed';
              ackMsg = '生产模式拒绝未经签名策略校验的 RELEASE_LOCKDOWN 解锁指令';
              db.logAudit('hq_cloud', 'system', 'cloud_release_lockdown_rejected', ackMsg);
            } else {
              state.locked = false;
              state.lock_reason = null;
              ackMsg = '校端已解除远程锁定，恢复正常开课';
            }
          } else if (cmd.command_type === 'PUSH_ANNOUNCEMENT') {
            state.announcement = String(cmd.payload?.message ?? '');
            ackMsg = `校端已发布总部公告：${state.announcement.slice(0, 48)}`;
          } else if (cmd.command_type === 'CLEAR_ANNOUNCEMENT') {
            state.announcement = null;
            ackMsg = '校端已清除总部公告横幅';
          } else if (cmd.command_type === 'PUSH_LICENSE') {
            const rawSigned = cmd.payload?.signed_license_json;
            let parsedLicense: unknown = rawSigned;
            if (typeof rawSigned === 'string') {
              parsedLicense = JSON.parse(rawSigned);
            }
            if (!parsedLicense || typeof parsedLicense !== 'object') {
              ackStatus = 'failed';
              ackMsg = '总部推发的授权数据缺少有效的 signed_license_json 内容';
            } else {
              const verified = verifySignedLicenseFile(
                parsedLicense,
                cfg.server_serial,
                db.getTrustedPublicKeys(),
                expectedRegion,
              );
              if (!verified.ok) {
                ackStatus = 'failed';
                ackMsg = `授权验签拒绝（${verified.code}）：${verified.reason}`;
              } else {
                db.applyVerifiedLicense(verified.license, verified.raw);
                licenseUpdated = true;
                const p = verified.license.payload;
                ackMsg = `校端已验签并激活授权 ${p.license_id}（${p.student_seats} 席位，${p.packs.length} 个课程包）`;
              }
            }
          } else if (cmd.command_type === 'PUSH_PACK_SYNC') {
            ackMsg = '校端已完成课程包授权清单核对与刷新';
          } else if (cmd.command_type === 'SYNC_TEACHERS') {
            const rawRoster = cmd.payload?.signed_teacher_roster;
            if (!rawRoster) {
              ackStatus = 'failed';
              ackMsg = '总部教师同步指令缺少 signed_teacher_roster';
            } else {
              const verified = verifySignedTeacherRoster(rawRoster, cfg.server_serial, db.getTrustedPublicKeys());
              if (!verified.ok) {
                ackStatus = 'failed';
                ackMsg = `教师名单验签拒绝（${verified.code}）：${verified.reason}`;
              } else {
                const { changed, total, revokedUids: revoked } = db.syncHqTeachers(verified.teachers);
                for (const u of revoked) revokedUids.add(u);
                teachersChanged += changed;
                teachersSyncedByCmd = true;
                state.roster_requires_hmac = false;
                ackMsg = `校端已同步总部教师账号（共 ${total} 位，变更 ${changed} 位）`;
              }
            }
          } else if (cmd.command_type === 'FORCE_HEARTBEAT') {
            ackMsg = `校端健康巡检回执：版本 v${cfg.server_version}，当前在线 ${onlineSeats} 席`;
          }
        } catch (err) {
          ackStatus = 'failed';
          ackMsg = err instanceof Error ? err.message : '执行云控指令异常';
        }

        await ackRemoteCommand(hqBase, cfg.server_serial, conn.device_secret_plain, cmd.command_id, ackStatus, ackMsg, Math.min(4000, timeoutMs));
        const ackedAt = new Date().toISOString();
        state.last_command_ack = {
          command_id: cmd.command_id,
          command_type: cmd.command_type,
          acked_at: ackedAt,
          message: ackMsg,
        };
        executed.push({
          command_id: cmd.command_id,
          command_type: cmd.command_type,
          status: ackStatus,
          message: ackMsg,
        });
        db.logAudit('hq_cloud', 'system', `cloud_cmd_${cmd.command_type.toLowerCase()}`, `${cmd.command_id}: ${ackMsg}`);
      }

      // 同一授权编号的续期和扩容会产生新的签名。
      if (!licenseUpdated && data.current_signed_license_json) {
        try {
          const rawCurrent = data.current_signed_license_json;
          const parsedCurrent =
            typeof rawCurrent === 'string' ? (JSON.parse(rawCurrent) as Record<string, unknown>) : (rawCurrent as Record<string, unknown>);
          const incomingSignature = parsedCurrent?.signature;
          const currentSignature = db.getCurrentLicense()?.signature ?? '';
          if (typeof incomingSignature === 'string' && incomingSignature !== installedSignature && currentSignature === installedSignature) {
            const verified = verifySignedLicenseFile(
              parsedCurrent,
              cfg.server_serial,
              db.getTrustedPublicKeys(),
              expectedRegion,
            );
            if (verified.ok) {
              db.applyVerifiedLicense(verified.license, verified.raw);
              licenseUpdated = true;
              const p = verified.license.payload;
              db.logAudit(
                'hq_cloud',
                'system',
                'cloud_sync_auto_license',
                `联网同步自动验签并激活授权 ${p.license_id}（${p.student_seats} 席位，${p.packs.length} 个课程包）`,
              );
            }
          }
        } catch {
          // ignore malformed fallback payload
        }
      }

      if (!teachersSyncedByCmd && data.signed_teacher_roster) {
        const verified = verifySignedTeacherRoster(data.signed_teacher_roster, cfg.server_serial, db.getTrustedPublicKeys());
        if (verified.ok) {
          const { changed, total, revokedUids: revoked } = db.syncHqTeachers(verified.teachers);
          for (const u of revoked) revokedUids.add(u);
          teachersChanged += changed;
          if (changed > 0) {
            db.logAudit('hq_cloud', 'system', 'cloud_sync_teachers', `自动同步总部教师账号（共 ${total} 位，变更 ${changed} 位）`);
          }
        }
      }

      if (reloadEpoch !== startEpoch) {
        return {
          ok: true,
          hq_connected: false,
          registered: state.registered,
          synced_at: now,
          message: '同步期间数据库已恢复，已跳过过期状态落盘',
          executed_commands: executed,
          license_updated: false,
          teachers_changed: 0,
          cloud_policy: { ...state },
          hq_data: null,
        };
      }

      // P2-5: 幂等回传校内已产生的 EDU-Y1 扣点流水至总部 /api/v1/online/meter-consume
      try {
        const unsyncedDeductions = db.db
          .prepare(
            `SELECT id, delta_points, billing_mode, detail
             FROM meter_ledger
             WHERE id > ? AND delta_points < 0 AND entry_type IN ('study_tour_deduct', 'afterschool_430_deduct')
             ORDER BY id ASC LIMIT 20`,
          )
          .all(lastSyncedMeterLedgerId) as Array<{
          id: number;
          delta_points: number;
          billing_mode: string | null;
          detail: string;
        }>;
        for (const row of unsyncedDeductions) {
          if (reloadEpoch !== startEpoch) break;
          const pts = Math.abs(Number(row.delta_points));
          if (!Number.isFinite(pts) || pts <= 0) continue;
          const batchId = `ledger_${row.id}`;
          const mBody = canonicalJson({
            server_serial: cfg.server_serial,
            points: pts,
            mode: row.billing_mode || 'study_tour',
            batch_id: batchId,
            detail: row.detail || `校端扣点对账 ${batchId}`,
          });
          const mResp = await hqHttpTransport.request(`${hqBase}/online/meter-consume`, {
            method: 'POST',
            headers: buildDeviceAuthHeaders('POST', '/api/v1/online/meter-consume', cfg.server_serial, conn.device_secret_plain, mBody),
            body: mBody,
            redirect: 'error',
            timeoutMs: Math.min(4000, timeoutMs),
            pinnedAddresses: dnsCheck.addresses,
          });
          const mJson = mResp.json() as Record<string, unknown>;
          if (mResp.ok && mJson.ok !== false) {
            lastSyncedMeterLedgerId = row.id;
            db.logAudit('hq_cloud', 'system', 'cloud_meter_reconciled', `已向总部同步校端扣点流水 ${batchId}（-${pts} 点）`);
          } else {
            break;
          }
        }
      } catch {
        // Ignore transient meter reconciliation errors; idempotent batch_id retries on next heartbeat
      }

      if (reloadEpoch !== startEpoch) {
        return {
          ok: true,
          hq_connected: false,
          registered: state.registered,
          synced_at: now,
          message: '同步期间数据库已恢复，已跳过过期状态落盘',
          executed_commands: executed,
          license_updated: false,
          teachers_changed: 0,
          cloud_policy: { ...state },
          hq_data: null,
        };
      }

      persistState();

      if (revokedUids.size > 0) {
        hooks?.onUsersRevoked?.(Array.from(revokedUids));
      }
      if (state.locked && !wasLocked) {
        hooks?.onLockdownActivated?.(state.lock_reason || '总部已远程暂停本校服务');
      }
      hooks?.onPolicyChanged?.();

      if (!opts?.silent && opts?.actor && opts?.role) {
        db.logAudit(
          opts.actor,
          opts.role,
          'sync_online_license',
          `联网同步总部授权成功（序列号 ${cfg.server_serial}，状态 ${String((data.license_eval as Record<string, unknown> | undefined)?.effective_status ?? 'active')}${licenseUpdated ? '，已自动激活新授权' : ''}${executed.length ? `，执行 ${executed.length} 条云控指令` : ''}）`,
        );
      }

      return {
        ok: true,
        hq_connected: true,
        registered: true,
        synced_at: now,
        message: licenseUpdated
          ? `已成功同步总部并自动激活最新授权（共执行 ${executed.length} 条指令）`
          : executed.length > 0
            ? `已成功同步总部授权，并执行 ${executed.length} 条云端控制指令`
            : '已成功联网同步总部授权状态',
        executed_commands: executed,
        license_updated: licenseUpdated,
        teachers_changed: teachersChanged,
        cloud_policy: { ...state },
        hq_data: data,
      };
    } catch {
      if (reloadEpoch === startEpoch) {
        state.hq_connected = false;
      }
      return {
        ok: true,
        hq_connected: false,
        registered: state.registered,
        synced_at: new Date().toISOString(),
        message: '暂未连接到总部授权中心，当前继续沿用本机缓存授权',
        executed_commands: executed,
        license_updated: false,
        teachers_changed: 0,
        cloud_policy: { ...state },
        hq_data: null,
      };
    }
  };

  const syncWithHq = (opts?: {
    silent?: boolean;
    actor?: string;
    role?: 'teacher' | 'admin' | 'system';
    timeoutMs?: number;
  }): Promise<CloudSyncResult> => {
    const run = syncQueue.then(
      () => syncWithHqInner(opts),
      () => syncWithHqInner(opts),
    );
    syncQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const syncForTeacherLogin = async (): Promise<boolean> => {
    if (!getEffectiveConnection().configured) {
      return false;
    }
    if (inflightLoginSync) {
      return inflightLoginSync;
    }
    if (Date.now() < loginSyncCooldownUntil) {
      return false;
    }
    inflightLoginSync = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutSymbol = Symbol('timeout');
        const timeoutPromise = new Promise<typeof timeoutSymbol>((resolve) => {
          timer = setTimeout(() => resolve(timeoutSymbol), 3000);
        });
        const res = await Promise.race([
          syncWithHq({ silent: true, timeoutMs: 3000 }),
          timeoutPromise,
        ]);
        if (res === timeoutSymbol || !res.hq_connected) {
          loginSyncCooldownUntil = Date.now() + 10_000;
          return true;
        }
        if (res.teachers_changed === 0) {
          loginSyncCooldownUntil = Date.now() + 3_000;
          return true;
        }
        loginSyncCooldownUntil = 0;
        return true;
      } finally {
        if (timer) clearTimeout(timer);
        inflightLoginSync = null;
      }
    })();
    return inflightLoginSync;
  };

  const effectiveHqBaseUrl = () => {
    const cfg = db.getCloudConfig();
    return (cfg.hq_api_url || DEFAULT_OFFICIAL_HQ_API_URL).replace(/\/+$/, '');
  };

  const submitLicenseApplication = async (body: Record<string, unknown>, actor: string) => {
    const cfg = db.getConfig();
    const urlCheck = validateHqApiUrl(effectiveHqBaseUrl(), db.productionMode);
    if (!urlCheck.ok) {
      return { status: 400, data: { ok: false, message: urlCheck.message } };
    }
    const hqBase = urlCheck.url;
    const dnsCheck = await assertPublicResolvedHost(hqBase, db.productionMode);
    if (!dnsCheck.ok) {
      return { status: 400, data: { ok: false, message: dnsCheck.message } };
    }
    const pickStr = (k: string, fallback: string) => {
      const v = typeof body[k] === 'string' ? String(body[k]).trim() : '';
      return v || fallback;
    };
    const schoolName = pickStr('school_name', cfg.school_name);
    if (!schoolName || schoolName === '未设置学校') {
      return { status: 400, data: { ok: false, message: '请填写有效的学校或单位名称' } };
    }
    const venueRaw = pickStr('venue_name', cfg.venue_name);
    const reqPacks = Array.isArray(body.requested_packs) && body.requested_packs.length > 0
      ? body.requested_packs
      : ['base_v2'];
    const payload = {
      server_serial: cfg.server_serial,
      school_name: schoolName,
      venue_name: venueRaw === '未设置场地' ? '信息科技教室 1' : venueRaw,
      org_type: pickStr('org_type', 'primary_school'),
      region: pickStr('region', '中国大陆'),
      country_code: (process.env.YQ_REGION_CODE || 'CN').trim().toUpperCase(),
      contact_name: pickStr('contact_name', ''),
      contact_phone: pickStr('contact_phone', ''),
      requested_license_type: pickStr('requested_license_type', 'perpetual'),
      requested_seats: Math.max(10, Math.min(200, Number(body.requested_seats ?? 45) || 45)),
      requested_teachers: Math.max(1, Math.min(50, Number(body.requested_teachers ?? 5) || 5)),
      requested_packs: reqPacks,
      client_version: cfg.client_version,
      note: pickStr('note', ''),
      ...(pickStr('tenant_code', '') ? { tenant_code: pickStr('tenant_code', '') } : {}),
    };
    try {
      const resp = await hqHttpTransport.request(`${hqBase}/online/license-apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        redirect: 'error',
        timeoutMs: 8000,
        pinnedAddresses: dnsCheck.addresses,
      });
      const data = resp.json() as Record<string, unknown>;
      if (!resp.ok || data.ok === false) {
        return {
          status: resp.status || 502,
          data: { ok: false, message: String(data.message ?? '提交许可申请失败'), hq_data: data },
        };
      }
      db.logAudit(actor, 'admin', 'apply_license_online', `凭序列号 ${cfg.server_serial} 向总管理后台提交许可申请 ${String(data.application_id ?? '')}`);
      return { status: 200, data };
    } catch (err) {
      return {
        status: 502,
        data: { ok: false, message: `无法连接总管理后台（${hqBase}）：${err instanceof Error ? err.message : String(err)}` },
      };
    }
  };

  const getLicenseApplicationStatus = async () => {
    const cfg = db.getConfig();
    const urlCheck = validateHqApiUrl(effectiveHqBaseUrl(), db.productionMode);
    if (!urlCheck.ok) {
      return {
        ok: true,
        hq_reachable: false,
        server_serial: cfg.server_serial,
        status: 'unknown',
        message: urlCheck.message,
      };
    }
    const hqBase = urlCheck.url;
    const dnsCheck = await assertPublicResolvedHost(hqBase, db.productionMode);
    if (!dnsCheck.ok) {
      return {
        ok: true,
        hq_reachable: false,
        server_serial: cfg.server_serial,
        status: 'unknown',
        message: dnsCheck.message,
      };
    }
    try {
      const resp = await hqHttpTransport.request(
        `${hqBase}/online/license-apply/status?server_serial=${encodeURIComponent(cfg.server_serial)}`,
        {
          method: 'GET',
          redirect: 'error',
          timeoutMs: 6000,
          pinnedAddresses: dnsCheck.addresses,
        },
      );
      const data = resp.json() as Record<string, unknown>;
      if (!resp.ok) {
        return {
          ok: true,
          hq_reachable: false,
          server_serial: cfg.server_serial,
          status: 'unknown',
          message: String(data.message ?? '查询总管理后台申请状态失败'),
        };
      }
      return { ...data, hq_reachable: true };
    } catch {
      return {
        ok: true,
        hq_reachable: false,
        server_serial: cfg.server_serial,
        status: 'unknown',
        message: '暂未连接到总管理后台，请确认网络或地址配置',
      };
    }
  };

  return {
    getState: (): CloudPolicyState => ({ ...state }),
    getConfigSummary,
    isConfigured: (): boolean => getEffectiveConnection().configured,
    reloadFromDb,
    syncWithHq,
    syncForTeacherLogin,
    submitLicenseApplication,
    getLicenseApplicationStatus,
  };
}
