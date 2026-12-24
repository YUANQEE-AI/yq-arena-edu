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
import { apiError, getRequestClientIp, normalizeClientIp, timingSafeStringEqual, type ServerContext, type WsClient } from '../context.js';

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
    const staff = ctx.tryAuthenticateStaff(req, ['teacher', 'admin']);
    return buildDiscoveryPayload({ includeClassCode: Boolean(staff) });
  });

  app.get('/api/v1/client/version', async (req) => {
    const cfg = db.getConfig();
    const q = req.query as { version?: string };
    const clientVer = q.version ?? APP_VERSION;
    // P2-3：严格只读，禁止未鉴权 GET 修改 seat_registry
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
  // IF-02 纯浏览器无 MAC 三层渐进认座（PRD V2.0 2.1 / P0-4 安全加固）
  // ① 固定内网 IP 映射 -> ② 机房认座模式服务端高熵 device_token -> ③ 兼容可选 MAC（仅预览，不可免课堂码入座）
  // 严禁未鉴权按 seat_no 枚举座位信息，严禁回显 mac_address / ip_address
  // ============================================================================
  app.post('/api/v1/seats/identify', async (req) => {
    const body = (req.body ?? {}) as {
      mac_address?: string;
      ip_address?: string;
      device_token?: string;
      client_version?: string;
    };
    const cfg = db.getConfig();
    const clientIp = normalizeClientIp(
      (!db.productionMode && body.ip_address ? body.ip_address : undefined) || getRequestClientIp(req),
    );

    let seatRow: Record<string, unknown> | undefined;
    let matchedBy: 'ip' | 'browser' | 'mac' | null = null;

    // ① 首选固定内网 IP 映射座位号
    if (clientIp && clientIp !== '127.0.0.1') {
      seatRow = db.db
        .prepare('SELECT * FROM seat_registry WHERE ip_address = ?')
        .get(clientIp) as Record<string, unknown> | undefined;
      if (seatRow) matchedBy = 'ip';
    }
    // ② 次选服务端签发的浏览器持久化认座标识（恒定时间比较防时序侧信道）
    if (!seatRow && typeof body.device_token === 'string' && body.device_token.trim()) {
      const candidateTok = body.device_token.trim();
      const tokenRows = db.db
        .prepare('SELECT * FROM seat_registry WHERE device_token IS NOT NULL')
        .all() as Array<Record<string, unknown>>;
      for (const r of tokenRows) {
        if (typeof r.device_token === 'string' && timingSafeStringEqual(r.device_token, candidateTok)) {
          seatRow = r;
          matchedBy = 'browser';
          break;
        }
      }
    }
    // ③ 兼容桌面客户端或演示模拟 MAC 地址（不写入 DB、不回显 MAC/IP、不可用于免课堂码入座）
    if (!seatRow && typeof body.mac_address === 'string' && body.mac_address.trim()) {
      seatRow = db.db
        .prepare('SELECT * FROM seat_registry WHERE UPPER(mac_address) = UPPER(?)')
        .get(body.mac_address.trim()) as Record<string, unknown> | undefined;
      if (seatRow) matchedBy = 'mac';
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

    // P2-3：仅当通过可信对端 IP 或服务端签发 device_token 命中时，才更新 client_version 与 last_seen_at
    if (body.client_version && (matchedBy === 'ip' || matchedBy === 'browser')) {
      db.db
        .prepare('UPDATE seat_registry SET client_version = ?, last_seen_at = ? WHERE seat_no = ?')
        .run(String(body.client_version).slice(0, 32), new Date().toISOString(), Number(seatRow.seat_no));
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

  // PRD V2.0 2.1 / P2-3：机房认座模式 —— 始终由服务端生成高熵 device_token（拒绝客户端自定弱 token）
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
    const prevToken = typeof body.device_token === 'string' ? body.device_token.trim() : '';
    const token = `dev_${crypto.randomBytes(24).toString('hex')}`;
    const clientIp = getRequestClientIp(req);
    const now = new Date().toISOString();

    db.writeTransaction(() => {
      // 若该浏览器曾持有旧的服务端 token，先解绑原机位
      if (prevToken) {
        const existingRows = db.db
          .prepare('SELECT seat_no, device_token FROM seat_registry WHERE device_token IS NOT NULL')
          .all() as Array<{ seat_no: number; device_token: string }>;
        for (const r of existingRows) {
          if (timingSafeStringEqual(String(r.device_token), prevToken)) {
            db.db.prepare('UPDATE seat_registry SET device_token = NULL WHERE seat_no = ?').run(r.seat_no);
          }
        }
      }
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
    });
    db.logAudit(`seat-${seatNo}`, 'student', 'browser_seat_claim', `机房认座模式绑定 ${String(seatNo).padStart(2, '0')} 号机位`);
    return { ok: true, seat_no: seatNo, device_token: token, binding_source: 'browser' };
  });

}
