import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import staticPlugin from '@fastify/static';
interface MinimalSocket {
  readyState: number;
  send(data: string): void;
  close?(code?: number, reason?: string): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
}
import {
  APP_VERSION,
  formatErrorMessage,
  MAX_STUDENT_SEATS,
  maxOpenParamsForLevel,
  TrainingJobRequestSchema,
  type ClassroomPushEvent,
  type DifficultyLevel,
  type ErrorCode,
  type LessonPlanUnitConfig,
  type MeterBillingMode,
} from '@yq-edu/shared';
import {
  ALL_UNITS,
  canSwitchUnitToScene,
  COURSE_PACK_CATALOG,
  CURRICULUM_FRAMEWORK,
  getSceneDefinition,
  getSceneFamilyName,
  getSemesterPlanTemplate,
  getTrainedReplay,
  getUnitBundle,
  SCENE_DEFINITIONS,
  SEMESTER_PLAN_TEMPLATES,
} from '@yq-edu/curriculum';
import {
  createAuthToken,
  hashPassword,
  verifyAuthToken,
  verifyPassword,
  verifySignedCoursePackFile,
  verifySignedLicenseFile,
  verifySignedUpdatePackFile,
  verifySignedVoucherFile,
  type AuthTokenPayload,
} from './crypto.js';
import { ArenaDatabase, DEMO_SCHOOL_OPTIONS } from './db.js';
import { getLanIpAddresses } from './discovery.js';
import {
  buildCertificatesPrintableHtml,
  buildDiagnosticZip,
  buildGradesCsv,
  buildGradesXlsx,
  buildLabPolicyKitZip,
  buildMeterStatementCsv,
  buildMeterStatementPrintableHtml,
  buildPortfolioPrintableHtml,
  buildRosterTemplateXlsx,
  buildSemesterSyllabusHtml,
  escapeCsvCell,
  parseRosterXlsx,
  type GradeExportRow,
} from './exports.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthTokenPayload;
  }
}

export interface CreateServerOptions {
  dataDir: string;
  backupDir?: string;
  freshInstall?: boolean;
  productionMode?: boolean;
  vendorPublicKeyPem?: string;
  serverSerial?: string;
  staticClientDir?: string;
  logger?: boolean;
}

export interface ServerBundle {
  app: FastifyInstance;
  db: ArenaDatabase;
}

interface WsClient {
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

function normalizeClientIp(raw: string | undefined | null): string {
  if (!raw) return '';
  const first = raw.split(',')[0].trim();
  if (first.startsWith('::ffff:')) return first.slice(7);
  if (first === '::1') return '127.0.0.1';
  return first;
}

function apiError(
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

export async function createArenaServer(opts: CreateServerOptions): Promise<ServerBundle> {
  const db = new ArenaDatabase(opts.dataDir, {
    freshInstall: opts.freshInstall,
    productionMode: opts.productionMode,
    vendorPublicKeyPem: opts.vendorPublicKeyPem,
    serverSerial: opts.serverSerial,
    backupDir: opts.backupDir,
  });
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 32 * 1024 * 1024 });

  await app.register(cors, { origin: true, credentials: true });
  await app.register(multipart, { limits: { fileSize: 30 * 1024 * 1024 } });
  await app.register(websocket);

  // PRD V2.0 2.1：自动静默热更新版本头，消除客户端版本漂移与 E501 历史包袱
  app.addHook('onSend', async (_req, reply, payload) => {
    try {
      const ver = db.getConfig().server_version;
      reply.header('X-App-Version', ver);
    } catch {
      // ignore if db momentarily closed during backup restore
    }
    return payload;
  });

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
  /** 班级码防暴力破解锁定（ST-02 / E106：连续输错 5 次锁定 1 分钟） */
  const classCodeFailures = new Map<string, { count: number; lockedUntil: number }>();

  const getOnlineAgentSeats = (): Set<number> => {
    const out = new Set<number>();
    for (const c of wsClients) {
      if (c.role === 'agent' && c.seatNo) out.add(c.seatNo);
    }
    return out;
  };

  const getOnlineSeatsMap = (sessionId: string): Map<number, { clientVersion: string | null }> => {
    const out = new Map<number, { clientVersion: string | null }>();
    const claims = activeSeatClaims.get(sessionId);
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

  const broadcastDashboard = (sessionId: string) => {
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

  const broadcastToShowcaseAndTeachers = (payload: ClassroomPushEvent) => {
    const raw = JSON.stringify(payload);
    for (const c of Array.from(wsClients)) {
      if (c.role === 'teacher' || c.role === 'showcase') {
        safeWsSend(c, raw);
      }
    }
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
      if (!user || !roles.includes(user.role)) {
        return reply.code(403).send({ ok: false, code: 'E107', message: '无权执行此操作' });
      }
      // 实时校验账号仍处于启用状态（停用教师账号后立即失效，不等 12 小时过期）
      const dbUser = db.db
        .prepare('SELECT active FROM users WHERE uid = ? AND role = ?')
        .get(user.uid, user.role) as { active: number } | undefined;
      if (!dbUser || !dbUser.active) {
        return reply.code(403).send({ ok: false, code: 'E107', message: '账号已停用或不存在，请重新登录' });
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
    const nameMap = db.getStudentNameMap();
    const displayNames = present.map((n) => (displayMode === 'student_no' ? n : (nameMap.get(n) ?? n)));
    return { studentNos: present, displayNames, displayMode, isBatch: false };
  };

  const buildUnitContextForSession = (sessionRow: Record<string, unknown>) => {
    const plan = db.db
      .prepare('SELECT * FROM lesson_plans WHERE plan_id = ?')
      .get(String(sessionRow.plan_id)) as Record<string, unknown>;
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

  // ============================================================================
  // WebSocket 实时通道（IF-05 课堂事件推送 / IF-08 求助 / IF-09 看板推送）
  // ============================================================================
  app.get('/ws', { websocket: true }, (socket, req) => {
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const role: WsClient['role'] =
      q.role === 'teacher' || q.role === 'admin' || q.role === 'showcase' || q.role === 'agent' ? q.role : 'student';
    // 教师/管理员/大屏展演 WebSocket 必须携带有效签名 Token（SV-11 / NF-07）
    if (role === 'teacher' || role === 'admin' || role === 'showcase') {
      const authHeader = req.headers.authorization;
      const rawTok = q.token || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : '');
      const verified = rawTok ? verifyAuthToken(rawTok, db.getConfig().token_secret_hex) : null;
      const dbUser = verified
        ? (db.db.prepare('SELECT active FROM users WHERE uid = ? AND role = ?').get(verified.uid, verified.role) as
            | { active: number }
            | undefined)
        : undefined;
      const roleAllowed =
        role === 'showcase'
          ? Boolean(verified && (verified.role === 'teacher' || verified.role === 'admin') && dbUser?.active)
          : Boolean(verified && verified.role === role && dbUser?.active);
      if (!roleAllowed) {
        socket.close?.(1008, 'Unauthorized');
        return;
      }
    }
    const seatNo = q.seat_no ? Number(q.seat_no) : undefined;
    const sessionId = q.session_id || undefined;
    const clientVersion = q.client_version || null;
    const macAddress = q.mac ? q.mac.trim().toUpperCase() : null;

    let resolvedSeatNo = seatNo;
    if (role === 'agent' && !resolvedSeatNo && macAddress) {
      const reg = db.db.prepare('SELECT seat_no FROM seat_registry WHERE UPPER(mac_address) = ?').get(macAddress) as
        | { seat_no: number }
        | undefined;
      if (reg) resolvedSeatNo = Number(reg.seat_no);
    }

    const client: WsClient = { socket, role, seatNo: resolvedSeatNo, sessionId, clientVersion, macAddress };
    wsClients.add(client);

    socket.on('error', () => {
      wsClients.delete(client);
    });

    if (role === 'student' && sessionId && resolvedSeatNo) {
      broadcastDashboard(sessionId);
    } else if (role === 'agent' && resolvedSeatNo) {
      const act = db.db.prepare("SELECT session_id FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1").get() as
        | { session_id: string }
        | undefined;
      if (act) broadcastDashboard(act.session_id);
    }

    socket.on('message', (raw: { toString(): string }) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (msg.type === 'register') {
          if (typeof msg.seat_no === 'number') client.seatNo = msg.seat_no;
          if (typeof msg.session_id === 'string') client.sessionId = msg.session_id;
          if (typeof msg.client_version === 'string') client.clientVersion = msg.client_version;
          if (msg.client_platform === 'desktop' || msg.client_platform === 'web') {
            client.clientPlatform = msg.client_platform;
          }
          if (typeof msg.os_guard_active === 'boolean') {
            client.osGuardActive = msg.os_guard_active;
          }
          if (client.sessionId && client.seatNo && (client.clientPlatform || typeof msg.os_guard_active === 'boolean')) {
            let gMap = guardStateBySession.get(client.sessionId);
            if (!gMap) {
              gMap = new Map();
              guardStateBySession.set(client.sessionId, gMap);
            }
            const prev = gMap.get(client.seatNo) ?? { osGuardActive: false, clientPlatform: null };
            gMap.set(client.seatNo, {
              osGuardActive: typeof msg.os_guard_active === 'boolean' ? msg.os_guard_active : prev.osGuardActive,
              clientPlatform: client.clientPlatform ?? prev.clientPlatform,
            });
          }
          if (client.sessionId) broadcastDashboard(client.sessionId);
        } else if (msg.type === 'agent_register' && client.role === 'agent') {
          if (typeof msg.seat_no === 'number' && msg.seat_no > 0) client.seatNo = msg.seat_no;
          if (typeof msg.mac_address === 'string') client.macAddress = msg.mac_address.trim().toUpperCase();
          if (typeof msg.hostname === 'string') client.hostname = msg.hostname;
          if (!client.seatNo && client.macAddress) {
            const reg = db.db.prepare('SELECT seat_no FROM seat_registry WHERE UPPER(mac_address) = ?').get(client.macAddress) as
              | { seat_no: number }
              | undefined;
            if (reg) client.seatNo = Number(reg.seat_no);
          }
          const act = db.db.prepare("SELECT session_id FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1").get() as
            | { session_id: string }
            | undefined;
          if (act) broadcastDashboard(act.session_id);
        } else if (msg.type === 'guard_state' && client.sessionId && client.seatNo) {
          let gMap = guardStateBySession.get(client.sessionId);
          if (!gMap) {
            gMap = new Map();
            guardStateBySession.set(client.sessionId, gMap);
          }
          const prev = gMap.get(client.seatNo) ?? { osGuardActive: false, clientPlatform: null };
          const nextPlatform =
            msg.client_platform === 'desktop' || msg.client_platform === 'web'
              ? msg.client_platform
              : prev.clientPlatform;
          gMap.set(client.seatNo, {
            osGuardActive: typeof msg.os_guard_active === 'boolean' ? msg.os_guard_active : prev.osGuardActive,
            clientPlatform: nextPlatform,
          });
          broadcastDashboard(client.sessionId);
        } else if (msg.type === 'running_state' && client.sessionId && client.seatNo) {
          let set = runningSeatsBySession.get(client.sessionId);
          if (!set) {
            set = new Set();
            runningSeatsBySession.set(client.sessionId, set);
          }
          if (msg.running) set.add(client.seatNo);
          else set.delete(client.seatNo);
          broadcastDashboard(client.sessionId);
        } else if (msg.type === 'focus_state' && client.sessionId && client.seatNo) {
          let fMap = focusStateBySession.get(client.sessionId);
          if (!fMap) {
            fMap = new Map();
            focusStateBySession.set(client.sessionId, fMap);
          }
          const prev = fMap.get(client.seatNo) ?? { focused: true, awayCount: 0 };
          const nextFocused = Boolean(msg.focused);
          const nextAwayCount = !nextFocused && prev.focused ? prev.awayCount + 1 : prev.awayCount;
          fMap.set(client.seatNo, { focused: nextFocused, awayCount: nextAwayCount });
          broadcastDashboard(client.sessionId);
        }
      } catch {
        // ignore malformed frames
      }
    });

    socket.on('close', () => {
      wsClients.delete(client);
      if (client.role === 'student' && client.sessionId && client.seatNo) {
        runningSeatsBySession.get(client.sessionId)?.delete(client.seatNo);
        broadcastDashboard(client.sessionId);
      } else if (client.role === 'agent' && client.seatNo) {
        const act = db.db.prepare("SELECT session_id FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1").get() as
          | { session_id: string }
          | undefined;
        if (act) broadcastDashboard(act.session_id);
      }
    });
  });

  // ============================================================================
  // IF-01 服务发现 / 测试学校切换 / IF-25 客户端版本与安装包
  // ============================================================================
  const buildDiscoveryPayload = () => {
    const cfg = db.getConfig();
    const lic = db.getCurrentLicense();
    const evalLic = db.evaluateCurrentLicense();
    const activeSes = db.db
      .prepare("SELECT session_id, class_id, class_code, active_unit_index, paused, started_at, billing_mode FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    const occupiedSeats = activeSes ? Array.from(getOnlineSeatsMap(String(activeSes.session_id)).keys()).sort((a, b) => a - b) : [];
    const meterState = evalLic.meter_enabled ? db.getMeterState() : null;
    return {
      ok: true,
      service: 'yq-arena-os-edu',
      product_name: 'YQ Arena OS 具身智能教育实训平台',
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
      active_session: activeSes ?? null,
    };
  };

  app.get('/api/v1/discovery', async () => buildDiscoveryPayload());

  app.post('/api/v1/demo/school', async (req, reply) => {
    if (db.productionMode) {
      return reply.status(403).send({
        ok: false,
        code: 'DEMO_DISABLED',
        message: '正式商业版不支持测试学校切换，请通过正版授权文件更新学校信息',
      });
    }
    const body = (req.body ?? {}) as { school_name?: unknown };
    const requested = typeof body.school_name === 'string' ? body.school_name.trim() : '';
    if (!(DEMO_SCHOOL_OPTIONS as readonly string[]).includes(requested)) {
      return reply.status(400).send({
        ok: false,
        code: 'INVALID_DEMO_SCHOOL',
        message: `仅支持切换至预设测试学校：${DEMO_SCHOOL_OPTIONS.join(' / ')}`,
      });
    }
    db.switchDemoSchool(requested, true);
    return buildDiscoveryPayload();
  });

  app.get('/api/v1/client/version', async (req) => {
    const cfg = db.getConfig();
    const q = req.query as { version?: string; seat_no?: string };
    const clientVer = q.version ?? APP_VERSION;
    if (q.seat_no) {
      db.db
        .prepare('UPDATE seat_registry SET client_version = ?, last_seen_at = ? WHERE seat_no = ?')
        .run(clientVer, new Date().toISOString(), Number(q.seat_no));
    }
    const compatible = clientVer === cfg.client_version;
    return {
      ok: true,
      server_client_version: cfg.client_version,
      reported_version: clientVer,
      compatible,
      code: compatible ? null : 'E501',
      student_message: compatible ? null : formatErrorMessage('E501', 'student'),
      staff_message: compatible ? null : formatErrorMessage('E501', 'staff'),
      installer_filename: `YQ-Arena-OS-Edu-Setup-${cfg.client_version}-x64.exe`,
      silent_install_cmd: `YQ-Arena-OS-Edu-Setup-${cfg.client_version}-x64.exe /S /CACHE_DIR=D:\\YQArenaCache`,
    };
  });

  // ============================================================================
  // IF-02 纯浏览器无 MAC 三层渐进认座（PRD V2.0 2.1）
  // ① 固定内网 IP 映射 -> ② 机房认座模式持久化浏览器标识 -> ③ 兼容可选 MAC -> ④ 4位班级码 + 45格选座兜底
  // ============================================================================
  app.post('/api/v1/seats/identify', async (req) => {
    const body = (req.body ?? {}) as {
      mac_address?: string;
      ip_address?: string;
      device_token?: string;
      seat_no?: number;
      client_version?: string;
    };
    const cfg = db.getConfig();
    const clientIp = normalizeClientIp(
      (!db.productionMode && body.ip_address ? body.ip_address : undefined) ||
        (req.headers['x-forwarded-for'] as string | undefined) ||
        req.ip,
    );

    let seatRow: Record<string, unknown> | undefined;
    let matchedBy: 'ip' | 'browser' | 'mac' | 'seat' | null = null;

    // ① 首选固定内网 IP 映射座位号
    if (clientIp && clientIp !== '127.0.0.1') {
      seatRow = db.db
        .prepare('SELECT * FROM seat_registry WHERE ip_address = ?')
        .get(clientIp) as Record<string, unknown> | undefined;
      if (seatRow) matchedBy = 'ip';
    }
    // ② 次选浏览器持久化认座标识（机房认座模式绑定）
    if (!seatRow && body.device_token?.trim()) {
      seatRow = db.db
        .prepare('SELECT * FROM seat_registry WHERE device_token = ?')
        .get(body.device_token.trim()) as Record<string, unknown> | undefined;
      if (seatRow) matchedBy = 'browser';
    }
    // ③ 兼容桌面客户端或演示模拟 MAC 地址
    if (!seatRow && body.mac_address?.trim()) {
      seatRow = db.db
        .prepare('SELECT * FROM seat_registry WHERE UPPER(mac_address) = UPPER(?)')
        .get(body.mac_address.trim()) as Record<string, unknown> | undefined;
      if (seatRow) matchedBy = 'mac';
    }
    // ④ 显式座位号查询
    if (!seatRow && body.seat_no) {
      seatRow = db.db
        .prepare('SELECT * FROM seat_registry WHERE seat_no = ?')
        .get(Number(body.seat_no)) as Record<string, unknown> | undefined;
      if (seatRow) matchedBy = 'seat';
    }

    const activeSes = db.db
      .prepare("SELECT * FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    const occupiedSeats = activeSes
      ? Array.from(getOnlineSeatsMap(String(activeSes.session_id)).keys()).sort((a, b) => a - b)
      : [];

    if (!seatRow) {
      return {
        ok: true,
        registered: false,
        seat_no: null,
        matched_by: null,
        client_ip: clientIp,
        lab_seat_claim_mode: cfg.lab_seat_claim_mode,
        seat_capacity: db.getSeatCapacity(),
        occupied_seats: occupiedSeats,
        active_session_id: activeSes ? String(activeSes.session_id) : null,
      };
    }

    if (body.client_version) {
      db.db
        .prepare('UPDATE seat_registry SET client_version = ?, last_seen_at = ? WHERE seat_no = ?')
        .run(body.client_version, new Date().toISOString(), Number(seatRow.seat_no));
    }

    let preview: Record<string, unknown> | null = null;
    if (activeSes) {
      const info = getEffectiveSeatStudents(String(activeSes.session_id), Number(seatRow.seat_no));
      const ctx = buildUnitContextForSession(activeSes);
      const cls = db.db.prepare('SELECT name FROM classes WHERE class_id = ?').get(String(activeSes.class_id)) as { name: string };
      preview = {
        session_id: activeSes.session_id,
        class_name: cls.name,
        plan_title: ctx.plan.title,
        unit_id: ctx.task.unit_id,
        unit_title: ctx.task.title,
        display_names: info.displayNames,
        display_mode: info.displayMode,
        has_students: info.displayNames.length > 0 || info.isBatch,
      };
    }
    return {
      ok: true,
      registered: true,
      seat_no: Number(seatRow.seat_no),
      mac_address: seatRow.mac_address,
      ip_address: seatRow.ip_address ?? null,
      matched_by: matchedBy,
      client_ip: clientIp,
      lab_seat_claim_mode: cfg.lab_seat_claim_mode,
      seat_capacity: db.getSeatCapacity(),
      occupied_seats: occupiedSeats,
      cache_synced: Boolean(seatRow.cache_synced),
      version_mismatch: false,
      active_session: preview,
    };
  });

  // PRD V2.0 2.1：机房认座模式 —— 学生首次打开浏览器点选对应座位号，服务端写入持久化 device_token
  app.post('/api/v1/seats/claim', async (req, reply) => {
    const cfg = db.getConfig();
    if (!cfg.lab_seat_claim_mode) {
      return reply.code(403).send({ ok: false, message: '教师或管理员尚未开启「机房认座模式」' });
    }
    const body = (req.body ?? {}) as { seat_no?: number; device_token?: string };
    const cap = db.getSeatCapacity();
    const seatNo = Number(body.seat_no);
    if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > cap) {
      return reply.code(400).send({ ok: false, message: `请选择有效座位号（1–${cap}）` });
    }
    const token = (body.device_token || '').trim() || `dev_${crypto.randomBytes(12).toString('hex')}`;
    const clientIp = normalizeClientIp((req.headers['x-forwarded-for'] as string | undefined) || req.ip);
    const now = new Date().toISOString();

    // 若该浏览器标识曾绑过其它机位，先解绑旧机位
    db.db.prepare('UPDATE seat_registry SET device_token = NULL WHERE device_token = ?').run(token);
    db.db
      .prepare(
        `INSERT INTO seat_registry (seat_no, ip_address, device_token, binding_source, label, last_seen_at, client_version, cache_synced)
         VALUES (?, ?, ?, 'browser', ?, ?, ?, 1)
         ON CONFLICT(seat_no) DO UPDATE SET
           device_token = excluded.device_token,
           binding_source = 'browser',
           last_seen_at = excluded.last_seen_at`,
      )
      .run(
        seatNo,
        clientIp && clientIp !== '127.0.0.1' ? clientIp : null,
        token,
        `${String(seatNo).padStart(2, '0')} 号机位`,
        now,
        cfg.client_version,
      );
    db.logAudit(`seat-${seatNo}`, 'student', 'browser_seat_claim', `机房认座模式绑定 ${String(seatNo).padStart(2, '0')} 号机位`);
    return { ok: true, seat_no: seatNo, device_token: token, binding_source: 'browser' };
  });

  // ============================================================================
  // IF-03 教师登录 & IF-20 管理员登录与首次设置向导
  // ============================================================================
  app.post('/api/v1/auth/login', async (req, reply) => {
    const body = (req.body ?? {}) as { username?: string; password?: string; role?: 'teacher' | 'admin' };
    const username = (body.username ?? '').trim();
    const password = body.password ?? '';
    const user = db.db
      .prepare('SELECT * FROM users WHERE username = ?')
      .get(username) as Record<string, unknown> | undefined;

    if (!user || !user.active || (body.role && user.role !== body.role)) {
      return apiError(reply, 401, 'E107', 'staff');
    }

    const nowMs = Date.now();
    if (user.locked_until && new Date(String(user.locked_until)).getTime() > nowMs) {
      const remainSec = Math.ceil((new Date(String(user.locked_until)).getTime() - nowMs) / 1000);
      return apiError(reply, 423, 'E107', 'staff', undefined, { locked: true, retry_after_s: remainSec });
    }

    if (!verifyPassword(password, String(user.password_hash))) {
      const fails = Number(user.failed_attempts) + 1;
      const lockedUntil = fails >= 5 ? new Date(nowMs + 5 * 60 * 1000).toISOString() : null;
      db.db
        .prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE uid = ?')
        .run(fails >= 5 ? 0 : fails, lockedUntil, String(user.uid));
      db.logAudit(username, String(user.role), 'login_failed', fails >= 5 ? '连续输错 5 次锁定 5 分钟' : `密码错误（第 ${fails} 次）`);
      return apiError(reply, lockedUntil ? 423 : 401, 'E107', 'staff', undefined, {
        locked: Boolean(lockedUntil),
        remaining_attempts: Math.max(0, 5 - fails),
      });
    }

    db.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE uid = ?').run(String(user.uid));
    const cfg = db.getConfig();
    const token = createAuthToken(
      {
        uid: String(user.uid),
        username: String(user.username),
        role: String(user.role) as 'teacher' | 'admin',
        displayName: String(user.display_name),
      },
      cfg.token_secret_hex,
    );
    db.logAudit(String(user.username), String(user.role), 'login_success', `${user.display_name} 登录成功`);
    return {
      ok: true,
      token,
      user: {
        uid: user.uid,
        username: user.username,
        role: user.role,
        display_name: user.display_name,
      },
      setup_completed: cfg.setup_completed,
      has_valid_license: Boolean(db.getCurrentLicense()),
    };
  });

  app.post('/api/v1/auth/change-password', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const body = (req.body ?? {}) as { old_password?: string; new_password?: string };
    const u = db.db.prepare('SELECT * FROM users WHERE uid = ?').get(req.authUser!.uid) as Record<string, unknown>;
    if (!body.old_password || !body.new_password || body.new_password.length < 6) {
      return reply.code(400).send({ ok: false, message: '新密码至少 6 位' });
    }
    if (!verifyPassword(body.old_password, String(u.password_hash))) {
      return apiError(reply, 401, 'E107', 'staff');
    }
    db.db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE uid = ?')
      .run(hashPassword(body.new_password), new Date().toISOString(), req.authUser!.uid);
    db.logAudit(req.authUser!.username, req.authUser!.role, 'change_password', '修改本人登录密码');
    return { ok: true };
  });

  // IF-20 首次设置向导（SV-02）
  app.post('/api/v1/admin/setup-wizard', async (req, reply) => {
    const body = (req.body ?? {}) as {
      initial_password?: string;
      new_admin_password?: string;
      school_name?: string;
      venue_name?: string;
      network_address?: string;
      license_json?: unknown;
    };
    const cfg = db.getConfig();
    const adminRow = db.db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get() as Record<string, unknown> | undefined;
    if (!adminRow || !adminRow.active) {
      return apiError(reply, 403, 'E107', 'staff');
    }

    // 防止已初始化后被用于绕过登录锁定暴破管理员密码（TE-01 / SV-02）
    if (cfg.setup_completed) {
      const hdr = req.headers.authorization;
      const rawTok = hdr?.startsWith('Bearer ') ? hdr.slice(7) : '';
      const caller = rawTok ? verifyAuthToken(rawTok, cfg.token_secret_hex) : null;
      if (!caller || caller.role !== 'admin') {
        const lockedUntil = adminRow.locked_until ? new Date(String(adminRow.locked_until)).getTime() : 0;
        if (lockedUntil > Date.now()) {
          const retryAfter = Math.ceil((lockedUntil - Date.now()) / 1000);
          return reply.code(423).send({ ok: false, code: 'E107', message: `账号已临时锁定，请 ${retryAfter} 秒后重试`, retry_after_s: retryAfter });
        }
      }
    }

    // 校验一次性初始密码（或当前管理员密码），失败计入锁定次数
    if (!body.initial_password || !verifyPassword(body.initial_password, String(adminRow.password_hash))) {
      const fails = Number(adminRow.failed_attempts ?? 0) + 1;
      const lockAt = fails >= 5 ? new Date(Date.now() + 5 * 60 * 1000).toISOString() : null;
      db.db
        .prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE uid = ?')
        .run(fails >= 5 ? 0 : fails, lockAt, String(adminRow.uid));
      return apiError(reply, 401, 'E107', 'staff');
    }
    db.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE uid = ?').run(String(adminRow.uid));
    if (!body.school_name?.trim() || !body.venue_name?.trim()) {
      return reply.code(400).send({ ok: false, message: '请填写学校名称与教学场地' });
    }
    const newPass = body.new_admin_password?.trim();
    if (db.productionMode && !cfg.setup_completed) {
      if (!newPass || newPass.length < 8) {
        return reply.code(400).send({ ok: false, message: '正式版首次初始化请设置至少 8 位管理员新密码' });
      }
      if (newPass === body.initial_password) {
        return reply.code(400).send({ ok: false, message: '管理员新密码不能与出厂一次性初始密码相同' });
      }
    } else if (newPass && newPass.length < 6) {
      return reply.code(400).send({ ok: false, message: '管理员新密码至少 6 位' });
    }

    if (body.license_json) {
      const expectedRegion = (process.env.YQ_REGION_CODE || 'CN').trim().toUpperCase();
      const v = verifySignedLicenseFile(body.license_json, cfg.server_serial, db.publicKeyPem, expectedRegion);
      if (!v.ok) {
        return apiError(reply, 400, v.code, 'staff', undefined, { detail: v.reason });
      }
      db.db.prepare('UPDATE licenses SET is_current = 0').run();
      db.db
        .prepare('INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES (?, ?, ?, 1)')
        .run(v.license.payload.license_id, JSON.stringify(v.license), new Date().toISOString());
    }

    const now = new Date().toISOString();
    if (newPass) {
      db.db
        .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE uid = ?')
        .run(hashPassword(newPass), now, String(adminRow.uid));
    }
    db.db
      .prepare(
        `UPDATE server_config SET school_name = ?, venue_name = ?, network_address = ?, setup_completed = 1, initial_admin_otp = NULL WHERE id = 1`,
      )
      .run(body.school_name.trim(), body.venue_name.trim(), (body.network_address ?? cfg.network_address).trim());
    db.clearFirstRunPasswordFile();

    db.logAudit('admin', 'admin', 'setup_wizard', `完成首次设置向导：${body.school_name} · ${body.venue_name}`);
    const token = createAuthToken(
      { uid: String(adminRow.uid), username: String(adminRow.username), role: 'admin', displayName: String(adminRow.display_name) },
      cfg.token_secret_hex,
    );
    return {
      ok: true,
      token,
      setup_completed: true,
      has_valid_license: Boolean(db.getCurrentLicense()),
      master_key_fingerprint: cfg.master_key_hex.slice(0, 12) + '…',
    };
  });

  // ============================================================================
  // IF-04 学生进入课堂（机位自动进入 / 4位班级码进入）
  // ============================================================================
  app.post('/api/v1/student/join', async (req, reply) => {
    const body = (req.body ?? {}) as {
      seat_no?: number;
      class_code?: string;
      claim_token?: string;
      client_version?: string;
      client_id?: string;
      force_reclaim?: boolean;
    };
    const cfg = db.getConfig();
    const lic = db.getCurrentLicense();
    if (!cfg.setup_completed || !lic) {
      return apiError(reply, 403, 'E109', 'student');
    }
    const evalLic = db.evaluateCurrentLicense();
    if (evalLic.expired) {
      return apiError(reply, 403, 'E405', 'student');
    }

    const clientKey = body.client_id || req.ip || 'unknown';
    const failState = classCodeFailures.get(clientKey);
    if (body.class_code && failState && failState.lockedUntil > Date.now()) {
      return apiError(reply, 429, 'E106', 'student', { n: body.seat_no ?? 0 }, {
        retry_after_s: Math.ceil((failState.lockedUntil - Date.now()) / 1000),
      });
    }

    let sessionRow: Record<string, unknown> | undefined;
    if (body.class_code !== undefined && body.class_code !== '') {
      sessionRow = db.db
        .prepare("SELECT * FROM sessions WHERE status = 'active' AND class_code = ? ORDER BY started_at DESC LIMIT 1")
        .get(body.class_code.trim()) as Record<string, unknown> | undefined;
      if (!sessionRow) {
        const nextCount = (failState?.count ?? 0) + 1;
        if (nextCount >= 5) {
          classCodeFailures.set(clientKey, { count: 0, lockedUntil: Date.now() + 60 * 1000 });
          db.logAudit(`seat-${body.seat_no ?? '?'}`, 'student', 'class_code_locked', `连续 5 次输错班级码，锁定 1 分钟`);
          return apiError(reply, 429, 'E106', 'student', { n: body.seat_no ?? 0 }, { retry_after_s: 60 });
        }
        classCodeFailures.set(clientKey, { count: nextCount, lockedUntil: 0 });
        return apiError(reply, 400, 'E103', 'student', undefined, { remaining_attempts: 5 - nextCount });
      }
      classCodeFailures.delete(clientKey);
    } else {
      sessionRow = db.db
        .prepare("SELECT * FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1")
        .get() as Record<string, unknown> | undefined;
    }

    if (!sessionRow) {
      return apiError(reply, 404, 'E101', 'student');
    }

    const seatNo = Number(body.seat_no);
    if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > MAX_STUDENT_SEATS) {
      return apiError(reply, 400, 'E105', 'student', { n: body.seat_no ?? 0 });
    }

    const sessionId = String(sessionRow.session_id);
    let claims = activeSeatClaims.get(sessionId);
    if (!claims) {
      claims = new Map();
      activeSeatClaims.set(sessionId, claims);
    }

    const existing = claims.get(seatNo);
    const sameClient = existing && body.claim_token && existing.claimToken === body.claim_token;
    if (existing && !sameClient && !body.force_reclaim) {
      return apiError(reply, 409, 'E102', 'student', { n: seatNo });
    }

    // SV-06 / PRD V2.0 45 席并发控制：第 N+1 个同时在线座位拒绝并提示 E104
    if (!existing && claims.size >= lic.payload.student_seats) {
      return apiError(reply, 403, 'E104', 'student', undefined, {
        max_seats: lic.payload.student_seats,
        online_seats: claims.size,
      });
    }

    const seatInfo = getEffectiveSeatStudents(sessionId, seatNo);
    if (!seatInfo.isBatch && seatInfo.studentNos.length === 0) {
      return apiError(reply, 400, 'E105', 'student', { n: seatNo });
    }

    // PRD V2.0 3.2：EDU-Y1 计次版核销（研学体验模式 1点=1人次 / 公办 430 课后模式 1点=4课时）
    if (evalLic.meter_enabled && !sameClient) {
      const sesBilling = (sessionRow.billing_mode ? String(sessionRow.billing_mode) : 'study_tour') as MeterBillingMode;
      const studentKey = seatInfo.studentNos[0] ?? `SEAT-${String(seatNo).padStart(2, '0')}`;
      if (sesBilling === 'study_tour') {
        const deduct = db.deductStudyTourSeat(sessionId, String(sessionRow.class_id), seatNo, studentKey);
        if (!deduct.ok) {
          return apiError(reply, 403, deduct.code, 'student', undefined, { detail: deduct.reason });
        }
      } else if (sesBilling === 'afterschool_430') {
        for (const stKey of seatInfo.studentNos.length ? seatInfo.studentNos : [studentKey]) {
          const att = db.recordAfterSchoolLesson(String(sessionRow.class_id), sessionId, stKey, seatNo);
          if (!att.ok) {
            return apiError(reply, 403, att.code, 'student', undefined, { detail: att.reason });
          }
        }
      }
    }

    const claimToken = sameClient && body.claim_token ? body.claim_token : crypto.randomBytes(12).toString('hex');
    claims.set(seatNo, {
      claimToken,
      clientVersion: body.client_version ?? cfg.client_version,
      claimedAt: Date.now(),
    });

    const ctx = buildUnitContextForSession(sessionRow);
    const cls = db.db.prepare('SELECT name, grade FROM classes WHERE class_id = ?').get(String(sessionRow.class_id)) as Record<string, unknown>;
    const existingWork = db.getSeatWork(sessionId, seatNo, ctx.task.unit_id);
    const quizState = db.getSeatQuiz(sessionId, seatNo, ctx.task.unit_id);
    const runs = db.getSeatRuns(sessionId, seatNo, ctx.task.unit_id);
    const openHelp = db.db
      .prepare("SELECT * FROM help_records WHERE session_id = ? AND seat_no = ? AND status = 'open' LIMIT 1")
      .get(sessionId, seatNo);

    const lockedSeats = JSON.parse(String(sessionRow.locked_seats_json || '[]')) as number[];
    const blackScreenSeats = JSON.parse(String(sessionRow.black_screen_seats_json || '[]')) as number[];
    const inputLockedSeats = JSON.parse(String(sessionRow.input_locked_seats_json || '[]')) as number[];
    broadcastDashboard(sessionId);

    return {
      ok: true,
      claim_token: claimToken,
      session_id: sessionId,
      class_id: sessionRow.class_id,
      class_name: cls.name,
      plan_title: ctx.plan.title,
      seat_no: seatNo,
      display_names: seatInfo.displayNames,
      display_mode: seatInfo.displayMode,
      is_batch: seatInfo.isBatch,
      paused: Boolean(sessionRow.paused),
      focus_locked: Boolean(sessionRow.focus_locked),
      seat_locked: lockedSeats.includes(seatNo),
      black_screen: Boolean(sessionRow.black_screen) || blackScreenSeats.includes(seatNo),
      input_locked: Boolean(sessionRow.input_locked) || inputLockedSeats.includes(seatNo),
      unit_index: ctx.unitIndex,
      unit_total: ctx.planUnits.length,
      level: ctx.unitCfg.level,
      enable_python_view: Boolean(ctx.unitCfg.enable_python_view || ctx.unitCfg.level >= 3),
      weight_ranges: ctx.unitCfg.weight_ranges ?? null,
      license_type: evalLic.license_type,
      watermark_text: evalLic.watermark_text,
      task: ctx.task,
      scene: ctx.scene,
      initial_program: ctx.bundle.initialProgram,
      reference_program: evalLic.license_type === 'demo' ? ctx.bundle.referenceProgram : undefined,
      work: existingWork,
      quiz_state: quizState,
      recent_runs: runs,
      help_active: Boolean(openHelp),
      trained_replay: getTrainedReplay(ctx.task.unit_id, ctx.unitCfg.override_scene_id),
      version_mismatch: false,
    };
  });

  app.post('/api/v1/student/leave', async (req) => {
    const body = (req.body ?? {}) as { session_id?: string; seat_no?: number; claim_token?: string };
    let graceRefunded = false;
    if (body.session_id && body.seat_no && body.claim_token) {
      const claims = activeSeatClaims.get(body.session_id);
      const ex = claims?.get(Number(body.seat_no));
      if (ex && ex.claimToken === body.claim_token) {
        claims?.delete(Number(body.seat_no));
        runningSeatsBySession.get(body.session_id)?.delete(Number(body.seat_no));
        // 研学体验模式 10 分钟内误入退座不扣点（自动退回）
        const evalLic = db.evaluateCurrentLicense();
        if (evalLic.meter_enabled) {
          const ses = db.db
            .prepare('SELECT class_id, billing_mode FROM sessions WHERE session_id = ?')
            .get(body.session_id) as { class_id: string; billing_mode: string | null } | undefined;
          if (ses && (ses.billing_mode ?? 'study_tour') === 'study_tour') {
            graceRefunded = db.refundStudyTourGraceSeat(body.session_id, ses.class_id, Number(body.seat_no));
          }
        }
        broadcastDashboard(body.session_id);
      }
    }
    return { ok: true, grace_refunded: graceRefunded };
  });

  // ============================================================================
  // PRD V2.0 3.3：DEMO-KIT 便携演示盒专属「3 分钟演示快切」接口（仅 demo 授权开放）
  // ============================================================================
  app.get('/api/v1/demo-kit/units', async (_req, reply) => {
    const evalLic = db.evaluateCurrentLicense();
    if (evalLic.license_type !== 'demo') {
      return reply.code(403).send({ ok: false, message: '仅便携演示盒（DEMO-KIT）授权支持学生端演示快切' });
    }
    if (evalLic.expired) {
      return apiError(reply, 403, 'E405', 'student');
    }
    const items = ALL_UNITS.map((u) => ({
      unit_id: u.task.unit_id,
      title: u.task.title,
      pack_id: u.task.pack_id,
      scene_id: u.task.scene.scene_id,
      scene_name: getSceneFamilyName(u.task.scene.scene_id),
      model_id: u.task.robot.model_id,
      level: u.task.levels.default,
      summary: u.task.meta.summary ?? '',
    }));
    return { ok: true, watermark_text: evalLic.watermark_text, units: items };
  });

  app.get('/api/v1/demo-kit/units/:unitId', async (req, reply) => {
    const evalLic = db.evaluateCurrentLicense();
    if (evalLic.license_type !== 'demo') {
      return reply.code(403).send({ ok: false, message: '仅便携演示盒（DEMO-KIT）授权支持学生端演示快切' });
    }
    if (evalLic.expired) {
      return apiError(reply, 403, 'E405', 'student');
    }
    const { unitId } = req.params as { unitId: string };
    const bundle = getUnitBundle(unitId);
    if (!bundle) return reply.code(404).send({ ok: false, message: '演示单元不存在' });
    return {
      ok: true,
      task: bundle.task,
      scene: getSceneDefinition(bundle.task.scene.scene_id),
      initial_program: bundle.initialProgram,
      reference_program: bundle.referenceProgram,
      trained_replay: getTrainedReplay(unitId),
      level: bundle.task.levels.default,
    };
  });

  // ============================================================================
  // IF-06 运行记录上报
  // ============================================================================
  app.post('/api/v1/student/runs', async (req, reply) => {
    const body = (req.body ?? {}) as {
      run_id?: string;
      session_id: string;
      seat_no: number;
      unit_id: string;
      program: unknown;
      params: Record<string, number>;
      weights?: Record<string, number>;
      seed: number;
      started_at?: string;
      duration_s: number;
      outcome: string;
      error_code: string;
      auto_score: number;
      collision_pos: [number, number, number] | null;
      photos_count?: number;
      events?: unknown[];
      speed_multiplier?: number;
      load_time_ms?: number;
      avg_fps?: number;
    };
    const ses = db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(body.session_id) as Record<string, unknown> | undefined;
    if (!ses) return reply.code(404).send({ ok: false, message: '课堂不存在' });

    const seatInfo = getEffectiveSeatStudents(body.session_id, Number(body.seat_no));
    const runId = body.run_id || `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const startedAt = body.started_at || new Date().toISOString();

    db.db
      .prepare(
        `INSERT OR IGNORE INTO run_records (
          run_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, weights_json,
          seed, started_at, duration_s, outcome, error_code, auto_score, collision_pos_json,
          photos_count, events_json, speed_multiplier, load_time_ms, avg_fps
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        runId,
        body.session_id,
        Number(body.seat_no),
        JSON.stringify(seatInfo.studentNos),
        body.unit_id,
        JSON.stringify(body.program),
        JSON.stringify(body.params ?? {}),
        body.weights ? JSON.stringify(body.weights) : null,
        Number(body.seed),
        startedAt,
        Number(body.duration_s),
        body.outcome,
        body.error_code,
        Number(body.auto_score),
        body.collision_pos ? JSON.stringify(body.collision_pos) : null,
        Number(body.photos_count ?? 0),
        JSON.stringify(body.events ?? []),
        Number(body.speed_multiplier ?? 1),
        body.load_time_ms ?? null,
        body.avg_fps ?? null,
      );

    runningSeatsBySession.get(body.session_id)?.delete(Number(body.seat_no));
    if (body.outcome === 'completed') {
      broadcastToShowcaseAndTeachers({
        event: 'showcase_celebration',
        session_id: body.session_id,
        seat_no: Number(body.seat_no),
        display_names: seatInfo.displayNames,
        duration_s: Number(body.duration_s),
        auto_score: Number(body.auto_score),
        run_id: runId,
        unit_id: body.unit_id,
        unit_title: getUnitBundle(body.unit_id)?.task.title ?? body.unit_id,
        ts: new Date().toISOString(),
      });
    }
    broadcastDashboard(body.session_id);

    const recent = db.getSeatRuns(body.session_id, Number(body.seat_no), body.unit_id);
    return { ok: true, run_id: runId, recent_runs: recent };
  });

  // ============================================================================
  // IF-07 作品保存、提交与离线补传
  // ============================================================================
  app.post('/api/v1/student/works', async (req, reply) => {
    const body = (req.body ?? {}) as {
      session_id: string;
      seat_no: number;
      unit_id: string;
      program: unknown;
      params: Record<string, number>;
      weights?: Record<string, number>;
      submit?: boolean;
      saved_at?: string;
    };
    const ses = db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(body.session_id) as Record<string, unknown> | undefined;
    if (!ses) return reply.code(404).send({ ok: false, message: '课堂不存在' });

    const existing = db.getSeatWork(body.session_id, Number(body.seat_no), body.unit_id);
    const savedAt = body.saved_at || new Date().toISOString();
    if (existing && existing.status === 'submitted') {
      if (ses.status === 'active') {
        return reply.code(409).send({ ok: false, message: '作品已提交，如需修改请老师退回' });
      }
      // 课堂已结束：拒绝较旧的离线草稿覆盖已提交的较新作品
      if (!existing.auto_submitted || savedAt <= existing.saved_at) {
        return { ok: true, work_id: existing.work_id, status: existing.status, saved_at: existing.saved_at, skipped_stale: true };
      }
    }

    const seatInfo = getEffectiveSeatStudents(body.session_id, Number(body.seat_no));
    const status = body.submit || ses.status === 'ended' ? 'submitted' : 'editing';
    const workId = existing?.work_id ?? `wrk_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;

    db.db
      .prepare(
        `INSERT INTO works (work_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, weights_json, saved_at, status, auto_submitted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, seat_no, unit_id) DO UPDATE SET
           student_nos_json = excluded.student_nos_json,
           program_json = excluded.program_json,
           params_json = excluded.params_json,
           weights_json = excluded.weights_json,
           saved_at = excluded.saved_at,
           status = excluded.status,
           auto_submitted = excluded.auto_submitted`,
      )
      .run(
        workId,
        body.session_id,
        Number(body.seat_no),
        JSON.stringify(seatInfo.studentNos),
        body.unit_id,
        JSON.stringify(body.program),
        JSON.stringify(body.params ?? {}),
        body.weights ? JSON.stringify(body.weights) : null,
        savedAt,
        status,
        ses.status === 'ended' ? 1 : 0,
      );

    broadcastDashboard(body.session_id);
    return { ok: true, work_id: workId, status, saved_at: savedAt };
  });

  // ============================================================================
  // 原理巩固测验与具身徽章持久化（闭环连接学生复盘页与教师学习档案）
  // ============================================================================
  app.post('/api/v1/student/quiz', async (req, reply) => {
    const body = (req.body ?? {}) as {
      session_id?: string;
      seat_no?: number;
      unit_id?: string;
      answers?: Record<string, number>;
    };
    if (!body.session_id || !body.seat_no || !body.unit_id) {
      return reply.code(400).send({ ok: false, message: '缺少课堂、座位或单元标识' });
    }
    const ses = db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(body.session_id) as Record<string, unknown> | undefined;
    if (!ses) return reply.code(404).send({ ok: false, message: '课堂不存在' });
    const bundle = getUnitBundle(body.unit_id);
    if (!bundle) return reply.code(404).send({ ok: false, message: '单元不存在' });

    const quizList = bundle.task.meta.lesson?.quiz ?? [];
    const normalized: Record<number, number> = {};
    if (body.answers && typeof body.answers === 'object') {
      for (const [k, v] of Object.entries(body.answers)) {
        const qIdx = Number(k);
        const aIdx = Number(v);
        if (Number.isInteger(qIdx) && qIdx >= 0 && qIdx < quizList.length && Number.isInteger(aIdx) && aIdx >= 0) {
          normalized[qIdx] = aIdx;
        }
      }
    }
    const correctCount = quizList.filter((q, idx) => normalized[idx] === q.answer_index).length;
    const totalCount = quizList.length;
    const passed = totalCount > 0 && correctCount === totalCount;
    const badgeName = passed ? (bundle.task.meta.lesson?.badge.name ?? null) : null;
    const seatInfo = getEffectiveSeatStudents(body.session_id, Number(body.seat_no));

    const saved = db.upsertSeatQuiz({
      sessionId: body.session_id,
      seatNo: Number(body.seat_no),
      studentNos: seatInfo.studentNos,
      unitId: body.unit_id,
      answers: normalized,
      correctCount,
      totalCount,
      passed,
      badgeName,
    });
    return { ok: true, quiz_state: saved };
  });

  // ============================================================================
  // IF-08 举手求助（学生端一键求助 / 再次点击取消）
  // ============================================================================
  app.post('/api/v1/student/help', async (req, reply) => {
    const body = (req.body ?? {}) as { session_id: string; seat_no: number; active: boolean; unit_id?: string };
    const ses = body.session_id
      ? (db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(body.session_id) as Record<string, unknown> | undefined)
      : undefined;
    if (!ses) return reply.code(404).send({ ok: false, message: '课堂不存在' });
    const now = new Date().toISOString();
    if (body.active) {
      const ex = db.db
        .prepare("SELECT help_id FROM help_records WHERE session_id = ? AND seat_no = ? AND status = 'open' LIMIT 1")
        .get(body.session_id, Number(body.seat_no));
      if (!ex) {
        const seatInfo = getEffectiveSeatStudents(body.session_id, Number(body.seat_no));
        let activeUid = body.unit_id ?? null;
        if (!activeUid) {
          try {
            activeUid = buildUnitContextForSession(ses).task.unit_id;
          } catch {
            activeUid = null;
          }
        }
        db.db
          .prepare('INSERT INTO help_records (help_id, session_id, seat_no, student_nos_json, unit_id, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(`hlp_${Date.now()}_${body.seat_no}`, body.session_id, Number(body.seat_no), JSON.stringify(seatInfo.studentNos), activeUid, now, 'open');
      }
    } else {
      db.db
        .prepare("UPDATE help_records SET status = 'resolved', resolved_at = ? WHERE session_id = ? AND seat_no = ? AND status = 'open'")
        .run(now, body.session_id, Number(body.seat_no));
    }
    broadcastDashboard(body.session_id);
    return { ok: true, active: body.active };
  });

  // ============================================================================
  // IF-26 资源分发与缓存清单
  // ============================================================================
  app.get('/api/v1/resources/manifest', async () => {
    const authPacks = db.getAuthorizedPackIds();
    const units = ALL_UNITS.filter((u) => authPacks.has(u.task.pack_id)).map((u) => ({
      unit_id: u.task.unit_id,
      pack_id: u.task.pack_id,
      scene_id: u.task.scene.scene_id,
      version: u.task.scene.version,
      checksum: crypto.createHash('sha256').update(JSON.stringify(u.task)).digest('hex').slice(0, 16),
    }));
    return { ok: true, count: units.length, units };
  });

  app.get('/api/v1/resources/units/:unitId', async (req, reply) => {
    const { unitId } = req.params as { unitId: string };
    const overrideScene = (req.query as { scene_id?: string }).scene_id;
    const bundle = getUnitBundle(unitId);
    if (!bundle) return reply.code(404).send({ ok: false, message: '单元不存在' });
    const sceneId = overrideScene || bundle.task.scene.scene_id;
    return {
      ok: true,
      task: { ...bundle.task, scene: { ...bundle.task.scene, scene_id: sceneId } },
      scene: getSceneDefinition(sceneId),
      initial_program: bundle.initialProgram,
      reference_program: bundle.referenceProgram,
      trained_replay: getTrainedReplay(unitId, overrideScene),
      teacher_guide_md: bundle.teacherGuideMd,
      slide_outline: bundle.slideOutline,
    };
  });

  // ============================================================================
  // IF-11 课程库目录与单元检索（CL-03 / CL-04：只认授权文件）
  // ============================================================================
  app.get('/api/v1/curriculum/catalog', { preHandler: requireRole(['teacher', 'admin']) }, async (req) => {
    const q = req.query as {
      level?: string;
      grade?: string;
      scene?: string;
      robot?: string;
      domain?: string;
      duration?: string;
      pack_id?: string;
      search?: string;
    };
    const authPacks = db.getAuthorizedPackIds();
    const installedPacks = db.getInstalledPackIds();

    const packs = COURSE_PACK_CATALOG.map((p) => ({
      ...p,
      authorized: authPacks.has(p.pack_id),
      installed: installedPacks.has(p.pack_id),
      status: authPacks.has(p.pack_id) ? 'unlocked' : p.type === 'competition' ? 'phase2' : 'purchasable',
    }));

    let units = ALL_UNITS.map((u) => {
      const unlocked = authPacks.has(u.task.pack_id);
      const pack = COURSE_PACK_CATALOG.find((p) => p.pack_id === u.task.pack_id);
      const sceneName = getSceneFamilyName(u.task.scene.scene_id);
      const baseItem = {
        unit_id: u.task.unit_id,
        title: u.task.title,
        pack_id: u.task.pack_id,
        pack_name: pack?.name ?? u.task.pack_id,
        pack_type: pack?.type ?? 'base',
        authorized: unlocked,
        scene_id: u.task.scene.scene_id,
        scene_name: sceneName,
        model_id: u.task.robot.model_id,
        levels: u.task.levels,
        grades: u.task.meta.grades,
        duration_min: u.task.meta.duration_min,
        domain: u.task.meta.domain,
        summary: u.task.meta.summary ?? '',
        curriculum_standards: u.task.meta.curriculum_standards ?? [],
        gd_2plus1_grade: u.task.meta.gd_2plus1_grade ?? '',
        competition_tags: u.task.meta.competition_tags ?? [],
        module_id: u.task.meta.lesson?.module_id ?? 'control',
        module_name: u.task.meta.lesson?.module_name ?? '规划与控制决策',
      };
      if (!unlocked) {
        // TE-06：未开通课程包只显示名称与简介，不能选用
        return baseItem;
      }
      return {
        ...baseItem,
        objectives: u.task.meta.objectives,
        safety: u.task.meta.safety,
        steps: u.task.meta.steps,
        whitelist: u.task.blocks.whitelist,
        params: u.task.params,
        rubric: u.task.rubric,
        anchors: u.task.scene.anchors,
        assets: u.task.assets,
        lesson: u.task.meta.lesson ?? null,
        teacher_guide_md: u.teacherGuideMd,
        slide_outline: u.slideOutline,
      };
    });

    if (q.level && q.level !== 'all') {
      const lv = Number(q.level);
      units = units.filter((u) => u.levels.default === lv || (lv >= u.levels.min && lv <= u.levels.max));
    }
    if (q.grade && q.grade !== 'all') units = units.filter((u) => u.grades.includes(q.grade!));
    if (q.scene && q.scene !== 'all') units = units.filter((u) => u.scene_name === q.scene || u.scene_id === q.scene);
    if (q.robot && q.robot !== 'all') units = units.filter((u) => u.model_id === q.robot);
    if (q.domain && q.domain !== 'all') units = units.filter((u) => u.domain === q.domain);
    if (q.duration && q.duration !== 'all') units = units.filter((u) => u.duration_min === Number(q.duration));
    if (q.pack_id && q.pack_id !== 'all') units = units.filter((u) => u.pack_id === q.pack_id);
    if (q.search?.trim()) {
      const kw = q.search.trim().toLowerCase();
      units = units.filter((u) => u.title.toLowerCase().includes(kw) || u.summary.toLowerCase().includes(kw) || u.unit_id.toLowerCase().includes(kw));
    }

    // CL-09 校园专属场景列表
    const customScenes = Object.values(SCENE_DEFINITIONS)
      .filter((s) => s.sceneId === 'SCN-CAMPUS-CUSTOM-01')
      .map((s) => ({
        scene_id: s.sceneId,
        name: s.name,
        description: s.description,
        authorized: authPacks.has(s.packId),
      }));

    return { ok: true, packs, units, custom_scenes: customScenes, framework: CURRICULUM_FRAMEWORK };
  });

  app.get('/api/v1/curriculum/framework', async () => {
    return { ok: true, framework: CURRICULUM_FRAMEWORK };
  });

  app.get('/api/v1/curriculum/check-scene-switch', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const q = req.query as { unit_id?: string; target_scene_id?: string };
    const bundle = q.unit_id ? getUnitBundle(q.unit_id) : undefined;
    if (!bundle || !q.target_scene_id) return reply.code(400).send({ ok: false, message: '参数缺失' });
    const origScene = getSceneDefinition(bundle.task.scene.scene_id);
    const targetScene = SCENE_DEFINITIONS[q.target_scene_id];
    if (!targetScene) return reply.code(404).send({ ok: false, message: '目标场景不存在' });
    if (origScene.mode !== targetScene.mode) {
      return { ok: true, compatible: false, missing: [`场景模式不匹配（需要${origScene.mode === 'tabletop' ? '桌面机械臂' : '地面移动'}场景）`] };
    }
    const placementIds = Object.entries(bundle.task.goal.placements ?? {}).flat();
    const reqIds = Array.from(
      new Set([
        ...(origScene.mode === 'tabletop' ? [] : ['start']),
        ...bundle.task.goal.anchors,
        ...bundle.task.goal.photo_at,
        ...bundle.task.goal.recognize_at,
        ...bundle.task.goal.read_meter_at,
        ...placementIds,
      ]),
    );
    return { ok: true, ...canSwitchUnitToScene(reqIds, q.target_scene_id) };
  });

  // ============================================================================
  // PRD V2.0 TE-21：新课标 & 广东“2+1”方案一键学期套餐与教学大纲导出
  // ============================================================================
  app.get('/api/v1/curriculum/semester-templates', { preHandler: requireRole(['teacher', 'admin']) }, async () => {
    return { ok: true, templates: SEMESTER_PLAN_TEMPLATES };
  });

  app.post('/api/v1/lesson-plans/import-semester', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const body = (req.body ?? {}) as { class_id?: string; template_id?: string };
    if (!body.class_id || !body.template_id) {
      return reply.code(400).send({ ok: false, message: '请选择目标班级与学期课标套餐' });
    }
    const cls = db.db.prepare('SELECT class_id, name, archived FROM classes WHERE class_id = ?').get(body.class_id) as
      | { class_id: string; name: string; archived: number }
      | undefined;
    if (!cls) return reply.code(404).send({ ok: false, message: '班级不存在' });
    if (cls.archived) return reply.code(400).send({ ok: false, message: '已归档班级只读' });

    const tpl = getSemesterPlanTemplate(body.template_id);
    if (!tpl) return reply.code(404).send({ ok: false, message: '学期课标套餐不存在' });

    const now = new Date().toISOString();
    const createdIds: string[] = [];
    const ins = db.db.prepare(
      'INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    db.db.exec('BEGIN');
    try {
      for (const lesson of tpl.lessons) {
        const bundle = getUnitBundle(lesson.unit_id);
        if (!bundle) continue;
        const planId = `plan_sem_${tpl.template_id}_${lesson.lesson_no}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        const maxP = maxOpenParamsForLevel(lesson.level);
        const unitCfg: LessonPlanUnitConfig = {
          unit_id: lesson.unit_id,
          level: lesson.level,
          allowed_blocks: bundle.task.blocks.whitelist,
          open_params: bundle.task.params.slice(0, maxP),
          enable_python_view: lesson.enable_python_view,
        };
        ins.run(planId, body.class_id, lesson.title, JSON.stringify([unitCfg]), req.authUser!.displayName, 60, now, now);
        createdIds.push(planId);
      }
      db.db.exec('COMMIT');
    } catch (err) {
      db.db.exec('ROLLBACK');
      throw err;
    }
    db.logAudit(
      req.authUser!.username,
      'teacher',
      'import_semester_plan',
      `为班级 ${cls.name} 一键导入「${tpl.title}」（共 ${createdIds.length} 课时）`,
    );
    return { ok: true, imported_count: createdIds.length, plan_ids: createdIds, template: tpl };
  });

  app.get('/api/v1/exports/syllabus', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const q = req.query as { template_id?: string; class_id?: string; format?: 'html' | 'doc' };
    const tpl = getSemesterPlanTemplate(q.template_id || 'grade_3_4') ?? SEMESTER_PLAN_TEMPLATES[0];
    const cls = q.class_id
      ? (db.db.prepare('SELECT name FROM classes WHERE class_id = ?').get(q.class_id) as { name: string } | undefined)
      : undefined;
    const cfg = db.getConfig();
    const html = buildSemesterSyllabusHtml({
      school_name: cfg.school_name,
      class_name: cls?.name ?? tpl.grade_band,
      template_title: tpl.title,
      grade_band: tpl.grade_band,
      policy_alignment: tpl.policy_alignment,
      lessons: tpl.lessons.map((l) => {
        const b = getUnitBundle(l.unit_id);
        return {
          lesson_no: l.lesson_no,
          title: l.title,
          unit_id: l.unit_id,
          unit_title: b?.task.title ?? l.unit_id,
          duration_min: b?.task.meta.duration_min ?? 40,
          curriculum_standards: b?.task.meta.curriculum_standards ?? [],
          gd_2plus1_grade: b?.task.meta.gd_2plus1_grade ?? '',
          competition_tags: b?.task.meta.competition_tags ?? [],
          objectives: b?.task.meta.objectives ?? [],
          enable_python_view: l.enable_python_view,
        };
      }),
      generated_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    });
    if (q.format === 'doc') {
      reply.header('Content-Type', 'application/msword; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="syllabus_${tpl.template_id}.doc"`);
      return reply.send('\uFEFF' + html);
    }
    reply.header('Content-Type', 'text/html; charset=utf-8');
    return reply.send(html);
  });

  // ============================================================================
  // IF-13 班级、花名册与座次表（含 P1 研学批次 TE-19）
  // ============================================================================
  app.get('/api/v1/classes', { preHandler: requireRole(['teacher', 'admin']) }, async () => {
    const rows = db.db.prepare('SELECT * FROM classes ORDER BY is_batch ASC, archived ASC, created_at ASC').all() as Array<Record<string, unknown>>;
    const out = rows.map((c) => {
      const cnt = (db.db.prepare('SELECT COUNT(*) as c FROM students WHERE class_id = ?').get(String(c.class_id)) as { c: number }).c;
      return {
        ...c,
        archived: Boolean(c.archived),
        is_batch: Boolean(c.is_batch),
        student_count: cnt,
      };
    });
    return { ok: true, classes: out };
  });

  app.post('/api/v1/classes', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const body = (req.body ?? {}) as {
      name?: string;
      grade?: string;
      semester?: string;
      is_batch?: boolean;
      billing_mode?: MeterBillingMode;
    };
    if (!body.name?.trim()) return reply.code(400).send({ ok: false, message: '请填写班级名称' });
    const evalLic = db.evaluateCurrentLicense();
    if (body.is_batch && evalLic.meter_enabled) {
      const integrity = db.checkAndTouchMonotonicClock();
      if (!integrity.ok) {
        return apiError(reply, 403, 'E408', 'staff', undefined, { detail: integrity.reason });
      }
      if (db.getMeterState().balance <= 0) {
        return apiError(reply, 403, 'E406', 'staff');
      }
    }
    const billingMode: MeterBillingMode | null = body.billing_mode
      ? body.billing_mode === 'afterschool_430'
        ? 'afterschool_430'
        : 'study_tour'
      : body.is_batch
        ? 'study_tour'
        : null;
    const classId = `${body.is_batch ? 'batch' : 'cls'}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const now = new Date().toISOString();
    db.db
      .prepare(
        `INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, billing_mode, created_at)
         VALUES (?, ?, ?, ?, ?, 'name', ?, 0, ?, ?, ?)`,
      )
      .run(
        classId,
        body.name.trim(),
        (body.grade ?? (billingMode === 'afterschool_430' ? '430课后社团' : body.is_batch ? '研学批次' : '三年级')).trim(),
        req.authUser!.uid,
        req.authUser!.displayName,
        (body.semester ?? '2027 春季学期').trim(),
        body.is_batch ? 1 : 0,
        billingMode,
        now,
      );
    db.logAudit(
      req.authUser!.username,
      req.authUser!.role,
      body.is_batch ? 'create_batch' : 'create_class',
      `新建：${body.name.trim()}${billingMode ? `（口径：${billingMode}）` : ''}`,
    );
    return { ok: true, class_id: classId, billing_mode: billingMode };
  });

  app.patch('/api/v1/classes/:classId', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const { classId } = req.params as { classId: string };
    const body = (req.body ?? {}) as { name?: string; grade?: string; display_mode?: 'name' | 'student_no'; archived?: boolean };
    const cls = db.db.prepare('SELECT * FROM classes WHERE class_id = ?').get(classId) as Record<string, unknown> | undefined;
    if (!cls) return reply.code(404).send({ ok: false, message: '班级不存在' });
    if (cls.archived) {
      return reply.code(400).send({ ok: false, message: '已归档班级为只读状态' });
    }
    if (body.display_mode && body.display_mode !== 'name' && body.display_mode !== 'student_no') {
      return reply.code(400).send({ ok: false, message: '无效的显示方式（仅支持 name / student_no）' });
    }
    if (body.name) db.db.prepare('UPDATE classes SET name = ? WHERE class_id = ?').run(body.name.trim(), classId);
    if (body.grade) db.db.prepare('UPDATE classes SET grade = ? WHERE class_id = ?').run(body.grade.trim(), classId);
    if (body.display_mode) db.db.prepare('UPDATE classes SET display_mode = ? WHERE class_id = ?').run(body.display_mode, classId);
    if (body.archived === true) {
      db.db.prepare('UPDATE classes SET archived = 1 WHERE class_id = ?').run(classId);
      // 归档时生成加密学习档案快照（第 5.3 节）
      const studs = db.db.prepare('SELECT student_no FROM students WHERE class_id = ?').all(classId) as Array<{ student_no: string }>;
      const now = new Date().toISOString();
      for (const st of studs) {
        const pf = db.buildStudentPortfolio(st.student_no);
        if (pf) {
          db.db
            .prepare('INSERT INTO portfolio_snapshots (snapshot_id, class_id, student_no, semester, payload_enc, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(`pfs_${Date.now()}_${st.student_no}`, classId, st.student_no, String(cls.semester), db.encryptStudentName(JSON.stringify(pf)), now);
        }
      }
      db.logAudit(req.authUser!.username, req.authUser!.role, 'archive_class', `归档班级并生成 ${studs.length} 份学习档案快照`);
    }
    return { ok: true };
  });

  // TE-19 研学批次结束清理（彻底删除批次作品与记录）
  app.delete('/api/v1/batches/:classId/purge', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const { classId } = req.params as { classId: string };
    const cls = db.db.prepare('SELECT * FROM classes WHERE class_id = ? AND is_batch = 1').get(classId);
    if (!cls) return reply.code(404).send({ ok: false, message: '研学批次不存在' });
    const sesRows = db.db.prepare('SELECT session_id FROM sessions WHERE class_id = ?').all(classId) as Array<{ session_id: string }>;
    for (const s of sesRows) {
      activeSeatClaims.delete(s.session_id);
      runningSeatsBySession.delete(s.session_id);
    }
    db.db.prepare('DELETE FROM classes WHERE class_id = ?').run(classId);
    db.logAudit(req.authUser!.username, req.authUser!.role, 'purge_batch', `彻底清理研学批次 ${classId} 的全部作品与过程记录`);
    return { ok: true, message: '研学批次全部记录已从数据库清理，本机备份副本将随 30 天保留期滚动删除。' };
  });

  app.get('/api/v1/classes/:classId/roster', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const { classId } = req.params as { classId: string };
    const cls = db.db.prepare('SELECT * FROM classes WHERE class_id = ?').get(classId) as Record<string, unknown> | undefined;
    if (!cls) return reply.code(404).send({ ok: false, message: '班级不存在' });
    const rows = db.db.prepare('SELECT * FROM students WHERE class_id = ? ORDER BY student_no ASC').all(classId) as Array<Record<string, unknown>>;
    const students = rows.map((r) => ({
      student_no: String(r.student_no),
      name: db.decryptStudentName(String(r.name_enc)),
      class_id: String(r.class_id),
      status: String(r.status),
    }));
    const smRows = db.db.prepare('SELECT seat_no, student_nos_json FROM seat_maps WHERE class_id = ? ORDER BY seat_no ASC').all(classId) as Array<{
      seat_no: number;
      student_nos_json: string;
    }>;
    const seatMap: Record<number, string[]> = {};
    for (const sm of smRows) seatMap[sm.seat_no] = JSON.parse(sm.student_nos_json);
    return {
      ok: true,
      class: { ...cls, archived: Boolean(cls.archived), is_batch: Boolean(cls.is_batch) },
      students,
      seat_map: seatMap,
      seat_capacity: db.getSeatCapacity(),
    };
  });

  app.post('/api/v1/classes/:classId/students', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const { classId } = req.params as { classId: string };
    const cls = db.db.prepare('SELECT archived FROM classes WHERE class_id = ?').get(classId) as { archived: number } | undefined;
    if (!cls) return reply.code(404).send({ ok: false, message: '班级不存在' });
    if (cls.archived) return reply.code(400).send({ ok: false, message: '已归档班级只读' });

    const body = (req.body ?? {}) as { student_no?: string; name?: string };
    const no = (body.student_no ?? '').trim();
    const name = (body.name ?? '').trim();
    if (!no || !name) return apiError(reply, 400, 'E110', 'staff', { n: 1 });
    const dup = db.db.prepare('SELECT student_no FROM students WHERE student_no = ?').get(no);
    if (dup) return apiError(reply, 409, 'E110', 'staff', { n: 1 });

    db.db
      .prepare('INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(no, db.encryptStudentName(name), classId, 'active', new Date().toISOString());
    return { ok: true, student: { student_no: no, name, class_id: classId, status: 'active' } };
  });

  app.delete('/api/v1/classes/:classId/students/:studentNo', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const { classId, studentNo } = req.params as { classId: string; studentNo: string };
    const cls = db.db.prepare('SELECT archived FROM classes WHERE class_id = ?').get(classId) as { archived: number } | undefined;
    if (cls?.archived) return reply.code(400).send({ ok: false, message: '已归档班级只读' });
    const smRows = db.db.prepare('SELECT seat_no, student_nos_json FROM seat_maps WHERE class_id = ?').all(classId) as Array<{
      seat_no: number;
      student_nos_json: string;
    }>;
    for (const sm of smRows) {
      const nos = (JSON.parse(sm.student_nos_json) as string[]).filter((n) => n !== studentNo);
      db.db.prepare('UPDATE seat_maps SET student_nos_json = ? WHERE class_id = ? AND seat_no = ?').run(JSON.stringify(nos), classId, sm.seat_no);
    }
    db.db.prepare('DELETE FROM students WHERE class_id = ? AND student_no = ?').run(classId, studentNo);
    return { ok: true };
  });

  // TE-03 下载 Excel 花名册模板
  app.get('/api/v1/classes/:classId/roster/template', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const { classId } = req.params as { classId: string };
    const cls = db.db.prepare('SELECT name FROM classes WHERE class_id = ?').get(classId) as { name: string } | undefined;
    const buf = await buildRosterTemplateXlsx(cls?.name ?? '示例班级');
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('Content-Disposition', `attachment; filename="roster_template.xlsx"`);
    return reply.send(buf);
  });

  // TE-03 导入 Excel 花名册（支持 multipart 上传或 JSON base64）
  app.post('/api/v1/classes/:classId/roster/import', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const { classId } = req.params as { classId: string };
    const cls = db.db.prepare('SELECT archived FROM classes WHERE class_id = ?').get(classId) as { archived: number } | undefined;
    if (!cls) return reply.code(404).send({ ok: false, message: '班级不存在' });
    if (cls.archived) return reply.code(400).send({ ok: false, message: '已归档班级只读' });

    let fileBuf: Buffer | null = null;
    if (req.isMultipart()) {
      const part = await req.file();
      if (part) fileBuf = await part.toBuffer();
    } else {
      const b = (req.body ?? {}) as { base64?: string; rows?: Array<{ student_no: string; name: string }> };
      if (b.base64) {
        fileBuf = Buffer.from(b.base64, 'base64');
      } else if (Array.isArray(b.rows)) {
        const existing = new Set(
          (db.db.prepare('SELECT student_no FROM students').all() as Array<{ student_no: string }>).map((r) => r.student_no),
        );
        const errors: Array<{ row: number; code: 'E110'; message: string }> = [];
        const inserted: number[] = [];
        const seen = new Set<string>();
        const now = new Date().toISOString();
        b.rows.forEach((row, idx) => {
          const rn = idx + 2;
          const no = String(row.student_no ?? '').trim();
          const name = String(row.name ?? '').trim();
          if (!no || !name || seen.has(no) || existing.has(no)) {
            errors.push({ row: rn, code: 'E110', message: formatErrorMessage('E110', 'staff', { n: rn }) });
            return;
          }
          seen.add(no);
          db.db
            .prepare('INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?, ?, ?, ?, ?)')
            .run(no, db.encryptStudentName(name), classId, 'active', now);
          inserted.push(rn);
        });
        db.logAudit(req.authUser!.username, req.authUser!.role, 'import_roster', `导入花名册：成功 ${inserted.length} 人，错误 ${errors.length} 行`);
        return { ok: errors.length === 0, imported_count: inserted.length, errors };
      }
    }

    if (!fileBuf) return reply.code(400).send({ ok: false, message: '请上传 Excel (.xlsx) 花名册文件' });
    const existing = new Set(
      (db.db.prepare('SELECT student_no FROM students').all() as Array<{ student_no: string }>).map((r) => r.student_no),
    );
    let parsed: Awaited<ReturnType<typeof parseRosterXlsx>>;
    try {
      parsed = await parseRosterXlsx(fileBuf, existing);
    } catch {
      return apiError(reply, 400, 'E110', 'staff', { n: 1 });
    }
    const now = new Date().toISOString();
    const ins = db.db.prepare('INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?, ?, ?, ?, ?)');
    db.db.exec('BEGIN');
    try {
      for (const r of parsed.validRows) {
        ins.run(r.student_no, db.encryptStudentName(r.name), classId, 'active', now);
      }
      db.db.exec('COMMIT');
    } catch (err) {
      db.db.exec('ROLLBACK');
      throw err;
    }
    db.logAudit(req.authUser!.username, req.authUser!.role, 'import_roster', `Excel 导入花名册：成功 ${parsed.validRows.length} 人，错误 ${parsed.errors.length} 行`);
    return {
      ok: parsed.errors.length === 0,
      imported_count: parsed.validRows.length,
      errors: parsed.errors,
    };
  });

  // TE-04 保存座次表（每座 1–2 人）& 按学号自动排座
  app.put('/api/v1/classes/:classId/seating', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const { classId } = req.params as { classId: string };
    const cls = db.db.prepare('SELECT archived FROM classes WHERE class_id = ?').get(classId) as { archived: number } | undefined;
    if (!cls) return reply.code(404).send({ ok: false, message: '班级不存在' });
    if (cls.archived) return reply.code(400).send({ ok: false, message: '已归档班级只读' });

    const body = (req.body ?? {}) as { seat_map?: Record<string, string[]>; display_mode?: 'name' | 'student_no'; auto_assign?: boolean; per_seat?: 1 | 2 };
    if (body.display_mode) {
      if (body.display_mode !== 'name' && body.display_mode !== 'student_no') {
        return reply.code(400).send({ ok: false, message: '无效的显示方式' });
      }
      db.db.prepare('UPDATE classes SET display_mode = ? WHERE class_id = ?').run(body.display_mode, classId);
    }
    const cap = db.getSeatCapacity();

    if (body.auto_assign) {
      const studs = db.db.prepare('SELECT student_no FROM students WHERE class_id = ? ORDER BY student_no ASC').all(classId) as Array<{ student_no: string }>;
      // PRD V2.0 表 2-1：≤45（授权席位）严格 1 人 1 机，>45 自动双人拼座
      const perSeat = body.per_seat ?? (studs.length > cap ? 2 : 1);
      db.db.exec('BEGIN');
      try {
        db.db.prepare('DELETE FROM seat_maps WHERE class_id = ?').run(classId);
        const ins = db.db.prepare('INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES (?, ?, ?)');
        for (let s = 1; s <= cap; s++) {
          const chunk = studs.slice((s - 1) * perSeat, s * perSeat).map((x) => x.student_no);
          ins.run(classId, s, JSON.stringify(chunk));
        }
        db.db.exec('COMMIT');
      } catch (err) {
        db.db.exec('ROLLBACK');
        throw err;
      }
      return { ok: true, seat_capacity: cap, per_seat: perSeat };
    }

    if (body.seat_map) {
      const normalized = new Map<number, string[]>();
      for (const [k, list] of Object.entries(body.seat_map)) {
        const sno = Number(k);
        if (!Number.isInteger(sno) || sno < 1 || sno > MAX_STUDENT_SEATS) {
          return reply.code(400).send({ ok: false, message: `无效的座位号：${k}` });
        }
        if (!Array.isArray(list) || list.length > 2) {
          return reply.code(400).send({ ok: false, message: `第 ${sno} 号座位最多安排 2 名学生` });
        }
        normalized.set(sno, list);
      }
      db.db.exec('BEGIN');
      try {
        db.db.prepare('DELETE FROM seat_maps WHERE class_id = ?').run(classId);
        const ins = db.db.prepare('INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES (?, ?, ?)');
        for (const [sno, list] of normalized.entries()) {
          ins.run(classId, sno, JSON.stringify(list));
        }
        db.db.exec('COMMIT');
      } catch (err) {
        db.db.exec('ROLLBACK');
        throw err;
      }
    }
    return { ok: true };
  });

  // ============================================================================
  // IF-12 课堂计划（备课 TE-08）
  // ============================================================================
  app.get('/api/v1/lesson-plans', { preHandler: requireRole(['teacher']) }, async (req) => {
    const classId = (req.query as { class_id?: string }).class_id;
    const rows = (
      classId
        ? db.db.prepare('SELECT * FROM lesson_plans WHERE class_id = ? ORDER BY updated_at DESC').all(classId)
        : db.db.prepare('SELECT * FROM lesson_plans ORDER BY updated_at DESC').all()
    ) as Array<Record<string, unknown>>;
    return {
      ok: true,
      plans: rows.map((r) => ({
        ...r,
        units: JSON.parse(String(r.units_json)),
      })),
    };
  });

  app.post('/api/v1/lesson-plans', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const body = (req.body ?? {}) as {
      plan_id?: string;
      class_id: string;
      title: string;
      units: LessonPlanUnitConfig[];
      prep_duration_s?: number;
    };
    if (!body.class_id || !body.title?.trim() || !Array.isArray(body.units) || body.units.length === 0) {
      return reply.code(400).send({ ok: false, message: '请至少选择 1 个单元' });
    }
    if (body.units.length > 2) {
      return reply.code(400).send({ ok: false, message: '一节课最多编排 2 个单元' });
    }
    const authPacks = db.getAuthorizedPackIds();
    for (const u of body.units) {
      const bundle = getUnitBundle(u.unit_id);
      if (!bundle) return reply.code(404).send({ ok: false, message: `单元 ${u.unit_id} 不存在` });
      if (!authPacks.has(bundle.task.pack_id)) {
        return apiError(reply, 403, 'E402', 'staff');
      }
      const maxParams = maxOpenParamsForLevel(u.level as DifficultyLevel);
      if (u.open_params.length > maxParams) {
        return reply.code(400).send({
          ok: false,
          message: `第 ${u.level} 档最多同时开放 ${maxParams} 个参数（当前选了 ${u.open_params.length} 个）`,
        });
      }
      // 校验参数上下限不超出单元规定
      for (const p of u.open_params) {
        const orig = bundle.task.params.find((x) => x.name === p.name);
        if (orig && (p.min < orig.min - 1e-6 || p.max > orig.max + 1e-6 || p.min > p.max)) {
          return reply.code(400).send({
            ok: false,
            message: `参数 ${p.name} 范围 [${p.min}, ${p.max}] 超出单元允许范围 [${orig.min}, ${orig.max}]`,
          });
        }
      }
      // CL-09 校园专属场景授权、模式与点位齐全校验
      if (u.override_scene_id) {
        const targetScene = SCENE_DEFINITIONS[u.override_scene_id];
        if (!targetScene) {
          return reply.code(400).send({ ok: false, message: `目标场景 ${u.override_scene_id} 不存在` });
        }
        const origScene = getSceneDefinition(bundle.task.scene.scene_id);
        if (origScene.mode !== targetScene.mode) {
          return reply.code(400).send({ ok: false, message: '定制场景模式与当前机器人单元不匹配' });
        }
        const placementIds = Object.entries(bundle.task.goal.placements ?? {}).flat();
        const reqIds = Array.from(
          new Set([
            ...(origScene.mode === 'tabletop' ? [] : ['start']),
            ...bundle.task.goal.anchors,
            ...bundle.task.goal.photo_at,
            ...bundle.task.goal.recognize_at,
            ...bundle.task.goal.read_meter_at,
            ...placementIds,
          ]),
        );
        const check = canSwitchUnitToScene(reqIds, u.override_scene_id);
        if (!check.compatible) {
          return reply.code(400).send({
            ok: false,
            message: `定制场景缺少点位：${check.missing.join('、')}`,
          });
        }
      }
    }

    const now = new Date().toISOString();
    const planId = body.plan_id || `plan_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const ex = db.db.prepare('SELECT plan_id FROM lesson_plans WHERE plan_id = ?').get(planId);
    if (ex) {
      db.db
        .prepare('UPDATE lesson_plans SET class_id = ?, title = ?, units_json = ?, prep_duration_s = ?, updated_at = ? WHERE plan_id = ?')
        .run(body.class_id, body.title.trim(), JSON.stringify(body.units), Math.round(body.prep_duration_s ?? 120), now, planId);
    } else {
      db.db
        .prepare('INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(planId, body.class_id, body.title.trim(), JSON.stringify(body.units), req.authUser!.displayName, Math.round(body.prep_duration_s ?? 120), now, now);
    }
    return { ok: true, plan_id: planId };
  });

  app.post('/api/v1/lesson-plans/:planId/copy', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const { planId } = req.params as { planId: string };
    const { target_class_id } = (req.body ?? {}) as { target_class_id?: string };
    const orig = db.db.prepare('SELECT * FROM lesson_plans WHERE plan_id = ?').get(planId) as Record<string, unknown> | undefined;
    if (!orig || !target_class_id) return reply.code(404).send({ ok: false, message: '课堂计划或目标班级不存在' });
    const newId = `plan_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const now = new Date().toISOString();
    db.db
      .prepare('INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(newId, target_class_id, String(orig.title), String(orig.units_json), req.authUser!.displayName, 30, now, now);
    return { ok: true, plan_id: newId };
  });

  // ============================================================================
  // IF-19 课堂控制（开课、下课、统一下发、暂停/恢复、复位、清空、临时调座/缺勤）
  // ============================================================================
  app.get('/api/v1/sessions/active', { preHandler: requireRole(['teacher']) }, async () => {
    const ses = db.db
      .prepare("SELECT * FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    if (!ses) return { ok: true, session: null };
    const sessionId = String(ses.session_id);
    const dash = db.buildDashboard(
      sessionId,
      getOnlineSeatsMap(sessionId),
      runningSeatsBySession.get(sessionId) ?? new Set(),
      focusStateBySession.get(sessionId),
      guardStateBySession.get(sessionId),
      getOnlineAgentSeats(),
    );
    const ctx = buildUnitContextForSession(ses);
    const cls = db.db.prepare('SELECT name, grade, is_batch, display_mode FROM classes WHERE class_id = ?').get(String(ses.class_id)) as Record<string, unknown>;
    return {
      ok: true,
      session: {
        ...ses,
        paused: Boolean(ses.paused),
        focus_locked: Boolean(ses.focus_locked),
        locked_seats: JSON.parse(String(ses.locked_seats_json || '[]')),
        black_screen: Boolean(ses.black_screen),
        black_screen_seats: JSON.parse(String(ses.black_screen_seats_json || '[]')),
        input_locked: Boolean(ses.input_locked),
        input_locked_seats: JSON.parse(String(ses.input_locked_seats_json || '[]')),
        class_name: cls.name,
        grade: cls.grade,
        is_batch: Boolean(cls.is_batch),
        display_mode: cls.display_mode,
        plan_title: ctx.plan.title,
        units: ctx.planUnits.map((u) => ({
          unit_id: u.unit_id,
          title: getUnitBundle(u.unit_id)?.task.title ?? u.unit_id,
          level: u.level,
        })),
        active_unit_id: ctx.task.unit_id,
        active_unit_title: ctx.task.title,
        temp_seating: JSON.parse(String(ses.temp_seating_json || '{}')),
        absent_nos: JSON.parse(String(ses.absent_nos_json || '[]')),
      },
      seats: dash?.seats ?? [],
      help_queue: dash?.help_queue ?? [],
    };
  });

  app.post('/api/v1/sessions/start', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const cfg = db.getConfig();
    const lic = db.getCurrentLicense();
    if (!cfg.setup_completed || !lic) {
      return apiError(reply, 403, 'E109', 'staff');
    }
    const evalLic = db.evaluateCurrentLicense();
    if (evalLic.expired) {
      return apiError(reply, 403, 'E405', 'staff');
    }

    const body = (req.body ?? {}) as { class_id: string; plan_id: string; billing_mode?: MeterBillingMode };
    const cls = db.db.prepare('SELECT * FROM classes WHERE class_id = ?').get(body.class_id) as Record<string, unknown> | undefined;
    const plan = db.db.prepare('SELECT * FROM lesson_plans WHERE plan_id = ?').get(body.plan_id) as Record<string, unknown> | undefined;
    if (!cls || !plan) return reply.code(404).send({ ok: false, message: '班级或课堂计划不存在' });
    if (cls.archived) return reply.code(400).send({ ok: false, message: '已归档班级不可开课' });

    const effectiveBilling: MeterBillingMode | null = evalLic.meter_enabled
      ? ((body.billing_mode || cls.billing_mode || 'study_tour') === 'afterschool_430'
          ? 'afterschool_430'
          : 'study_tour')
      : (body.billing_mode ?? (cls.billing_mode ? (String(cls.billing_mode) as MeterBillingMode) : null));

    if (evalLic.meter_enabled) {
      const integrity = db.checkAndTouchMonotonicClock();
      if (!integrity.ok) {
        return apiError(reply, 403, 'E408', 'staff', undefined, { detail: integrity.reason });
      }
      if (db.getMeterState().balance <= 0) {
        return apiError(reply, 403, 'E406', 'staff');
      }
    }

    // 先结束旧的进行中课堂，并自动提交未交作品（TE-09）
    const oldActive = db.db.prepare("SELECT session_id FROM sessions WHERE status = 'active'").all() as Array<{ session_id: string }>;
    const now = new Date().toISOString();
    for (const old of oldActive) {
      db.db
        .prepare("UPDATE works SET status = 'submitted', auto_submitted = 1, saved_at = ? WHERE session_id = ? AND status IN ('editing', 'returned')")
        .run(now, old.session_id);
      db.db.prepare("UPDATE sessions SET status = 'ended', ended_at = ? WHERE session_id = ?").run(now, old.session_id);
      broadcastToStudents(old.session_id, { event: 'session_ended', session_id: old.session_id, ts: now });
      broadcastToShowcaseAndTeachers({ event: 'session_ended', session_id: old.session_id, ts: now });
      activeSeatClaims.delete(old.session_id);
      runningSeatsBySession.delete(old.session_id);
      focusStateBySession.delete(old.session_id);
      guardStateBySession.delete(old.session_id);
    }

    const classCode = String(1000 + crypto.randomInt(0, 9000));
    const sessionId = `ses_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const planUnits = JSON.parse(String(plan.units_json)) as LessonPlanUnitConfig[];
    db.db
      .prepare(
        `INSERT INTO sessions (session_id, class_id, plan_id, class_code, active_unit_index, paused, status, billing_mode, started_at)
         VALUES (?, ?, ?, ?, 0, 0, 'active', ?, ?)`,
      )
      .run(sessionId, body.class_id, body.plan_id, classCode, effectiveBilling, now);

    db.logAudit(
      req.authUser!.username,
      'teacher',
      'start_session',
      `开课：${cls.name} · ${plan.title}（班级码 ${classCode}${effectiveBilling ? ` · 计次口径 ${effectiveBilling}` : ''}）`,
    );
    const startPayload: ClassroomPushEvent = {
      event: 'session_started',
      session_id: sessionId,
      unit_id: planUnits[0].unit_id,
      unit_index: 0,
      class_code: classCode,
    };
    broadcastToStudents(sessionId, startPayload);
    broadcastToShowcaseAndTeachers(startPayload);
    broadcastDashboard(sessionId);
    return { ok: true, session_id: sessionId, class_code: classCode, billing_mode: effectiveBilling };
  });

  app.post('/api/v1/sessions/:sessionId/control', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    const body = (req.body ?? {}) as {
      action:
        | 'pause'
        | 'resume'
        | 'focus_lock'
        | 'focus_unlock'
        | 'lock_seat'
        | 'unlock_seat'
        | 'black_screen_all'
        | 'unblack_screen_all'
        | 'black_screen_seat'
        | 'unblack_screen_seat'
        | 'lock_input_all'
        | 'unlock_input_all'
        | 'lock_input_seat'
        | 'unlock_input_seat'
        | 'launch_client_seat'
        | 'launch_client_all'
        | 'reboot_seat'
        | 'shutdown_seat'
        | 'reboot_all'
        | 'shutdown_all'
        | 'cancel_power_all'
        | 'recall_seat'
        | 'recall_all'
        | 'reset_all'
        | 'clear_all'
        | 'dispatch_unit'
        | 'end'
        | 'temp_seat'
        | 'toggle_absent';
      unit_index?: number;
      seat_no?: number;
      student_nos?: string[];
      student_no?: string;
      absent?: boolean;
      confirmed?: boolean;
      message?: string;
      delay_s?: number;
    };
    const ses = db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(sessionId) as Record<string, unknown> | undefined;
    if (!ses) return reply.code(404).send({ ok: false, message: '课堂不存在' });
    if (ses.status === 'ended') return reply.code(400).send({ ok: false, message: '该课堂已结束，不可再执行课堂控制' });
    const now = new Date().toISOString();

    switch (body.action) {
      case 'pause':
        db.db.prepare('UPDATE sessions SET paused = 1 WHERE session_id = ?').run(sessionId);
        broadcastToStudents(sessionId, { event: 'pause_all', session_id: sessionId, paused: true });
        break;
      case 'resume':
        db.db.prepare('UPDATE sessions SET paused = 0 WHERE session_id = ?').run(sessionId);
        broadcastToStudents(sessionId, { event: 'pause_all', session_id: sessionId, paused: false });
        break;
      case 'focus_lock':
        db.db.prepare('UPDATE sessions SET focus_locked = 1 WHERE session_id = ?').run(sessionId);
        broadcastToStudents(sessionId, { event: 'focus_lock', session_id: sessionId, locked: true });
        broadcastToAgents({ event: 'focus_lock', session_id: sessionId, locked: true });
        db.logAudit(req.authUser!.username, 'teacher', 'focus_lock', `开启全班防脱离专注锁定：${sessionId}`);
        break;
      case 'focus_unlock':
        db.db.prepare('UPDATE sessions SET focus_locked = 0 WHERE session_id = ?').run(sessionId);
        broadcastToStudents(sessionId, { event: 'focus_lock', session_id: sessionId, locked: false });
        broadcastToAgents({ event: 'focus_lock', session_id: sessionId, locked: false });
        db.logAudit(req.authUser!.username, 'teacher', 'focus_unlock', `解除全班防脱离专注锁定：${sessionId}`);
        break;
      case 'black_screen_all':
      case 'unblack_screen_all': {
        const enabled = body.action === 'black_screen_all';
        db.db
          .prepare(enabled ? 'UPDATE sessions SET black_screen = 1 WHERE session_id = ?' : "UPDATE sessions SET black_screen = 0, black_screen_seats_json = '[]' WHERE session_id = ?")
          .run(sessionId);
        const ev: ClassroomPushEvent = {
          event: 'black_screen',
          session_id: sessionId,
          enabled,
          message: body.message || (enabled ? '请抬头看老师 · 课堂肃静模式' : undefined),
        };
        broadcastToStudents(sessionId, ev);
        broadcastToAgents(ev);
        db.logAudit(req.authUser!.username, 'teacher', body.action, `${enabled ? '开启' : '解除'}全班肃静黑屏：${sessionId}`);
        break;
      }
      case 'black_screen_seat':
      case 'unblack_screen_seat': {
        const seatNo = Number(body.seat_no);
        const cap = Math.max(db.getSeatCapacity(), 45);
        if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > Math.min(MAX_STUDENT_SEATS, cap)) {
          return reply.code(400).send({ ok: false, message: `请指定有效座位号（1–${Math.min(MAX_STUDENT_SEATS, cap)}）` });
        }
        const blkSet = new Set(JSON.parse(String(ses.black_screen_seats_json || '[]')) as number[]);
        const enabled = body.action === 'black_screen_seat';
        if (enabled) blkSet.add(seatNo);
        else blkSet.delete(seatNo);
        db.db
          .prepare('UPDATE sessions SET black_screen_seats_json = ? WHERE session_id = ?')
          .run(JSON.stringify(Array.from(blkSet).sort((a, b) => a - b)), sessionId);
        const ev: ClassroomPushEvent = {
          event: 'black_screen',
          session_id: sessionId,
          seat_no: seatNo,
          enabled,
          message: body.message || (enabled ? '请抬头看老师 · 教师已单独肃静黑屏' : undefined),
        };
        broadcastToStudents(sessionId, ev, seatNo);
        broadcastToAgents(ev, seatNo);
        db.logAudit(
          req.authUser!.username,
          'teacher',
          body.action,
          `${enabled ? '开启' : '解除'} ${String(seatNo).padStart(2, '0')} 号机位肃静黑屏（课堂 ${sessionId}）`,
        );
        break;
      }
      case 'lock_input_all':
      case 'unlock_input_all': {
        const locked = body.action === 'lock_input_all';
        db.db
          .prepare(locked ? 'UPDATE sessions SET input_locked = 1 WHERE session_id = ?' : "UPDATE sessions SET input_locked = 0, input_locked_seats_json = '[]' WHERE session_id = ?")
          .run(sessionId);
        const ev: ClassroomPushEvent = { event: 'input_lock', session_id: sessionId, locked };
        broadcastToStudents(sessionId, ev);
        broadcastToAgents(ev);
        db.logAudit(req.authUser!.username, 'teacher', body.action, `${locked ? '锁定' : '解锁'}全班键鼠外设：${sessionId}`);
        break;
      }
      case 'lock_input_seat':
      case 'unlock_input_seat': {
        const seatNo = Number(body.seat_no);
        const cap = Math.max(db.getSeatCapacity(), 45);
        if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > Math.min(MAX_STUDENT_SEATS, cap)) {
          return reply.code(400).send({ ok: false, message: `请指定有效座位号（1–${Math.min(MAX_STUDENT_SEATS, cap)}）` });
        }
        const inpSet = new Set(JSON.parse(String(ses.input_locked_seats_json || '[]')) as number[]);
        const locked = body.action === 'lock_input_seat';
        if (locked) inpSet.add(seatNo);
        else inpSet.delete(seatNo);
        db.db
          .prepare('UPDATE sessions SET input_locked_seats_json = ? WHERE session_id = ?')
          .run(JSON.stringify(Array.from(inpSet).sort((a, b) => a - b)), sessionId);
        const ev: ClassroomPushEvent = { event: 'input_lock', session_id: sessionId, seat_no: seatNo, locked };
        broadcastToStudents(sessionId, ev, seatNo);
        broadcastToAgents(ev, seatNo);
        db.logAudit(
          req.authUser!.username,
          'teacher',
          body.action,
          `${locked ? '锁定' : '解锁'} ${String(seatNo).padStart(2, '0')} 号机位键鼠（课堂 ${sessionId}）`,
        );
        break;
      }
      case 'launch_client_seat': {
        const seatNo = Number(body.seat_no);
        const cap = Math.max(db.getSeatCapacity(), 45);
        if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > Math.min(MAX_STUDENT_SEATS, cap)) {
          return reply.code(400).send({ ok: false, message: `请指定有效座位号（1–${Math.min(MAX_STUDENT_SEATS, cap)}）` });
        }
        broadcastToAgents({ event: 'launch_client', session_id: sessionId, seat_no: seatNo }, seatNo);
        db.logAudit(req.authUser!.username, 'teacher', 'launch_client_seat', `远程拉起 ${String(seatNo).padStart(2, '0')} 号机位学生客户端`);
        break;
      }
      case 'launch_client_all':
        broadcastToAgents({ event: 'launch_client', session_id: sessionId });
        db.logAudit(req.authUser!.username, 'teacher', 'launch_client_all', `远程拉起全班机位学生客户端（课堂 ${sessionId}）`);
        break;
      case 'reboot_seat':
      case 'shutdown_seat':
      case 'reboot_all':
      case 'shutdown_all':
      case 'cancel_power_all': {
        if (body.action !== 'cancel_power_all' && !body.confirmed) {
          return reply.code(400).send({ ok: false, message: '远程重启或关机指令需要二次确认' });
        }
        const isSingle = body.action === 'reboot_seat' || body.action === 'shutdown_seat';
        let targetSeat: number | undefined;
        if (isSingle) {
          const sno = Number(body.seat_no);
          const cap = Math.max(db.getSeatCapacity(), 45);
          if (!Number.isInteger(sno) || sno < 1 || sno > Math.min(MAX_STUDENT_SEATS, cap)) {
            return reply.code(400).send({ ok: false, message: `请指定有效座位号（1–${Math.min(MAX_STUDENT_SEATS, cap)}）` });
          }
          targetSeat = sno;
        }
        const mode: 'reboot' | 'shutdown' | 'cancel' =
          body.action === 'cancel_power_all'
            ? 'cancel'
            : body.action.startsWith('reboot')
              ? 'reboot'
              : 'shutdown';
        const delayS = Math.max(5, Math.min(300, Number(body.delay_s ?? 10)));
        const ev: ClassroomPushEvent = {
          event: 'power_action',
          session_id: sessionId,
          seat_no: targetSeat,
          mode,
          delay_s: delayS,
        };
        broadcastToStudents(sessionId, ev, targetSeat);
        broadcastToAgents(ev, targetSeat);
        db.logAudit(
          req.authUser!.username,
          'teacher',
          body.action,
          `${targetSeat ? `${String(targetSeat).padStart(2, '0')} 号机位` : '全班终端'}执行远程电源指令：${mode}（倒计时 ${delayS} 秒）`,
        );
        break;
      }
      case 'lock_seat':
      case 'unlock_seat': {
        const seatNo = Number(body.seat_no);
        const cap = Math.max(db.getSeatCapacity(), 45);
        if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > Math.min(MAX_STUDENT_SEATS, cap)) {
          return reply.code(400).send({ ok: false, message: `请指定有效座位号（1–${Math.min(MAX_STUDENT_SEATS, cap)}）` });
        }
        const lockedSet = new Set(JSON.parse(String(ses.locked_seats_json || '[]')) as number[]);
        const locking = body.action === 'lock_seat';
        if (locking) lockedSet.add(seatNo);
        else lockedSet.delete(seatNo);
        db.db
          .prepare('UPDATE sessions SET locked_seats_json = ? WHERE session_id = ?')
          .run(JSON.stringify(Array.from(lockedSet).sort((a, b) => a - b)), sessionId);
        broadcastToStudents(sessionId, { event: 'seat_lock', session_id: sessionId, seat_no: seatNo, locked: locking }, seatNo);
        db.logAudit(
          req.authUser!.username,
          'teacher',
          body.action,
          `${locking ? '单独锁定' : '解除锁定'} ${String(seatNo).padStart(2, '0')} 号机位（课堂 ${sessionId}）`,
        );
        break;
      }
      case 'recall_seat': {
        const seatNo = Number(body.seat_no);
        const cap = Math.max(db.getSeatCapacity(), 45);
        if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > Math.min(MAX_STUDENT_SEATS, cap)) {
          return reply.code(400).send({ ok: false, message: `请指定有效座位号（1–${Math.min(MAX_STUDENT_SEATS, cap)}）` });
        }
        broadcastToStudents(sessionId, { event: 'force_recall', session_id: sessionId, seat_no: seatNo, ts: now }, seatNo);
        break;
      }
      case 'recall_all':
        broadcastToStudents(sessionId, { event: 'force_recall', session_id: sessionId, ts: now });
        break;
      case 'reset_all':
        runningSeatsBySession.get(sessionId)?.clear();
        broadcastToStudents(sessionId, { event: 'reset_all', session_id: sessionId, ts: now });
        break;
      case 'clear_all': {
        if (!body.confirmed) {
          return reply.code(400).send({ ok: false, message: '全班清空需要二次确认' });
        }
        // TE-12：清空前自动保存一份作品快照
        const ctx = buildUnitContextForSession(ses);
        const works = db.db
          .prepare('SELECT * FROM works WHERE session_id = ? AND unit_id = ?')
          .all(sessionId, ctx.task.unit_id) as Array<Record<string, unknown>>;
        const insSnap = db.db.prepare(
          `INSERT INTO work_snapshots (snapshot_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, '全班清空前自动快照', ?)`,
        );
        for (const w of works) {
          insSnap.run(
            `snp_${Date.now()}_${w.seat_no}_${crypto.randomBytes(2).toString('hex')}`,
            sessionId,
            Number(w.seat_no),
            String(w.student_nos_json),
            ctx.task.unit_id,
            String(w.program_json),
            String(w.params_json),
            now,
          );
          db.db
            .prepare("UPDATE works SET program_json = ?, saved_at = ?, status = 'editing' WHERE work_id = ?")
            .run(JSON.stringify(ctx.bundle.initialProgram), now, String(w.work_id));
        }
        broadcastToStudents(sessionId, { event: 'clear_all', session_id: sessionId, ts: now });
        break;
      }
      case 'dispatch_unit': {
        if (db.evaluateCurrentLicense().expired) {
          return apiError(reply, 403, 'E405', 'staff');
        }
        const plan = db.db.prepare('SELECT units_json FROM lesson_plans WHERE plan_id = ?').get(String(ses.plan_id)) as { units_json: string };
        const planUnits = JSON.parse(plan.units_json) as LessonPlanUnitConfig[];
        const targetIdx = body.unit_index !== undefined ? Number(body.unit_index) : Math.min(Number(ses.active_unit_index) + 1, planUnits.length - 1);
        if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= planUnits.length) {
          return reply.code(400).send({ ok: false, message: '没有更多单元可下发' });
        }
        db.db.prepare('UPDATE sessions SET active_unit_index = ?, paused = 0 WHERE session_id = ?').run(targetIdx, sessionId);
        broadcastToStudents(sessionId, {
          event: 'dispatch_unit',
          session_id: sessionId,
          unit_id: planUnits[targetIdx].unit_id,
          unit_index: targetIdx,
        });
        broadcastToShowcaseAndTeachers({
          event: 'unit_changed',
          session_id: sessionId,
          unit_id: planUnits[targetIdx].unit_id,
          unit_index: targetIdx,
        });
        break;
      }
      case 'end': {
        // TE-09：下课时未提交的作品自动提交，并标注“下课自动提交”
        db.db
          .prepare("UPDATE works SET status = 'submitted', auto_submitted = 1, saved_at = ? WHERE session_id = ? AND status IN ('editing', 'returned')")
          .run(now, sessionId);
        db.db
          .prepare(
            "UPDATE sessions SET status = 'ended', paused = 0, focus_locked = 0, locked_seats_json = '[]', black_screen = 0, black_screen_seats_json = '[]', input_locked = 0, input_locked_seats_json = '[]', ended_at = ? WHERE session_id = ?",
          )
          .run(now, sessionId);
        broadcastToStudents(sessionId, { event: 'black_screen', session_id: sessionId, enabled: false });
        broadcastToStudents(sessionId, { event: 'input_lock', session_id: sessionId, locked: false });
        broadcastToStudents(sessionId, { event: 'focus_lock', session_id: sessionId, locked: false });
        broadcastToStudents(sessionId, { event: 'session_ended', session_id: sessionId, ts: now });
        broadcastToAgents({ event: 'session_ended', session_id: sessionId, ts: now });
        broadcastToShowcaseAndTeachers({ event: 'session_ended', session_id: sessionId, ts: now });
        db.logAudit(req.authUser!.username, 'teacher', 'end_session', `下课收作品：${sessionId}`);
        activeSeatClaims.delete(sessionId);
        runningSeatsBySession.delete(sessionId);
        focusStateBySession.delete(sessionId);
        guardStateBySession.delete(sessionId);
        break;
      }
      case 'temp_seat': {
        if (!body.seat_no || !Array.isArray(body.student_nos) || body.student_nos.length > 2) {
          return reply.code(400).send({ ok: false, message: '每座最多安排 2 名学生' });
        }
        const ts = JSON.parse(String(ses.temp_seating_json || '{}')) as Record<string, string[]>;
        ts[String(body.seat_no)] = body.student_nos;
        db.db.prepare('UPDATE sessions SET temp_seating_json = ? WHERE session_id = ?').run(JSON.stringify(ts), sessionId);
        broadcastToStudents(sessionId, { event: 'seating_updated', session_id: sessionId, seat_no: body.seat_no }, body.seat_no);
        break;
      }
      case 'toggle_absent': {
        if (!body.student_no) return reply.code(400).send({ ok: false, message: '缺少学号' });
        const set = new Set(JSON.parse(String(ses.absent_nos_json || '[]')) as string[]);
        if (body.absent) set.add(body.student_no);
        else set.delete(body.student_no);
        db.db.prepare('UPDATE sessions SET absent_nos_json = ? WHERE session_id = ?').run(JSON.stringify(Array.from(set)), sessionId);
        break;
      }
      default:
        return reply.code(400).send({ ok: false, message: '不支持的课堂控制指令' });
    }

    broadcastDashboard(sessionId);
    return { ok: true };
  });

  // ============================================================================
  // IF-28 求助处理与作品退回
  // ============================================================================
  app.post('/api/v1/sessions/:sessionId/help/:seatNo/resolve', { preHandler: requireRole(['teacher']) }, async (req) => {
    const { sessionId, seatNo } = req.params as { sessionId: string; seatNo: string };
    const now = new Date().toISOString();
    db.db
      .prepare("UPDATE help_records SET status = 'resolved', resolved_at = ? WHERE session_id = ? AND seat_no = ? AND status = 'open'")
      .run(now, sessionId, Number(seatNo));
    broadcastToStudents(sessionId, { event: 'help_resolved', session_id: sessionId, seat_no: Number(seatNo) }, Number(seatNo));
    broadcastDashboard(sessionId);
    return { ok: true };
  });

  app.post('/api/v1/sessions/:sessionId/works/:seatNo/return', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const { sessionId, seatNo } = req.params as { sessionId: string; seatNo: string };
    const { unit_id } = (req.body ?? {}) as { unit_id?: string };
    const ses = db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(sessionId) as Record<string, unknown> | undefined;
    if (!ses) return reply.code(404).send({ ok: false, message: '课堂不存在' });
    const uid = unit_id || buildUnitContextForSession(ses).task.unit_id;
    const now = new Date().toISOString();
    db.db
      .prepare("UPDATE works SET status = 'returned', auto_submitted = 0 WHERE session_id = ? AND seat_no = ? AND unit_id = ?")
      .run(sessionId, Number(seatNo), uid);
    // 退回作品时同步关闭该座未处理的“请老师退回”举手记录，保持求助队列闭环
    const resolved = db.db
      .prepare("UPDATE help_records SET status = 'resolved', resolved_at = ? WHERE session_id = ? AND seat_no = ? AND status = 'open'")
      .run(now, sessionId, Number(seatNo));
    if (Number(resolved.changes ?? 0) > 0) {
      broadcastToStudents(sessionId, { event: 'help_resolved', session_id: sessionId, seat_no: Number(seatNo) }, Number(seatNo));
    }
    broadcastToStudents(sessionId, { event: 'work_returned', session_id: sessionId, seat_no: Number(seatNo), unit_id: uid }, Number(seatNo));
    broadcastDashboard(sessionId);
    return { ok: true };
  });

  // ============================================================================
  // IF-10 投屏重放（按任务描述、程序与运行记录重放，不传视频流 TE-14）
  // ============================================================================
  app.get('/api/v1/sessions/:sessionId/replay', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    const q = req.query as { seat_no?: string; run_id?: string; unit_id?: string };
    const ses = db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(sessionId) as Record<string, unknown> | undefined;
    if (!ses) return reply.code(404).send({ ok: false, message: '课堂不存在' });

    const ctx = buildUnitContextForSession(ses);
    const uid = q.unit_id || ctx.task.unit_id;
    const seatNo = Number(q.seat_no ?? 1);
    const runs = db.getSeatRuns(sessionId, seatNo, uid);
    const targetRun = q.run_id ? runs.find((r) => r.run_id === q.run_id) : runs[runs.length - 1];
    const work = db.getSeatWork(sessionId, seatNo, uid);
    const seatInfo = getEffectiveSeatStudents(sessionId, seatNo);
    const bundle = getUnitBundle(uid);
    if (!bundle) return reply.code(404).send({ ok: false, message: '单元不存在' });
    const unitOverride = ctx.planUnits.find((u) => u.unit_id === uid)?.override_scene_id;
    const sceneId = unitOverride || bundle.task.scene.scene_id;
    const snapshots = db.db
      .prepare('SELECT snapshot_id, reason, created_at, program_json, params_json FROM work_snapshots WHERE session_id = ? AND seat_no = ? AND unit_id = ? ORDER BY created_at DESC')
      .all(sessionId, seatNo, uid) as Array<Record<string, unknown>>;

    return {
      ok: true,
      seat_no: seatNo,
      display_names: seatInfo.displayNames,
      task: { ...bundle.task, scene: { ...bundle.task.scene, scene_id: sceneId } },
      scene: getSceneDefinition(sceneId),
      runs,
      selected_run: targetRun ?? null,
      work,
      snapshots: snapshots.map((s) => ({
        snapshot_id: s.snapshot_id,
        reason: s.reason,
        created_at: s.created_at,
        program: JSON.parse(String(s.program_json)),
        params: JSON.parse(String(s.params_json)),
      })),
    };
  });

  // ============================================================================
  // PRD V2.0 TE-20：1 键 45 机同屏大屏展演看板 API（/#/showcase）
  // ============================================================================
  app.get('/api/v1/showcase/live', { preHandler: requireRole(['teacher', 'admin']) }, async () => {
    const cfg = db.getConfig();
    const evalLic = db.evaluateCurrentLicense();
    const ses = db.db
      .prepare("SELECT * FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    if (!ses) {
      return {
        ok: true,
        school_name: cfg.school_name,
        venue_name: cfg.venue_name,
        seat_capacity: db.getSeatCapacity(),
        watermark_text: evalLic.watermark_text,
        license_type: evalLic.license_type,
        session: null,
        seats: [],
        kpis: {
          online_count: 0,
          active_count: 0,
          seat_capacity: db.getSeatCapacity(),
          completed_count: 0,
          completion_rate_pct: 0,
          avg_duration_s: null,
          fastest_duration_s: null,
          fastest_seat_no: null,
          help_count: 0,
        },
        featured_runs: [],
      };
    }

    const sessionId = String(ses.session_id);
    const dash = db.buildDashboard(
      sessionId,
      getOnlineSeatsMap(sessionId),
      runningSeatsBySession.get(sessionId) ?? new Set(),
      focusStateBySession.get(sessionId),
      guardStateBySession.get(sessionId),
      getOnlineAgentSeats(),
    );
    const ctx = buildUnitContextForSession(ses);
    const cls = db.db.prepare('SELECT name, grade FROM classes WHERE class_id = ?').get(String(ses.class_id)) as Record<string, unknown>;
    const seats = dash?.seats ?? [];

    const onlineCount = seats.filter((s) => s.online).length;
    const assignedOrActive = seats.filter((s) => s.display_names.length > 0 || s.online || s.run_count > 0);
    const completedSeats = seats.filter((s) => s.best_outcome === 'completed' || s.status === 'completed' || s.status === 'submitted');
    const durations = completedSeats.map((s) => s.best_duration_s).filter((d): d is number => typeof d === 'number' && d > 0);
    const avgDuration = durations.length ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10 : null;
    let fastestDuration: number | null = null;
    let fastestSeatNo: number | null = null;
    for (const s of completedSeats) {
      if (s.best_duration_s !== null && (fastestDuration === null || s.best_duration_s < fastestDuration)) {
        fastestDuration = s.best_duration_s;
        fastestSeatNo = s.seat_no;
      }
    }
    const denom = Math.max(1, assignedOrActive.length);
    const completionRate = Math.round((completedSeats.length / denom) * 100);

    // 最新完成任务的 10 条记录（供右侧 3D 视窗无视频流自动轮播）
    const completedRunRows = db.db
      .prepare(
        `SELECT run_id, seat_no, duration_s, auto_score, started_at, program_json, params_json, seed
         FROM run_records
         WHERE session_id = ? AND unit_id = ? AND outcome = 'completed'
         ORDER BY started_at DESC LIMIT 12`,
      )
      .all(sessionId, ctx.task.unit_id) as Array<Record<string, unknown>>;

    const seatMap = new Map(seats.map((s) => [s.seat_no, s]));
    const featuredRuns = completedRunRows.map((r) => {
      const sno = Number(r.seat_no);
      return {
        run_id: String(r.run_id),
        seat_no: sno,
        display_names: seatMap.get(sno)?.display_names ?? [`${String(sno).padStart(2, '0')} 号座`],
        duration_s: Number(r.duration_s),
        auto_score: Number(r.auto_score),
        started_at: String(r.started_at),
        program: JSON.parse(String(r.program_json)),
        params: JSON.parse(String(r.params_json)),
        seed: Number(r.seed),
      };
    });

    return {
      ok: true,
      school_name: cfg.school_name,
      venue_name: cfg.venue_name,
      seat_capacity: db.getSeatCapacity(),
      watermark_text: evalLic.watermark_text,
      license_type: evalLic.license_type,
      session: {
        session_id: sessionId,
        class_name: cls.name,
        grade: cls.grade,
        plan_title: ctx.plan.title,
        class_code: ses.class_code,
        unit_id: ctx.task.unit_id,
        unit_title: ctx.task.title,
        curriculum_standards: ctx.task.meta.curriculum_standards ?? [],
        gd_2plus1_grade: ctx.task.meta.gd_2plus1_grade ?? '',
        competition_tags: ctx.task.meta.competition_tags ?? [],
        paused: Boolean(ses.paused),
      },
      task: ctx.task,
      scene: ctx.scene,
      seats,
      kpis: {
        online_count: onlineCount,
        active_count: assignedOrActive.length,
        seat_capacity: db.getSeatCapacity(),
        completed_count: completedSeats.length,
        completion_rate_pct: completionRate,
        avg_duration_s: avgDuration,
        fastest_duration_s: fastestDuration,
        fastest_seat_no: fastestSeatNo,
        help_count: dash?.help_queue.length ?? 0,
      },
      featured_runs: featuredRuns,
    };
  });

  // ============================================================================
  // IF-27 过程记录查询（仅教师可见，遵守 SV-11/表 2-3 管理员不可看学生作品）
  // ============================================================================
  app.get('/api/v1/records', { preHandler: requireRole(['teacher']) }, async (req) => {
    const q = req.query as { session_id?: string; seat_no?: string; student_no?: string; unit_id?: string };
    let sql = 'SELECT * FROM run_records WHERE 1=1';
    const args: Array<string | number> = [];
    if (q.session_id) { sql += ' AND session_id = ?'; args.push(q.session_id); }
    if (q.seat_no) { sql += ' AND seat_no = ?'; args.push(Number(q.seat_no)); }
    if (q.unit_id) { sql += ' AND unit_id = ?'; args.push(q.unit_id); }
    if (q.student_no) {
      sql += ' AND EXISTS (SELECT 1 FROM json_each(student_nos_json) WHERE value = ?)';
      args.push(q.student_no);
    }
    sql += ' ORDER BY started_at DESC LIMIT 200';
    const rows = db.db.prepare(sql).all(...args) as Array<Record<string, unknown>>;
    const snaps = db.db
      .prepare('SELECT * FROM work_snapshots ORDER BY created_at DESC LIMIT 50')
      .all() as Array<Record<string, unknown>>;
    return {
      ok: true,
      runs: rows.map((r) => ({
        run_id: r.run_id,
        session_id: r.session_id,
        seat_no: r.seat_no,
        student_nos: JSON.parse(String(r.student_nos_json)),
        unit_id: r.unit_id,
        params: JSON.parse(String(r.params_json)),
        started_at: r.started_at,
        duration_s: r.duration_s,
        outcome: r.outcome,
        error_code: r.error_code,
        auto_score: r.auto_score,
        photos_count: r.photos_count,
      })),
      snapshots: snaps.map((s) => ({
        snapshot_id: s.snapshot_id,
        session_id: s.session_id,
        seat_no: s.seat_no,
        unit_id: s.unit_id,
        reason: s.reason,
        created_at: s.created_at,
      })),
    };
  });

  // ============================================================================
  // IF-14 评价与学习档案（TE-16 / TE-17）
  // ============================================================================
  app.get('/api/v1/portfolios/:studentNo', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const { studentNo } = req.params as { studentNo: string };
    const pf = db.buildStudentPortfolio(studentNo);
    if (!pf) return reply.code(404).send({ ok: false, message: '学生不存在' });
    return { ok: true, portfolio: pf };
  });

  app.post('/api/v1/evaluations', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const body = (req.body ?? {}) as {
      student_no: string;
      class_id: string;
      unit_id: string;
      rubric_scores: Array<{ item: string; weight: number; grade: 'excellent' | 'good' | 'keep_going' }>;
      overall_grade?: 'excellent' | 'good' | 'keep_going';
      comment: string;
    };
    const cls = db.db.prepare('SELECT archived FROM classes WHERE class_id = ?').get(body.class_id) as { archived: number } | undefined;
    if (cls?.archived) return reply.code(400).send({ ok: false, message: '已归档班级只读' });

    const scoreMap = { excellent: 3, good: 2, keep_going: 1 };
    let weighted = 0;
    let wSum = 0;
    for (const r of body.rubric_scores ?? []) {
      weighted += (scoreMap[r.grade] ?? 2) * r.weight;
      wSum += r.weight;
    }
    const avg = wSum > 0 ? weighted / wSum : 2;
    const computedGrade = body.overall_grade ?? (avg >= 2.55 ? 'excellent' : avg >= 1.65 ? 'good' : 'keep_going');
    const now = new Date().toISOString();
    const evalId = `ev_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;

    db.db
      .prepare(
        `INSERT INTO evaluations (eval_id, student_no, class_id, unit_id, rubric_scores_json, overall_grade, comment, teacher_name, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(student_no, unit_id) DO UPDATE SET
           rubric_scores_json = excluded.rubric_scores_json,
           overall_grade = excluded.overall_grade,
           comment = excluded.comment,
           teacher_name = excluded.teacher_name,
           updated_at = excluded.updated_at`,
      )
      .run(
        evalId,
        body.student_no,
        body.class_id,
        body.unit_id,
        JSON.stringify(body.rubric_scores ?? []),
        computedGrade,
        (body.comment ?? '').trim(),
        req.authUser!.displayName,
        now,
      );
    return { ok: true, overall_grade: computedGrade };
  });

  // ============================================================================
  // IF-15 导出（Excel / CSV 成绩、可打印 PDF 学习档案）
  // ============================================================================
  app.get('/api/v1/exports/grades', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const q = req.query as { class_id?: string; format?: 'xlsx' | 'csv' };
    if (!q.class_id) return reply.code(400).send({ ok: false, message: '缺少 class_id' });
    const cls = db.db.prepare('SELECT name, is_batch FROM classes WHERE class_id = ?').get(q.class_id) as { name: string; is_batch: number } | undefined;
    if (!cls) return reply.code(404).send({ ok: false, message: '班级不存在' });

    const rows: GradeExportRow[] = [];
    if (cls.is_batch) {
      const sesIds = (db.db.prepare('SELECT session_id FROM sessions WHERE class_id = ?').all(q.class_id) as Array<{ session_id: string }>).map((s) => s.session_id);
      for (const sid of sesIds) {
        const rr = db.db.prepare("SELECT seat_no, unit_id, COUNT(*) as cnt, MIN(CASE WHEN outcome = 'completed' THEN duration_s END) as best_d, MAX(auto_score) as best_s FROM run_records WHERE session_id = ? GROUP BY seat_no, unit_id").all(sid) as Array<Record<string, unknown>>;
        for (const r of rr) {
          rows.push({
            student_no: `SEAT-${String(r.seat_no).padStart(2, '0')}`,
            name: `研学 ${String(r.seat_no).padStart(2, '0')} 号`,
            class_name: cls.name,
            unit_id: String(r.unit_id),
            unit_title: getUnitBundle(String(r.unit_id))?.task.title ?? String(r.unit_id),
            run_count: Number(r.cnt),
            help_count: 0,
            best_outcome: r.best_d !== null ? 'completed' : 'incomplete',
            best_duration_s: r.best_d !== null ? Number(r.best_d) : null,
            auto_score_ref: r.best_s !== null ? Number(r.best_s) : null,
            teacher_grade: null,
            teacher_comment: '研学批次临时记录',
          });
        }
      }
    } else {
      const students = db.db.prepare('SELECT student_no FROM students WHERE class_id = ? ORDER BY student_no ASC').all(q.class_id) as Array<{ student_no: string }>;
      for (const st of students) {
        const pf = db.buildStudentPortfolio(st.student_no);
        if (!pf) continue;
        if (pf.units.length === 0) {
          rows.push({
            student_no: pf.student_no,
            name: pf.name,
            class_name: pf.class_name,
            unit_id: '-',
            unit_title: '暂无运行记录',
            run_count: 0,
            help_count: pf.total_helps,
            best_outcome: null,
            best_duration_s: null,
            auto_score_ref: null,
            teacher_grade: null,
            teacher_comment: '',
          });
        } else {
          for (const u of pf.units) {
            rows.push({
              student_no: pf.student_no,
              name: pf.name,
              class_name: pf.class_name,
              unit_id: u.unit_id,
              unit_title: u.title,
              run_count: u.run_count,
              help_count: pf.total_helps,
              best_outcome: u.best_outcome,
              best_duration_s: u.best_duration_s,
              auto_score_ref: u.auto_score_ref,
              teacher_grade: u.teacher_grade,
              teacher_comment: u.comment,
            });
          }
        }
      }
    }

    db.logAudit(req.authUser!.username, 'teacher', 'export_grades', `导出成绩 ${q.format ?? 'xlsx'}（共 ${rows.length} 行，仅限校内使用）`);
    if (q.format === 'csv') {
      const buf = buildGradesCsv(rows);
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="grades_${q.class_id}.csv"`);
      return reply.send(buf);
    }
    const buf = await buildGradesXlsx(cls.name, rows);
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('Content-Disposition', `attachment; filename="grades_${q.class_id}.xlsx"`);
    return reply.send(buf);
  });

  app.get('/api/v1/exports/portfolio/:studentNo', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const { studentNo } = req.params as { studentNo: string };
    const pf = db.buildStudentPortfolio(studentNo);
    if (!pf) return reply.code(404).send({ ok: false, message: '学生不存在' });
    db.logAudit(req.authUser!.username, 'teacher', 'export_portfolio', '导出单生可打印学习档案（仅限校内使用）');
    const html = buildPortfolioPrintableHtml(pf);
    reply.header('Content-Type', 'text/html; charset=utf-8');
    return reply.send(html);
  });

  // ============================================================================
  // IF-23 授权状态与席位占用（管理员与教师均可查看）
  // ============================================================================
  app.get('/api/v1/license/status', { preHandler: requireRole(['teacher', 'admin']) }, async () => {
    const cfg = db.getConfig();
    const lic = db.getCurrentLicense();
    const evalLic = db.evaluateCurrentLicense();
    const activeSes = db.db.prepare("SELECT session_id FROM sessions WHERE status = 'active' LIMIT 1").get() as { session_id: string } | undefined;
    const onlineSeats = activeSes ? getOnlineSeatsMap(activeSes.session_id).size : 0;
    const teacherCount = (db.db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'teacher' AND active = 1").get() as { c: number }).c;
    const installedPacks = db.db.prepare('SELECT * FROM installed_packs').all() as Array<Record<string, unknown>>;
    const sampleFiles =
      !db.productionMode && fs.existsSync(db.sampleDir) ? fs.readdirSync(db.sampleDir).sort() : [];
    const metering = db.getMeterState();

    return {
      ok: true,
      runtime_mode: db.productionMode ? ('production' as const) : ('demo' as const),
      server_serial: cfg.server_serial,
      school_name: cfg.school_name,
      venue_name: cfg.venue_name,
      network_address: cfg.network_address,
      server_version: cfg.server_version,
      runtime_version: cfg.runtime_version,
      client_version: cfg.client_version,
      curriculum_version_label: cfg.curriculum_version_label,
      setup_completed: cfg.setup_completed,
      lab_seat_claim_mode: cfg.lab_seat_claim_mode,
      seat_capacity: db.getSeatCapacity(),
      license: lic?.payload ?? null,
      license_eval: evalLic,
      service_expired: evalLic.service_expired,
      online_seats: onlineSeats,
      active_teacher_accounts: teacherCount,
      metering,
      installed_packs: installedPacks.map((p) => JSON.parse(String(p.manifest_json))),
      last_backup_at: cfg.last_backup_at,
      last_backup_status: cfg.last_backup_status,
      remote_support: {
        enabled: Boolean(
          cfg.remote_support_enabled &&
            (!cfg.remote_support_expires_at || new Date(cfg.remote_support_expires_at).getTime() > Date.now()),
        ),
        expires_at: cfg.remote_support_expires_at,
        purpose: cfg.remote_support_purpose,
      },
      sample_packages: sampleFiles,
    };
  });

  // ============================================================================
  // PRD V2.0 3.2：研学与公办 430 课后双口径离线计次、防重放点卡导入、对账单与结业证书导出
  // ============================================================================
  app.get('/api/v1/metering/status', { preHandler: requireRole(['teacher', 'admin']) }, async () => {
    const integrity = db.checkAndTouchMonotonicClock();
    const state = db.getMeterState();
    const clubRows = db.db
      .prepare(
        `SELECT a.class_id, c.name as class_name, a.student_no,
                COUNT(*) as total_lessons,
                SUM(CASE WHEN a.credited = 0 THEN 1 ELSE 0 END) as uncredited_lessons,
                SUM(CASE WHEN a.credited = 1 THEN 1 ELSE 0 END) as credited_lessons
         FROM afterschool_attendance a
         LEFT JOIN classes c ON c.class_id = a.class_id
         GROUP BY a.class_id, a.student_no
         ORDER BY a.class_id ASC, a.student_no ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    return {
      ok: true,
      integrity_ok: integrity.ok,
      ...state,
      afterschool_summary: clubRows,
    };
  });

  app.post('/api/v1/admin/vouchers/import', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    let rawJson: unknown = req.body;
    if (req.isMultipart()) {
      const f = await req.file();
      if (!f) return reply.code(400).send({ ok: false, message: '请上传离线点卡充值包文件' });
      try {
        rawJson = JSON.parse((await f.toBuffer()).toString('utf8'));
      } catch {
        return apiError(reply, 400, 'E407', 'staff');
      }
    } else if (typeof rawJson === 'object' && rawJson !== null && 'sample_filename' in rawJson) {
      if (db.productionMode) {
        return reply.code(403).send({ ok: false, message: '正式商业版请上传元企科技签发的离线点卡充值包文件' });
      }
      const safe = path.basename(String((rawJson as { sample_filename: string }).sample_filename));
      const full = path.join(db.sampleDir, safe);
      if (!fs.existsSync(full)) return reply.code(404).send({ ok: false, message: '示例点卡文件不存在' });
      rawJson = JSON.parse(fs.readFileSync(full, 'utf8'));
    }

    const cfg = db.getConfig();
    const verified = verifySignedVoucherFile(rawJson, cfg.server_serial, db.publicKeyPem);
    if (!verified.ok) {
      db.logAudit(req.authUser!.username, 'admin', 'import_voucher_failed', `${verified.code}: ${verified.reason}`);
      return apiError(reply, 400, verified.code, 'staff', undefined, { detail: verified.reason });
    }
    const res = db.importVerifiedVoucher(verified.voucher, req.authUser!.username);
    if (!res.ok) {
      return apiError(reply, res.code === 'E408' ? 403 : 409, res.code, 'staff', undefined, { detail: res.reason });
    }
    return { ...res, points_added: res.points };
  });

  app.post('/api/v1/metering/430-checkin', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const body = (req.body ?? {}) as { class_id?: string; session_id?: string; student_nos?: string[] };
    if (!body.class_id || !Array.isArray(body.student_nos) || body.student_nos.length === 0) {
      return reply.code(400).send({ ok: false, message: '请选择 430 社团班与出勤学员' });
    }
    const sessionId = body.session_id || `club430_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    let totalDeducted = 0;
    const results: Array<{ student_no: string; uncredited_lessons: number; deducted_points: number }> = [];
    for (const st of body.student_nos) {
      const r = db.recordAfterSchoolLesson(body.class_id, sessionId, st.trim(), null);
      if (!r.ok) {
        return apiError(reply, 403, r.code, 'staff', undefined, { detail: r.reason });
      }
      totalDeducted += r.deducted_points;
      results.push({ student_no: st.trim(), uncredited_lessons: r.uncredited_lessons, deducted_points: r.deducted_points });
    }
    return { ok: true, session_id: sessionId, total_deducted: totalDeducted, balance: db.getMeterState().balance, results };
  });

  app.get('/api/v1/exports/metering-statement', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const q = req.query as { format?: 'csv' | 'html' };
    const cfg = db.getConfig();
    const state = db.getMeterState();
    const entries = state.ledger.map((e) => ({
      id: Number(e.id),
      created_at: String(e.created_at),
      entry_type: String(e.entry_type),
      billing_mode: e.billing_mode ? String(e.billing_mode) : null,
      delta_points: Number(e.delta_points),
      balance_after: Number(e.balance_after),
      class_id: e.class_id ? String(e.class_id) : null,
      seat_no: e.seat_no !== null && e.seat_no !== undefined ? Number(e.seat_no) : null,
      student_key: e.student_key ? String(e.student_key) : null,
      voucher_id: e.voucher_id ? String(e.voucher_id) : null,
      detail: String(e.detail),
    }));
    db.logAudit(req.authUser!.username, req.authUser!.role, 'export_metering_statement', `导出研学/430计次核销对账单（${q.format ?? 'html'}）`);
    if (q.format === 'csv') {
      const buf = buildMeterStatementCsv(entries);
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="metering_statement_${cfg.server_serial}.csv"`);
      return reply.send(buf);
    }
    const html = buildMeterStatementPrintableHtml({
      school_name: cfg.school_name,
      venue_name: cfg.venue_name,
      server_serial: cfg.server_serial,
      balance: state.balance,
      total_recharged: state.total_recharged,
      total_consumed: state.total_consumed,
      entries,
      generated_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    });
    reply.header('Content-Type', 'text/html; charset=utf-8');
    return reply.send(html);
  });

  app.get('/api/v1/exports/certificates', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const q = req.query as { class_id?: string };
    if (!q.class_id) return reply.code(400).send({ ok: false, message: '缺少 class_id' });
    const cls = db.db.prepare('SELECT name, is_batch FROM classes WHERE class_id = ?').get(q.class_id) as
      | { name: string; is_batch: number }
      | undefined;
    if (!cls) return reply.code(404).send({ ok: false, message: '班级或研学批次不存在' });
    const cfg = db.getConfig();

    const sesRows = db.db.prepare('SELECT session_id FROM sessions WHERE class_id = ?').all(q.class_id) as Array<{ session_id: string }>;
    const unitTitleSet = new Set<string>();
    const recipients: Array<{ display_name: string; student_no: string; completed_count: number; best_duration_s: number | null }> = [];

    if (cls.is_batch) {
      for (const s of sesRows) {
        const rr = db.db
          .prepare(
            `SELECT seat_no, unit_id, COUNT(*) as cnt,
                    SUM(CASE WHEN outcome = 'completed' THEN 1 ELSE 0 END) as done_cnt,
                    MIN(CASE WHEN outcome = 'completed' THEN duration_s END) as best_d
             FROM run_records WHERE session_id = ? GROUP BY seat_no`,
          )
          .all(s.session_id) as Array<Record<string, unknown>>;
        for (const r of rr) {
          const title = getUnitBundle(String(r.unit_id))?.task.title;
          if (title) unitTitleSet.add(title);
          recipients.push({
            display_name: `实践学员 ${String(r.seat_no).padStart(2, '0')} 号`,
            student_no: `SEAT-${String(r.seat_no).padStart(2, '0')}`,
            completed_count: Math.max(1, Number(r.done_cnt ?? 0)),
            best_duration_s: r.best_d !== null ? Number(r.best_d) : null,
          });
        }
      }
      if (recipients.length === 0) {
        recipients.push({ display_name: '实践体验学员 01 号', student_no: 'SEAT-01', completed_count: 1, best_duration_s: null });
      }
    } else {
      const students = db.db.prepare('SELECT student_no FROM students WHERE class_id = ? ORDER BY student_no ASC').all(q.class_id) as Array<{ student_no: string }>;
      for (const st of students) {
        const pf = db.buildStudentPortfolio(st.student_no);
        if (!pf) continue;
        for (const u of pf.units) unitTitleSet.add(u.title);
        const bestDurs = pf.units.map((u) => u.best_duration_s).filter((d): d is number => d !== null);
        recipients.push({
          display_name: pf.name,
          student_no: pf.student_no,
          completed_count: pf.completed_units,
          best_duration_s: bestDurs.length ? Math.min(...bestDurs) : null,
        });
      }
    }

    db.logAudit(req.authUser!.username, 'teacher', 'export_certificates', `批量导出实践结业证书（${cls.name}，共 ${recipients.length} 份）`);
    const html = buildCertificatesPrintableHtml({
      school_name: cfg.school_name,
      class_name: cls.name,
      unit_titles: Array.from(unitTitleSet),
      issued_date: new Date().toISOString().slice(0, 10),
      recipients,
    });
    reply.header('Content-Type', 'text/html; charset=utf-8');
    return reply.send(html);
  });

  // 下载内置示例签名文件（仅演示模式开放，正式商业版严格关闭）
  app.get('/api/v1/admin/samples/:filename', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    if (db.productionMode) {
      return reply.code(403).send({ ok: false, message: '正式商业版不提供内置测试体验包' });
    }
    const { filename } = req.params as { filename: string };
    const safe = path.basename(filename);
    const full = path.join(db.sampleDir, safe);
    if (!fs.existsSync(full)) return reply.code(404).send({ ok: false, message: '示例文件不存在' });
    reply.header('Content-Type', 'application/json; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${safe}"`);
    return reply.send(fs.readFileSync(full));
  });

  // ============================================================================
  // IF-16 授权文件、课程包与更新包离线导入（含 SV-15 升级前备份与自动回滚）
  // ============================================================================
  app.post('/api/v1/admin/license/import', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    let rawJson: unknown = req.body;
    if (req.isMultipart()) {
      const f = await req.file();
      if (!f) return reply.code(400).send({ ok: false, message: '缺少文件' });
      try {
        rawJson = JSON.parse((await f.toBuffer()).toString('utf8'));
      } catch {
        return apiError(reply, 400, 'E401', 'staff');
      }
    } else if (typeof rawJson === 'object' && rawJson !== null && 'sample_filename' in rawJson) {
      if (db.productionMode) {
        return reply.code(403).send({ ok: false, message: '正式商业版请上传元企科技签发的正式离线授权文件' });
      }
      const safe = path.basename(String((rawJson as { sample_filename: string }).sample_filename));
      const full = path.join(db.sampleDir, safe);
      if (!fs.existsSync(full)) return reply.code(404).send({ ok: false, message: '示例授权文件不存在' });
      rawJson = JSON.parse(fs.readFileSync(full, 'utf8'));
    }

    const cfg = db.getConfig();
    const expectedRegion = (process.env.YQ_REGION_CODE || 'CN').trim().toUpperCase();
    const res = verifySignedLicenseFile(rawJson, cfg.server_serial, db.publicKeyPem, expectedRegion);
    if (!res.ok) {
      db.logAudit(req.authUser!.username, 'admin', 'import_license_failed', `${res.code}: ${res.reason}`);
      return apiError(reply, 400, res.code, 'staff', undefined, { detail: res.reason });
    }

    db.db.prepare('UPDATE licenses SET is_current = 0').run();
    db.db
      .prepare('INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES (?, ?, ?, 1)')
      .run(res.license.payload.license_id, JSON.stringify(res.license), new Date().toISOString());
    db.db
      .prepare('UPDATE server_config SET school_name = ?, venue_name = ? WHERE id = 1')
      .run(res.license.payload.school_name, res.license.payload.venue_name);

    db.logAudit(
      req.authUser!.username,
      'admin',
      'import_license',
      `成功导入授权 ${res.license.payload.license_id}（${res.license.payload.student_seats} 席位，${res.license.payload.packs.length} 个课程包）`,
    );
    return { ok: true, license: res.license.payload };
  });

  app.post('/api/v1/admin/packs/import', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    let rawJson: unknown = req.body;
    if (req.isMultipart()) {
      const f = await req.file();
      if (!f) return reply.code(400).send({ ok: false, message: '缺少文件' });
      try {
        rawJson = JSON.parse((await f.toBuffer()).toString('utf8'));
      } catch {
        return apiError(reply, 400, 'E401', 'staff');
      }
    } else if (typeof rawJson === 'object' && rawJson !== null && 'sample_filename' in rawJson) {
      if (db.productionMode) {
        return reply.code(403).send({ ok: false, message: '正式商业版请上传正版离线课程包或更新包文件' });
      }
      const safe = path.basename(String((rawJson as { sample_filename: string }).sample_filename));
      const full = path.join(db.sampleDir, safe);
      if (!fs.existsSync(full)) return reply.code(404).send({ ok: false, message: '示例授权文件不存在' });
      rawJson = JSON.parse(fs.readFileSync(full, 'utf8'));
    }

    const cfg = db.getConfig();
    const fmt = (rawJson as Record<string, unknown>)?.format;

    if (fmt === 'yq-update-pack-v1') {
      const lic = db.getCurrentLicense()?.payload ?? null;
      const check = verifySignedUpdatePackFile(rawJson, cfg.server_version, lic, db.publicKeyPem);
      if (!check.ok) {
        db.logAudit(req.authUser!.username, 'admin', 'import_update_failed', `${check.code}: ${check.reason}`);
        return apiError(reply, 400, check.code, 'staff', undefined, { detail: check.reason });
      }
      // SV-15：先自动加密备份再升级，失败自动回滚并提示 E404
      const preBak = db.createEncryptedBackup('pre_upgrade');
      const prevVer = cfg.server_version;
      const prevClientVer = cfg.client_version;
      const prevCur = cfg.curriculum_version_label;
      try {
        if (check.update.payload.simulate_failure) {
          throw new Error('模拟升级校验异常：触发自动回滚');
        }
        db.db
          .prepare('UPDATE server_config SET server_version = ?, client_version = ?, curriculum_version_label = ? WHERE id = 1')
          .run(
            check.update.payload.version,
            check.update.payload.client_version,
            check.update.payload.curriculum_version_label,
          );
        const activeSessionRunning = Boolean(db.db.prepare("SELECT 1 FROM sessions WHERE status = 'active' LIMIT 1").get());
        db.logAudit(req.authUser!.username, 'admin', 'import_update', `成功升级至 ${check.update.payload.version}（已先备份 ${preBak.filename}）`);
        return {
          ok: true,
          kind: 'update',
          update: check.update.payload,
          backup_filename: preBak.filename,
          deferred_until_class_end: activeSessionRunning,
        };
      } catch {
        db.db
          .prepare('UPDATE server_config SET server_version = ?, client_version = ?, curriculum_version_label = ? WHERE id = 1')
          .run(prevVer, prevClientVer, prevCur);
        db.logAudit(req.authUser!.username, 'admin', 'upgrade_rollback', `升级失败已自动回滚至 ${prevVer}（E404）`);
        return apiError(reply, 500, 'E404', 'staff', undefined, {
          rolled_back_to: prevVer,
          backup_filename: preBak.filename,
        });
      }
    }

    // 默认按课程包校验导入
    const check = verifySignedCoursePackFile(rawJson, cfg.runtime_version, db.publicKeyPem);
    if (!check.ok) {
      db.logAudit(req.authUser!.username, 'admin', 'import_pack_failed', `${check.code}: ${check.reason}`);
      return apiError(reply, 400, check.code, 'staff', undefined, { detail: check.reason });
    }
    const m = check.pack.manifest;
    db.db
      .prepare(
        `INSERT INTO installed_packs (pack_id, version, manifest_json, imported_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(pack_id) DO UPDATE SET version = excluded.version, manifest_json = excluded.manifest_json, imported_at = excluded.imported_at`,
      )
      .run(m.pack_id, m.version, JSON.stringify(m), new Date().toISOString());
    const isAuthorized = db.getAuthorizedPackIds().has(m.pack_id);
    db.logAudit(req.authUser!.username, 'admin', 'import_pack', `导入课程包 ${m.name} (${m.version})，授权状态：${isAuthorized ? '已开通' : '待导入授权'}`);
    return {
      ok: true,
      kind: 'course_pack',
      manifest: m,
      authorized: isAuthorized,
      note: isAuthorized ? '课程包已开通，教师端立即可选用。' : '课程包文件已导入，但当前学校授权尚未开通此包，导入对应授权后即可解锁使用。',
    };
  });

  // ============================================================================
  // IF-22 教师账号管理（受授权教师账号数控制 E108）
  // ============================================================================
  app.get('/api/v1/admin/teachers', { preHandler: requireRole(['admin']) }, async () => {
    const rows = db.db
      .prepare("SELECT uid, username, display_name, active, failed_attempts, locked_until, created_at, updated_at FROM users WHERE role = 'teacher' ORDER BY created_at ASC")
      .all();
    const lic = db.getCurrentLicense();
    return { ok: true, teachers: rows, max_accounts: lic?.payload.teacher_accounts ?? 1 };
  });

  app.post('/api/v1/admin/teachers', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const lic = db.getCurrentLicense();
    const maxAcc = lic?.payload.teacher_accounts ?? 1;
    const activeCount = (db.db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'teacher' AND active = 1").get() as { c: number }).c;
    if (activeCount >= maxAcc) {
      return apiError(reply, 403, 'E108', 'staff');
    }
    const body = (req.body ?? {}) as { username?: string; display_name?: string; password?: string };
    if (!body.username?.trim() || !body.display_name?.trim() || !body.password || body.password.length < 6) {
      return reply.code(400).send({ ok: false, message: '请填写账号、姓名与至少 6 位密码' });
    }
    const dup = db.db.prepare('SELECT uid FROM users WHERE username = ?').get(body.username.trim());
    if (dup) return reply.code(409).send({ ok: false, message: '该登录账号已存在' });
    const now = new Date().toISOString();
    const uid = `usr_t_${Date.now()}`;
    db.db
      .prepare("INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at) VALUES (?, ?, ?, 'teacher', ?, 1, ?, ?)")
      .run(uid, body.username.trim(), body.display_name.trim(), hashPassword(body.password), now, now);
    db.logAudit(req.authUser!.username, 'admin', 'create_teacher', `创建教师账号：${body.username.trim()}`);
    return { ok: true, uid };
  });

  app.patch('/api/v1/admin/teachers/:uid', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const { uid } = req.params as { uid: string };
    const body = (req.body ?? {}) as { active?: boolean; reset_password?: string };
    const now = new Date().toISOString();
    if (body.active === true) {
      const lic = db.getCurrentLicense();
      const maxAcc = lic?.payload.teacher_accounts ?? 1;
      const activeCount = (db.db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'teacher' AND active = 1 AND uid != ?").get(uid) as { c: number }).c;
      if (activeCount >= maxAcc) return apiError(reply, 403, 'E108', 'staff');
    }
    const targetTeacher = db.db.prepare("SELECT uid FROM users WHERE uid = ? AND role = 'teacher'").get(uid);
    if (!targetTeacher) return reply.code(404).send({ ok: false, message: '教师账号不存在' });
    if (typeof body.active === 'boolean') {
      db.db.prepare("UPDATE users SET active = ?, updated_at = ? WHERE uid = ? AND role = 'teacher'").run(body.active ? 1 : 0, now, uid);
    }
    if (body.reset_password) {
      if (body.reset_password.length < 6) return reply.code(400).send({ ok: false, message: '密码至少 6 位' });
      db.db
        .prepare("UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE uid = ? AND role = 'teacher'")
        .run(hashPassword(body.reset_password), now, uid);
    }
    db.logAudit(req.authUser!.username, 'admin', 'update_teacher', `更新教师账号 ${uid}`);
    return { ok: true };
  });

  // ============================================================================
  // IF-21 纯浏览器机位与固定 IP 映射登记 + 机房认座模式开关（PRD V2.0 2.1）
  // ============================================================================
  app.get('/api/v1/admin/seats', { preHandler: requireRole(['admin', 'teacher']) }, async () => {
    const cfg = db.getConfig();
    const rows = db.db.prepare('SELECT * FROM seat_registry ORDER BY seat_no ASC').all() as Array<Record<string, unknown>>;
    const onlineAgents = Array.from(getOnlineAgentSeats()).sort((a, b) => a - b);
    return {
      ok: true,
      server_client_version: cfg.client_version,
      seat_capacity: db.getSeatCapacity(),
      lab_seat_claim_mode: cfg.lab_seat_claim_mode,
      online_agents_count: onlineAgents.length,
      online_agent_seats: onlineAgents,
      seats: rows.map((r) => ({
        ...r,
        ip_address: r.ip_address ?? null,
        device_token: r.device_token ? '已绑定浏览器' : null,
        binding_source: r.binding_source ?? (r.ip_address ? 'ip' : r.mac_address ? 'mac' : 'browser'),
        cache_synced: Boolean(r.cache_synced),
        agent_online: onlineAgents.includes(Number(r.seat_no)),
        version_mismatch: false,
      })),
    };
  });

  /**
   * 方案 2：一键下载 Windows 原生 Kiosk / 组策略 / 还原卡母盘策略包（ZIP，动态注入校内服务器地址）
   */
  app.get('/api/v1/admin/lab-policy-kit', { preHandler: requireRole(['admin', 'teacher']) }, async (req, reply) => {
    const cfg = db.getConfig();
    const q = req.query as { server_url?: string };
    const lanIps = getLanIpAddresses();
    const defaultUrl =
      (q.server_url || '').trim() ||
      (cfg.network_address && !cfg.network_address.includes('127.0.0.1') ? cfg.network_address : '') ||
      (lanIps[0] ? `http://${lanIps[0]}:8780` : cfg.network_address || 'http://127.0.0.1:8780');

    const candidateDirs = [
      path.resolve(process.cwd(), 'deploy/windows'),
      path.resolve(process.cwd(), '../../deploy/windows'),
    ];
    const policyDir = candidateDirs.find((d) => fs.existsSync(d));
    const kitFiles: Record<string, string> = {};
    const expectedFiles = [
      'apply-lab-policy.ps1',
      'revert-lab-policy.ps1',
      'verify-lab-policy.ps1',
      'kiosk-shell-launcher.xml',
      'README.md',
    ];
    if (policyDir) {
      for (const fname of expectedFiles) {
        const full = path.join(policyDir, fname);
        if (fs.existsSync(full)) {
          kitFiles[fname] = fs.readFileSync(full, 'utf8');
        }
      }
    }
    if (Object.keys(kitFiles).length === 0) {
      kitFiles['README.md'] =
        `# YQ Arena OS Windows 机房系统级策略包\n\n校内服务器地址：${defaultUrl}\n\n请将仓库 deploy/windows/ 目录下的策略脚本随客户端安装包一同下发至学生机房母盘。\n`;
    }

    const zipBuf = await buildLabPolicyKitZip({
      serverUrl: defaultUrl,
      schoolName: cfg.school_name,
      venueName: cfg.venue_name,
      files: kitFiles,
    });
    db.logAudit(req.authUser!.username, req.authUser!.role, 'download_lab_policy_kit', `下载 Windows 机房系统级策略部署包（服务器地址 ${defaultUrl}）`);
    return reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', 'attachment; filename="YQ-Arena-OS-Windows-Lab-Policy-Kit.zip"')
      .send(zipBuf);
  });

  app.post('/api/v1/admin/lab-claim-mode', { preHandler: requireRole(['admin', 'teacher']) }, async (req) => {
    const body = (req.body ?? {}) as { enabled?: boolean };
    const enabled = Boolean(body.enabled);
    db.db.prepare('UPDATE server_config SET lab_seat_claim_mode = ? WHERE id = 1').run(enabled ? 1 : 0);
    db.logAudit(req.authUser!.username, req.authUser!.role, 'toggle_lab_claim_mode', `${enabled ? '开启' : '关闭'}机房浏览器认座模式`);
    return { ok: true, lab_seat_claim_mode: enabled };
  });

  app.post('/api/v1/admin/seats/batch-ip', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const body = (req.body ?? {}) as { ip_prefix?: string; start_host?: number; count?: number };
    const prefix = (body.ip_prefix ?? '192.168.10.').trim();
    const startHost = Number(body.start_host ?? 101);
    const count = Number(body.count ?? db.getSeatCapacity());
    if (!/^(\d{1,3}\.){3}$/.test(prefix)) {
      return reply.code(400).send({ ok: false, message: '网段前缀格式应如 192.168.10.' });
    }
    if (!Number.isInteger(startHost) || startHost < 1 || startHost > 250 || !Number.isInteger(count) || count < 1 || count > MAX_STUDENT_SEATS || startHost + count - 1 > 254) {
      return reply.code(400).send({ ok: false, message: `起始主机号与座位数量超出 IPv4 网段范围（最多 ${MAX_STUDENT_SEATS} 席）` });
    }
    const now = new Date().toISOString();
    const clientVer = db.getConfig().client_version;
    const upsert = db.db.prepare(
      `INSERT INTO seat_registry (seat_no, ip_address, binding_source, label, last_seen_at, client_version, cache_synced)
       VALUES (?, ?, 'ip', ?, ?, ?, 1)
       ON CONFLICT(seat_no) DO UPDATE SET
         ip_address = excluded.ip_address,
         binding_source = 'ip',
         last_seen_at = excluded.last_seen_at`,
    );
    db.db.exec('BEGIN');
    try {
      for (let i = 1; i <= count; i++) {
        upsert.run(i, `${prefix}${startHost + i - 1}`, `${String(i).padStart(2, '0')} 号机位`, now, clientVer);
      }
      db.db.exec('COMMIT');
    } catch (err) {
      db.db.exec('ROLLBACK');
      throw err;
    }
    db.logAudit(req.authUser!.username, 'admin', 'batch_ip_seats', `一键按固定 IP 段生成 1–${count} 号机位（${prefix}${startHost}~${startHost + count - 1}）`);
    return { ok: true, count, range: `${prefix}${startHost} ~ ${prefix}${startHost + count - 1}` };
  });

  app.put('/api/v1/admin/seats', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const body = (req.body ?? {}) as {
      seat_no?: number;
      ip_address?: string | null;
      mac_address?: string | null;
      label?: string;
      clear_browser_token?: boolean;
      batch?: Array<{ seat_no: number; ip_address?: string | null; mac_address?: string | null; label?: string }>;
    };
    const now = new Date().toISOString();
    const upsert = db.db.prepare(
      `INSERT INTO seat_registry (seat_no, mac_address, ip_address, binding_source, label, last_seen_at, client_version, cache_synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(seat_no) DO UPDATE SET
         mac_address = COALESCE(excluded.mac_address, seat_registry.mac_address),
         ip_address = excluded.ip_address,
         binding_source = excluded.binding_source,
         label = COALESCE(?, seat_registry.label)`,
    );
    const items =
      body.batch ??
      (body.seat_no !== undefined
        ? [{ seat_no: body.seat_no, ip_address: body.ip_address ?? null, mac_address: body.mac_address ?? null, label: body.label }]
        : []);
    if (items.length === 0) {
      return reply.code(400).send({ ok: false, message: '请提供有效的机位登记信息' });
    }
    for (const it of items) {
      const sno = Number(it.seat_no);
      if (!Number.isInteger(sno) || sno < 1 || sno > MAX_STUDENT_SEATS) {
        return reply.code(400).send({ ok: false, message: `无效座位号：${String(it.seat_no)}（应为 1–${MAX_STUDENT_SEATS} 整数）` });
      }
    }
    const clientVer = db.getConfig().client_version;
    db.db.exec('BEGIN');
    try {
      for (const it of items) {
        const sno = Number(it.seat_no);
        const mac = it.mac_address !== undefined ? String(it.mac_address ?? '').trim().toUpperCase() : null;
        const ip = it.ip_address !== undefined ? String(it.ip_address ?? '').trim() : null;
        const source = ip ? 'ip' : mac ? 'mac' : 'browser';
        const explicitLabel = it.label !== undefined ? String(it.label).trim() : null;
        upsert.run(sno, mac || null, ip || null, source, explicitLabel ?? `${String(sno).padStart(2, '0')} 号机位`, now, clientVer, explicitLabel);
        if (body.clear_browser_token) {
          db.db.prepare('UPDATE seat_registry SET device_token = NULL WHERE seat_no = ?').run(sno);
        }
      }
      db.db.exec('COMMIT');
    } catch {
      db.db.exec('ROLLBACK');
      return reply.code(409).send({ ok: false, message: '网卡地址或 IP 已被其他机位登记' });
    }
    db.logAudit(req.authUser!.username, 'admin', 'update_seat_registry', `更新 ${items.length} 条机位 IP/MAC 登记`);
    return { ok: true };
  });

  app.get('/api/v1/admin/seats/export', { preHandler: requireRole(['admin']) }, async (_req, reply) => {
    const rows = db.db.prepare('SELECT seat_no, ip_address, mac_address, binding_source, label, client_version FROM seat_registry ORDER BY seat_no ASC').all() as Array<Record<string, unknown>>;
    const csv =
      '\uFEFF' +
      [
        '座位号,固定内网IP,认座方式,网卡MAC地址(可选),备注,版本',
        ...rows.map((r) => [r.seat_no, r.ip_address ?? '', r.binding_source ?? 'ip', r.mac_address ?? '', r.label ?? '', r.client_version ?? ''].map(escapeCsvCell).join(',')),
      ].join('\r\n');
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="seat_registry.csv"');
    return reply.send(Buffer.from(csv, 'utf8'));
  });

  // ============================================================================
  // IF-17 备份、密钥导出与恢复（AES-256-GCM，30 天滚动保留 SV-10）
  // ============================================================================
  app.get('/api/v1/admin/backups', { preHandler: requireRole(['admin']) }, async () => {
    const rows = db.db.prepare('SELECT * FROM backups ORDER BY created_at DESC').all();
    return { ok: true, backups: rows, retention_days: 30 };
  });

  app.post('/api/v1/admin/backups', { preHandler: requireRole(['admin']) }, async (req) => {
    const b = db.createEncryptedBackup('manual');
    db.logAudit(req.authUser!.username, 'admin', 'create_backup', `手动创建加密备份 ${b.filename}`);
    return { ok: true, backup: b };
  });

  app.get('/api/v1/admin/backups/:filename/download', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const { filename } = req.params as { filename: string };
    const safe = path.basename(filename);
    if (!safe.endsWith('.yqbak') || safe.startsWith('.')) {
      return reply.code(400).send({ ok: false, message: '仅允许下载 .yqbak 加密备份文件' });
    }
    const full = path.join(db.backupDir, safe);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      return reply.code(404).send({ ok: false, message: '备份文件不存在' });
    }
    db.logAudit(req.authUser!.username, 'admin', 'export_backup', `导出加密备份至 U 盘：${safe}`);
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Disposition', `attachment; filename="${safe}"`);
    return reply.send(fs.readFileSync(full));
  });

  app.get('/api/v1/admin/master-key/export', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const cfg = db.getConfig();
    db.logAudit(req.authUser!.username, 'admin', 'export_master_key', '管理员导出数据库加密主密钥备份');
    const payload = JSON.stringify(
      {
        format: 'yq-master-key-v1',
        server_serial: cfg.server_serial,
        exported_at: new Date().toISOString(),
        master_key_hex: cfg.master_key_hex,
        warning: '请妥善保存在离线 U 盘或保险柜中，换机恢复加密备份时必须使用此密钥。',
      },
      null,
      2,
    );
    reply.header('Content-Type', 'application/json; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="yq_master_key_${cfg.server_serial}.json"`);
    return reply.send(Buffer.from(payload, 'utf8'));
  });

  app.post('/api/v1/admin/backups/restore', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    try {
      let blob: Buffer | null = null;
      let keyHex: string | undefined;
      if (req.isMultipart()) {
        const parts = req.parts();
        for await (const part of parts) {
          if (part.type === 'file') blob = await part.toBuffer();
          else if (part.fieldname === 'master_key_hex') keyHex = String(part.value || '').trim() || undefined;
        }
      } else {
        const b = (req.body ?? {}) as { filename?: string; base64?: string; master_key_hex?: string };
        keyHex = b.master_key_hex;
        if (b.filename) {
          blob = fs.readFileSync(path.join(db.backupDir, path.basename(b.filename)));
        } else if (b.base64) {
          blob = Buffer.from(b.base64, 'base64');
        }
      }
      if (!blob) return reply.code(400).send({ ok: false, message: '请提供 .yqbak 加密备份文件' });
      db.restoreFromEncryptedBackup(blob, keyHex);
      activeSeatClaims.clear();
      runningSeatsBySession.clear();
      db.logAudit(req.authUser!.username, 'admin', 'restore_backup', '从加密备份成功恢复数据库');
      return { ok: true, message: '数据库已成功恢复' };
    } catch (err) {
      return reply.code(400).send({ ok: false, message: `恢复失败：${err instanceof Error ? err.message : '密钥或文件无效'}` });
    }
  });

  // ============================================================================
  // IF-18 诊断包（严格脱敏，不含学生姓名、学号与作品 SV-12）
  // ============================================================================
  app.get('/api/v1/admin/diagnostics', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const cfg = db.getConfig();
    const lic = db.getCurrentLicense()?.payload ?? null;
    const logs = db.db.prepare('SELECT id, actor, role, action, detail, created_at FROM audit_logs ORDER BY id DESC LIMIT 500').all() as Array<Record<string, unknown>>;
    const seats = db.db.prepare('SELECT seat_no, mac_address, client_version FROM seat_registry ORDER BY seat_no ASC').all() as Array<{
      seat_no: number;
      mac_address: string | null;
      client_version: string | null;
    }>;
    const forbidden = db.getAllStudentSensitiveStrings();
    const zipBuf = await buildDiagnosticZip({
      serverInfo: {
        server_serial: cfg.server_serial,
        server_version: cfg.server_version,
        runtime_version: cfg.runtime_version,
        client_version: cfg.client_version,
        curriculum_version_label: cfg.curriculum_version_label,
        venue_name: cfg.venue_name,
        node_version: process.version,
        platform: process.platform,
        uptime_s: Math.round(process.uptime()),
        memory_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      },
      licenseSummary: lic
        ? {
            license_id: lic.license_id,
            tier: lic.tier,
            student_seats: lic.student_seats,
            teacher_accounts: lic.teacher_accounts,
            packs: lic.packs.map((p) => p.pack_id),
            service_end_date: lic.service_end_date,
          }
        : null,
      metricsSummary: db.computeAnonymizedMetrics(),
      auditLogs: logs,
      seatStatuses: seats,
      forbiddenStrings: forbidden,
    });
    db.logAudit(req.authUser!.username, 'admin', 'export_diagnostics', '导出脱敏诊断包 (.zip)');
    reply.header('Content-Type', 'application/zip');
    reply.header('Content-Disposition', `attachment; filename="yq_diagnostics_${cfg.server_serial}.zip"`);
    return reply.send(zipBuf);
  });

  // ============================================================================
  // IF-24 远程支持开关（临时开启，留记录 SV-13）
  // ============================================================================
  app.post('/api/v1/admin/remote-support', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const body = (req.body ?? {}) as { enabled: boolean; duration_hours?: number; purpose?: string };
    const now = new Date().toISOString();
    if (body.enabled) {
      const lic = db.getCurrentLicense()?.payload ?? null;
      const today = now.slice(0, 10);
      if (lic && lic.service_end_date < today) {
        return apiError(reply, 403, 'E403', 'staff');
      }
    }
    const rawHours = Number(body.duration_hours ?? 2);
    const hours = Number.isFinite(rawHours) ? Math.max(1, Math.min(24, rawHours)) : 2;
    const expiresAt = body.enabled ? new Date(Date.now() + hours * 3600 * 1000).toISOString() : null;
    const purpose = body.enabled ? (body.purpose?.trim() || '经学校书面/口头同意的故障排查') : null;
    db.db
      .prepare('UPDATE server_config SET remote_support_enabled = ?, remote_support_expires_at = ?, remote_support_purpose = ? WHERE id = 1')
      .run(body.enabled ? 1 : 0, expiresAt, purpose);
    db.db
      .prepare('INSERT INTO remote_support_logs (action, actor, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(body.enabled ? 'enable' : 'disable', req.authUser!.username, purpose, expiresAt, now);
    db.logAudit(req.authUser!.username, 'admin', 'remote_support', body.enabled ? `临时开启远程支持 ${hours} 小时（${purpose}）` : '关闭远程支持通道');
    return { ok: true, enabled: body.enabled, expires_at: expiresAt, purpose };
  });

  app.get('/api/v1/admin/logs', { preHandler: requireRole(['admin']) }, async () => {
    const auditLogs = db.db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200').all();
    const remoteLogs = db.db.prepare('SELECT * FROM remote_support_logs ORDER BY id DESC LIMIT 50').all();
    return { ok: true, retention_months: 6, audit_logs: auditLogs, remote_support_logs: remoteLogs };
  });

  // ============================================================================
  // IF-29 脱敏指标统计与导出（SV-17）
  // ============================================================================
  app.get('/api/v1/admin/metrics', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const download = (req.query as { download?: string }).download === '1';
    const data = db.computeAnonymizedMetrics();
    if (download) {
      db.logAudit(req.authUser!.username, 'admin', 'export_metrics', '导出脱敏运行与教学指标 JSON');
      reply.header('Content-Type', 'application/json; charset=utf-8');
      reply.header('Content-Disposition', 'attachment; filename="yq_metrics_anonymized.json"');
      return reply.send(Buffer.from(JSON.stringify(data, null, 2), 'utf8'));
    }
    return { ok: true, metrics: data };
  });

  // ============================================================================
  // IF-30 按学生彻底删除数据（SV-18：转出或毕业删除）
  // ============================================================================
  app.delete('/api/v1/admin/students/:studentNo', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const { studentNo } = req.params as { studentNo: string };
    const result = db.deleteStudentCompletely(studentNo.trim());
    if (!result.deleted) {
      return reply.code(404).send({ ok: false, message: '未找到该学号对应的学生记录' });
    }
    return {
      ok: true,
      ...result,
      backup_note: '数据库中已无该学号及关联作品、记录与档案；本机加密备份中的副本将随 30 天保留期滚动删除。',
    };
  });

  // 管理员可检索学号与班级以执行删除，但不展示任何学生作品内容（SV-11）
  app.get('/api/v1/admin/students/search', { preHandler: requireRole(['admin']) }, async (req) => {
    const kw = ((req.query as { q?: string }).q ?? '').trim();
    const rows = db.db
      .prepare('SELECT s.student_no, s.name_enc, s.class_id, c.name as class_name, c.semester FROM students s JOIN classes c ON s.class_id = c.class_id ORDER BY s.student_no ASC')
      .all() as Array<Record<string, unknown>>;
    const list = rows
      .map((r) => ({
        student_no: String(r.student_no),
        name: db.decryptStudentName(String(r.name_enc)),
        class_id: String(r.class_id),
        class_name: String(r.class_name),
        semester: String(r.semester),
      }))
      .filter((x) => !kw || x.student_no.includes(kw) || x.name.includes(kw) || x.class_name.includes(kw));
    return { ok: true, students: list };
  });

  // 遥测上报（崩溃/加载/帧率）
  app.post('/api/v1/telemetry', async (req) => {
    const body = (req.body ?? {}) as { seat_no?: number; event_type?: string; value_num?: number; detail?: string };
    if (body.event_type) {
      db.db
        .prepare('INSERT INTO telemetry_events (seat_no, event_type, value_num, detail, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(body.seat_no ?? null, body.event_type, body.value_num ?? null, body.detail ?? null, new Date().toISOString());
    }
    return { ok: true };
  });

  // ============================================================================
  // IF-31 训练任务队列（二期预留接口：一期仅定义契约与 Schema，不实现）
  // ============================================================================
  app.post('/api/v1/training/jobs', async (req, reply) => {
    const parsed = TrainingJobRequestSchema.safeParse(req.body);
    return reply.code(501).send({
      ok: false,
      code: 'PHASE2_RESERVED',
      interface: 'IF-31',
      message: '训练任务队列为二期（职教实训室/高校实验室训练服务器）预留接口，一期暂未实现。',
      schema_valid: parsed.success,
    });
  });

  // 静态托管客户端构建产物（单进程私有化交付；index.html 禁用缓存实现自动静默热更新，带哈希静态资源长缓存）
  if (opts.staticClientDir && fs.existsSync(opts.staticClientDir)) {
    await app.register(staticPlugin, {
      root: opts.staticClientDir,
      prefix: '/',
      preCompressed: true,
      cacheControl: false,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/ws')) {
        return reply.code(404).send({ ok: false, message: '接口不存在' });
      }
      reply.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => {
    for (const c of Array.from(wsClients)) {
      try {
        c.socket.close?.(1001, 'Server shutting down');
      } catch {
        // ignore
      }
    }
    wsClients.clear();
  });

  return { app, db };
}
