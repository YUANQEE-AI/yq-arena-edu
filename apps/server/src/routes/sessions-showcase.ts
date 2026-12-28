import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  APP_VERSION,
  formatErrorMessage,
  hasCompletedChallenge,
  isParticipatingSeat,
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

export function registerSessionsShowcaseRoutes(app: FastifyInstance, ctx: ServerContext) {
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

  // Both ending a class and starting a replacement must commit the same changes together.
  const closeHelp = (sessionId: string, now: string) => db.db.prepare(
    "UPDATE help_records SET status = 'resolved', resolved_at = ? WHERE session_id = ? AND status = 'open'",
  ).run(now, sessionId);
  function finishSession(sessionId: string, now: string) {
    db.db.prepare(
      "UPDATE works SET status = 'submitted', auto_submitted = 1, revision_note = NULL WHERE session_id = ? AND status IN ('editing', 'returned')",
    ).run(sessionId);
    closeHelp(sessionId, now);
    // Freeze this class's participants, including temporary moves, for later uploads.
    db.db.prepare(
      `UPDATE sessions SET status = 'ended', paused = 0, focus_locked = 0, locked_seats_json = '[]',
       black_screen = 0, black_screen_seats_json = '[]', input_locked = 0, input_locked_seats_json = '[]',
       temp_seating_json = json_patch(
         (SELECT json_group_object(CAST(m.seat_no AS TEXT), json(m.student_nos_json))
            FROM seat_maps m WHERE m.class_id = sessions.class_id),
         temp_seating_json
       ),
       ended_at = ? WHERE session_id = ?`,
    ).run(now, sessionId);
  }

  // ============================================================================
  // IF-19 课堂控制（开课、下课、统一下发、暂停/恢复、复位、清空、临时调座/缺勤）
  // ============================================================================
  app.get('/api/v1/sessions/active', { preHandler: requireRole(['teacher']) }, async () => {
    const ses = db.db
      .prepare("SELECT * FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    if (!ses) {
      const last = db.db.prepare(
        `SELECT s.session_id, s.class_id, c.name AS class_name, c.is_batch, s.plan_title_snapshot AS plan_title, s.ended_at,
           s.plan_units_snapshot_json, s.active_unit_index
         FROM sessions s JOIN classes c ON c.class_id = s.class_id
         WHERE s.status = 'ended' ORDER BY s.ended_at DESC, s.rowid DESC LIMIT 1`,
      ).get();
      if (!last) return { ok: true, session: null, last_collection: null };
      const rows = db.db.prepare(
        `SELECT w.seat_no, w.unit_id, w.student_nos_json, w.auto_submitted, w.synced_after_end, w.saved_at,
           w.work_id, EXISTS (SELECT 1 FROM run_records r WHERE r.session_id = w.session_id AND r.unit_id = w.unit_id
             AND r.seat_no = w.seat_no AND r.outcome = 'completed') AS completed
         FROM works w WHERE w.session_id = ? AND w.status = 'submitted' ORDER BY w.unit_id, w.seat_no`,
      ).all(last.session_id);
      const { plan_units_snapshot_json, active_unit_index, ...info } = last;
      const assigned = last.is_batch ? [] : db.db.prepare(
        `SELECT CAST(seat.key AS INTEGER) AS seat_no
           FROM sessions s, json_each(s.temp_seating_json) seat
           WHERE s.session_id = ? AND EXISTS (
             SELECT 1 FROM json_each(seat.value) member
             WHERE member.value NOT IN (SELECT value FROM json_each(s.absent_nos_json))
           ) ORDER BY 1`,
      ).all(last.session_id).map((s) => Number(s.seat_no));
      const units = (JSON.parse(String(plan_units_snapshot_json ?? '[]')) as LessonPlanUnitConfig[])
        .filter((u, i) => i <= Number(active_unit_index) || rows.some((w) => w.unit_id === u.unit_id))
        .map(({ unit_id }) => ({ unit_id, title: getUnitBundle(unit_id)?.task.title ?? unit_id }));
      return {
        ok: true, session: null,
        last_collection: {
          ...info, is_batch: Boolean(last.is_batch), units, assigned_seats: assigned,
          works: rows.map(({ student_nos_json, ...w }) => ({
            ...w, unit_title: getUnitBundle(String(w.unit_id))?.task.title ?? w.unit_id,
            student_nos: JSON.parse(String(student_nos_json)), auto_submitted: Boolean(w.auto_submitted),
            synced_after_end: Boolean(w.synced_after_end), completed: Boolean(w.completed),
          })),
        },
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
    // P1-7：统一授权/风控校验优先级 E410 -> E408 -> E405
    const cloudPolicy = ctx.cloudControl.getState();
    if (cloudPolicy.locked) {
      return reply.code(403).send({
        ok: false,
        code: 'E410',
        message: cloudPolicy.lock_reason || '总部云控中心已暂时暂停本校开课服务，请联系元企科技客服核实',
      });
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
        return apiError(reply, 403, 'E408', 'staff', undefined, { detail: integrity.reason });
      }
    }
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

    if (evalLic.meter_enabled && db.getMeterState().balance <= 0) {
      return apiError(reply, 403, 'E406', 'staff');
    }

    const now = new Date().toISOString();
    const classCode = String(1000 + crypto.randomInt(0, 9000));
    const sessionId = `ses_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const planUnits = JSON.parse(String(plan.units_json)) as LessonPlanUnitConfig[];
    if (!planUnits[0]) return reply.code(400).send({ ok: false, message: '课堂计划没有可下发的单元' });
    const authPacks = db.getAuthorizedPackIds();
    const allowAllDemo = evalLic.license_type === 'demo' && !evalLic.expired;
    for (const pu of planUnits) {
      const b = getUnitBundle(pu.unit_id);
      if (!b) return reply.code(400).send({ ok: false, message: `实训单元不存在：${pu.unit_id}` });
      if (!allowAllDemo && !authPacks.has(b.task.pack_id)) {
        return apiError(reply, 403, 'E402', 'staff');
      }
      if (pu.override_scene_id) {
        const ovScene = getSceneDefinition(pu.override_scene_id);
        if (!allowAllDemo && ovScene.packId && !authPacks.has(ovScene.packId)) {
          return apiError(reply, 403, 'E402', 'staff');
        }
      }
    }

    const oldActive = db.writeTransaction(() => {
      const active = db.db.prepare("SELECT session_id FROM sessions WHERE status = 'active'").all() as Array<{ session_id: string }>;
      for (const old of active) finishSession(old.session_id, now);
      db.db
        .prepare(
          `INSERT INTO sessions (session_id, class_id, plan_id, plan_title_snapshot, plan_units_snapshot_json, class_code, active_unit_index, paused, status, billing_mode, started_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'active', ?, ?)`,
        )
        .run(sessionId, body.class_id, body.plan_id, String(plan.title), String(plan.units_json), classCode, effectiveBilling, now);
      return active;
    });

    for (const old of oldActive) {
      broadcastToStudents(old.session_id, { event: 'session_ended', session_id: old.session_id, ts: now });
      broadcastToAgents({ event: 'session_ended', session_id: old.session_id, ts: now });
      broadcastToShowcaseAndTeachers({ event: 'session_ended', session_id: old.session_id, ts: now });
      ctx.clearSessionRuntimeState(old.session_id);
    }
    ctx.pruneExpiredSeatClaims();
    classCodeFailures.clear();

    db.logAudit(
      req.authUser!.username,
      'teacher',
      'start_session',
      `开课：${cls.name} · ${plan.title}（班级码 ${classCode}${effectiveBilling ? ` · 计次口径 ${effectiveBilling}` : ''}）`,
    );
    // P0-7：学生端等待页 WS 不下发 class_code，仅教师/大屏展演通道保留 class_code
    const studentStartPayload = {
      event: 'session_started' as const,
      session_id: sessionId,
      unit_id: planUnits[0].unit_id,
      unit_index: 0,
    };
    const staffStartPayload: ClassroomPushEvent = {
      event: 'session_started',
      session_id: sessionId,
      unit_id: planUnits[0].unit_id,
      unit_index: 0,
      class_code: classCode,
    };
    broadcastToStudents(sessionId, studentStartPayload);
    broadcastToShowcaseAndTeachers(staffStartPayload);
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
      case 'resume': {
        const cloudPolicy = ctx.cloudControl.getState();
        if (cloudPolicy.locked) {
          return reply.code(403).send({
            ok: false,
            code: 'E410',
            message: cloudPolicy.lock_reason || '总部云控中心已暂时暂停本校开课服务，请联系元企科技客服核实',
          });
        }
        db.db.prepare('UPDATE sessions SET paused = 0 WHERE session_id = ?').run(sessionId);
        broadcastToStudents(sessionId, { event: 'pause_all', session_id: sessionId, paused: false });
        break;
      }
      case 'focus_lock':
        db.db.prepare('UPDATE sessions SET focus_locked = 1 WHERE session_id = ?').run(sessionId);
        ctx.updateSessionControlState(sessionId, (st) => { st.focusLocked = true; }, ses);
        broadcastToStudents(sessionId, { event: 'focus_lock', session_id: sessionId, locked: true });
        broadcastToAgents({ event: 'focus_lock', session_id: sessionId, locked: true });
        db.logAudit(req.authUser!.username, 'teacher', 'focus_lock', `开启全班防脱离专注锁定：${sessionId}`);
        break;
      case 'focus_unlock':
        db.db.prepare('UPDATE sessions SET focus_locked = 0 WHERE session_id = ?').run(sessionId);
        ctx.updateSessionControlState(sessionId, (st) => { st.focusLocked = false; }, ses);
        broadcastToStudents(sessionId, { event: 'focus_lock', session_id: sessionId, locked: false });
        broadcastToAgents({ event: 'focus_lock', session_id: sessionId, locked: false });
        db.logAudit(req.authUser!.username, 'teacher', 'focus_unlock', `解除全班防脱离专注锁定：${sessionId}`);
        break;
      case 'black_screen_all':
      case 'unblack_screen_all': {
        const enabled = body.action === 'black_screen_all';
        const message = enabled ? (body.message || '请抬头看老师 · 课堂肃静模式') : undefined;
        db.db
          .prepare(enabled ? 'UPDATE sessions SET black_screen = 1 WHERE session_id = ?' : "UPDATE sessions SET black_screen = 0, black_screen_seats_json = '[]' WHERE session_id = ?")
          .run(sessionId);
        ctx.updateSessionControlState(sessionId, (st) => {
          st.blackScreenAll = enabled;
          st.blackScreenAllMessage = enabled ? (message ?? null) : null;
          if (!enabled) st.blackScreenSeats.clear();
        }, ses);
        const ev: ClassroomPushEvent = {
          event: 'black_screen',
          session_id: sessionId,
          enabled,
          message,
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
        const message = enabled ? (body.message || '请抬头看老师 · 教师已单独肃静黑屏') : undefined;
        if (enabled) blkSet.add(seatNo);
        else blkSet.delete(seatNo);
        db.db
          .prepare('UPDATE sessions SET black_screen_seats_json = ? WHERE session_id = ?')
          .run(JSON.stringify(Array.from(blkSet).sort((a, b) => a - b)), sessionId);
        ctx.updateSessionControlState(sessionId, (st) => {
          if (enabled) st.blackScreenSeats.set(seatNo, message ?? null);
          else st.blackScreenSeats.delete(seatNo);
        }, ses);
        const ev: ClassroomPushEvent = {
          event: 'black_screen',
          session_id: sessionId,
          seat_no: seatNo,
          enabled,
          message,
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
        ctx.updateSessionControlState(sessionId, (st) => {
          st.inputLockedAll = locked;
          if (!locked) st.inputLockedSeats.clear();
        }, ses);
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
        ctx.updateSessionControlState(sessionId, (st) => {
          if (locked) st.inputLockedSeats.add(seatNo);
          else st.inputLockedSeats.delete(seatNo);
        }, ses);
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
        ctx.updateSessionControlState(sessionId, (st) => {
          if (locking) st.lockedSeats.add(seatNo);
          else st.lockedSeats.delete(seatNo);
        }, ses);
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
        // TE-12 / P3：清空前自动保存一份作品快照，全部写入纳入原子事务
        const unitCtx = buildUnitContextForSession(ses);
        db.writeTransaction(() => {
          const works = db.db
            .prepare('SELECT * FROM works WHERE session_id = ? AND unit_id = ?')
            .all(sessionId, unitCtx.task.unit_id) as Array<Record<string, unknown>>;
          const insSnap = db.db.prepare(
            `INSERT INTO work_snapshots (snapshot_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, reason, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, '全班清空前自动快照', ?)`,
          );
          const resetWork = db.db.prepare("UPDATE works SET program_json = ?, saved_at = ?, status = 'editing', revision_note = NULL WHERE work_id = ?");
          const initialProgJson = JSON.stringify(unitCtx.bundle.initialProgram);
          for (const w of works) {
            insSnap.run(
              `snp_${Date.now()}_${w.seat_no}_${crypto.randomBytes(2).toString('hex')}`,
              sessionId,
              Number(w.seat_no),
              String(w.student_nos_json),
              unitCtx.task.unit_id,
              String(w.program_json),
              String(w.params_json),
              now,
            );
            resetWork.run(initialProgJson, now, String(w.work_id));
          }
        });
        broadcastToStudents(sessionId, { event: 'clear_all', session_id: sessionId, ts: now });
        break;
      }
      case 'dispatch_unit': {
        // P1-7：统一授权/风控校验优先级 E410 -> E408 -> E405
        const cloudPolicy = ctx.cloudControl.getState();
        if (cloudPolicy.locked) {
          return reply.code(403).send({
            ok: false,
            code: 'E410',
            message: cloudPolicy.lock_reason || '总部云控中心已暂时暂停本校开课服务，请联系元企科技客服核实',
          });
        }
        const cfg = db.getConfig();
        const evalLic = db.evaluateCurrentLicense();
        if (
          cfg.meter_security_locked ||
          evalLic.meter_enabled ||
          evalLic.license_type === 'subscription' ||
          evalLic.license_type === 'demo'
        ) {
          const integrity = db.checkAndTouchMonotonicClock();
          if (!integrity.ok) {
            return apiError(reply, 403, 'E408', 'staff', undefined, { detail: integrity.reason });
          }
        }
        if (evalLic.expired) {
          return apiError(reply, 403, 'E405', 'staff');
        }
        const { planUnits } = buildUnitContextForSession(ses);
        const targetIdx = body.unit_index !== undefined ? Number(body.unit_index) : Math.min(Number(ses.active_unit_index) + 1, planUnits.length - 1);
        if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= planUnits.length) {
          return reply.code(400).send({ ok: false, message: '没有更多单元可下发' });
        }
        const targetUnitCfg = planUnits[targetIdx];
        const targetBundle = getUnitBundle(targetUnitCfg.unit_id);
        const authPacks = db.getAuthorizedPackIds();
        const allowAllDemo = evalLic.license_type === 'demo' && !evalLic.expired;
        if (!targetBundle) {
          return reply.code(400).send({ ok: false, message: `实训单元不存在：${targetUnitCfg.unit_id}` });
        }
        if (!allowAllDemo && !authPacks.has(targetBundle.task.pack_id)) {
          return apiError(reply, 403, 'E402', 'staff');
        }
        if (targetUnitCfg.override_scene_id) {
          const ovScene = getSceneDefinition(targetUnitCfg.override_scene_id);
          if (!allowAllDemo && ovScene.packId && !authPacks.has(ovScene.packId)) {
            return apiError(reply, 403, 'E402', 'staff');
          }
        }
        db.writeTransaction(() => {
          if (targetIdx !== Number(ses.active_unit_index)) closeHelp(sessionId, now);
          db.db.prepare('UPDATE sessions SET active_unit_index = ?, paused = 0 WHERE session_id = ?').run(targetIdx, sessionId);
        });
        runningSeatsBySession.get(sessionId)?.clear();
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
        db.writeTransaction(() => finishSession(sessionId, now));
        broadcastToStudents(sessionId, { event: 'black_screen', session_id: sessionId, enabled: false });
        broadcastToStudents(sessionId, { event: 'input_lock', session_id: sessionId, locked: false });
        broadcastToStudents(sessionId, { event: 'focus_lock', session_id: sessionId, locked: false });
        broadcastToStudents(sessionId, { event: 'session_ended', session_id: sessionId, ts: now });
        broadcastToAgents({ event: 'session_ended', session_id: sessionId, ts: now });
        broadcastToShowcaseAndTeachers({ event: 'session_ended', session_id: sessionId, ts: now });
        db.logAudit(req.authUser!.username, 'teacher', 'end_session', `下课收作品：${sessionId}`);
        ctx.clearSessionRuntimeState(sessionId);
        classCodeFailures.clear();
        break;
      }
      case 'temp_seat': {
        const seatNo = Number(body.seat_no);
        const cap = db.getSeatCapacity();
        if (!Number.isInteger(seatNo) || seatNo < 1 || seatNo > cap) {
          return reply.code(400).send({ ok: false, message: `请指定有效座位号（1–${cap}）` });
        }
        if (!Array.isArray(body.student_nos) || body.student_nos.length > 2) {
          return reply.code(400).send({ ok: false, message: '每座最多安排 2 名学生' });
        }
        const ts = JSON.parse(String(ses.temp_seating_json || '{}')) as Record<string, string[]>;
        ts[String(seatNo)] = body.student_nos;
        db.db.prepare('UPDATE sessions SET temp_seating_json = ? WHERE session_id = ?').run(JSON.stringify(ts), sessionId);
        broadcastToStudents(sessionId, { event: 'seating_updated', session_id: sessionId, seat_no: seatNo }, seatNo);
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
    const { unit_id, expected_saved_at, revision_note } = (req.body ?? {}) as {
      unit_id?: string; expected_saved_at?: string; revision_note?: string;
    };
    if (revision_note !== undefined && (typeof revision_note !== 'string' || Array.from(revision_note).length > 160)) {
      return reply.code(400).send({ ok: false, message: '修改建议最多 160 字' });
    }
    const note = revision_note?.trim() || null;
    const seat = Number(seatNo);
    if (!Number.isInteger(seat) || seat < 1 || seat > db.getSeatCapacity()) {
      return reply.code(400).send({ ok: false, message: '无效座位号' });
    }
    const now = new Date().toISOString();
    const result = db.writeTransaction(() => {
      const ses = db.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(sessionId);
      if (!ses) return { code: 404, message: '课堂不存在' } as const;
      if (ses.status !== 'active') return { code: 409, message: '课堂已结束，作品已归档' } as const;
      const uid = buildUnitContextForSession(ses).task.unit_id;
      if (unit_id !== undefined && unit_id !== uid) return { code: 409, message: '课堂已切换单元，请刷新后重试' } as const;
      const work = db.getSeatWork(sessionId, seat, uid);
      if (!work) return { code: 404, message: '该座位尚未保存作品' } as const;
      if (work.status !== 'submitted' || (expected_saved_at !== undefined && expected_saved_at !== work.saved_at)) {
        return { code: 409, message: '作品状态已变化，请刷新并核对后再退回' } as const;
      }
      db.db.prepare("UPDATE works SET status = 'returned', auto_submitted = 0, saved_at = MAX(saved_at, ?), revision_note = ? WHERE work_id = ?")
        .run(now, note, work.work_id);
      const resolved = db.db.prepare(
        "UPDATE help_records SET status = 'resolved', resolved_at = ? WHERE session_id = ? AND seat_no = ? AND status = 'open'",
      ).run(now, sessionId, seat);
      return { code: 200, uid, resolved: Number(resolved.changes) > 0 } as const;
    });
    if (result.code !== 200) return reply.code(result.code).send({ ok: false, message: result.message });
    if (result.resolved) {
      broadcastToStudents(sessionId, { event: 'help_resolved', session_id: sessionId, seat_no: Number(seatNo) }, Number(seatNo));
    }
    broadcastToStudents(sessionId, { event: 'work_returned', session_id: sessionId, seat_no: seat, unit_id: result.uid, revision_note: note, ts: now }, Number(seatNo));
    broadcastDashboard(sessionId);
    return { ok: true };
  });

  // ============================================================================
  // IF-10 投屏重放（按任务描述、程序与运行记录重放，不传视频流 TE-14，严格遵守 SV-11 仅限教师）
  // ============================================================================
  app.get('/api/v1/sessions/:sessionId/replay', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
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
    // Replay the original plan snapshot, including its parameter limits, whitelist and custom anchors.
    const idx = uid === ctx.task.unit_id ? ctx.unitIndex : ctx.planUnits.findIndex((u) => u.unit_id === uid);
    const replay = idx < 0 ? { task: bundle.task, scene: getSceneDefinition(bundle.task.scene.scene_id) }
      : idx === ctx.unitIndex ? ctx : buildUnitContextForSession({ ...ses, active_unit_index: idx });
    const snapshots = db.db
      .prepare('SELECT snapshot_id, reason, created_at, program_json, params_json FROM work_snapshots WHERE session_id = ? AND seat_no = ? AND unit_id = ? ORDER BY created_at DESC')
      .all(sessionId, seatNo, uid) as Array<Record<string, unknown>>;

    return {
      ok: true,
      seat_no: seatNo,
      display_names: seatInfo.displayNames,
      task: replay.task,
      scene: replay.scene,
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
  // PRD V2.0 TE-20：1 键 45 机同屏大屏展演看板 API（/#/showcase，严格遵守 SV-11 仅限教师查看学生姓名与程序）
  // ============================================================================
  app.get('/api/v1/showcase/live', { preHandler: requireRole(['teacher']) }, async () => {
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
    const assignedOrActive = seats.filter(isParticipatingSeat);
    const completedSeats = assignedOrActive.filter(hasCompletedChallenge);
    const durations = completedSeats.map((s) => s.best_duration_s).filter((d): d is number => typeof d === 'number' && d > 0);
    const avgDuration = durations.length ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10 : null;
    let fastestDuration: number | null = null;
    let fastestSeatNo: number | null = null;
    for (const s of completedSeats) {
      if (s.best_duration_s !== null && s.best_duration_s > 0 && (fastestDuration === null || s.best_duration_s < fastestDuration)) {
        fastestDuration = s.best_duration_s;
        fastestSeatNo = s.seat_no;
      }
    }
    const denom = Math.max(1, assignedOrActive.length);
    const completionRate = Math.round((completedSeats.length / denom) * 100);

    // 最新完成任务的 10 条记录（供右侧 3D 视窗无视频流自动轮播）
    const completedRunRows = db.db
      .prepare(
        `SELECT run_id, seat_no, duration_s, auto_score, started_at, program_json, params_json, seed, weights_json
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
        weights: r.weights_json ? JSON.parse(String(r.weights_json)) : undefined,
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
  // P1-7：大屏投屏一次性短期换票接口（支持 Tauri 桌面端跨源打开 /#/showcase 且避免令牌暴露于 URL / localStorage）
  // ============================================================================
  app.post('/api/v1/showcase/handoff', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const authHeader = req.headers.authorization;
    const rawBearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!rawBearerToken) {
      return reply.code(401).send({ ok: false, code: 'E107', message: '请先登录' });
    }
    const issued = ctx.issueShowcaseHandoffTicket(req.authUser!.uid, rawBearerToken);
    return { ok: true, ticket: issued.ticket, expires_in: issued.expiresIn };
  });

  app.post('/api/v1/showcase/handoff/exchange', async (req, reply) => {
    const body = (req.body ?? {}) as { ticket?: unknown };
    const ticket = typeof body.ticket === 'string' ? body.ticket.trim() : '';
    if (!ticket || ticket.length > 128) {
      return reply.code(401).send({ ok: false, code: 'E107', message: '大屏投屏票据无效或已过期，请从教师端重新打开大屏' });
    }
    const entry = ctx.consumeShowcaseHandoffTicket(ticket);
    if (!entry) {
      return reply.code(401).send({ ok: false, code: 'E107', message: '大屏投屏票据无效或已过期，请从教师端重新打开大屏' });
    }
    const verified = verifyAuthToken(entry.token, db.getConfig().token_secret_hex);
    if (!verified || verified.role !== 'teacher' || verified.uid !== entry.uid) {
      return reply.code(401).send({ ok: false, code: 'E107', message: '登录凭据无效或已过期，请重新登录' });
    }
    const dbUser = db.db
      .prepare("SELECT active, token_version FROM users WHERE uid = ? AND role = 'teacher'")
      .get(verified.uid) as { active: number; token_version: number } | undefined;
    if (
      !dbUser ||
      Number(dbUser.active) !== 1 ||
      typeof verified.tv !== 'number' ||
      verified.tv !== Number(dbUser.token_version)
    ) {
      return reply.code(401).send({ ok: false, code: 'E107', message: '登录会话已失效，请重新登录' });
    }
    return { ok: true, token: entry.token };
  });

}
