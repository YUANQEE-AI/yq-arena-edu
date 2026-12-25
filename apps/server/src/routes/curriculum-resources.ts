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

export function registerCurriculumRoutes(app: FastifyInstance, ctx: ServerContext) {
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
    const rawOverride = (req.query as { scene_id?: string }).scene_id;
    const overrideScene = typeof rawOverride === 'string' && rawOverride.trim() ? rawOverride.trim() : undefined;
    const bundle = getUnitBundle(unitId);
    if (!bundle) return reply.code(404).send({ ok: false, message: '单元不存在' });

    if (overrideScene && !Object.prototype.hasOwnProperty.call(SCENE_DEFINITIONS, overrideScene)) {
      return reply.code(404).send({ ok: false, message: '目标场景不存在' });
    }

    const cfg = db.getConfig();
    const evalLic = db.evaluateCurrentLicense();
    // P1-7 / P2-14：先检单调时钟/哨兵防篡改（E408），再检演示授权过期（E405），与 Rust 端一致
    if (
      cfg.meter_security_locked ||
      evalLic.license_type === 'demo' ||
      evalLic.license_type === 'subscription' ||
      evalLic.meter_enabled
    ) {
      const integrity = db.checkAndTouchMonotonicClock();
      if (!integrity.ok) {
        return apiError(reply, 403, 'E408', 'staff', undefined, { detail: integrity.reason });
      }
    }
    // P2-1：过期演示授权（DEMO-KIT）不得绕过课程包权限匿名拉取单元资源
    if (evalLic.license_type === 'demo' && evalLic.expired) {
      return apiError(reply, 403, 'E405', 'staff');
    }
    if (!(evalLic.license_type === 'demo' && !evalLic.expired)) {
      const authPacks = db.getAuthorizedPackIds();
      if (!authPacks.has(bundle.task.pack_id)) {
        return apiError(reply, 403, 'E403', 'staff', undefined, { detail: '该课程包未开通授权' });
      }
      if (overrideScene && !authPacks.has(SCENE_DEFINITIONS[overrideScene].packId)) {
        return apiError(reply, 403, 'E403', 'staff', undefined, { detail: '目标场景所属课程包未开通授权' });
      }
    }

    const sceneId = overrideScene || bundle.task.scene.scene_id;
    const sceneObj = getSceneDefinition(sceneId);
    const resolvedAnchors =
      sceneId !== bundle.task.scene.scene_id
        ? bundle.task.scene.anchors.map((a) => {
            const ov = sceneObj.defaultAnchors[a.id];
            if (!ov) return a;
            return {
              ...a,
              label: ov.label,
              ...(ov.signText !== undefined ? { signText: ov.signText } : {}),
              ...(ov.meterValue !== undefined ? { meterValue: ov.meterValue } : {}),
              ...(ov.meterNormal !== undefined ? { meterNormal: ov.meterNormal } : {}),
            };
          })
        : bundle.task.scene.anchors;
    const staff = ctx.tryAuthenticateStaff(req, ['teacher', 'admin']);
    // P2-2：未鉴权调用者同时脱敏测验答案（quiz.answer_index / explanation）与预测题答案（predict_prompt.answer_index）
    const taskForResponse = !staff && bundle.task.meta.lesson
      ? {
          ...bundle.task,
          scene: { ...bundle.task.scene, scene_id: sceneId, anchors: resolvedAnchors },
          meta: {
            ...bundle.task.meta,
            lesson: {
              ...bundle.task.meta.lesson,
              predict_prompt: bundle.task.meta.lesson.predict_prompt
                ? (() => {
                    const { answer_index: _ans, ...rest } = bundle.task.meta.lesson!.predict_prompt;
                    return rest;
                  })()
                : bundle.task.meta.lesson.predict_prompt,
              quiz: bundle.task.meta.lesson.quiz.map(({ answer_index: _ans, explanation: _exp, ...rest }) => rest),
            },
          },
        }
      : { ...bundle.task, scene: { ...bundle.task.scene, scene_id: sceneId, anchors: resolvedAnchors } };

    const basePayload = {
      ok: true,
      task: taskForResponse,
      scene: sceneObj,
      initial_program: bundle.initialProgram,
      trained_replay: getTrainedReplay(unitId, overrideScene),
    };
    if (!staff) {
      return basePayload;
    }
    return {
      ...basePayload,
      reference_program: bundle.referenceProgram,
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
        goal_type: u.task.goal.type,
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

    return { ok: true, packs, units, custom_scenes: customScenes, framework: CURRICULUM_FRAMEWORK, secondaryTracks: SECONDARY_SIM_TRACKS, virtualRobots: VIRTUAL_ROBOT_SPECS };
  });

  app.get('/api/v1/curriculum/framework', async () => {
    return { ok: true, framework: CURRICULUM_FRAMEWORK, secondaryTracks: SECONDARY_SIM_TRACKS, virtualRobots: VIRTUAL_ROBOT_SPECS };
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

    const evalLic = db.evaluateCurrentLicense();
    if (!(evalLic.license_type === 'demo' && !evalLic.expired)) {
      const authPacks = db.getAuthorizedPackIds();
      for (const lesson of tpl.lessons) {
        const bundle = getUnitBundle(lesson.unit_id);
        if (bundle && !authPacks.has(bundle.task.pack_id)) {
          return apiError(reply, 403, 'E402', 'staff');
        }
      }
    }

    const now = new Date().toISOString();
    const createdIds: string[] = [];
    const ins = db.db.prepare(
      'INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    db.writeTransaction(() => {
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
        ins.run(planId, body.class_id!, lesson.title, JSON.stringify([unitCfg]), req.authUser!.displayName, 60, now, now);
        createdIds.push(planId);
      }
    });
    db.logAudit(
      req.authUser!.username,
      'teacher',
      'import_semester_plan',
      `为班级 ${cls.name} 一键导入「${tpl.title}」（共 ${createdIds.length} 课时）`,
    );
    return { ok: true, imported_count: createdIds.length, plan_ids: createdIds, template: tpl };
  });

  app.get('/api/v1/exports/syllabus', { preHandler: requireRole(['teacher', 'admin'], { allowQueryToken: true }) }, async (req, reply) => {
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
      reply.header('Content-Disposition', buildContentDisposition(`syllabus_${tpl.template_id}.doc`));
      return reply.send('\uFEFF' + html);
    }
    reply.header('Content-Type', 'text/html; charset=utf-8');
    return reply.send(html);
  });

}
