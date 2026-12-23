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
import { apiError, normalizeClientIp, type ServerContext, type WsClient } from '../context.js';

export function registerWsRoutes(app: FastifyInstance, ctx: ServerContext) {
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

  // ============================================================================
  // WebSocket 实时通道（IF-05 课堂事件推送 / IF-08 求助 / IF-09 看板推送）
  // ============================================================================
  app.get('/ws', { websocket: true }, (socket, req) => {
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const role: WsClient['role'] =
      q.role === 'teacher' || q.role === 'admin' || q.role === 'showcase' || q.role === 'agent' ? q.role : 'student';
    // 教师/管理员/大屏展演 WebSocket 必须携带有效且未吊销的签名 Token（SV-11 / NF-07）
    if (role === 'teacher' || role === 'admin' || role === 'showcase') {
      const authHeader = req.headers.authorization;
      const rawTok = q.token || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : '');
      const verified = rawTok ? verifyAuthToken(rawTok, db.getConfig().token_secret_hex) : null;
      const dbUser = verified
        ? (db.db
            .prepare('SELECT active, token_version FROM users WHERE uid = ? AND role = ?')
            .get(verified.uid, verified.role) as { active: number; token_version: number } | undefined)
        : undefined;
      const tokenVersionValid = Boolean(
        verified && dbUser?.active && typeof verified.tv === 'number' && verified.tv === Number(dbUser.token_version),
      );
      const roleAllowed =
        role === 'showcase'
          ? Boolean(tokenVersionValid && (verified!.role === 'teacher' || verified!.role === 'admin'))
          : Boolean(tokenVersionValid && verified!.role === role);
      if (!roleAllowed) {
        socket.close?.(1008, 'Unauthorized');
        return;
      }
    }
    const seatNo = q.seat_no ? Number(q.seat_no) : undefined;
    const sessionId = q.session_id || undefined;
    const clientVersion = q.client_version || null;
    const macAddress = q.mac ? q.mac.trim().toUpperCase() : null;
    let studentClaimToken = q.claim_token ? q.claim_token.trim() : '';

    // 学生端 WebSocket 连接若目标座位已有活跃认领凭据，则强制校验 claim_token
    if (role === 'student' && sessionId && seatNo) {
      if (!ctx.verifySeatClaimToken(sessionId, seatNo, studentClaimToken)) {
        socket.close?.(1008, 'Unauthorized');
        return;
      }
    }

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
          const nextSeatNo = typeof msg.seat_no === 'number' ? msg.seat_no : client.seatNo;
          const nextSessionId = typeof msg.session_id === 'string' ? msg.session_id : client.sessionId;
          const nextClaimToken = typeof msg.claim_token === 'string' ? msg.claim_token.trim() : studentClaimToken;
          if (client.role === 'student' && nextSessionId && nextSeatNo) {
            if (!ctx.verifySeatClaimToken(nextSessionId, nextSeatNo, nextClaimToken)) {
              socket.close?.(1008, 'Unauthorized');
              return;
            }
          }
          studentClaimToken = nextClaimToken;
          client.seatNo = nextSeatNo;
          client.sessionId = nextSessionId;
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
          if (client.role === 'student' && !ctx.verifySeatClaimToken(client.sessionId, client.seatNo, studentClaimToken)) {
            socket.close?.(1008, 'Unauthorized');
            return;
          }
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
          if (client.role === 'student' && !ctx.verifySeatClaimToken(client.sessionId, client.seatNo, studentClaimToken)) {
            socket.close?.(1008, 'Unauthorized');
            return;
          }
          let set = runningSeatsBySession.get(client.sessionId);
          if (!set) {
            set = new Set();
            runningSeatsBySession.set(client.sessionId, set);
          }
          if (msg.running) set.add(client.seatNo);
          else set.delete(client.seatNo);
          broadcastDashboard(client.sessionId);
        } else if (msg.type === 'focus_state' && client.sessionId && client.seatNo) {
          if (client.role === 'student' && !ctx.verifySeatClaimToken(client.sessionId, client.seatNo, studentClaimToken)) {
            socket.close?.(1008, 'Unauthorized');
            return;
          }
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

}
