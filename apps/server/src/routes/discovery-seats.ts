import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  APP_VERSION,
  formatErrorMessage,
  MAX_STUDENT_SEATS,
  maxOpenParamsForLevel,
  TrainingJobRequestSchema,
  type ClassroomPushEvent,
  type DifficultyLevel,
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
  SECONDARY_SIM_TRACKS,
  SEMESTER_PLAN_TEMPLATES,
  VIRTUAL_ROBOT_SPECS,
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
} from '../crypto.js';
import { DEMO_SCHOOL_OPTIONS } from '../db.js';
import { getLanIpAddresses } from '../discovery.js';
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
} from '../exports.js';
import { apiError, getRequestClientIp, normalizeClientIp, type ServerContext, type WsClient } from '../context.js';

export function registerDiscoverySeatRoutes(app: FastifyInstance, ctx: ServerContext) {
  const {
    db,
    wsClients,
    activeSeatClaims,
    runningSeatsBySession,
    focusStateBySession,
    guardStateBySession,
    classCodeFailures,
    getOnlineAgentSeats,
    getOnlineSeatsMap,
    safeWsSend,
    broadcastToStudents,
    broadcastToAgents,
    broadcastDashboard,
    broadcastToShowcaseAndTeachers,
    requireRole,
    getEffectiveSeatStudents,
    buildUnitContextForSession,
    buildDiscoveryPayload,
  } = ctx;

  app.get('/api/v1/discovery', async (req) => {
    const staff = ctx.tryAuthenticateStaff(req, ['teacher', 'admin']);
    return buildDiscoveryPayload({ includeClassCode: Boolean(staff) });
  });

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
      (!db.productionMode && body.ip_address ? body.ip_address : undefined) || getRequestClientIp(req),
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
    const clientIp = getRequestClientIp(req);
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

}
