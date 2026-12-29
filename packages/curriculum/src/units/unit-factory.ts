import type {
  DifficultyLevel,
  Program,
  RobotModelId,
  TaskDescription,
} from '@yq-edu/shared';
import { buildUnitLessonContent } from '../lessons/builder.js';

export interface UnitBundle {
  task: TaskDescription;
  /** 学生首次进入时预置的少量起始积木，降低上手门槛 */
  initialProgram: Program;
  /** 标准参考程序（用于一致性和准入校验） */
  referenceProgram: Program;
  /** 教师教案摘要（Markdown，支持打开/导出） */
  teacherGuideMd: string;
  /** 课堂课件提纲 */
  slideOutline: string[];
}

export const DEFAULT_METRICS = [
  { name: '完成', key: 'completed' as const, type: 'binary' as const, weight: 0.6, minWeight: 0.3, maxWeight: 0.8 },
  { name: '用时', key: 'time' as const, type: 'time_ratio' as const, weight: 0.2, minWeight: 0.1, maxWeight: 0.5 },
  { name: '无碰撞', key: 'no_collision' as const, type: 'binary' as const, weight: 0.2, minWeight: 0.1, maxWeight: 0.5 },
];

export const DEFAULT_RUBRIC = [
  { item: '能说清机器人要去哪里', weight: 0.4 },
  { item: '一次只改一个参数再试', weight: 0.3 },
  { item: '碰撞或出错后能找到原因', weight: 0.3 },
];

export function gradeText(level: DifficultyLevel): string {
  switch (level) {
    case 1:
      return '三、四年级';
    case 2:
      return '五、六年级';
    case 3:
      return '初中';
    case 4:
      return '高中';
  }
}

export function makeGuide(title: string, goal: string, safety: string, steps: string[]): string {
  return [
    `# 教案：${title}`,
    '',
    '## 一、教学目标',
    `- ${goal}`,
    '- 体验「看任务卡 → 拼积木 → 运行 → 对比三次结果 → 改进」的完整探究过程。',
    '',
    '## 二、安全与课堂规范',
    `- ${safety}`,
    '- 屏幕操作分段进行：看任务卡 5 分钟、动手调试 15 分钟、投屏分享与讨论 10 分钟、改进提交 10 分钟（遵循用眼时长建议）。',
    '',
    '## 三、课堂步骤',
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    '',
    '## 四、评价要点',
    '- 评价结论由任课教师依据量规给出，平台自动得分仅作参考，不替代教师判断。',
  ].join('\n');
}

export function quadSpeedParam(def = 0.5, min = 0.2, max = 1.0) {
  return { name: 'speed', label: '速度', block: 'goto', min, max, default: def, step: 0.1, unit: 'm/s' };
}

export function safetyDistParam(def = 0.5, min = 0.2, max = 1.5) {
  return { name: 'safety_distance', label: '安全距离', block: 'guard_obstacle_stop', min, max, default: def, step: 0.1, unit: 'm' };
}

export function graspHeightParam(def = 2, min = 0, max = 10) {
  return { name: 'grasp_height_cm', label: '抓取高度', block: 'pick', min, max, default: def, step: 1, unit: 'cm' };
}

export interface QuickUnitCfg {
  id: string;
  title: string;
  packId?: string;
  sceneId: string;
  modelId: RobotModelId;
  level: DifficultyLevel;
  minLevel?: DifficultyLevel;
  maxLevel?: DifficultyLevel;
  domain: string;
  durationMin?: number;
  summary: string;
  objectives: string[];
  safety: string;
  steps?: string[];
  anchors: TaskDescription['scene']['anchors'];
  goal: TaskDescription['goal'];
  whitelist: string[];
  params: TaskDescription['params'];
  timeLimitS?: number;
  misdetectRate?: number;
  seed: number;
  initialBlocks: Program['blocks'];
  refBlocks: Program['blocks'];
  refDurationHint?: number;
  refPhotosHint?: number;
  rubric?: TaskDescription['rubric'];
  scoringVisibleFrom?: DifficultyLevel;
}

function deriveCurriculumStandards(cfg: QuickUnitCfg): string[] {
  const standards: string[] = [];
  if (cfg.level === 1) {
    standards.push('义务教育信息科技课程标准（2022年版）· 第二学段（3–4年级）：在线生活与顺序指令');
    standards.push('能将日常机器人任务拆解为清晰有序的执行步骤');
  } else if (cfg.level === 2) {
    standards.push('义务教育信息科技课程标准（2022年版）· 第三学段（5–6年级）：身边的算法与过程控制');
    standards.push('理解输入—计算—输出（感知—决策—执行）基本控制闭环');
  } else if (cfg.level === 3) {
    standards.push('义务教育信息科技课程标准（2022年版）· 第四学段（7–9年级）：物联网实践与智能系统');
    standards.push('结合传感器反馈与条件分支设计闭环控制算法');
  } else {
    standards.push('普通高中信息技术课程标准 · 人工智能初步与综合探究');
    standards.push('掌握多目标评价指标权衡、参数调优与系统级工程优化');
  }
  if (cfg.goal.type === 'sort_objects') {
    standards.push('空间坐标定位与机械臂抓取分拣控制');
  } else if (cfg.goal.type === 'patrol_and_read') {
    standards.push('传感器数据采集、仪表识别与异常预警');
  } else if (cfg.goal.type === 'transport_cargo') {
    standards.push('路径规划与循环调度效率优化');
  }
  return standards;
}

function deriveGd2Plus1Grade(cfg: QuickUnitCfg): string {
  const numMatch = cfg.id.match(/(\d+)$/);
  const seq = numMatch ? Number(numMatch[1]) : 1;
  switch (cfg.level) {
    case 1:
      return `广东“2+1”方案 · 3–4 年级（第 ${Math.min(10, seq)} 课时 · 感知与体验）`;
    case 2:
      return `广东“2+1”方案 · 5–6 年级（第 ${Math.min(10, seq + 2)} 课时 · 控制与实践）`;
    case 3:
      return `广东“2+1”方案 · 7–8 年级（第 ${Math.min(10, seq + 3)} 课时 · 算法与闭环）`;
    case 4:
      return `广东“2+1”方案 · 9 年级/高中（第 ${Math.min(10, seq + 4)} 课时 · 综合项目与优化）`;
  }
}

function deriveCompetitionTags(cfg: QuickUnitCfg): string[] {
  const tags: string[] = [];
  if (cfg.modelId === 'QUAD-GO2') {
    tags.push('全国青少年人工智能创新挑战赛 · 智能巡检赛项');
  } else if (cfg.modelId === 'ARM-SO101') {
    tags.push('世界机器人大赛（WRC）· 机械臂智能分拣赛项');
  } else if (cfg.modelId === 'BIPED-MICRODUCK') {
    tags.push('全国中小学信息技术创新与实践大赛（NOC）· 仿生交互赛项');
  } else if (cfg.modelId === 'WHEEL-FHL') {
    tags.push('全国青少年机器人技术等级考试 · 自主导航与调度');
  }
  if (cfg.whitelist.includes('guard_obstacle_stop') || cfg.whitelist.includes('if_do') || cfg.whitelist.includes('if_else')) {
    tags.push('白名单赛事核心能力：避障感知与条件决策');
  }
  if (cfg.whitelist.includes('repeat')) {
    tags.push('白名单赛事核心能力：循环控制与路径优化');
  }
  if (cfg.level >= 3) {
    tags.push('蓝桥杯青少组 / 信息素养大赛 · Python 逻辑衔接');
  }
  return tags;
}

export function buildUnit(cfg: QuickUnitCfg): UnitBundle {
  const slug = cfg.id.toLowerCase();
  const steps = cfg.steps ?? ['拼积木', '点运行', '看结果，再改一改'];
  const curriculumStandards = deriveCurriculumStandards(cfg);
  const gd2Plus1Grade = deriveGd2Plus1Grade(cfg);
  const competitionTags = deriveCompetitionTags(cfg);
  const lesson = buildUnitLessonContent({
    id: cfg.id,
    title: cfg.title,
    sceneId: cfg.sceneId,
    modelId: cfg.modelId,
    level: cfg.level,
    domain: cfg.domain,
    summary: cfg.summary,
    objectives: cfg.objectives,
    safety: cfg.safety,
    goal: cfg.goal,
    hasSafetyParam: cfg.params.some((p) => p.name === 'safety_distance'),
    hasSpeedParam: cfg.params.some((p) => p.name === 'speed'),
    hasHeightParam: cfg.params.some((p) => p.name === 'grasp_height_cm'),
  });
  const task: TaskDescription = {
    schema_version: '1.0',
    unit_id: cfg.id,
    title: cfg.title,
    unit_type: 'sim',
    pack_id: cfg.packId ?? 'PACK-BASE-1.0',
    mode: 'guided',
    levels: {
      min: cfg.minLevel ?? cfg.level,
      max: cfg.maxLevel ?? (cfg.level < 4 ? ((cfg.level + 1) as DifficultyLevel) : 4),
      default: cfg.level,
    },
    meta: {
      grades: gradeText(cfg.level),
      duration_min: cfg.durationMin ?? 40,
      domain: cfg.domain,
      objectives: cfg.objectives,
      safety: cfg.safety,
      summary: cfg.summary,
      steps,
      curriculum_standard: curriculumStandards[0],
      curriculum_standards: curriculumStandards,
      gd_2plus1_grade: gd2Plus1Grade,
      competition_tags: competitionTags,
      lesson,
      copyright: '珠海元企科技有限公司 © 2026–2027（原创教学资源）',
    },
    scene: {
      scene_id: cfg.sceneId,
      version: '1.0.0',
      anchors: cfg.anchors,
    },
    robot: {
      model_id: cfg.modelId,
      skills: cfg.whitelist,
    },
    goal: cfg.goal,
    constraints: {
      time_limit_s: cfg.timeLimitS ?? 120,
      safety_distance_m: 0.5,
      collision_allowed: false,
    },
    scoring: {
      visible_from_level: cfg.scoringVisibleFrom ?? 4,
      metrics: DEFAULT_METRICS,
    },
    rubric: cfg.rubric ?? DEFAULT_RUBRIC,
    blocks: {
      whitelist: cfg.whitelist,
      locked: [],
    },
    params: cfg.params,
    perception: {
      misdetect_rate: cfg.misdetectRate ?? 0,
    },
    replay: {
      trajectory: `replay/${slug}_trained.json`,
      reference_duration_s: cfg.refDurationHint,
      reference_photos: cfg.refPhotosHint ?? cfg.goal.photo_at.length,
    },
    assets: {
      task_card: `card/${slug}.png`,
      task_card_pdf: `card/${slug}.pdf`,
      tts_audio: null,
      teacher_guide: `guide/${slug}.pdf`,
      slides: `guide/${slug}.pptx`,
    },
    seed: cfg.seed,
    views: { flowchart: null, code: null },
    training: null,
    robot_hw: null,
  };

  return {
    task,
    initialProgram: {
      program_version: '1.0',
      unit_id: cfg.id,
      view: 'blocks',
      blocks: cfg.initialBlocks,
    },
    referenceProgram: {
      program_version: '1.0',
      unit_id: cfg.id,
      view: 'blocks',
      blocks: cfg.refBlocks,
    },
    teacherGuideMd: [
      makeGuide(cfg.title, cfg.summary, cfg.safety, lesson.classroom_pacing.map((p) => `【${p.phase}｜${p.minutes}】${p.teacher_action}`)),
      '',
      `## 五、情境导入：${lesson.story.title}`,
      lesson.story.scene_hook,
      `- 核心提问：${lesson.story.question}`,
      '',
      '## 六、具身原理与「看·想·动」闭环',
      `- 看（感知）：${lesson.loop_breakdown.see}`,
      `- 想（决策）：${lesson.loop_breakdown.think}`,
      `- 动（执行）：${lesson.loop_breakdown.act}`,
      `- 反馈改进：${lesson.loop_breakdown.feedback}`,
      ...lesson.concepts.map((c) => `- **${c.title}**：${c.explain}${c.subject_link ? `（${c.subject_link}）` : ''}`),
      '',
      '## 七、现实应用与伦理思考',
      `- 行业应用：${lesson.real_world.cases.join('、')}`,
      `- 安全与伦理：${lesson.real_world.safety_ethics}`,
      `- 课堂思辨题：${lesson.reflection}`,
    ].join('\n'),
    slideOutline: [
      `封面：${cfg.title}（${lesson.module_name} · ${lesson.tier_label}）`,
      `情境导入：${lesson.story.title} — ${lesson.story.question}`,
      `看·想·动原理：${lesson.concepts.map((c) => c.title).join(' / ')}`,
      `动手前先预测：${lesson.predict_prompt.question}`,
      `任务与安全：${cfg.summary}（${cfg.safety}）`,
      `复盘与伦理思辨：${lesson.reflection}`,
    ],
  };
}
