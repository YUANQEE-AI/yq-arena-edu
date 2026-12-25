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

export function registerStudentRoutes(app: FastifyInstance, ctx: ServerContext) {
  const {
    db,
    cloudControl,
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
  // IF-04 学生进入课堂（机位自动进入 / 4位班级码进入）
  // ============================================================================
  app.post('/api/v1/student/join', async (req, reply) => {
    const body = (req.body ?? {}) as {
      seat_no?: number;
      class_code?: string;
      claim_token?: string;
      client_version?: string;
      client_id?: string;
      device_token?: string;
      mac_address?: string;
      force_reclaim?: boolean;
    };
    const cfg = db.getConfig();
    const lic = db.getCurrentLicense();
    if (!cfg.setup_completed || !lic) {
      return apiError(reply, 403, 'E109', 'student');
    }
    // P1-7：统一授权/风控校验优先级 E410 -> E408 -> E405
    const cloudPolicy = cloudControl.getState();
    if (cloudPolicy.locked) {
      return apiError(reply, 403, 'E410', 'student');
    }
    const evalLic = db.evaluateCurrentLicense();
    if (
      cfg.meter_security_locked ||
      evalLic.meter_enabled ||
      evalLic.license_type === 'subscription' ||
      evalLic.license_type === 'demo'
    ) {
      const integrity = db.checkAndTouchMonotonicClock();
      if (!integrity.ok) {
        return apiError(reply, 403, 'E408', 'student', undefined, { detail: integrity.reason });
      }
    }
    if (evalLic.expired) {
      return apiError(reply, 403, 'E405', 'student');
    }

    const nowMs = Date.now();
    ctx.pruneClassCodeFailures(nowMs);
    const clientIp = getRequestClientIp(req) || 'unknown';
    const failState = classCodeFailures.get(clientIp);
    const hasClassCode = typeof body.class_code === 'string' && body.class_code.trim() !== '';
    if (hasClassCode && failState && failState.lockedUntil > nowMs) {
      return apiError(reply, 429, 'E106', 'student', { n: body.seat_no ?? 0 }, {
        retry_after_s: Math.ceil((failState.lockedUntil - nowMs) / 1000),
      });
    }

    let sessionRow: Record<string, unknown> | undefined;
    if (hasClassCode) {
      sessionRow = db.db
        .prepare("SELECT * FROM sessions WHERE status = 'active' AND class_code = ? ORDER BY started_at DESC LIMIT 1")
        .get(body.class_code!.trim()) as Record<string, unknown> | undefined;
      if (!sessionRow) {
        const nextCount = (failState?.count ?? 0) + 1;
        if (nextCount >= 5) {
          classCodeFailures.set(clientIp, { count: 0, lockedUntil: nowMs + 60 * 1000, lastFailAt: nowMs });
          ctx.pruneClassCodeFailures(nowMs);
          db.logAudit(`seat-${body.seat_no ?? '?'}`, 'student', 'class_code_locked', `IP ${clientIp} 连续 5 次输错班级码，锁定 1 分钟`);
          return apiError(reply, 429, 'E106', 'student', { n: body.seat_no ?? 0 }, { retry_after_s: 60 });
        }
        classCodeFailures.set(clientIp, { count: nextCount, lockedUntil: 0, lastFailAt: nowMs });
        ctx.pruneClassCodeFailures(nowMs);
        return apiError(reply, 400, 'E103', 'student', undefined, { remaining_attempts: 5 - nextCount });
      }
      classCodeFailures.delete(clientIp);
    } else {
      sessionRow = db.db
        .prepare("SELECT * FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1")
        .get() as Record<string, unknown> | undefined;
    }

    if (!sessionRow) {
      return apiError(reply, 404, 'E101', 'student');
    }

    const seatNo = Number(body.seat_no);
    const seatCapacity = db.getSeatCapacity();
    if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > MAX_STUDENT_SEATS) {
      return apiError(reply, 400, 'E105', 'student', { n: body.seat_no ?? 0 });
    }

    const sessionId = String(sessionRow.session_id);
    // 确保从数据库水合本堂已持久化的座位认领记录
    getOnlineSeatsMap(sessionId);
    const claims = activeSeatClaims.get(sessionId);
    const existing = ctx.getActiveSeatClaim(sessionId, seatNo);
    const sameClient = Boolean(
      existing &&
        typeof body.claim_token === 'string' &&
        body.claim_token.trim().length > 0 &&
        timingSafeStringEqual(existing.claimToken, body.claim_token.trim()),
    );

    // SV-06 / PRD V2.0 并发席位上限控制：第 N+1 个同时在线座位拒绝并提示 E104
    if (!existing && (claims?.size ?? 0) >= seatCapacity) {
      return apiError(reply, 403, 'E104', 'student', undefined, {
        max_seats: seatCapacity,
        online_seats: claims?.size ?? 0,
      });
    }

    // 将有效座号严格收敛至授权席位上限 1..=seatCapacity
    if (seatNo > seatCapacity) {
      return apiError(reply, 400, 'E105', 'student', { n: seatNo });
    }

    // P0-4：仅信任服务端可校验的对端固定 IP 或服务端签发的高熵 device_token（恒定时间比较），严禁仅凭客户端自报 mac_address 豁免课堂码或强占座位
    const seatReg = db.db
      .prepare('SELECT ip_address, device_token FROM seat_registry WHERE seat_no = ?')
      .get(seatNo) as { ip_address: string | null; device_token: string | null } | undefined;
    const matchedIp = Boolean(
      seatReg?.ip_address &&
        clientIp &&
        clientIp !== '127.0.0.1' &&
        clientIp !== 'unknown' &&
        seatReg.ip_address === clientIp,
    );
    const matchedDeviceToken = Boolean(
      seatReg?.device_token &&
        typeof body.device_token === 'string' &&
        body.device_token.trim().length > 0 &&
        timingSafeStringEqual(seatReg.device_token, body.device_token.trim()),
    );
    const isRegisteredPcForSeat = matchedIp || matchedDeviceToken;
    if (!hasClassCode && !sameClient && !isRegisteredPcForSeat) {
      return apiError(reply, 403, 'E103', 'student');
    }

    if (existing && !sameClient && !body.force_reclaim) {
      return apiError(reply, 409, 'E102', 'student', { n: seatNo });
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
        const att = db.recordAfterSchoolLessons(String(sessionRow.class_id), sessionId, seatInfo.studentNos.length ? seatInfo.studentNos : [studentKey], seatNo);
        if (!att.ok) {
          return apiError(reply, 403, att.code, 'student', undefined, { detail: att.reason });
        }
      }
    }

    const claimToken = sameClient && body.claim_token ? body.claim_token.trim() : crypto.randomBytes(12).toString('hex');
    ctx.setSeatClaim(sessionId, seatNo, claimToken, body.client_version ?? cfg.client_version);
    // P1-13：座位被新凭据强占（force_reclaim）后立即关闭旧占座者的存量 WebSocket
    if (existing && !sameClient && body.force_reclaim) {
      ctx.closeSocketsForSeat(sessionId, seatNo, claimToken, 'Seat reclaimed');
    }

    const unitCtx = buildUnitContextForSession(sessionRow);
    const cls = db.db.prepare('SELECT name, grade FROM classes WHERE class_id = ?').get(String(sessionRow.class_id)) as Record<string, unknown>;
    const existingWork = db.getSeatWork(sessionId, seatNo, unitCtx.task.unit_id);
    const quizState = db.getSeatQuiz(sessionId, seatNo, unitCtx.task.unit_id);
    const runs = db.getSeatRuns(sessionId, seatNo, unitCtx.task.unit_id);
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
      plan_title: unitCtx.plan.title,
      seat_no: seatNo,
      display_names: seatInfo.displayNames,
      display_mode: seatInfo.displayMode,
      is_batch: seatInfo.isBatch,
      paused: Boolean(sessionRow.paused),
      focus_locked: Boolean(sessionRow.focus_locked),
      seat_locked: lockedSeats.includes(seatNo),
      black_screen: Boolean(sessionRow.black_screen) || blackScreenSeats.includes(seatNo),
      input_locked: Boolean(sessionRow.input_locked) || inputLockedSeats.includes(seatNo),
      unit_index: unitCtx.unitIndex,
      unit_total: unitCtx.planUnits.length,
      level: unitCtx.unitCfg.level,
      enable_python_view: Boolean(unitCtx.unitCfg.enable_python_view || unitCtx.unitCfg.level >= 3),
      weight_ranges: unitCtx.unitCfg.weight_ranges ?? null,
      license_type: evalLic.license_type,
      watermark_text: evalLic.watermark_text,
      task: unitCtx.task,
      scene: unitCtx.scene,
      initial_program: unitCtx.bundle.initialProgram,
      reference_program: evalLic.license_type === 'demo' ? unitCtx.bundle.referenceProgram : undefined,
      work: existingWork,
      quiz_state: quizState,
      recent_runs: runs,
      help_active: Boolean(openHelp),
      trained_replay: getTrainedReplay(unitCtx.task.unit_id, unitCtx.unitCfg.override_scene_id),
      version_mismatch: false,
    };
  });

  app.post('/api/v1/student/leave', async (req) => {
    const body = (req.body ?? {}) as { session_id?: string; seat_no?: number; claim_token?: unknown };
    const rawHeaderToken = req.headers['x-yq-claim-token'];
    const headerToken = Array.isArray(rawHeaderToken) ? rawHeaderToken[0] : rawHeaderToken;
    const providedToken = body.claim_token ?? headerToken;
    let graceRefunded = false;
    if (
      typeof body.session_id === 'string' &&
      body.session_id.trim() &&
      body.seat_no !== undefined &&
      typeof providedToken === 'string' &&
      providedToken.trim()
    ) {
      const sessionId = body.session_id.trim();
      const seatNo = Number(body.seat_no);
      // P2-5：通过 verifySeatClaimToken 统一校验 24 小时宽限期与凭据一致性，且仅允许进行中课堂退回研学宽限点数
      if (Number.isInteger(seatNo) && seatNo >= 1 && ctx.verifySeatClaimToken(sessionId, seatNo, providedToken)) {
        ctx.deleteSeatClaim(sessionId, seatNo);
        ctx.closeSocketsForSeat(sessionId, seatNo, undefined, 'Seat left');
        runningSeatsBySession.get(sessionId)?.delete(seatNo);
        // 研学体验模式 10 分钟内误入退座不扣点（自动退回，仅限进行中课堂）
        const evalLic = db.evaluateCurrentLicense();
        if (evalLic.meter_enabled) {
          const ses = db.db
            .prepare('SELECT class_id, billing_mode, status FROM sessions WHERE session_id = ?')
            .get(sessionId) as { class_id: string; billing_mode: string | null; status: string } | undefined;
          if (ses && ses.status === 'active' && (ses.billing_mode ?? 'study_tour') === 'study_tour') {
            graceRefunded = db.refundStudyTourGraceSeat(sessionId, ses.class_id, seatNo);
          }
        }
        broadcastDashboard(sessionId);
      }
    }
    return { ok: true, grace_refunded: graceRefunded };
  });

  // ============================================================================
  // PRD V2.0 3.3：DEMO-KIT 便携演示盒专属「3 分钟演示快切」接口（仅 demo 授权开放）
  // ============================================================================
  app.get('/api/v1/demo-kit/units', async (_req, reply) => {
    if (cloudControl.getState().locked) {
      return apiError(reply, 403, 'E410', 'student');
    }
    const evalLic = db.evaluateCurrentLicense();
    if (evalLic.license_type !== 'demo') {
      return reply.code(403).send({ ok: false, message: '仅便携演示盒（DEMO-KIT）授权支持学生端演示快切' });
    }
    const integrity = db.checkAndTouchMonotonicClock();
    if (!integrity.ok) {
      return apiError(reply, 403, 'E408', 'student', undefined, { detail: integrity.reason });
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
    if (cloudControl.getState().locked) {
      return apiError(reply, 403, 'E410', 'student');
    }
    const evalLic = db.evaluateCurrentLicense();
    if (evalLic.license_type !== 'demo') {
      return reply.code(403).send({ ok: false, message: '仅便携演示盒（DEMO-KIT）授权支持学生端演示快切' });
    }
    const integrity = db.checkAndTouchMonotonicClock();
    if (!integrity.ok) {
      return apiError(reply, 403, 'E408', 'student', undefined, { detail: integrity.reason });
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
      claim_token?: string;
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
    if (cloudControl.getState().locked) {
      return apiError(reply, 403, 'E410', 'student');
    }
    const seatNo = Number(body.seat_no);
    const seatCapacity = db.getSeatCapacity();
    if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > seatCapacity) {
      return apiError(reply, 400, 'E105', 'student', { n: body.seat_no ?? 0 });
    }
    const ses = db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(body.session_id) as Record<string, unknown> | undefined;
    if (!ses) return reply.code(404).send({ ok: false, message: '课堂不存在' });
    const providedToken = body.claim_token ?? (req.headers['x-yq-claim-token'] as string | undefined);
    if (!ctx.verifySeatClaimToken(body.session_id, seatNo, providedToken)) {
      return reply.code(403).send({ ok: false, code: 'E102', message: '座位登录凭据无效或缺失，请重新进入课堂' });
    }

    const seatInfo = getEffectiveSeatStudents(body.session_id, seatNo);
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
      claim_token?: string;
      unit_id: string;
      program: unknown;
      params: Record<string, number>;
      weights?: Record<string, number>;
      submit?: boolean;
      saved_at?: string;
    };
    if (cloudControl.getState().locked) {
      return apiError(reply, 403, 'E410', 'student');
    }
    const timestamp = body.saved_at ? new Date(body.saved_at) : new Date();
    if (Number.isNaN(timestamp.getTime())) {
      return reply.code(400).send({ ok: false, message: '作品保存时间无效' });
    }
    const savedAt = timestamp.toISOString();
    const seatNo = Number(body.seat_no);
    const seatCapacity = db.getSeatCapacity();
    if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > seatCapacity) {
      return apiError(reply, 400, 'E105', 'student', { n: body.seat_no ?? 0 });
    }
    const providedToken = body.claim_token ?? (req.headers['x-yq-claim-token'] as string | undefined);
    if (!ctx.verifySeatClaimToken(body.session_id, seatNo, providedToken)) {
      return reply.code(403).send({ ok: false, code: 'E102', message: '座位登录凭据无效或缺失，请重新进入课堂' });
    }
    const outcome = db.writeTransaction(() => {
      const session = db.db.prepare('SELECT status, ended_at, class_id FROM sessions WHERE session_id = ?').get(body.session_id) as
        | { status: string; ended_at: string | null; class_id: string }
        | undefined;
      if (!session) return { code: 404, data: { ok: false, message: '课堂不存在' } };

      const existing = db.getSeatWork(body.session_id, seatNo, body.unit_id);
      if (existing?.status === 'submitted' && session.status === 'active') {
        return { code: 409, data: { ok: false, message: '作品已提交，如需修改请老师退回' } };
      }
      if (session.status === 'ended') {
        const endedMs = session.ended_at ? Date.parse(session.ended_at) : Number.NaN;
        if (Number.isFinite(endedMs) && timestamp.getTime() > endedMs + 120_000) {
          return { code: 409, data: { ok: false, message: '课堂已结束，不能覆写课后修改的作品' } };
        }
      }
      if (existing && (savedAt <= existing.saved_at || (existing.status === 'submitted' && !existing.auto_submitted))) {
        return {
          code: 200,
          data: { ok: true, work_id: existing.work_id, status: existing.status, saved_at: existing.saved_at, skipped_stale: true },
        };
      }

      const seatInfo = getEffectiveSeatStudents(body.session_id, seatNo);
      const status = body.submit || session.status === 'ended' ? 'submitted' : 'editing';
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
          seatNo,
          JSON.stringify(seatInfo.studentNos),
          body.unit_id,
          JSON.stringify(body.program),
          JSON.stringify(body.params ?? {}),
          body.weights ? JSON.stringify(body.weights) : null,
          savedAt,
          status,
          0,
        );
      return { code: 200, data: { ok: true, work_id: workId, status, saved_at: savedAt }, changed: true };
    });

    if (outcome.changed) broadcastDashboard(body.session_id);
    return reply.code(outcome.code).send(outcome.data);
  });

  // ============================================================================
  // 原理巩固测验与具身徽章持久化（闭环连接学生复盘页与教师学习档案）
  // ============================================================================
  app.post('/api/v1/student/quiz', async (req, reply) => {
    const body = (req.body ?? {}) as {
      session_id?: string;
      seat_no?: number;
      claim_token?: string;
      unit_id?: string;
      answers?: Record<string, number>;
    };
    if (cloudControl.getState().locked) {
      return apiError(reply, 403, 'E410', 'student');
    }
    if (!body.session_id || !body.seat_no || !body.unit_id) {
      return reply.code(400).send({ ok: false, message: '缺少课堂、座位或单元标识' });
    }
    const seatNo = Number(body.seat_no);
    const seatCapacity = db.getSeatCapacity();
    if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > seatCapacity) {
      return apiError(reply, 400, 'E105', 'student', { n: body.seat_no ?? 0 });
    }
    const ses = db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(body.session_id) as Record<string, unknown> | undefined;
    if (!ses) return reply.code(404).send({ ok: false, message: '课堂不存在' });
    if (ses.status !== 'active') {
      return reply.code(400).send({ ok: false, message: '当前课堂已结束' });
    }
    const providedToken = body.claim_token ?? (req.headers['x-yq-claim-token'] as string | undefined);
    if (!ctx.verifySeatClaimToken(body.session_id, seatNo, providedToken)) {
      return reply.code(403).send({ ok: false, code: 'E102', message: '座位登录凭据无效或缺失，请重新进入课堂' });
    }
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
    if (cloudControl.getState().locked) {
      return apiError(reply, 403, 'E410', 'student');
    }
    const body = (req.body ?? {}) as {
      session_id: string;
      seat_no: number;
      claim_token?: string;
      device_token?: string;
      class_code?: string;
      active: boolean;
      conflict_alert?: boolean;
      unit_id?: string;
    };
    const seatNo = Number(body.seat_no);
    const seatCapacity = db.getSeatCapacity();
    if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > seatCapacity) {
      return apiError(reply, 400, 'E105', 'student', { n: body.seat_no ?? 0 });
    }
    const ses = body.session_id
      ? (db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(body.session_id) as Record<string, unknown> | undefined)
      : undefined;
    if (!ses) return reply.code(404).send({ ok: false, message: '课堂不存在' });
    if (ses.status !== 'active') {
      return reply.code(400).send({ ok: false, message: '当前课堂已结束' });
    }
    const providedToken = body.claim_token ?? (req.headers['x-yq-claim-token'] as string | undefined);
    const hasValidClaim = ctx.verifySeatClaimToken(body.session_id, seatNo, providedToken);
    if (!hasValidClaim) {
      // P1-5 / P1-13：座位冲突（409 E102）或入座前核对异常（姓名不符/已登记机位/携带正确课堂码）时允许限流举手求助
      if (body.active === true && body.conflict_alert === true) {
        const clientIp = getRequestClientIp(req) || 'unknown';
        const hasActiveClaim = Boolean(ctx.getActiveSeatClaim(body.session_id, seatNo));
        const sessionClassCode = typeof ses.class_code === 'string' ? ses.class_code.trim() : '';
        const providedClassCode = typeof body.class_code === 'string' ? body.class_code.trim() : '';
        const matchedClassCode = Boolean(
          sessionClassCode && providedClassCode && timingSafeStringEqual(sessionClassCode, providedClassCode),
        );
        const seatReg = db.db
          .prepare('SELECT ip_address, device_token FROM seat_registry WHERE seat_no = ?')
          .get(seatNo) as { ip_address: string | null; device_token: string | null } | undefined;
        const matchedSeatIp = Boolean(
          seatReg?.ip_address &&
            clientIp &&
            clientIp !== '127.0.0.1' &&
            clientIp !== 'unknown' &&
            seatReg.ip_address === clientIp,
        );
        const providedDeviceToken = typeof body.device_token === 'string' ? body.device_token.trim() : '';
        const matchedDeviceToken = Boolean(
          seatReg?.device_token &&
            providedDeviceToken &&
            timingSafeStringEqual(seatReg.device_token, providedDeviceToken),
        );
        if (!hasActiveClaim && !matchedClassCode && !matchedSeatIp && !matchedDeviceToken) {
          return reply.code(403).send({ ok: false, code: 'E102', message: '该座位当前无人占用，请直接进入课堂' });
        }
        const rl = ctx.checkAndRecordConflictHelpRateLimit(`${clientIp}:${body.session_id}:${seatNo}`);
        if (!rl.allowed) {
          return reply.code(429).send({
            ok: false,
            code: 'E106',
            message: '举手求助已发送，请稍候片刻再试',
            retry_after_s: rl.retryAfterS,
          });
        }
      } else {
        return reply.code(403).send({ ok: false, code: 'E102', message: '座位登录凭据无效或缺失，请重新进入课堂' });
      }
    }
    const now = new Date().toISOString();
    if (body.active) {
      const ex = db.db
        .prepare("SELECT help_id FROM help_records WHERE session_id = ? AND seat_no = ? AND status = 'open' LIMIT 1")
        .get(body.session_id, seatNo);
      if (!ex) {
        const seatInfo = getEffectiveSeatStudents(body.session_id, seatNo);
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
          .run(
            `hlp_${Date.now()}_${seatNo}_${crypto.randomBytes(3).toString('hex')}`,
            body.session_id,
            seatNo,
            JSON.stringify(seatInfo.studentNos),
            activeUid,
            now,
            'open',
          );
      }
    } else {
      db.db
        .prepare("UPDATE help_records SET status = 'resolved', resolved_at = ? WHERE session_id = ? AND seat_no = ? AND status = 'open'")
        .run(now, body.session_id, seatNo);
    }
    broadcastDashboard(body.session_id);
    return { ok: true, active: body.active };
  });

}
