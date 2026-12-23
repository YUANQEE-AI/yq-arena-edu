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
    const cloudPolicy = cloudControl.getState();
    if (cloudPolicy.locked) {
      return reply.code(403).send({
        ok: false,
        code: 'E410',
        message: '学校服务已暂停，请联系老师',
      });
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
        const att = db.recordAfterSchoolLessons(String(sessionRow.class_id), sessionId, seatInfo.studentNos.length ? seatInfo.studentNos : [studentKey], seatNo);
        if (!att.ok) {
          return apiError(reply, 403, att.code, 'student', undefined, { detail: att.reason });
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
    const timestamp = body.saved_at ? new Date(body.saved_at) : new Date();
    if (Number.isNaN(timestamp.getTime())) {
      return reply.code(400).send({ ok: false, message: '作品保存时间无效' });
    }
    const savedAt = timestamp.toISOString();
    const seatNo = Number(body.seat_no);
    const outcome = db.writeTransaction(() => {
      const session = db.db.prepare('SELECT status FROM sessions WHERE session_id = ?').get(body.session_id);
      if (!session) return { code: 404, data: { ok: false, message: '课堂不存在' } };

      const existing = db.getSeatWork(body.session_id, seatNo, body.unit_id);
      if (existing?.status === 'submitted' && session.status === 'active') {
        return { code: 409, data: { ok: false, message: '作品已提交，如需修改请老师退回' } };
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
          session.status === 'ended' && !body.submit ? 1 : 0,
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

}
