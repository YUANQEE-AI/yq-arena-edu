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
  buildContentDisposition,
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

export function registerRecordsExportsRoutes(app: FastifyInstance, ctx: ServerContext) {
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
    const cls = db.db.prepare(
      'SELECT c.archived FROM classes c JOIN students s ON s.class_id = c.class_id WHERE c.class_id = ? AND s.student_no = ?',
    ).get(body.class_id ?? '', body.student_no ?? '');
    if (!cls || !getUnitBundle(body.unit_id)) return reply.code(400).send({ ok: false, message: '核对班级、学生和评价单元后重试' });
    if (cls.archived) return reply.code(400).send({ ok: false, message: '已归档班级只读' });

    const scoreMap = { excellent: 3, good: 2, keep_going: 1 };
    if (!Array.isArray(body.rubric_scores) || (!body.rubric_scores.length && !body.overall_grade) ||
        (body.overall_grade !== undefined && !Object.hasOwn(scoreMap, body.overall_grade)) ||
        (body.comment !== undefined && typeof body.comment !== 'string') ||
        body.rubric_scores.some((r) => !r || typeof r.item !== 'string' || !r.item.trim() ||
          !Object.hasOwn(scoreMap, r.grade) || !Number.isFinite(r.weight) || r.weight <= 0 || r.weight > 1)) {
      return reply.code(400).send({ ok: false, message: '请检查评价项、权重和等级' });
    }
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
           class_id = excluded.class_id,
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
  app.get('/api/v1/exports/grades', { preHandler: requireRole(['teacher'], { allowQueryToken: true }) }, async (req, reply) => {
    const q = req.query as { class_id?: string; format?: 'xlsx' | 'csv' };
    if (!q.class_id) return reply.code(400).send({ ok: false, message: '缺少 class_id' });
    const cls = db.db.prepare('SELECT name, is_batch FROM classes WHERE class_id = ?').get(q.class_id) as { name: string; is_batch: number } | undefined;
    if (!cls) return reply.code(404).send({ ok: false, message: '班级不存在' });

    const rows: GradeExportRow[] = [];
    if (cls.is_batch) {
      const sesIds = (db.db.prepare('SELECT session_id FROM sessions WHERE class_id = ?').all(q.class_id) as Array<{ session_id: string }>).map((s) => s.session_id);
      for (const sid of sesIds) {
        const rr = db.db.prepare(
          `WITH activity AS (
             SELECT seat_no, unit_id FROM run_records WHERE session_id = $sid
             UNION SELECT seat_no, unit_id FROM works WHERE session_id = $sid
             UNION SELECT seat_no, unit_id FROM help_records WHERE session_id = $sid AND unit_id IS NOT NULL
           ), runs AS (
             SELECT seat_no, unit_id, COUNT(*) AS cnt,
               MIN(CASE WHEN outcome = 'completed' THEN duration_s END) AS best_d,
               COALESCE(MAX(CASE WHEN outcome = 'completed' THEN auto_score END), MAX(auto_score)) AS best_s
             FROM run_records WHERE session_id = $sid GROUP BY seat_no, unit_id
           ), helps AS (
             SELECT seat_no, unit_id, COUNT(*) AS help_count FROM help_records WHERE session_id = $sid GROUP BY seat_no, unit_id
           )
           SELECT a.seat_no, a.unit_id, COALESCE(r.cnt, 0) AS cnt, r.best_d, r.best_s, COALESCE(h.help_count, 0) AS help_count,
             w.status, w.auto_submitted, w.synced_after_end, q.badge_name, q.correct_count, q.total_count
           FROM activity a LEFT JOIN runs r USING (seat_no, unit_id) LEFT JOIN helps h USING (seat_no, unit_id)
           LEFT JOIN works w ON w.session_id = $sid AND w.seat_no = a.seat_no AND w.unit_id = a.unit_id
           LEFT JOIN lesson_quiz_records q ON q.session_id = $sid AND q.seat_no = a.seat_no AND q.unit_id = a.unit_id
           ORDER BY a.seat_no, a.unit_id`,
        ).all({ $sid: sid });
        for (const r of rr) {
          rows.push({
            student_no: `SEAT-${String(r.seat_no).padStart(2, '0')}`,
            name: `研学 ${String(r.seat_no).padStart(2, '0')} 号`,
            class_name: cls.name,
            unit_id: String(r.unit_id),
            unit_title: getUnitBundle(String(r.unit_id))?.task.title ?? String(r.unit_id),
            run_count: Number(r.cnt),
            help_count: Number(r.help_count),
            latest_work: r.status ? {
              status: r.status as 'submitted' | 'editing' | 'returned' | 'pending_sync',
              auto_submitted: Boolean(r.auto_submitted), synced_after_end: Boolean(r.synced_after_end),
            } : null,
            quiz_result: r.badge_name ? String(r.badge_name) : r.total_count ? `${r.correct_count}/${r.total_count} 题` : '-',
            best_outcome: r.best_d !== null ? 'completed' : Number(r.cnt) ? 'incomplete' : null,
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
              help_count: u.help_count,
              best_outcome: u.best_outcome,
              best_duration_s: u.best_duration_s,
              auto_score_ref: u.auto_score_ref,
              teacher_grade: u.teacher_grade,
              teacher_comment: u.comment,
              latest_work: u.latest_work,
              quiz_result: u.badge_name ?? (u.quiz_total ? `${u.quiz_correct}/${u.quiz_total} 题` : '-'),
            });
          }
        }
      }
    }

    db.logAudit(req.authUser!.username, 'teacher', 'export_grades', `导出成绩 ${q.format ?? 'xlsx'}（共 ${rows.length} 行，仅限校内使用）`);
    if (q.format === 'csv') {
      const buf = buildGradesCsv(rows);
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', buildContentDisposition(`grades_${q.class_id}.csv`));
      return reply.send(buf);
    }
    const buf = await buildGradesXlsx(cls.name, rows);
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('Content-Disposition', buildContentDisposition(`grades_${q.class_id}.xlsx`));
    return reply.send(buf);
  });

  app.get('/api/v1/exports/portfolio/:studentNo', { preHandler: requireRole(['teacher'], { allowQueryToken: true }) }, async (req, reply) => {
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
      cloud_policy: ctx.cloudControl.getState(),
      cloud_config: ctx.cloudControl.getConfigSummary(),
      sample_packages: sampleFiles,
    };
  });

  // ============================================================================
  // 联网同步总部多单位 Spring Boot 授权中心与云端控制指令通道
  // ============================================================================
  app.post('/api/v1/license/sync-online', { preHandler: requireRole(['teacher', 'admin']) }, async (req) => {
    return ctx.cloudControl.syncWithHq({
      silent: false,
      actor: req.authUser!.username,
      role: req.authUser!.role,
    });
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
    // P0-LIC-2: Offline vouchers MUST be verified strictly against the vendor root public key
    const verified = verifySignedVoucherFile(rawJson, cfg.server_serial, db.publicKeyPem);
    if (!verified.ok) {
      db.logAudit(req.authUser!.username, 'admin', 'import_voucher_failed', `${verified.code}: ${verified.reason}`);
      return apiError(reply, 400, verified.code, 'staff', undefined, { detail: verified.reason });
    }
    const res = db.importVerifiedVoucher(verified.voucher, req.authUser!.username, verified.raw);
    if (!res.ok) {
      return apiError(reply, res.code === 'E408' ? 403 : 409, res.code, 'staff', undefined, { detail: res.reason });
    }
    return { ...res, points_added: res.points };
  });

  app.post('/api/v1/metering/430-checkin', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const cfg = db.getConfig();
    const lic = db.getCurrentLicense();
    if (!cfg.setup_completed || !lic) {
      return apiError(reply, 403, 'E109', 'staff');
    }
    const cloudPolicy = ctx.cloudControl.getState();
    if (cloudPolicy.locked) {
      return reply.code(403).send({
        ok: false,
        code: 'E410',
        message: cloudPolicy.lock_reason || '总部云控中心已暂时暂停本校开课服务，请联系元企科技客服核实',
      });
    }
    const evalLic = db.evaluateCurrentLicense();
    if (cfg.meter_security_locked || evalLic.meter_enabled || evalLic.license_type === 'subscription' || evalLic.license_type === 'demo') {
      const integrity = db.checkAndTouchMonotonicClock();
      if (!integrity.ok) {
        return apiError(reply, 403, 'E408', 'staff', undefined, { detail: integrity.reason });
      }
    }
    if (evalLic.expired) {
      return apiError(reply, 403, 'E405', 'staff');
    }
    if (!evalLic.meter_enabled) {
      return reply.code(400).send({ ok: false, message: '当前授权未启用研学 / 430 计次模式' });
    }
    const body = (req.body ?? {}) as { class_id?: string; session_id?: string; student_nos?: string[] };
    if (!body.class_id || !Array.isArray(body.student_nos) || body.student_nos.length === 0 || body.student_nos.some((student) => typeof student !== 'string' || !student.trim())) {
      return reply.code(400).send({ ok: false, message: '请选择 430 社团班与出勤学员' });
    }
    const cls = db.db.prepare('SELECT class_id, archived FROM classes WHERE class_id = ?').get(body.class_id) as
      | { class_id: string; archived: number }
      | undefined;
    if (!cls) {
      return reply.code(404).send({ ok: false, message: '所选 430 社团班不存在' });
    }
    if (cls.archived) {
      return reply.code(400).send({ ok: false, message: '已归档班级不可再记录 430 考勤扣点' });
    }
    const sessionId = body.session_id || `club430_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const result = db.recordAfterSchoolLessons(body.class_id, sessionId, body.student_nos.map((student) => student.trim()));
    if (!result.ok) return apiError(reply, 403, result.code, 'staff', undefined, { detail: result.reason });
    return result;
  });

  app.get('/api/v1/exports/metering-statement', { preHandler: requireRole(['teacher', 'admin'], { allowQueryToken: true }) }, async (req, reply) => {
    const q = req.query as { format?: 'csv' | 'html' };
    const cfg = db.getConfig();
    const state = db.getMeterState();
    const entries = db.getAllMeterLedgerEntries().map((e) => ({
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
      reply.header('Content-Disposition', buildContentDisposition(`metering_statement_${cfg.server_serial}.csv`));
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

  app.get('/api/v1/exports/certificates', { preHandler: requireRole(['teacher'], { allowQueryToken: true }) }, async (req, reply) => {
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
  app.get('/api/v1/admin/samples/:filename', { preHandler: requireRole(['admin'], { allowQueryToken: true }) }, async (req, reply) => {
    if (db.productionMode) {
      return reply.code(403).send({ ok: false, message: '正式商业版不提供内置测试体验包' });
    }
    const { filename } = req.params as { filename: string };
    const safe = path.basename(filename);
    const full = path.join(db.sampleDir, safe);
    if (!fs.existsSync(full)) return reply.code(404).send({ ok: false, message: '示例文件不存在' });
    reply.header('Content-Type', 'application/json; charset=utf-8');
    reply.header('Content-Disposition', buildContentDisposition(safe));
    return reply.send(fs.readFileSync(full));
  });

}
