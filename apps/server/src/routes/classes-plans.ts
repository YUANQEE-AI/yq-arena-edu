import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { normalizeLessonSettings } from '../lesson-settings.js';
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

export function registerClassesPlansRoutes(app: FastifyInstance, ctx: ServerContext) {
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
            .run(`pfs_${Date.now()}_${st.student_no}_${crypto.randomBytes(3).toString('hex')}`, classId, st.student_no, String(cls.semester), db.encryptStudentName(JSON.stringify(pf)), now);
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
    const now = new Date().toISOString();
    const sesRows = db.db.prepare('SELECT session_id, status FROM sessions WHERE class_id = ?').all(classId) as Array<{ session_id: string; status: string }>;
    for (const s of sesRows) {
      if (s.status === 'active') {
        ctx.broadcastToStudents(s.session_id, { event: 'session_ended', session_id: s.session_id, ts: now });
        ctx.broadcastToAgents({ event: 'session_ended', session_id: s.session_id, ts: now });
        ctx.broadcastToShowcaseAndTeachers({ event: 'session_ended', session_id: s.session_id, ts: now });
      }
      ctx.clearSessionRuntimeState(s.session_id);
    }
    classCodeFailures.clear();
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
  app.get('/api/v1/classes/:classId/roster/template', { preHandler: requireRole(['teacher', 'admin'], { allowQueryToken: true }) }, async (req, reply) => {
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
        const { inserted, errors } = db.writeTransaction(() => {
          const existing = new Set(
            (db.db.prepare('SELECT student_no FROM students').all() as Array<{ student_no: string }>).map((r) => r.student_no),
          );
          const errs: Array<{ row: number; code: 'E110'; message: string }> = [];
          const insRows: number[] = [];
          const seen = new Set<string>();
          const now = new Date().toISOString();
          const stmt = db.db.prepare(
            'INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?, ?, ?, ?, ?)',
          );
          b.rows!.forEach((row, idx) => {
            const rn = idx + 2;
            const no = String(row.student_no ?? '').trim();
            const name = String(row.name ?? '').trim();
            if (!no || !name || seen.has(no) || existing.has(no)) {
              errs.push({ row: rn, code: 'E110', message: formatErrorMessage('E110', 'staff', { n: rn }) });
              return;
            }
            seen.add(no);
            stmt.run(no, db.encryptStudentName(name), classId, 'active', now);
            insRows.push(rn);
          });
          return { inserted: insRows, errors: errs };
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
    db.writeTransaction(() => {
      for (const r of parsed.validRows) {
        ins.run(r.student_no, db.encryptStudentName(r.name), classId, 'active', now);
      }
    });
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
      db.writeTransaction(() => {
        db.db.prepare('DELETE FROM seat_maps WHERE class_id = ?').run(classId);
        const ins = db.db.prepare('INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES (?, ?, ?)');
        for (let s = 1; s <= cap; s++) {
          const chunk = studs.slice((s - 1) * perSeat, s * perSeat).map((x) => x.student_no);
          ins.run(classId, s, JSON.stringify(chunk));
        }
      });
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
      db.writeTransaction(() => {
        db.db.prepare('DELETE FROM seat_maps WHERE class_id = ?').run(classId);
        const ins = db.db.prepare('INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES (?, ?, ?)');
        for (const [sno, list] of normalized.entries()) {
          ins.run(classId, sno, JSON.stringify(list));
        }
      });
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
        units: (JSON.parse(String(r.units_json)) as LessonPlanUnitConfig[]).map((u) => normalizeLessonSettings(u) ?? u),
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
    if (!body.class_id || typeof body.title !== 'string' || !body.title.trim() || !Array.isArray(body.units) || body.units.length === 0) {
      return reply.code(400).send({ ok: false, message: '请至少选择 1 个单元' });
    }
    if (body.units.length > 2) {
      return reply.code(400).send({ ok: false, message: '一节课最多编排 2 个单元' });
    }
    const target = db.db.prepare('SELECT archived FROM classes WHERE class_id = ?').get(body.class_id);
    if (!target) return reply.code(404).send({ ok: false, message: '班级不存在' });
    if (target.archived) return reply.code(400).send({ ok: false, message: '已归档班级只读' });
    if (new Set(body.units.map((u) => u?.unit_id)).size !== body.units.length) {
      return reply.code(400).send({ ok: false, message: '同一课堂的两个单元不能重复' });
    }
    const evalLic = db.evaluateCurrentLicense();
    const isActiveDemo = evalLic.license_type === 'demo' && !evalLic.expired;
    const authPacks = db.getAuthorizedPackIds();
    const units: LessonPlanUnitConfig[] = [];
    for (const input of body.units) {
      const bundle = input?.unit_id && getUnitBundle(input.unit_id);
      if (!bundle) return reply.code(404).send({ ok: false, message: '实训单元不存在' });
      if (!isActiveDemo && !authPacks.has(bundle.task.pack_id)) {
        return apiError(reply, 403, 'E402', 'staff');
      }
      const u = normalizeLessonSettings(input);
      if (!u) return reply.code(400).send({ ok: false, message: '请检查单元的难度、积木、开放参数和默认值' });
      units.push(u);
      const maxParams = maxOpenParamsForLevel(u.level as DifficultyLevel);
      if (u.open_params.length > maxParams) {
        return reply.code(400).send({
          ok: false,
          message: `第 ${u.level} 档最多同时开放 ${maxParams} 个参数（当前选了 ${u.open_params.length} 个）`,
        });
      }
      // CL-09 校园专属场景授权、模式与点位齐全校验
      if (u.override_scene_id) {
        const targetScene = SCENE_DEFINITIONS[u.override_scene_id];
        if (!targetScene) {
          return reply.code(400).send({ ok: false, message: `目标场景 ${u.override_scene_id} 不存在` });
        }
        if (!isActiveDemo && !authPacks.has(targetScene.packId)) {
          return apiError(reply, 403, 'E402', 'staff');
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
    const ex = db.db.prepare('SELECT class_id FROM lesson_plans WHERE plan_id = ?').get(planId);
    if (ex) {
      if (ex.class_id !== body.class_id) return reply.code(409).send({ ok: false, message: '请用复制计划功能保存到其他班级' });
      db.db
        .prepare('UPDATE lesson_plans SET title = ?, units_json = ?, prep_duration_s = ?, updated_at = ? WHERE plan_id = ?')
        .run(body.title.trim(), JSON.stringify(units), Math.round(body.prep_duration_s ?? 120), now, planId);
    } else {
      db.db
        .prepare('INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(planId, body.class_id, body.title.trim(), JSON.stringify(units), req.authUser!.displayName, Math.round(body.prep_duration_s ?? 120), now, now);
    }
    return { ok: true, plan_id: planId };
  });

  app.post('/api/v1/lesson-plans/:planId/copy', { preHandler: requireRole(['teacher']) }, async (req, reply) => {
    const { planId } = req.params as { planId: string };
    const { target_class_id } = (req.body ?? {}) as { target_class_id?: string };
    const orig = db.db.prepare('SELECT * FROM lesson_plans WHERE plan_id = ?').get(planId) as Record<string, unknown> | undefined;
    if (!orig || !target_class_id) return reply.code(404).send({ ok: false, message: '课堂计划或目标班级不存在' });
    const targetCls = db.db
      .prepare('SELECT class_id, archived FROM classes WHERE class_id = ?')
      .get(target_class_id) as { class_id: string; archived: number } | undefined;
    if (!targetCls) return reply.code(404).send({ ok: false, message: '目标班级不存在' });
    if (targetCls.archived) return reply.code(400).send({ ok: false, message: '已归档班级只读' });

    const evalLic = db.evaluateCurrentLicense();
    if (!(evalLic.license_type === 'demo' && !evalLic.expired)) {
      const authPacks = db.getAuthorizedPackIds();
      const origUnits = JSON.parse(String(orig.units_json || '[]')) as LessonPlanUnitConfig[];
      for (const u of origUnits) {
        const bundle = getUnitBundle(u.unit_id);
        if (bundle && !authPacks.has(bundle.task.pack_id)) {
          return apiError(reply, 403, 'E402', 'staff');
        }
        if (u.override_scene_id) {
          const targetScene = SCENE_DEFINITIONS[u.override_scene_id];
          if (targetScene && !authPacks.has(targetScene.packId)) {
            return apiError(reply, 403, 'E402', 'staff');
          }
        }
      }
    }

    const newId = `plan_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const now = new Date().toISOString();
    db.db
      .prepare('INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(newId, target_class_id, String(orig.title), String(orig.units_json), req.authUser!.displayName, 30, now, now);
    return { ok: true, plan_id: newId };
  });

}
