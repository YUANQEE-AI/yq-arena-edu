import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  formatErrorMessage,
  type ClassroomPushEvent,
  type ErrorCode,
  type LessonPlanUnitConfig,
} from '@yq-edu/shared';
import { getSceneDefinition, getUnitBundle } from '@yq-edu/curriculum';
import { verifyAuthToken, type AuthTokenPayload } from './crypto.js';
import { ArenaDatabase, DEMO_SCHOOL_OPTIONS } from './db.js';
import { createCloudControlClient } from './cloud-control.js';
import { getLanIpAddresses } from './discovery.js';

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
  seatNo?: number;
  sessionId?: string;
  clientVersion?: string | null;
  macAddress?: string | null;
  hostname?: string | null;
  clientPlatform?: 'desktop' | 'web' | null;
  osGuardActive?: boolean;
}

export function normalizeClientIp(raw: string | undefined | null): string {
  if (!raw) return '';
  const first = raw.split(',')[0].trim();
  if (first.startsWith('::ffff:')) return first.slice(7);
  if (first === '::1') return '127.0.0.1';
  return first;
}

export function getRequestClientIp(req: FastifyRequest): string {
  const xff = process.env.YQ_TRUST_PROXY === '1' ? (req.headers['x-forwarded-for'] as string | undefined) : undefined;
  return normalizeClientIp(xff || req.ip);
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

export function createServerContext(db: ArenaDatabase) {
  // 实时在线连接与状态追踪
  const wsClients = new Set<WsClient>();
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

  const verifySeatClaimToken = (sessionId: string, seatNo: number, providedToken: unknown): boolean => {
    const existing = getActiveSeatClaim(sessionId, seatNo);
    if (!existing || !existing.claimToken) return true;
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
    try {
      db.db.prepare('DELETE FROM seat_claims WHERE session_id = ?').run(sessionId);
    } catch {
      // ignore if session already cascade-deleted
    }
  };

  const clearAllRuntimeState = () => {
    activeSeatClaims.clear();
    runningSeatsBySession.clear();
    focusStateBySession.clear();
    guardStateBySession.clear();
    classCodeFailures.clear();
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

  const broadcastToStudents = (sessionId: string, payload: ClassroomPushEvent, onlySeatNo?: number) => {
    const raw = JSON.stringify(payload);
    for (const c of Array.from(wsClients)) {
      if (c.role !== 'student') continue;
      if (c.sessionId && c.sessionId !== sessionId && payload.event !== 'session_started') continue;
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
  ): AuthTokenPayload | null => {
    const header = request.headers.authorization;
    const queryToken = (request.query as Record<string, string | undefined>)?.token;
    const rawToken = header?.startsWith('Bearer ') ? header.slice(7) : queryToken;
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

  const requireRole = (roles: Array<'teacher' | 'admin'>) => {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      const header = request.headers.authorization;
      const queryToken = (request.query as Record<string, string | undefined>)?.token;
      const rawToken = header?.startsWith('Bearer ') ? header.slice(7) : queryToken;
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
    const unitCfg = planUnits[idx];
    const bundle = getUnitBundle(unitCfg.unit_id)!;
    const effectiveSceneId = unitCfg.override_scene_id || bundle.task.scene.scene_id;
    const scene = getSceneDefinition(effectiveSceneId);
    const task = {
      ...bundle.task,
      scene: {
        ...bundle.task.scene,
        scene_id: effectiveSceneId,
      },
      blocks: {
        ...bundle.task.blocks,
        whitelist: unitCfg.allowed_blocks.length > 0 ? unitCfg.allowed_blocks : bundle.task.blocks.whitelist,
      },
      params: unitCfg.open_params,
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
    return {
      ok: true,
      service: 'yq-arena-os-edu',
      product_name: 'YQ Arena 具身智能教育实训平台',
      runtime_mode: db.productionMode ? ('production' as const) : ('demo' as const),
      server_serial: cfg.server_serial,
      school_name: cfg.school_name,
      ...(db.productionMode ? {} : { demo_schools: [...DEMO_SCHOOL_OPTIONS] }),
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
      occupied_seats: occupiedSeats,
      active_session: sanitizedActiveSession,
      cloud_policy: cloudControl.getState(),
    };
  };

  return {
    db,
    cloudControl,
    wsClients,
    activeSeatClaims,
    runningSeatsBySession,
    focusStateBySession,
    guardStateBySession,
    classCodeFailures,
    pruneClassCodeFailures,
    setSeatClaim,
    deleteSeatClaim,
    getActiveSeatClaim,
    verifySeatClaimToken,
    clearSessionRuntimeState,
    clearAllRuntimeState,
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
