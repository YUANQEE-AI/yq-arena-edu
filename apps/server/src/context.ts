import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  formatErrorMessage,
  type ClassroomPushEvent,
  type ErrorCode,
  type LessonPlanUnitConfig,
  type WorkRecord,
} from '@yq-edu/shared';
import { getSceneDefinition, getUnitBundle } from '@yq-edu/curriculum';
import { verifyAuthToken, type AuthTokenPayload } from './crypto.js';
import { ArenaDatabase, DEMO_SCHOOL_OPTIONS } from './db.js';
import { createCloudControlClient } from './cloud-control.js';
import { getLanIpAddresses } from './discovery.js';
import { normalizeLessonSettings } from './lesson-settings.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthTokenPayload;
  }
}

export interface MinimalSocket {
  readyState: number;
  send(data: string): void;
  close?(code?: number, reason?: string): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
}

export interface WsClient {
  socket: MinimalSocket;
  role: 'student' | 'teacher' | 'admin' | 'showcase' | 'agent';
  uid?: string;
  seatNo?: number;
  sessionId?: string;
  claimToken?: string;
  clientVersion?: string | null;
  macAddress?: string | null;
  hostname?: string | null;
  clientPlatform?: 'desktop' | 'web' | null;
  osGuardActive?: boolean;
}

function isRfc1918Ipv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isPrivateLanIpv6(host: string): boolean {
  if (!host.includes(':')) return false;
  const cleaned = host.split('%')[0].trim().toLowerCase();
  if (!cleaned) return false;
  // Reject multiple "::" or invalid characters
  const dblIdx = cleaned.indexOf('::');
  if (dblIdx !== -1 && cleaned.indexOf('::', dblIdx + 2) !== -1) return false;
  const firstSegment = cleaned.split(':')[0];
  if (!firstSegment || !/^[0-9a-f]{1,4}$/.test(firstSegment)) return false;
  const firstGroup = parseInt(firstSegment, 16);
  // fc00::/7 (Unique Local Address) or fe80::/10 (Link-Local)
  return (firstGroup & 0xfe00) === 0xfc00 || (firstGroup & 0xffc0) === 0xfe80;
}

export function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  const extraRaw = process.env.YQ_CORS_ORIGINS ?? '';
  if (extraRaw.trim()) {
    const allowlist = extraRaw
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean);
    if (allowlist.includes(normalized.toLowerCase())) return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (parsed.protocol === 'tauri:' && host === 'localhost') {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === 'tauri.localhost' ||
    host.endsWith('.tauri.localhost')
  ) {
    return true;
  }
  return isRfc1918Ipv4(host) || isPrivateLanIpv6(host);
}

export type TrustProxyConfig = boolean | string[];

interface ParsedIp {
  ipv4: bigint | null;
  ipv6: bigint | null;
}

function parseIpv4BigInt(raw: string): bigint | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(raw);
  if (!m) return null;
  const o0 = Number(m[1]);
  const o1 = Number(m[2]);
  const o2 = Number(m[3]);
  const o3 = Number(m[4]);
  if (o0 > 255 || o1 > 255 || o2 > 255 || o3 > 255) return null;
  return (BigInt(o0) << 24n) | (BigInt(o1) << 16n) | (BigInt(o2) << 8n) | BigInt(o3);
}

function parseIpv6BigInt(raw: string): bigint | null {
  let s = raw.split('%')[0].trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (!s || !s.includes(':')) return null;

  const lastColon = s.lastIndexOf(':');
  if (lastColon !== -1 && s.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4BigInt(s.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = Number((v4 >> 16n) & 0xffffn).toString(16);
    const lo = Number(v4 & 0xffffn).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const dblIdx = s.indexOf('::');
  let parts: string[];
  if (dblIdx !== -1) {
    if (s.indexOf('::', dblIdx + 2) !== -1) return null;
    const leftRaw = s.slice(0, dblIdx);
    const rightRaw = s.slice(dblIdx + 2);
    const left = leftRaw ? leftRaw.split(':') : [];
    const right = rightRaw ? rightRaw.split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    parts = [...left, ...Array<string>(missing).fill('0'), ...right];
  } else {
    parts = s.split(':');
    if (parts.length !== 8) return null;
  }

  let acc = 0n;
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    acc = (acc << 16n) | BigInt(parseInt(part, 16));
  }
  return acc;
}

function parseIpForProxyMatch(raw: string | undefined | null): ParsedIp | null {
  if (!raw) return null;
  const cleaned = raw.split('%')[0].trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (!cleaned) return null;
  const v4 = parseIpv4BigInt(cleaned);
  if (v4 !== null) {
    return { ipv4: v4, ipv6: (0xffffn << 32n) | v4 };
  }
  const v6 = parseIpv6BigInt(cleaned);
  if (v6 === null) return null;
  const isV4Mapped = (v6 >> 32n) === 0xffffn;
  return { ipv4: isV4Mapped ? (v6 & 0xffffffffn) : null, ipv6: v6 };
}

function matchesCidrBits(value: bigint, network: bigint, totalBits: number, prefixBits: number): boolean {
  if (prefixBits < 0 || prefixBits > totalBits) return false;
  if (prefixBits === 0) return true;
  const shift = BigInt(totalBits - prefixBits);
  return (value >> shift) === (network >> shift);
}

function matchesProxyEntry(peer: ParsedIp, entryRaw: string): boolean {
  const entry = entryRaw.trim().toLowerCase();
  if (!entry) return false;
  if (entry === 'loopback') {
    return (
      (peer.ipv4 !== null && matchesCidrBits(peer.ipv4, 0x7f000000n, 32, 8)) ||
      peer.ipv6 === 1n
    );
  }
  if (entry === 'linklocal') {
    return (
      (peer.ipv4 !== null && matchesCidrBits(peer.ipv4, 0xa9fe0000n, 32, 16)) ||
      (peer.ipv6 !== null && matchesCidrBits(peer.ipv6, 0xfe80n << 112n, 128, 10))
    );
  }
  if (entry === 'uniquelocal') {
    return (
      (peer.ipv4 !== null &&
        (matchesCidrBits(peer.ipv4, 0x0a000000n, 32, 8) ||
          matchesCidrBits(peer.ipv4, 0xac100000n, 32, 12) ||
          matchesCidrBits(peer.ipv4, 0xc0a80000n, 32, 16))) ||
      (peer.ipv6 !== null && matchesCidrBits(peer.ipv6, 0xfc00n << 112n, 128, 7))
    );
  }

  const slashIdx = entry.indexOf('/');
  if (slashIdx !== -1) {
    const netStr = entry.slice(0, slashIdx).trim();
    const prefixNum = Number(entry.slice(slashIdx + 1).trim());
    if (!Number.isInteger(prefixNum)) return false;
    const netV4 = parseIpv4BigInt(netStr);
    if (netV4 !== null) {
      return peer.ipv4 !== null && matchesCidrBits(peer.ipv4, netV4, 32, prefixNum);
    }
    const netV6 = parseIpv6BigInt(netStr);
    if (netV6 !== null) {
      return peer.ipv6 !== null && matchesCidrBits(peer.ipv6, netV6, 128, prefixNum);
    }
    return false;
  }

  const parsedEntry = parseIpForProxyMatch(entry);
  if (!parsedEntry) return false;
  if (parsedEntry.ipv4 !== null && peer.ipv4 !== null) {
    return parsedEntry.ipv4 === peer.ipv4;
  }
  return parsedEntry.ipv6 !== null && peer.ipv6 !== null && parsedEntry.ipv6 === peer.ipv6;
}

export function isPeerTrustedByProxyConfig(
  remoteAddress: string | undefined | null,
  trustProxyConfig: TrustProxyConfig = false,
): boolean {
  if (trustProxyConfig === false) return false;
  if (trustProxyConfig === true) return true;
  if (!Array.isArray(trustProxyConfig) || trustProxyConfig.length === 0) return false;
  const peer = parseIpForProxyMatch(remoteAddress);
  if (!peer) return false;
  return trustProxyConfig.some((entry) => matchesProxyEntry(peer, entry));
}

function extractRightmostForwardedHost(headerValue: string | string[] | undefined): string {
  if (!headerValue) return '';
  const values = Array.isArray(headerValue) ? headerValue : [headerValue];
  let rightmost = '';
  for (const rawVal of values) {
    if (typeof rawVal !== 'string') continue;
    for (const seg of rawVal.split(',')) {
      const trimmed = seg.trim();
      if (trimmed) rightmost = trimmed;
    }
  }
  return rightmost;
}

export function isSameOriginWs(
  originHeader: string | undefined,
  req: {
    headers: Record<string, string | string[] | undefined>;
    socket?: { remoteAddress?: string };
    raw?: { socket?: { remoteAddress?: string } };
  },
  trustProxyConfig: TrustProxyConfig = false,
): boolean {
  if (!originHeader || !originHeader.trim()) return false;
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader.trim());
  } catch {
    return false;
  }
  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }
  const remoteAddress = req.socket?.remoteAddress ?? req.raw?.socket?.remoteAddress;
  const trustForwardedHost = isPeerTrustedByProxyConfig(remoteAddress, trustProxyConfig);
  const forwardedHost = trustForwardedHost
    ? extractRightmostForwardedHost(req.headers['x-forwarded-host'])
    : '';
  const rawHost = req.headers.host;
  const hostStr = Array.isArray(rawHost) ? rawHost[0] : rawHost;
  const effectiveHost = forwardedHost || (typeof hostStr === 'string' ? hostStr.trim() : '');
  if (!effectiveHost || /[\s/@?#\\,]/.test(effectiveHost)) {
    return false;
  }
  let parsedHost: URL;
  try {
    parsedHost = new URL(`${parsedOrigin.protocol}//${effectiveHost}`);
  } catch {
    return false;
  }
  if (
    parsedHost.username ||
    parsedHost.password ||
    parsedHost.pathname !== '/' ||
    parsedHost.search ||
    parsedHost.hash
  ) {
    return false;
  }
  return parsedOrigin.host.toLowerCase() === parsedHost.host.toLowerCase();
}

export function normalizeClientIp(raw: string | undefined | null): string {
  if (!raw) return '';
  const first = raw.split(',')[0].trim();
  if (first.startsWith('::ffff:')) return first.slice(7);
  if (first === '::1') return '127.0.0.1';
  return first;
}

export function getRequestClientIp(req: FastifyRequest): string {
  // P1-11：仅信任 Fastify 经受信任代理白名单（trustProxy）解析后的 req.ip，绝不直接盲信 X-Forwarded-For 最左项
  return normalizeClientIp(req.ip);
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function apiError(
  reply: FastifyReply,
  status: number,
  code: ErrorCode,
  audience: 'student' | 'staff',
  vars?: Record<string, string | number>,
  extra?: Record<string, unknown>,
) {
  return reply.code(status).send({
    ok: false,
    code,
    message: formatErrorMessage(code, audience, vars),
    ...extra,
  });
}

export interface SessionControlState {
  focusLocked: boolean;
  lockedSeats: Set<number>;
  blackScreenAll: boolean;
  blackScreenAllMessage: string | null;
  blackScreenSeats: Map<number, string | null>;
  inputLockedAll: boolean;
  inputLockedSeats: Set<number>;
}

export function createServerContext(
  db: ArenaDatabase,
  opts?: { trustProxyEnabled?: boolean; trustProxyConfig?: TrustProxyConfig },
) {
  const trustProxyConfig: TrustProxyConfig =
    opts?.trustProxyConfig !== undefined ? opts.trustProxyConfig : Boolean(opts?.trustProxyEnabled);
  const trustProxyEnabled = Boolean(trustProxyConfig);
  // 实时在线连接与状态追踪
  const wsClients = new Set<WsClient>();
  /** 一次性大屏投屏短期换票存储（P1-7：单次消费、60 秒有效、上限 256 条） */
  const MAX_SHOWCASE_HANDOFF_TICKETS = 256;
  const SHOWCASE_HANDOFF_TTL_MS = 60_000;
  const showcaseHandoffTickets = new Map<string, { token: string; uid: string; expiresAt: number }>();

  const pruneShowcaseHandoffTickets = (nowMs = Date.now()) => {
    for (const [k, entry] of showcaseHandoffTickets.entries()) {
      if (entry.expiresAt <= nowMs) {
        showcaseHandoffTickets.delete(k);
      }
    }
    while (showcaseHandoffTickets.size > MAX_SHOWCASE_HANDOFF_TICKETS) {
      const oldest = showcaseHandoffTickets.keys().next().value;
      if (oldest === undefined) break;
      showcaseHandoffTickets.delete(oldest);
    }
  };

  const issueShowcaseHandoffTicket = (
    uid: string,
    rawBearerToken: string,
    nowMs = Date.now(),
  ): { ticket: string; expiresIn: number } => {
    pruneShowcaseHandoffTickets(nowMs);
    while (showcaseHandoffTickets.size >= MAX_SHOWCASE_HANDOFF_TICKETS) {
      const oldest = showcaseHandoffTickets.keys().next().value;
      if (oldest === undefined) break;
      showcaseHandoffTickets.delete(oldest);
    }
    const ticket = crypto.randomBytes(32).toString('hex');
    showcaseHandoffTickets.set(ticket, {
      token: rawBearerToken,
      uid,
      expiresAt: nowMs + SHOWCASE_HANDOFF_TTL_MS,
    });
    return { ticket, expiresIn: Math.floor(SHOWCASE_HANDOFF_TTL_MS / 1000) };
  };

  const consumeShowcaseHandoffTicket = (
    ticket: string,
    nowMs = Date.now(),
  ): { token: string; uid: string } | null => {
    const clean = ticket.trim();
    if (!clean) return null;
    const entry = showcaseHandoffTickets.get(clean);
    if (!entry) return null;
    // 原子单次消费：无论是否过期均立即删除
    showcaseHandoffTickets.delete(clean);
    if (entry.expiresAt <= nowMs) return null;
    return { token: entry.token, uid: entry.uid };
  };

  const clearShowcaseHandoffTicketsForUser = (uid: string) => {
    for (const [k, entry] of showcaseHandoffTickets.entries()) {
      if (entry.uid === uid) {
        showcaseHandoffTickets.delete(k);
      }
    }
  };
  /** seat_no -> { token, clientVersion, lastHeartbeat } */
  const activeSeatClaims = new Map<
    string,
    Map<number, { claimToken: string; clientVersion: string | null; claimedAt: number }>
  >();
  const runningSeatsBySession = new Map<string, Set<number>>();
  /** 学生端窗口专注/切屏防脱离状态追踪（sessionId -> seatNo -> { focused, awayCount }） */
  const focusStateBySession = new Map<string, Map<number, { focused: boolean; awayCount: number }>>();
  /** 学生端底层系统护航状态追踪（sessionId -> seatNo -> { osGuardActive, clientPlatform }） */
  const guardStateBySession = new Map<string, Map<number, { osGuardActive: boolean; clientPlatform: 'desktop' | 'web' | null }>>();
  /** P1-13：权威每堂课管控态内存快照（含肃静黑屏提示文案，用于学生 WS 重连即刻重同步） */
  const sessionControlStateBySession = new Map<string, SessionControlState>();

  const hydrateSessionControlState = (
    sessionId: string,
    sesRow?: Record<string, unknown>,
  ): SessionControlState => {
    const existing = sessionControlStateBySession.get(sessionId);
    if (existing) return existing;
    const row =
      sesRow ??
      (db.db
        .prepare(
          `SELECT focus_locked, locked_seats_json, black_screen, black_screen_seats_json,
                  input_locked, input_locked_seats_json
           FROM sessions WHERE session_id = ?`,
        )
        .get(sessionId) as Record<string, unknown> | undefined);
    const lockedSeats = new Set<number>(
      row ? (JSON.parse(String(row.locked_seats_json || '[]')) as number[]) : [],
    );
    const blackScreenSeatsArr = row
      ? (JSON.parse(String(row.black_screen_seats_json || '[]')) as number[])
      : [];
    const blackScreenSeats = new Map<number, string | null>();
    for (const sno of blackScreenSeatsArr) {
      blackScreenSeats.set(sno, '请抬头看老师 · 教师已单独肃静黑屏');
    }
    const inputLockedSeats = new Set<number>(
      row ? (JSON.parse(String(row.input_locked_seats_json || '[]')) as number[]) : [],
    );
    const blackScreenAll = Boolean(row?.black_screen);
    const state: SessionControlState = {
      focusLocked: Boolean(row?.focus_locked),
      lockedSeats,
      blackScreenAll,
      blackScreenAllMessage: blackScreenAll ? '请抬头看老师 · 课堂肃静模式' : null,
      blackScreenSeats,
      inputLockedAll: Boolean(row?.input_locked),
      inputLockedSeats,
    };
    sessionControlStateBySession.set(sessionId, state);
    return state;
  };

  const updateSessionControlState = (
    sessionId: string,
    updater: (state: SessionControlState) => void,
    sesRow?: Record<string, unknown>,
  ): void => {
    const st = hydrateSessionControlState(sessionId, sesRow);
    updater(st);
  };

  const buildStudentSessionStateSync = (
    sessionId: string,
    seatNo: number,
  ): Extract<ClassroomPushEvent, { event: 'session_state_sync' }> | null => {
    const row = db.db
      .prepare(
        `SELECT session_id, status, ended_at, active_unit_index, paused,
                focus_locked, locked_seats_json,
                black_screen, black_screen_seats_json,
                input_locked, input_locked_seats_json
         FROM sessions WHERE session_id = ?`,
      )
      .get(sessionId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const status = String(row.status ?? 'ended');
    const activeUnitIndex = Number(row.active_unit_index) || 0;
    const units = JSON.parse(db.getSessionPlan(sessionId)?.units_json ?? '[]') as LessonPlanUnitConfig[];
    const activeUnitId = units[activeUnitIndex]?.unit_id;
    const work = activeUnitId ? db.db.prepare(
      'SELECT status, saved_at, revision_note FROM works WHERE session_id = ? AND seat_no = ? AND unit_id = ?',
    ).get(sessionId, seatNo, activeUnitId) as { status: WorkRecord['status']; saved_at: string; revision_note: string | null } | undefined : null;
    const progress = {
      active_unit_id: activeUnitId,
      work_status: work?.status ?? null,
      work_saved_at: work?.saved_at ?? null,
      revision_note: work?.revision_note ?? null,
      help_active: status === 'active' && Boolean(db.db.prepare(
        "SELECT 1 FROM help_records WHERE session_id = ? AND seat_no = ? AND status = 'open'",
      ).get(sessionId, seatNo)),
    };
    if (status !== 'active') {
      return {
        event: 'session_state_sync',
        payload: {
          session_id: String(row.session_id),
          status,
          ...progress,
          ended_at: row.ended_at ? String(row.ended_at) : null,
          active_unit_index: activeUnitIndex,
          paused: false,
          focus_locked: false,
          seat_locked: false,
          black_screen: false,
          black_screen_message: null,
          input_locked: false,
        },
      };
    }

    const mem = sessionControlStateBySession.get(sessionId);
    const dbLockedSeats = new Set<number>(JSON.parse(String(row.locked_seats_json || '[]')) as number[]);
    const dbBlackSeats = new Set<number>(JSON.parse(String(row.black_screen_seats_json || '[]')) as number[]);
    const dbInputSeats = new Set<number>(JSON.parse(String(row.input_locked_seats_json || '[]')) as number[]);

    const focusLocked = mem ? mem.focusLocked : Boolean(row.focus_locked);
    const seatLocked = mem ? mem.lockedSeats.has(seatNo) : dbLockedSeats.has(seatNo);
    const blackScreenAll = mem ? mem.blackScreenAll : Boolean(row.black_screen);
    const blackScreenSeat = mem ? mem.blackScreenSeats.has(seatNo) : dbBlackSeats.has(seatNo);
    const blackScreen = blackScreenAll || blackScreenSeat;
    let blackScreenMessage: string | null = null;
    if (blackScreen) {
      if (mem?.blackScreenSeats.has(seatNo)) {
        blackScreenMessage = mem.blackScreenSeats.get(seatNo) ?? '请抬头看老师 · 教师已单独肃静黑屏';
      } else if (blackScreenAll) {
        blackScreenMessage = mem?.blackScreenAllMessage ?? '请抬头看老师 · 课堂肃静模式';
      } else {
        blackScreenMessage = '请抬头看老师 · 教师已单独肃静黑屏';
      }
    }
    const inputLocked =
      (mem ? mem.inputLockedAll : Boolean(row.input_locked)) ||
      (mem ? mem.inputLockedSeats.has(seatNo) : dbInputSeats.has(seatNo));

    return {
      event: 'session_state_sync',
      payload: {
        session_id: String(row.session_id),
        status,
        ...progress,
        active_unit_index: activeUnitIndex,
        paused: Boolean(row.paused),
        focus_locked: focusLocked,
        seat_locked: seatLocked,
        black_screen: blackScreen,
        black_screen_message: blackScreenMessage,
        input_locked: inputLocked,
      },
    };
  };
  /** 班级码防暴力破解锁定（ST-02 / E106：按客户端 IP 连续输错 5 次锁定 1 分钟，有界自动清理） */
  const MAX_CLASS_CODE_FAILURE_ENTRIES = 2048;
  const CLASS_CODE_FAILURE_STALE_MS = 15 * 60 * 1000;
  const classCodeFailures = new Map<string, { count: number; lockedUntil: number; lastFailAt: number }>();

  const pruneClassCodeFailures = (nowMs = Date.now()) => {
    for (const [k, entry] of classCodeFailures.entries()) {
      const lockExpired = entry.lockedUntil > 0 && entry.lockedUntil <= nowMs;
      const staleUnlocked = entry.lockedUntil === 0 && nowMs - entry.lastFailAt > CLASS_CODE_FAILURE_STALE_MS;
      if (lockExpired || staleUnlocked) {
        classCodeFailures.delete(k);
      }
    }
    while (classCodeFailures.size > MAX_CLASS_CODE_FAILURE_ENTRIES) {
      const oldestKey = classCodeFailures.keys().next().value;
      if (oldestKey === undefined) break;
      classCodeFailures.delete(oldestKey);
    }
  };

  const setSeatClaim = (sessionId: string, seatNo: number, claimToken: string, clientVersion: string | null) => {
    let claims = activeSeatClaims.get(sessionId);
    if (!claims) {
      claims = new Map();
      activeSeatClaims.set(sessionId, claims);
    }
    const nowMs = Date.now();
    claims.set(seatNo, { claimToken, clientVersion, claimedAt: nowMs });
    db.db
      .prepare(
        `INSERT INTO seat_claims (session_id, seat_no, claim_token, client_version, claimed_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(session_id, seat_no) DO UPDATE SET
           claim_token = excluded.claim_token,
           client_version = excluded.client_version,
           claimed_at = excluded.claimed_at`,
      )
      .run(sessionId, seatNo, claimToken, clientVersion, new Date(nowMs).toISOString());
  };

  const deleteSeatClaim = (sessionId: string, seatNo: number) => {
    activeSeatClaims.get(sessionId)?.delete(seatNo);
    db.db.prepare('DELETE FROM seat_claims WHERE session_id = ? AND seat_no = ?').run(sessionId, seatNo);
  };

  const getActiveSeatClaim = (
    sessionId: string,
    seatNo: number,
  ): { claimToken: string; clientVersion: string | null; claimedAt: number } | undefined => {
    const inMem = activeSeatClaims.get(sessionId)?.get(seatNo);
    if (inMem) return inMem;
    const row = db.db
      .prepare('SELECT claim_token, client_version, claimed_at FROM seat_claims WHERE session_id = ? AND seat_no = ?')
      .get(sessionId, seatNo) as { claim_token: string; client_version: string | null; claimed_at: string } | undefined;
    if (!row || !row.claim_token) return undefined;
    let claims = activeSeatClaims.get(sessionId);
    if (!claims) {
      claims = new Map();
      activeSeatClaims.set(sessionId, claims);
    }
    const hydrated = {
      claimToken: String(row.claim_token),
      clientVersion: row.client_version ? String(row.client_version) : null,
      claimedAt: Date.parse(row.claimed_at) || Date.now(),
    };
    claims.set(seatNo, hydrated);
    return hydrated;
  };

  /** 座位冲突（409 E102）无令牌举手求助限流（P1-5：每 IP+课次+座位 30 秒 1 次，有界自动清理） */
  const MAX_CONFLICT_HELP_ENTRIES = 1024;
  const CONFLICT_HELP_COOLDOWN_MS = 30 * 1000;
  const conflictHelpCooldowns = new Map<string, number>();

  const checkAndRecordConflictHelpRateLimit = (
    key: string,
    nowMs = Date.now(),
  ): { allowed: true } | { allowed: false; retryAfterS: number } => {
    for (const [k, ts] of conflictHelpCooldowns.entries()) {
      if (nowMs - ts >= CONFLICT_HELP_COOLDOWN_MS) {
        conflictHelpCooldowns.delete(k);
      }
    }
    const prev = conflictHelpCooldowns.get(key);
    if (prev !== undefined && nowMs - prev < CONFLICT_HELP_COOLDOWN_MS) {
      return { allowed: false, retryAfterS: Math.max(1, Math.ceil((CONFLICT_HELP_COOLDOWN_MS - (nowMs - prev)) / 1000)) };
    }
    while (conflictHelpCooldowns.size >= MAX_CONFLICT_HELP_ENTRIES) {
      const oldestKey = conflictHelpCooldowns.keys().next().value;
      if (oldestKey === undefined) break;
      conflictHelpCooldowns.delete(oldestKey);
    }
    conflictHelpCooldowns.set(key, nowMs);
    return { allowed: true };
  };

  const SEAT_CLAIM_GRACE_MS = 24 * 60 * 60 * 1000;

  const pruneExpiredSeatClaims = (nowMs = Date.now()) => {
    const cutoffIso = new Date(nowMs - SEAT_CLAIM_GRACE_MS).toISOString();
    try {
      db.db
        .prepare(
          `DELETE FROM seat_claims
           WHERE session_id IN (
             SELECT session_id FROM sessions WHERE status = 'ended' AND COALESCE(ended_at, started_at) < ?
           )`,
        )
        .run(cutoffIso);
    } catch {
      // ignore if db momentarily closed
    }
  };

  const isClaimGraceExpired = (sessionId: string, nowMs = Date.now()): boolean => {
    const row = db.db
      .prepare('SELECT status, ended_at, started_at FROM sessions WHERE session_id = ?')
      .get(sessionId) as { status: string; ended_at: string | null; started_at: string } | undefined;
    if (!row) return true;
    if (row.status === 'ended') {
      const refIso = row.ended_at ?? row.started_at;
      const refMs = Date.parse(refIso);
      if (Number.isFinite(refMs) && nowMs - refMs > SEAT_CLAIM_GRACE_MS) {
        return true;
      }
    }
    return false;
  };

  const verifySeatClaimToken = (sessionId: string, seatNo: number, providedToken: unknown): boolean => {
    // P0-6：严格 Fail-Closed，未认领座位、已失效或超过结课 24h 宽限期一律拒绝
    if (isClaimGraceExpired(sessionId)) return false;
    const existing = getActiveSeatClaim(sessionId, seatNo);
    if (!existing || !existing.claimToken) return false;
    if (typeof providedToken !== 'string') return false;
    const candidate = providedToken.trim();
    if (!candidate) return false;
    return timingSafeStringEqual(existing.claimToken, candidate);
  };

  const clearSessionRuntimeState = (sessionId: string) => {
    activeSeatClaims.delete(sessionId);
    runningSeatsBySession.delete(sessionId);
    focusStateBySession.delete(sessionId);
    guardStateBySession.delete(sessionId);
    sessionControlStateBySession.delete(sessionId);
    // P0-6：结课后保留 seat_claims 24 小时宽限期以支持离线队列安全补传，仅清理超过 24 小时的历史结课记录
    pruneExpiredSeatClaims();
  };

  const clearAllRuntimeState = () => {
    activeSeatClaims.clear();
    runningSeatsBySession.clear();
    focusStateBySession.clear();
    guardStateBySession.clear();
    sessionControlStateBySession.clear();
    classCodeFailures.clear();
    conflictHelpCooldowns.clear();
    showcaseHandoffTickets.clear();
  };

  const closeSocketsForUser = (uid: string, reason = 'Session revoked') => {
    clearShowcaseHandoffTicketsForUser(uid);
    for (const c of Array.from(wsClients)) {
      if (c.uid === uid) {
        wsClients.delete(c);
        try {
          c.socket.close?.(1008, reason);
        } catch {
          // ignore
        }
      }
    }
  };

  const closeSocketsForSeat = (
    sessionId: string,
    seatNo: number,
    exceptClaimToken?: string,
    reason = 'Seat reclaimed',
  ) => {
    for (const c of Array.from(wsClients)) {
      if (c.role !== 'student' || c.sessionId !== sessionId || c.seatNo !== seatNo) continue;
      if (exceptClaimToken && c.claimToken && timingSafeStringEqual(c.claimToken, exceptClaimToken)) continue;
      wsClients.delete(c);
      try {
        c.socket.close?.(1008, reason);
      } catch {
        // ignore
      }
    }
  };

  const closeAllSockets = (reason = 'Server state restored') => {
    for (const c of Array.from(wsClients)) {
      wsClients.delete(c);
      try {
        c.socket.close?.(1008, reason);
      } catch {
        // ignore
      }
    }
  };

  const getOnlineAgentSeats = (): Set<number> => {
    const out = new Set<number>();
    for (const c of wsClients) {
      if (c.role === 'agent' && c.seatNo) out.add(c.seatNo);
    }
    return out;
  };

  const getOnlineSeatsMap = (sessionId: string): Map<number, { clientVersion: string | null }> => {
    const out = new Map<number, { clientVersion: string | null }>();
    let claims = activeSeatClaims.get(sessionId);
    if (!claims) {
      const dbClaims = db.db
        .prepare('SELECT seat_no, claim_token, client_version, claimed_at FROM seat_claims WHERE session_id = ?')
        .all(sessionId) as Array<{ seat_no: number; claim_token: string; client_version: string | null; claimed_at: string }>;
      if (dbClaims.length > 0) {
        claims = new Map();
        for (const r of dbClaims) {
          claims.set(Number(r.seat_no), {
            claimToken: String(r.claim_token),
            clientVersion: r.client_version ? String(r.client_version) : null,
            claimedAt: Date.parse(r.claimed_at) || Date.now(),
          });
        }
        activeSeatClaims.set(sessionId, claims);
      }
    }
    if (claims) {
      for (const [sno, info] of claims.entries()) {
        out.set(sno, { clientVersion: info.clientVersion });
      }
    }
    for (const c of wsClients) {
      if (c.role === 'student' && c.sessionId === sessionId && c.seatNo) {
        out.set(c.seatNo, { clientVersion: c.clientVersion ?? null });
      }
    }
    return out;
  };

  const safeWsSend = (client: WsClient, raw: string) => {
    if (client.socket.readyState !== 1) return;
    try {
      client.socket.send(raw);
    } catch {
      wsClients.delete(client);
    }
  };

  const sendStudentSessionStateSync = (client: WsClient) => {
    if (client.role !== 'student' || !client.sessionId || client.seatNo === undefined) return;
    try {
      const syncMsg = buildStudentSessionStateSync(client.sessionId, client.seatNo);
      if (syncMsg) {
        safeWsSend(client, JSON.stringify(syncMsg));
      }
    } catch {
      // ignore transient db error during close/restore
    }
  };

  type StudentPushEvent =
    | Exclude<ClassroomPushEvent, { event: 'session_started' }>
    | { event: 'session_started'; session_id: string; unit_id: string; unit_index: number };

  const broadcastToStudents = (sessionId: string, payload: StudentPushEvent, onlySeatNo?: number) => {
    // P0-7：绝不向未认证的学生等待页 WS 广播明文 class_code
    const safePayload =
      payload.event === 'session_started'
        ? {
            event: 'session_started' as const,
            session_id: payload.session_id,
            unit_id: payload.unit_id,
            unit_index: payload.unit_index,
          }
        : payload;
    const isLifecycleEvent =
      safePayload.event === 'session_started' || safePayload.event === 'session_ended';
    const raw = JSON.stringify(safePayload);
    for (const c of Array.from(wsClients)) {
      if (c.role !== 'student') continue;
      if (!c.sessionId) {
        // P2-1：无已验证 sessionId 的等待页学生 WS 仅允许接收开课/下课事件，防止窃听课堂与单座指令
        if (!isLifecycleEvent) continue;
      } else if (c.sessionId !== sessionId && safePayload.event !== 'session_started') {
        continue;
      }
      if (onlySeatNo !== undefined && c.seatNo !== onlySeatNo) continue;
      safeWsSend(c, raw);
    }
  };

  const broadcastToAgents = (payload: ClassroomPushEvent, onlySeatNo?: number) => {
    const raw = JSON.stringify(payload);
    for (const c of Array.from(wsClients)) {
      if (c.role !== 'agent') continue;
      if (onlySeatNo !== undefined && c.seatNo !== onlySeatNo) continue;
      safeWsSend(c, raw);
    }
  };

  const DASHBOARD_COALESCE_MS = 100;
  const lastDashboardPushAt = new Map<string, number>();
  const pendingDashboardTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const hasDashboardWatchers = (): boolean => {
    for (const c of wsClients) {
      if ((c.role === 'teacher' || c.role === 'showcase') && c.socket.readyState === 1) {
        return true;
      }
    }
    return false;
  };

  const flushDashboardNow = (sessionId: string) => {
    if (!hasDashboardWatchers()) return;
    lastDashboardPushAt.set(sessionId, Date.now());
    let dash: ReturnType<ArenaDatabase['buildDashboard']>;
    try {
      const online = getOnlineSeatsMap(sessionId);
      const running = runningSeatsBySession.get(sessionId) ?? new Set<number>();
      const focusMap = focusStateBySession.get(sessionId);
      const guardMap = guardStateBySession.get(sessionId);
      const agentSeats = getOnlineAgentSeats();
      dash = db.buildDashboard(sessionId, online, running, focusMap, guardMap, agentSeats);
    } catch {
      // 服务关闭或加密备份恢复期间数据库连接可能短暂关闭，忽略瞬态断开推送
      return;
    }
    if (!dash) return;
    const msg: ClassroomPushEvent = {
      event: 'dashboard_refresh',
      session_id: sessionId,
      seats: dash.seats,
      help_queue: dash.help_queue,
      paused: Boolean(dash.session.paused),
      focus_locked: Boolean(dash.session.focus_locked),
      locked_seats: JSON.parse(String(dash.session.locked_seats_json || '[]')),
      black_screen: Boolean(dash.session.black_screen),
      black_screen_seats: JSON.parse(String(dash.session.black_screen_seats_json || '[]')),
      input_locked: Boolean(dash.session.input_locked),
      input_locked_seats: JSON.parse(String(dash.session.input_locked_seats_json || '[]')),
      unit_index: Number(dash.session.active_unit_index),
      active_unit_id: dash.active_unit_id,
      status: String(dash.session.status),
    };
    const raw = JSON.stringify(msg);
    for (const c of Array.from(wsClients)) {
      if (c.role === 'teacher' || c.role === 'showcase') {
        safeWsSend(c, raw);
      }
    }
  };

  const broadcastDashboard = (sessionId: string) => {
    if (!hasDashboardWatchers()) return;
    const now = Date.now();
    const last = lastDashboardPushAt.get(sessionId) ?? 0;
    const elapsed = now - last;
    if (elapsed >= DASHBOARD_COALESCE_MS) {
      const existing = pendingDashboardTimers.get(sessionId);
      if (existing) {
        clearTimeout(existing);
        pendingDashboardTimers.delete(sessionId);
      }
      flushDashboardNow(sessionId);
      return;
    }
    if (pendingDashboardTimers.has(sessionId)) return;
    const timer = setTimeout(() => {
      pendingDashboardTimers.delete(sessionId);
      flushDashboardNow(sessionId);
    }, Math.max(10, DASHBOARD_COALESCE_MS - elapsed));
    timer.unref?.();
    pendingDashboardTimers.set(sessionId, timer);
  };

  const broadcastToShowcaseAndTeachers = (payload: ClassroomPushEvent) => {
    const raw = JSON.stringify(payload);
    for (const c of Array.from(wsClients)) {
      if (c.role === 'teacher' || c.role === 'showcase') {
        safeWsSend(c, raw);
      }
    }
  };

  const tryAuthenticateStaff = (
    request: FastifyRequest,
    allowedRoles: Array<'teacher' | 'admin'> = ['teacher', 'admin'],
    opts?: { allowQueryToken?: boolean },
  ): AuthTokenPayload | null => {
    const header = request.headers.authorization;
    const queryToken = opts?.allowQueryToken
      ? (request.query as Record<string, string | undefined>)?.token
      : undefined;
    const rawToken = header?.startsWith('Bearer ') ? header.slice(7).trim() : (queryToken ?? '').trim();
    if (!rawToken) return null;
    const user = verifyAuthToken(rawToken, db.getConfig().token_secret_hex);
    if (!user || !allowedRoles.includes(user.role)) return null;
    const dbUser = db.db
      .prepare('SELECT active, token_version FROM users WHERE uid = ? AND role = ?')
      .get(user.uid, user.role) as { active: number; token_version: number } | undefined;
    if (!dbUser || !dbUser.active) return null;
    if (typeof user.tv !== 'number' || user.tv !== Number(dbUser.token_version)) return null;
    return user;
  };

  const requireRole = (roles: Array<'teacher' | 'admin'>, opts?: { allowQueryToken?: boolean }) => {
    const allowQueryToken = Boolean(opts?.allowQueryToken);
    return async (request: FastifyRequest, reply: FastifyReply) => {
      const header = request.headers.authorization;
      const queryToken = allowQueryToken
        ? (request.query as Record<string, string | undefined>)?.token
        : undefined;
      const rawToken = header?.startsWith('Bearer ') ? header.slice(7).trim() : (queryToken ?? '').trim();
      if (!rawToken) {
        return reply.code(401).send({ ok: false, code: 'E107', message: '请先登录' });
      }
      const user = verifyAuthToken(rawToken, db.getConfig().token_secret_hex);
      if (!user) {
        return reply.code(401).send({ ok: false, code: 'E107', message: '登录凭据无效或已过期，请重新登录' });
      }
      if (!roles.includes(user.role)) {
        return reply.code(403).send({ ok: false, code: 'E107', message: '无权执行此操作' });
      }
      // 实时校验账号仍处于启用状态且 token_version 未吊销（改密/重置/停用立即失效）
      const dbUser = db.db
        .prepare('SELECT active, token_version FROM users WHERE uid = ? AND role = ?')
        .get(user.uid, user.role) as { active: number; token_version: number } | undefined;
      if (!dbUser || !dbUser.active) {
        return reply.code(403).send({ ok: false, code: 'E107', message: '账号已停用或不存在，请重新登录' });
      }
      if (typeof user.tv !== 'number' || user.tv !== Number(dbUser.token_version)) {
        return reply.code(401).send({ ok: false, code: 'E107', message: '登录会话已失效，请重新登录' });
      }
      request.authUser = user;
    };
  };

  const getEffectiveSeatStudents = (sessionId: string, seatNo: number): { studentNos: string[]; displayNames: string[]; displayMode: string; isBatch: boolean } => {
    const ses = db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(sessionId) as Record<string, unknown>;
    const cls = db.db.prepare('SELECT display_mode, is_batch FROM classes WHERE class_id = ?').get(String(ses.class_id)) as Record<string, unknown>;
    const isBatch = Boolean(cls.is_batch);
    const displayMode = String(cls.display_mode ?? 'name');
    if (isBatch) {
      return {
        studentNos: [`BATCH-${sessionId.slice(-4)}-${String(seatNo).padStart(2, '0')}`],
        displayNames: [`研学 ${String(seatNo).padStart(2, '0')} 号`],
        displayMode: 'name',
        isBatch: true,
      };
    }
    const temp = JSON.parse(String(ses.temp_seating_json || '{}')) as Record<string, string[]>;
    const absent = new Set(JSON.parse(String(ses.absent_nos_json || '[]')) as string[]);
    let nos = temp[String(seatNo)];
    if (!nos) {
      const row = db.db
        .prepare('SELECT student_nos_json FROM seat_maps WHERE class_id = ? AND seat_no = ?')
        .get(String(ses.class_id), seatNo) as { student_nos_json: string } | undefined;
      nos = row ? JSON.parse(row.student_nos_json) : [];
    }
    const present = nos.filter((n) => !absent.has(n)).slice(0, 2);
    const displayNames =
      displayMode === 'student_no' || present.length === 0
        ? [...present]
        : (() => {
            const nameMap = db.getStudentNameMapForNos(present);
            return present.map((n) => nameMap.get(n) ?? n);
          })();
    return { studentNos: present, displayNames, displayMode, isBatch: false };
  };

  const buildUnitContextForSession = (sessionRow: Record<string, unknown>) => {
    const plan = db.getSessionPlan(String(sessionRow.session_id));
    if (!plan?.units_json) throw new Error('课堂计划不存在');
    const planUnits = JSON.parse(String(plan.units_json)) as LessonPlanUnitConfig[];
    const idx = Math.min(Number(sessionRow.active_unit_index) || 0, Math.max(0, planUnits.length - 1));
    const unitCfg = normalizeLessonSettings(planUnits[idx]) ?? planUnits[idx];
    const bundle = getUnitBundle(unitCfg.unit_id)!;
    const effectiveSceneId = unitCfg.override_scene_id || bundle.task.scene.scene_id;
    const scene = getSceneDefinition(effectiveSceneId);
    const anchors =
      effectiveSceneId !== bundle.task.scene.scene_id
        ? bundle.task.scene.anchors.map((a) => {
            const ov = scene.defaultAnchors[a.id];
            if (!ov) return a;
            return {
              ...a,
              label: ov.label,
              ...(ov.signText !== undefined ? { signText: ov.signText } : {}),
              ...(ov.meterValue !== undefined ? { meterValue: ov.meterValue } : {}),
              ...(ov.meterNormal !== undefined ? { meterNormal: ov.meterNormal } : {}),
            };
          })
        : bundle.task.scene.anchors;
    const task = {
      ...bundle.task,
      scene: {
        ...bundle.task.scene,
        scene_id: effectiveSceneId,
        anchors,
      },
      blocks: {
        ...bundle.task.blocks,
        whitelist:
          Array.isArray(unitCfg.allowed_blocks) && unitCfg.allowed_blocks.length > 0
            ? unitCfg.allowed_blocks
            : bundle.task.blocks.whitelist,
      },
      params: Array.isArray(unitCfg.open_params) ? unitCfg.open_params : [],
    };
    return { plan, planUnits, unitIndex: idx, unitCfg, bundle, task, scene };
  };

  const getTotalOnlineSeatsCount = (): number => {
    const activeSes = db.db
      .prepare("SELECT session_id FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1")
      .get() as { session_id: string } | undefined;
    return activeSes ? getOnlineSeatsMap(activeSes.session_id).size : 0;
  };

  const cloudControl = createCloudControlClient(db, getTotalOnlineSeatsCount, {
    onLockdownActivated: (reason) => {
      try {
        const activeRows = db.db
          .prepare("SELECT session_id FROM sessions WHERE status = 'active'")
          .all() as Array<{ session_id: string }>;
        for (const row of activeRows) {
          db.db.prepare('UPDATE sessions SET paused = 1 WHERE session_id = ?').run(row.session_id);
          broadcastToStudents(row.session_id, {
            event: 'pause_all',
            session_id: row.session_id,
            paused: true,
          });
          broadcastDashboard(row.session_id);
        }
        db.logAudit('hq_cloud', 'system', 'cloud_lockdown_broadcast', `总部远程锁定已立即暂停 ${activeRows.length} 个进行中课堂：${reason}`);
      } catch {
        // ignore transient db error during close/restore
      }
    },
    onPolicyChanged: () => {
      try {
        const activeRows = db.db
          .prepare("SELECT session_id FROM sessions WHERE status = 'active'")
          .all() as Array<{ session_id: string }>;
        for (const row of activeRows) {
          broadcastDashboard(row.session_id);
        }
      } catch {
        // ignore transient db error
      }
    },
    onUsersRevoked: (uids) => {
      for (const uid of uids) {
        closeSocketsForUser(uid, 'Account revoked by HQ');
      }
    },
  });

  const buildDiscoveryPayload = (opts?: { includeClassCode?: boolean }) => {
    const cfg = db.getConfig();
    const lic = db.getCurrentLicense();
    const evalLic = db.evaluateCurrentLicense();
    const activeSes = db.db
      .prepare("SELECT session_id, class_id, class_code, active_unit_index, paused, started_at, billing_mode FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    const occupiedSeats = activeSes ? Array.from(getOnlineSeatsMap(String(activeSes.session_id)).keys()).sort((a, b) => a - b) : [];
    const meterState = evalLic.meter_enabled ? db.getMeterState() : null;
    const sanitizedActiveSession = activeSes
      ? {
          session_id: activeSes.session_id,
          class_id: activeSes.class_id,
          has_class_code: Boolean(activeSes.class_code),
          ...(opts?.includeClassCode ? { class_code: activeSes.class_code } : {}),
          active_unit_index: activeSes.active_unit_index,
          paused: activeSes.paused,
          started_at: activeSes.started_at,
          billing_mode: activeSes.billing_mode,
        }
      : null;
    const publicDemoAutofill = !db.productionMode && process.env.YQ_PUBLIC_DEMO_AUTOFILL === '1';
    const demoQuickLogin = publicDemoAutofill
      ? {
          enabled: true,
          teacher: {
            username: (process.env.YQ_DEMO_TEACHER_USER || 'teacher').trim() || 'teacher',
            password: process.env.YQ_DEMO_TEACHER_PASSWORD || 'teacher123',
          },
          admin: {
            username: (process.env.YQ_DEMO_ADMIN_USER || 'admin').trim() || 'admin',
            password: process.env.YQ_DEMO_ADMIN_PASSWORD || 'admin123',
          },
          student_class_code: activeSes?.class_code ? String(activeSes.class_code) : null,
          student_seat_no: 7,
        }
      : undefined;
    return {
      ok: true,
      service: 'yq-arena-os-edu',
      product_name: 'YQ Arena 具身智能教育实训平台',
      runtime_mode: db.productionMode ? ('production' as const) : ('demo' as const),
      server_serial: cfg.server_serial,
      school_name: cfg.school_name,
      ...(db.productionMode ? {} : { demo_schools: [...DEMO_SCHOOL_OPTIONS] }),
      ...(demoQuickLogin ? { demo_quick_login: demoQuickLogin } : {}),
      venue_name: cfg.venue_name,
      network_address: cfg.network_address,
      lan_ips: getLanIpAddresses(),
      server_version: cfg.server_version,
      runtime_version: cfg.runtime_version,
      client_version: cfg.client_version,
      curriculum_version_label: cfg.curriculum_version_label,
      setup_completed: cfg.setup_completed,
      has_valid_license: Boolean(lic),
      seat_capacity: db.getSeatCapacity(),
      lab_seat_claim_mode: cfg.lab_seat_claim_mode,
      license_type: evalLic.license_type,
      sku: evalLic.sku,
      expire_at: evalLic.expire_at,
      license_expired: evalLic.expired,
      days_until_expiry: evalLic.days_until_expiry,
      expiring_soon: evalLic.expiring_soon,
      watermark_text: evalLic.watermark_text,
      meter_enabled: evalLic.meter_enabled,
      meter_balance: meterState?.balance ?? null,
      meter_security_locked: meterState?.security_locked ?? false,
      country_code: evalLic.country_code,
      locale: evalLic.locale,
      default_locale: cfg.default_locale || 'zh-CN',
      occupied_seats: occupiedSeats,
      active_session: sanitizedActiveSession,
      cloud_policy: cloudControl.getState(),
    };
  };

  return {
    db,
    trustProxyConfig,
    trustProxyEnabled,
    cloudControl,
    wsClients,
    activeSeatClaims,
    runningSeatsBySession,
    focusStateBySession,
    guardStateBySession,
    sessionControlStateBySession,
    updateSessionControlState,
    buildStudentSessionStateSync,
    sendStudentSessionStateSync,
    classCodeFailures,
    pruneClassCodeFailures,
    checkAndRecordConflictHelpRateLimit,
    pruneExpiredSeatClaims,
    issueShowcaseHandoffTicket,
    consumeShowcaseHandoffTicket,
    clearShowcaseHandoffTicketsForUser,
    setSeatClaim,
    deleteSeatClaim,
    getActiveSeatClaim,
    verifySeatClaimToken,
    clearSessionRuntimeState,
    clearAllRuntimeState,
    closeSocketsForUser,
    closeSocketsForSeat,
    closeAllSockets,
    getOnlineAgentSeats,
    getOnlineSeatsMap,
    safeWsSend,
    broadcastToStudents,
    broadcastToAgents,
    broadcastDashboard,
    broadcastToShowcaseAndTeachers,
    tryAuthenticateStaff,
    requireRole,
    getEffectiveSeatStudents,
    buildUnitContextForSession,
    buildDiscoveryPayload,
  };
}

export type ServerContext = ReturnType<typeof createServerContext>;
