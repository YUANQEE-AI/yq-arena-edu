import type {
  DifficultyLevel,
  Program,
  RobotModelId,
  TaskDescription,
  TrajectoryFrame,
} from '@yq-edu/shared';
import { LightweightKinematicBackend } from '@yq-edu/sim-engine';
import { getSceneDefinition } from './scenes.js';
import { buildUnitLessonContent } from './lesson-content.js';

export interface UnitBundle {
  task: TaskDescription;
  /** 学生首次进入时预置的少量起始积木，降低三年级上手门槛 */
  initialProgram: Program;
  /** 标准参考程序（用于一致性和准入校验） */
  referenceProgram: Program;
  /** 教师教案摘要（Markdown，支持打开/导出） */
  teacherGuideMd: string;
  /** 课堂课件提纲 */
  slideOutline: string[];
}

const DEFAULT_METRICS = [
  { name: '完成', key: 'completed' as const, type: 'binary' as const, weight: 0.6, minWeight: 0.3, maxWeight: 0.8 },
  { name: '用时', key: 'time' as const, type: 'time_ratio' as const, weight: 0.2, minWeight: 0.1, maxWeight: 0.5 },
  { name: '无碰撞', key: 'no_collision' as const, type: 'binary' as const, weight: 0.2, minWeight: 0.1, maxWeight: 0.5 },
];

const DEFAULT_RUBRIC = [
  { item: '能说清机器人要去哪里', weight: 0.4 },
  { item: '一次只改一个参数再试', weight: 0.3 },
  { item: '碰撞或出错后能找到原因', weight: 0.3 },
];

function gradeText(level: DifficultyLevel): string {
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

function makeGuide(title: string, goal: string, safety: string, steps: string[]): string {
  return [
    `# 教案：${title}`,
    '',
    '## 一、教学目标',
    `- ${goal}`,
    '- 体验「看任务卡 → 拼积木 → 运行 → 对比三次结果 → 改进」的完整探究闭环。',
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

function quadSpeedParam(def = 0.5, min = 0.2, max = 1.0) {
  return { name: 'speed', label: '速度', block: 'goto', min, max, default: def, step: 0.1, unit: 'm/s' };
}

function safetyDistParam(def = 0.5, min = 0.2, max = 1.5) {
  return { name: 'safety_distance', label: '安全距离', block: 'guard_obstacle_stop', min, max, default: def, step: 0.1, unit: 'm' };
}

function graspHeightParam(def = 2, min = 0, max = 10) {
  return { name: 'grasp_height_cm', label: '抓取高度', block: 'pick', min, max, default: def, step: 1, unit: 'cm' };
}

interface QuickUnitCfg {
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

function buildUnit(cfg: QuickUnitCfg): UnitBundle {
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

// ============================================================================
// 一、基础课程库 PACK-BASE-1.0（共 24 个 P0 单元，严格匹配表 6-3 分布）
// ============================================================================

const BASE_XIAOQU_UNITS: UnitBundle[] = [
  // L1 × 1
  buildUnit({
    id: 'BASE-XQ-01',
    title: '门岗到车棚',
    sceneId: 'SCN-XIAOQU-01',
    modelId: 'QUAD-GO2',
    level: 1,
    domain: '物业服务',
    summary: '让机器狗从门岗出发，经过 1 号点，走到车棚停下。',
    objectives: ['认识起点与目标点', '按顺序拼出移动积木'],
    safety: '不要直穿中间的花坛和箱子',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'p1', type: 'checkpoint', label: '1 号巡检点' },
      { id: 'shed', type: 'checkpoint', label: '车棚' },
      { id: 'box1', type: 'obstacle', label: '快递箱' },
    ],
    goal: { type: 'visit_in_order', anchors: ['p1', 'shed'], photo_at: [], recognize_at: [], read_meter_at: [] },
    whitelist: ['start_task', 'goto', 'stop', 'back_to_start'],
    params: [quadSpeedParam(0.5)],
    seed: 20270101,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
      { id: 'r3', type: 'goto', params: { anchor: 'shed', speed: 0.5 } },
    ],
  }),
  // L2 × 3
  buildUnit({
    id: 'BASE-XQ-02',
    title: '绕开快递箱',
    sceneId: 'SCN-XIAOQU-01',
    modelId: 'QUAD-GO2',
    level: 2,
    domain: '物业服务',
    summary: '快递箱挡在路中间，请绕过它到达 2 号点拍照再回起点。',
    objectives: ['发现直线路径上的障碍', '用绕行点规划安全路线'],
    safety: '离快递箱要留出安全距离',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'bypass_left', type: 'checkpoint', label: '左侧绕行点' },
      { id: 'p1', type: 'checkpoint', label: '1 号巡检点' },
      { id: 'p2', type: 'checkpoint', label: '2 号巡检点' },
      { id: 'box1', type: 'obstacle', label: '快递箱', position: [0.0, 0.28, 0.2] },
    ],
    goal: { type: 'visit_in_order', anchors: ['p2', 'start'], photo_at: ['p2'], recognize_at: [], read_meter_at: [] },
    whitelist: ['start_task', 'goto', 'guard_obstacle_stop', 'photo', 'back_to_start', 'move_forward', 'turn_left', 'turn_right'],
    params: [quadSpeedParam(0.5), safetyDistParam(0.5)],
    seed: 20270201,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
      { id: 'b3', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
      { id: 'r3', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
      { id: 'r4', type: 'goto', params: { anchor: 'p2', speed: 0.5 } },
      { id: 'r5', type: 'photo' },
      { id: 'r6', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
      { id: 'r7', type: 'back_to_start' },
    ],
  }),
  // 附录 B 核心示例单元：BASE-XQ-03（巡检三个点位，参考程序 ~48 秒，自动得分 92 分）
  buildUnit({
    id: 'BASE-XQ-03',
    title: '巡检三个点位',
    sceneId: 'SCN-XIAOQU-01',
    modelId: 'QUAD-GO2',
    level: 2,
    minLevel: 2,
    maxLevel: 3,
    domain: '物业服务',
    summary: '让机器狗依次走到 1、2、3 号点拍照，再回到起点。',
    objectives: ['说清机器人要去哪里', '一次只改一个参数再试'],
    safety: '机器狗离障碍要保持安全距离',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'p1', type: 'checkpoint', label: '1 号巡检点' },
      { id: 'p2', type: 'checkpoint', label: '2 号巡检点' },
      { id: 'p3', type: 'checkpoint', label: '3 号巡检点' },
      { id: 'box1', type: 'obstacle', label: '快递箱' },
    ],
    goal: {
      type: 'visit_in_order',
      anchors: ['p1', 'p2', 'p3', 'start'],
      photo_at: ['p1', 'p2', 'p3'],
      recognize_at: [],
      read_meter_at: [],
    },
    whitelist: ['start_task', 'goto', 'guard_obstacle_stop', 'photo', 'repeat', 'back_to_start'],
    params: [quadSpeedParam(0.5, 0.2, 1.0), safetyDistParam(0.5, 0.2, 1.5)],
    seed: 20270301,
    refDurationHint: 41,
    refPhotosHint: 3,
    rubric: [
      { item: '能说清机器人要去哪里', weight: 0.4 },
      { item: '一次只改一个参数再试', weight: 0.3 },
      { item: '碰撞后能找到原因', weight: 0.3 },
    ],
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
      { id: 'b3', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
      { id: 'b4', type: 'photo' },
      { id: 'b5', type: 'goto', params: { anchor: 'p2', speed: 0.5 } },
      { id: 'b6', type: 'photo' },
      { id: 'b7', type: 'goto', params: { anchor: 'p3', speed: 0.5 } },
      { id: 'b8', type: 'photo' },
      { id: 'b9', type: 'back_to_start' },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
      { id: 'r3', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
      { id: 'r4', type: 'photo' },
      { id: 'r5', type: 'goto', params: { anchor: 'p2', speed: 0.5 } },
      { id: 'r6', type: 'photo' },
      { id: 'r7', type: 'goto', params: { anchor: 'p3', speed: 0.5 } },
      { id: 'r8', type: 'photo' },
      { id: 'r9', type: 'back_to_start' },
    ],
  }),
  buildUnit({
    id: 'BASE-XQ-04',
    title: '驿站快递运送',
    sceneId: 'SCN-XIAOQU-01',
    modelId: 'QUAD-GO2',
    level: 2,
    domain: '物业服务',
    summary: '到快递驿站装货，绕行送到单元门口卸货后返回。',
    objectives: ['在指定点位装货和卸货', '规划安全的送货路线'],
    safety: '要先走到装货点再点装货',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'load1', type: 'load', label: '快递驿站' },
      { id: 'p2', type: 'checkpoint', label: '2 号巡检点' },
      { id: 'unload1', type: 'unload', label: '单元门口' },
      { id: 'box1', type: 'obstacle', label: '快递箱' },
    ],
    goal: { type: 'transport_cargo', anchors: ['load1', 'unload1', 'start'], photo_at: [], recognize_at: [], read_meter_at: [], deliveries: 1 },
    whitelist: ['start_task', 'goto', 'load_cargo', 'unload_cargo', 'guard_obstacle_stop', 'back_to_start'],
    params: [quadSpeedParam(0.6), safetyDistParam(0.5)],
    seed: 20270304,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'goto', params: { anchor: 'load1', speed: 0.6 } },
      { id: 'b3', type: 'load_cargo' },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'goto', params: { anchor: 'load1', speed: 0.6 } },
      { id: 'r3', type: 'load_cargo' },
      { id: 'r4', type: 'goto', params: { anchor: 'p2', speed: 0.6 } },
      { id: 'r5', type: 'goto', params: { anchor: 'unload1', speed: 0.6 } },
      { id: 'r6', type: 'unload_cargo' },
      { id: 'r7', type: 'back_to_start' },
    ],
  }),
  // L3 × 1
  buildUnit({
    id: 'BASE-XQ-05',
    title: '读取消防栓仪表',
    sceneId: 'SCN-XIAOQU-01',
    modelId: 'QUAD-GO2',
    level: 3,
    domain: '物业服务',
    summary: '巡检到消防栓处读取压力表，若正常就拍照记录并返航。',
    objectives: ['使用读取仪表积木', '结合条件判断积木执行动作'],
    safety: '巡检消防设备时放慢速度',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'p1', type: 'checkpoint', label: '1 号巡检点' },
      { id: 'meter1', type: 'meter', label: '消防栓仪表' },
      { id: 'p2', type: 'checkpoint', label: '2 号巡检点' },
      { id: 'p3', type: 'checkpoint', label: '3 号巡检点' },
      { id: 'box1', type: 'obstacle', label: '快递箱' },
    ],
    goal: { type: 'patrol_and_read', anchors: ['p1', 'meter1', 'p2', 'start'], photo_at: ['meter1'], recognize_at: [], read_meter_at: ['meter1'] },
    whitelist: ['start_task', 'goto', 'guard_obstacle_stop', 'read_meter', 'photo', 'if_do', 'if_else', 'wait', 'back_to_start', 'see_obstacle', 'set_var', 'change_var'],
    params: [quadSpeedParam(0.6), safetyDistParam(0.5)],
    seed: 20270305,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'goto', params: { anchor: 'p1', speed: 0.6 } },
      { id: 'b3', type: 'goto', params: { anchor: 'meter1', speed: 0.6 } },
      { id: 'b4', type: 'read_meter', params: { target: 'meter1' } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
      { id: 'r3', type: 'goto', params: { anchor: 'p1', speed: 0.6 } },
      { id: 'r4', type: 'goto', params: { anchor: 'meter1', speed: 0.6 } },
      { id: 'r5', type: 'read_meter', params: { target: 'meter1' } },
      { id: 'r6', type: 'if_do', params: { condition: 'meter_normal' }, children: [{ id: 'r6a', type: 'photo' }] },
      { id: 'r7', type: 'goto', params: { anchor: 'p2', speed: 0.6 } },
      { id: 'r8', type: 'goto', params: { anchor: 'p3', speed: 0.6 } },
      { id: 'r9', type: 'back_to_start' },
    ],
  }),
  // L4 × 1
  buildUnit({
    id: 'BASE-XQ-06',
    title: '夜间巡检与评分优化',
    sceneId: 'SCN-XIAOQU-01',
    modelId: 'QUAD-GO2',
    level: 4,
    domain: '物业服务',
    summary: '开启遇障停车等待临时障碍移开，完成全线巡检并权衡用时与安全权重。',
    objectives: ['应对临时移动障碍', '理解并调节多目标评分权重'],
    safety: '夜间遇到行人或障碍要先停下等待',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'p1', type: 'checkpoint', label: '1 号巡检点' },
      { id: 'meter1', type: 'meter', label: '消防栓仪表' },
      { id: 'p2', type: 'checkpoint', label: '2 号巡检点' },
      { id: 'p3', type: 'checkpoint', label: '3 号巡检点' },
      {
        id: 'box1',
        type: 'obstacle',
        label: '临时推车',
        position: [-2.55, 0.28, -0.2],
        size: [0.65, 0.56, 0.6],
        moving: { axis: 'x', amplitude: 0.05, periodS: 2, leaveAfterS: 7 },
      },
    ],
    goal: {
      type: 'patrol_and_read',
      anchors: ['p1', 'meter1', 'p2', 'p3', 'start'],
      photo_at: ['p1', 'p3'],
      recognize_at: [],
      read_meter_at: ['meter1'],
      require_guard: true,
    },
    whitelist: ['start_task', 'goto', 'guard_obstacle_stop', 'read_meter', 'photo', 'if_do', 'wait', 'repeat', 'back_to_start', 'set_var', 'change_var'],
    params: [quadSpeedParam(0.7, 0.2, 1.0), safetyDistParam(0.6, 0.2, 1.5)],
    seed: 20270306,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'guard_obstacle_stop', params: { safety_distance: 0.6 } },
      { id: 'b3', type: 'goto', params: { anchor: 'p1', speed: 0.7 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'guard_obstacle_stop', params: { safety_distance: 0.6 } },
      { id: 'r3', type: 'goto', params: { anchor: 'p1', speed: 0.7 } },
      { id: 'r4', type: 'photo' },
      { id: 'r5', type: 'goto', params: { anchor: 'meter1', speed: 0.7 } },
      { id: 'r6', type: 'read_meter', params: { target: 'meter1' } },
      { id: 'r7', type: 'goto', params: { anchor: 'p2', speed: 0.7 } },
      { id: 'r8', type: 'goto', params: { anchor: 'p3', speed: 0.7 } },
      { id: 'r9', type: 'photo' },
      { id: 'r10', type: 'back_to_start' },
    ],
  }),
];

const BASE_CAMPUS_UNITS: UnitBundle[] = [
  // L1 × 2
  buildUnit({
    id: 'BASE-XY-01',
    title: '走廊西口到旗台',
    sceneId: 'SCN-CAMPUS-01',
    modelId: 'QUAD-GO2',
    level: 1,
    domain: '智慧校园',
    summary: '让机器狗从起点走到走廊西口，再到旗台广场停下。',
    objectives: ['认识校园场景点位', '掌握两步顺序移动'],
    safety: '在校园通道内要慢速行走',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'p1', type: 'checkpoint', label: '走廊西口' },
      { id: 'p2', type: 'checkpoint', label: '旗台广场' },
    ],
    goal: { type: 'visit_in_order', anchors: ['p1', 'p2'], photo_at: [], recognize_at: [], read_meter_at: [] },
    whitelist: ['start_task', 'goto', 'stop', 'back_to_start'],
    params: [quadSpeedParam(0.5)],
    seed: 20270401,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
      { id: 'r3', type: 'goto', params: { anchor: 'p2', speed: 0.5 } },
    ],
  }),
  buildUnit({
    id: 'BASE-XY-02',
    title: '环绕操场巡逻',
    sceneId: 'SCN-CAMPUS-01',
    modelId: 'QUAD-GO2',
    level: 1,
    domain: '智慧校园',
    summary: '沿操场外圈依次经过四个点位，最后回到起点。',
    objectives: ['完成闭环路线编排', '避开中间的升旗台'],
    safety: '绕开升旗台，不碰撞雪糕筒',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'p1', type: 'checkpoint', label: '走廊西口' },
      { id: 'p2', type: 'checkpoint', label: '旗台广场' },
      { id: 'p3', type: 'checkpoint', label: '操场东角' },
      { id: 'p4', type: 'checkpoint', label: '器材室门前' },
    ],
    goal: { type: 'visit_in_order', anchors: ['p1', 'p2', 'p3', 'p4', 'start'], photo_at: [], recognize_at: [], read_meter_at: [] },
    whitelist: ['start_task', 'goto', 'back_to_start', 'stop'],
    params: [quadSpeedParam(0.6)],
    seed: 20270402,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'goto', params: { anchor: 'p1', speed: 0.6 } },
      { id: 'b3', type: 'goto', params: { anchor: 'p2', speed: 0.6 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'goto', params: { anchor: 'p1', speed: 0.6 } },
      { id: 'r3', type: 'goto', params: { anchor: 'p2', speed: 0.6 } },
      { id: 'r4', type: 'goto', params: { anchor: 'p3', speed: 0.6 } },
      { id: 'r5', type: 'goto', params: { anchor: 'p4', speed: 0.6 } },
      { id: 'r6', type: 'back_to_start' },
    ],
  }),
  // L2 × 2
  buildUnit({
    id: 'BASE-XY-03',
    title: '识别校园安全牌',
    sceneId: 'SCN-CAMPUS-01',
    modelId: 'QUAD-GO2',
    level: 2,
    domain: '智慧校园',
    summary: '走到台阶提示牌与安静提示牌前识别标志并拍照打卡。',
    objectives: ['学会使用识别标志积木', '到指定点位拍照留档'],
    safety: '经过教学楼保持低速礼让',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'sign_safe', type: 'sign', label: '小心台阶牌' },
      { id: 'p1', type: 'checkpoint', label: '走廊西口' },
      { id: 'sign_quiet', type: 'sign', label: '保持安静牌' },
      { id: 'p3', type: 'checkpoint', label: '操场东角' },
      { id: 'p4', type: 'checkpoint', label: '器材室门前' },
    ],
    goal: {
      type: 'patrol_and_read',
      anchors: ['sign_safe', 'sign_quiet', 'start'],
      photo_at: ['sign_safe', 'sign_quiet'],
      recognize_at: ['sign_safe', 'sign_quiet'],
      read_meter_at: [],
    },
    whitelist: ['start_task', 'goto', 'guard_obstacle_stop', 'recognize_sign', 'photo', 'wait', 'back_to_start'],
    params: [quadSpeedParam(0.6), safetyDistParam(0.5)],
    seed: 20270403,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'goto', params: { anchor: 'sign_safe', speed: 0.6 } },
      { id: 'b3', type: 'recognize_sign', params: { target: 'sign_safe' } },
      { id: 'b4', type: 'photo' },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
      { id: 'r3', type: 'goto', params: { anchor: 'sign_safe', speed: 0.6 } },
      { id: 'r4', type: 'recognize_sign', params: { target: 'sign_safe' } },
      { id: 'r5', type: 'photo' },
      { id: 'r6', type: 'goto', params: { anchor: 'p1', speed: 0.6 } },
      { id: 'r7', type: 'goto', params: { anchor: 'sign_quiet', speed: 0.6 } },
      { id: 'r8', type: 'recognize_sign', params: { target: 'sign_quiet' } },
      { id: 'r9', type: 'photo' },
      { id: 'r10', type: 'goto', params: { anchor: 'p3', speed: 0.6 } },
      { id: 'r11', type: 'goto', params: { anchor: 'p4', speed: 0.6 } },
      { id: 'r12', type: 'back_to_start' },
    ],
  }),
  buildUnit({
    id: 'BASE-XY-04',
    title: '图书角送书到教室',
    sceneId: 'SCN-CAMPUS-01',
    modelId: 'QUAD-GO2',
    level: 2,
    domain: '智慧校园',
    summary: '在图书角装好绘本箱，沿教学楼前通道送到科创教室卸货。',
    objectives: ['结合巡检路线完成校园搬运', '调整速度比较运送用时'],
    safety: '运送书箱时远离升旗台边缘',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'load1', type: 'load', label: '图书角' },
      { id: 'p3', type: 'checkpoint', label: '操场东角' },
      { id: 'unload1', type: 'unload', label: '科创教室' },
    ],
    goal: { type: 'transport_cargo', anchors: ['load1', 'unload1', 'start'], photo_at: [], recognize_at: [], read_meter_at: [], deliveries: 1 },
    whitelist: ['start_task', 'goto', 'load_cargo', 'unload_cargo', 'guard_obstacle_stop', 'back_to_start'],
    params: [quadSpeedParam(0.6), safetyDistParam(0.5)],
    seed: 20270404,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'goto', params: { anchor: 'load1', speed: 0.6 } },
      { id: 'b3', type: 'load_cargo' },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'goto', params: { anchor: 'load1', speed: 0.6 } },
      { id: 'r3', type: 'load_cargo' },
      { id: 'r4', type: 'goto', params: { anchor: 'p3', speed: 0.6 } },
      { id: 'r5', type: 'goto', params: { anchor: 'unload1', speed: 0.6 } },
      { id: 'r6', type: 'unload_cargo' },
      { id: 'r7', type: 'back_to_start' },
    ],
  }),
  // L3 × 1
  buildUnit({
    id: 'BASE-XY-05',
    title: '消防柜压力巡查',
    sceneId: 'SCN-CAMPUS-01',
    modelId: 'QUAD-GO2',
    level: 3,
    domain: '智慧校园',
    summary: '巡查灭火器压力表，用条件积木判断是否正常并拍照计数。',
    objectives: ['使用变量统计巡查点位', '掌握条件判断与仪表读取'],
    safety: '不要碰撞操场上的雪糕筒',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'p4', type: 'checkpoint', label: '器材室门前' },
      { id: 'meter_fire', type: 'meter', label: '灭火器压力表' },
      { id: 'p3', type: 'checkpoint', label: '操场东角' },
      { id: 'p1', type: 'checkpoint', label: '走廊西口' },
    ],
    goal: { type: 'patrol_and_read', anchors: ['p4', 'meter_fire', 'start'], photo_at: ['meter_fire'], recognize_at: [], read_meter_at: ['meter_fire'] },
    whitelist: ['start_task', 'goto', 'read_meter', 'photo', 'if_do', 'set_var', 'change_var', 'guard_obstacle_stop', 'back_to_start'],
    params: [quadSpeedParam(0.6), safetyDistParam(0.5)],
    seed: 20270405,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'set_var', params: { var_name: 'count', value: 0 } },
      { id: 'b3', type: 'goto', params: { anchor: 'p4', speed: 0.6 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'set_var', params: { var_name: 'count', value: 0 } },
      { id: 'r3', type: 'goto', params: { anchor: 'p4', speed: 0.6 } },
      { id: 'r4', type: 'goto', params: { anchor: 'meter_fire', speed: 0.6 } },
      { id: 'r5', type: 'read_meter', params: { target: 'meter_fire' } },
      {
        id: 'r6',
        type: 'if_do',
        params: { condition: 'meter_normal' },
        children: [
          { id: 'r6a', type: 'photo' },
          { id: 'r6b', type: 'change_var', params: { var_name: 'count', delta: 1 } },
        ],
      },
      { id: 'r7', type: 'goto', params: { anchor: 'p4', speed: 0.6 } },
      { id: 'r8', type: 'back_to_start' },
    ],
  }),
  // L4 × 1
  buildUnit({
    id: 'BASE-XY-06',
    title: '全校园综合巡检优化',
    sceneId: 'SCN-CAMPUS-01',
    modelId: 'QUAD-GO2',
    level: 4,
    domain: '智慧校园',
    summary: '开启安全距离保护，一次完成标志识别、仪表读取与拍照，调节评分权重分析策略。',
    objectives: ['综合运用多类感知与控制积木', '定量分析速度与安全权重对得分的影响'],
    safety: '全线保持遇障碍自动停车',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'sign_safe', type: 'sign', label: '小心台阶牌' },
      { id: 'p1', type: 'checkpoint', label: '走廊西口' },
      { id: 'sign_quiet', type: 'sign', label: '保持安静牌' },
      { id: 'p3', type: 'checkpoint', label: '操场东角' },
      { id: 'meter_fire', type: 'meter', label: '灭火器压力表' },
      { id: 'p4', type: 'checkpoint', label: '器材室门前' },
    ],
    goal: {
      type: 'patrol_and_read',
      anchors: ['sign_safe', 'p1', 'sign_quiet', 'meter_fire', 'start'],
      photo_at: ['sign_safe', 'meter_fire'],
      recognize_at: ['sign_safe', 'sign_quiet'],
      read_meter_at: ['meter_fire'],
      require_guard: true,
    },
    whitelist: ['start_task', 'goto', 'guard_obstacle_stop', 'recognize_sign', 'read_meter', 'photo', 'if_do', 'set_var', 'change_var', 'back_to_start'],
    params: [quadSpeedParam(0.7), safetyDistParam(0.5)],
    seed: 20270406,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
      { id: 'r3', type: 'goto', params: { anchor: 'sign_safe', speed: 0.7 } },
      { id: 'r4', type: 'recognize_sign', params: { target: 'sign_safe' } },
      { id: 'r5', type: 'photo' },
      { id: 'r6', type: 'goto', params: { anchor: 'p1', speed: 0.7 } },
      { id: 'r7', type: 'goto', params: { anchor: 'sign_quiet', speed: 0.7 } },
      { id: 'r8', type: 'recognize_sign', params: { target: 'sign_quiet' } },
      { id: 'r9', type: 'goto', params: { anchor: 'p3', speed: 0.7 } },
      { id: 'r10', type: 'goto', params: { anchor: 'meter_fire', speed: 0.7 } },
      { id: 'r11', type: 'read_meter', params: { target: 'meter_fire' } },
      { id: 'r12', type: 'photo' },
      { id: 'r13', type: 'goto', params: { anchor: 'p4', speed: 0.7 } },
      { id: 'r14', type: 'back_to_start' },
    ],
  }),
];

const BASE_WAREHOUSE_UNITS: UnitBundle[] = [
  // L1 × 1
  buildUnit({
    id: 'BASE-CC-01',
    title: '抓取第一个包裹',
    sceneId: 'SCN-WAREHOUSE-ARM-01',
    modelId: 'ARM-SO101',
    level: 1,
    domain: '智能物流',
    summary: '控制机械臂抓起红色包裹，放到红色分拣区，再回到初始姿态。',
    objectives: ['认识机械臂抓取与放下顺序', '调整抓取高度对准包裹'],
    safety: '不要去抓工作圆圈外面的货物',
    anchors: [
      { id: 'start', type: 'start', label: '底座' },
      { id: 'obj_red', type: 'object', label: '红色包裹' },
      { id: 'zone_red', type: 'target', label: '红色分拣区' },
    ],
    goal: {
      type: 'sort_objects',
      anchors: [],
      photo_at: [],
      recognize_at: [],
      read_meter_at: [],
      placements: { obj_red: 'zone_red' },
      require_reset_pose: true,
    },
    whitelist: ['start_task', 'move_above_object', 'move_to_target', 'pick', 'place', 'reset_pose'],
    params: [graspHeightParam(2, 0, 8)],
    seed: 20270501,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'move_above_object', params: { anchor: 'obj_red', arm_speed: 'medium' } },
      { id: 'b3', type: 'pick', params: { grasp_height_cm: 2 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'move_above_object', params: { anchor: 'obj_red', arm_speed: 'medium' } },
      { id: 'r3', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'r4', type: 'move_to_target', params: { anchor: 'zone_red', arm_speed: 'medium' } },
      { id: 'r5', type: 'place', params: { grasp_height_cm: 2 } },
      { id: 'r6', type: 'reset_pose' },
    ],
  }),
  // L2 × 3
  buildUnit({
    id: 'BASE-CC-02',
    title: '红蓝包裹双色分拣',
    sceneId: 'SCN-WAREHOUSE-ARM-01',
    modelId: 'ARM-SO101',
    level: 2,
    domain: '智能物流',
    summary: '把红色包裹和蓝色包裹分别放到对应的颜色分拣区。',
    objectives: ['连续完成两次抓取与放置', '对比不同高度对抓取成功的影响'],
    safety: '放下包裹后再去抓下一个',
    anchors: [
      { id: 'start', type: 'start', label: '底座' },
      { id: 'obj_red', type: 'object', label: '红色包裹' },
      { id: 'obj_blue', type: 'object', label: '蓝色包裹' },
      { id: 'zone_red', type: 'target', label: '红色分拣区' },
      { id: 'zone_blue', type: 'target', label: '蓝色分拣区' },
    ],
    goal: {
      type: 'sort_objects',
      anchors: [],
      photo_at: [],
      recognize_at: [],
      read_meter_at: [],
      placements: { obj_red: 'zone_red', obj_blue: 'zone_blue' },
      require_reset_pose: true,
    },
    whitelist: ['start_task', 'move_above_object', 'move_to_target', 'pick', 'place', 'reset_pose', 'recognize_color', 'photo'],
    params: [graspHeightParam(2, 0, 8)],
    seed: 20270502,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'move_above_object', params: { anchor: 'obj_red', arm_speed: 'medium' } },
      { id: 'b3', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'b4', type: 'move_to_target', params: { anchor: 'zone_red', arm_speed: 'medium' } },
      { id: 'b5', type: 'place', params: { grasp_height_cm: 2 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'move_above_object', params: { anchor: 'obj_red', arm_speed: 'medium' } },
      { id: 'r3', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'r4', type: 'move_to_target', params: { anchor: 'zone_red', arm_speed: 'medium' } },
      { id: 'r5', type: 'place', params: { grasp_height_cm: 2 } },
      { id: 'r6', type: 'move_above_object', params: { anchor: 'obj_blue', arm_speed: 'medium' } },
      { id: 'r7', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'r8', type: 'move_to_target', params: { anchor: 'zone_blue', arm_speed: 'medium' } },
      { id: 'r9', type: 'place', params: { grasp_height_cm: 2 } },
      { id: 'r10', type: 'reset_pose' },
    ],
  }),
  buildUnit({
    id: 'BASE-CC-03',
    title: '装货点到卸货点',
    sceneId: 'SCN-WAREHOUSE-01',
    modelId: 'QUAD-GO2',
    level: 2,
    domain: '智能物流',
    summary: '让机器狗在装货点装货，送到卸货点卸货后回到起点。',
    objectives: ['掌握搬运类积木', '体验仓库定点装卸流程'],
    safety: '绕开仓库中间的托盘货箱',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'load1', type: 'load', label: '装货点' },
      { id: 'unload1', type: 'unload', label: '卸货点' },
      { id: 'unload2', type: 'unload', label: '打包区' },
      { id: 'box1', type: 'obstacle', label: '托盘货箱' },
    ],
    goal: { type: 'transport_cargo', anchors: ['load1', 'unload1', 'start'], photo_at: [], recognize_at: [], read_meter_at: [], deliveries: 1 },
    whitelist: ['start_task', 'goto', 'load_cargo', 'unload_cargo', 'guard_obstacle_stop', 'back_to_start'],
    params: [quadSpeedParam(0.6), safetyDistParam(0.5)],
    seed: 20270503,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'goto', params: { anchor: 'load1', speed: 0.6 } },
      { id: 'b3', type: 'load_cargo' },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
      { id: 'r3', type: 'goto', params: { anchor: 'load1', speed: 0.6 } },
      { id: 'r4', type: 'load_cargo' },
      { id: 'r5', type: 'goto', params: { anchor: 'unload1', speed: 0.6 } },
      { id: 'r6', type: 'unload_cargo' },
      { id: 'r7', type: 'goto', params: { anchor: 'unload2', speed: 0.6 } },
      { id: 'r8', type: 'back_to_start' },
    ],
  }),
  buildUnit({
    id: 'BASE-CC-04',
    title: '循环往返运货两次',
    sceneId: 'SCN-WAREHOUSE-01',
    modelId: 'QUAD-GO2',
    level: 2,
    domain: '智能物流',
    summary: '使用重复积木，在装货点与卸货点之间连续运送 2 次货物。',
    objectives: ['用重复积木缩短程序', '比较速度变化对总用时的影响'],
    safety: '不要在走廊外执行装货和卸货',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'load1', type: 'load', label: '装货点' },
      { id: 'unload1', type: 'unload', label: '卸货点' },
      { id: 'unload2', type: 'unload', label: '打包区' },
      { id: 'box1', type: 'obstacle', label: '托盘货箱' },
    ],
    goal: { type: 'transport_cargo', anchors: ['load1', 'unload1', 'start'], photo_at: [], recognize_at: [], read_meter_at: [], deliveries: 2 },
    whitelist: ['start_task', 'goto', 'load_cargo', 'unload_cargo', 'repeat', 'guard_obstacle_stop', 'back_to_start'],
    params: [quadSpeedParam(0.7), safetyDistParam(0.5)],
    seed: 20270504,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      {
        id: 'b2',
        type: 'repeat',
        params: { times: 2 },
        children: [
          { id: 'b2a', type: 'goto', params: { anchor: 'load1', speed: 0.7 } },
          { id: 'b2b', type: 'load_cargo' },
        ],
      },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      {
        id: 'r2',
        type: 'repeat',
        params: { times: 2 },
        children: [
          { id: 'r2a', type: 'goto', params: { anchor: 'load1', speed: 0.7 } },
          { id: 'r2b', type: 'load_cargo' },
          { id: 'r2c', type: 'goto', params: { anchor: 'unload1', speed: 0.7 } },
          { id: 'r2d', type: 'unload_cargo' },
        ],
      },
      { id: 'r3', type: 'goto', params: { anchor: 'unload2', speed: 0.7 } },
      { id: 'r4', type: 'back_to_start' },
    ],
  }),
  // L3 × 1
  buildUnit({
    id: 'BASE-CC-05',
    title: '颜色识别智能分拣',
    sceneId: 'SCN-WAREHOUSE-ARM-01',
    modelId: 'ARM-SO101',
    level: 3,
    domain: '智能物流',
    summary: '先识别包裹颜色，再用条件分支将红、蓝、绿三件包裹送入对应区域。',
    objectives: ['结合识别颜色与如果-否则分支', '对照阅读自动生成的 Python 代码'],
    safety: '识别前先将夹爪移到包裹正上方',
    anchors: [
      { id: 'start', type: 'start', label: '底座' },
      { id: 'obj_red', type: 'object', label: '红色包裹' },
      { id: 'obj_blue', type: 'object', label: '蓝色包裹' },
      { id: 'obj_green', type: 'object', label: '绿色包裹' },
      { id: 'zone_red', type: 'target', label: '红色分拣区' },
      { id: 'zone_blue', type: 'target', label: '蓝色分拣区' },
      { id: 'zone_green', type: 'target', label: '绿色分拣区' },
    ],
    goal: {
      type: 'sort_objects',
      anchors: [],
      photo_at: [],
      recognize_at: ['obj_red', 'obj_blue', 'obj_green'],
      read_meter_at: [],
      placements: { obj_red: 'zone_red', obj_blue: 'zone_blue', obj_green: 'zone_green' },
      require_reset_pose: true,
    },
    whitelist: ['start_task', 'move_above_object', 'move_to_target', 'pick', 'place', 'reset_pose', 'recognize_color', 'if_do', 'if_else', 'set_var', 'change_var'],
    params: [graspHeightParam(2, 0, 8)],
    seed: 20270505,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'move_above_object', params: { anchor: 'obj_red', arm_speed: 'medium' } },
      { id: 'b3', type: 'recognize_color', params: { target: 'obj_red' } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'move_above_object', params: { anchor: 'obj_red', arm_speed: 'fast' } },
      { id: 'r3', type: 'recognize_color', params: { target: 'obj_red' } },
      {
        id: 'r4',
        type: 'if_else',
        params: { condition: 'color_is_red' },
        children: [
          { id: 'r4a', type: 'pick', params: { grasp_height_cm: 2 } },
          { id: 'r4b', type: 'move_to_target', params: { anchor: 'zone_red', arm_speed: 'fast' } },
          { id: 'r4c', type: 'place', params: { grasp_height_cm: 2 } },
        ],
        elseChildren: [{ id: 'r4d', type: 'reset_pose' }],
      },
      { id: 'r5', type: 'move_above_object', params: { anchor: 'obj_blue', arm_speed: 'fast' } },
      { id: 'r6', type: 'recognize_color', params: { target: 'obj_blue' } },
      { id: 'r7', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'r8', type: 'move_to_target', params: { anchor: 'zone_blue', arm_speed: 'fast' } },
      { id: 'r9', type: 'place', params: { grasp_height_cm: 2 } },
      { id: 'r10', type: 'move_above_object', params: { anchor: 'obj_green', arm_speed: 'fast' } },
      { id: 'r11', type: 'recognize_color', params: { target: 'obj_green' } },
      { id: 'r12', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'r13', type: 'move_to_target', params: { anchor: 'zone_green', arm_speed: 'fast' } },
      { id: 'r14', type: 'place', params: { grasp_height_cm: 2 } },
      { id: 'r15', type: 'reset_pose' },
    ],
  }),
  // L4 × 1
  buildUnit({
    id: 'BASE-CC-06',
    title: '仓储盘点与调度优化',
    sceneId: 'SCN-WAREHOUSE-01',
    modelId: 'QUAD-GO2',
    level: 4,
    domain: '智能物流',
    summary: '开启遇障停车，识别货架标签拍照并完成 2 次运送，调整评分权重比较效率。',
    objectives: ['在存在误识别概率下设计复核流程', '通过权重滑块比较速度与安全策略'],
    safety: '货架区严禁碰撞货箱',
    anchors: [
      { id: 'start', type: 'start', label: '起点' },
      { id: 'load1', type: 'load', label: '装货点' },
      { id: 'sign_zone', type: 'sign', label: '货架标签' },
      { id: 'unload1', type: 'unload', label: '卸货点' },
      { id: 'unload2', type: 'unload', label: '打包区' },
      { id: 'box1', type: 'obstacle', label: '托盘货箱' },
    ],
    goal: {
      type: 'transport_cargo',
      anchors: ['load1', 'sign_zone', 'unload1', 'start'],
      photo_at: ['sign_zone'],
      recognize_at: ['sign_zone'],
      read_meter_at: [],
      deliveries: 2,
      require_guard: true,
    },
    whitelist: ['start_task', 'goto', 'load_cargo', 'unload_cargo', 'recognize_sign', 'photo', 'repeat', 'if_do', 'guard_obstacle_stop', 'back_to_start'],
    params: [quadSpeedParam(0.8), safetyDistParam(0.5)],
    misdetectRate: 0.15,
    seed: 20270506,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'guard_obstacle_stop', params: { safety_distance: 0.5 } },
      { id: 'r3', type: 'goto', params: { anchor: 'load1', speed: 0.8 } },
      { id: 'r4', type: 'load_cargo' },
      { id: 'r5', type: 'goto', params: { anchor: 'sign_zone', speed: 0.8 } },
      { id: 'r6', type: 'recognize_sign', params: { target: 'sign_zone' } },
      { id: 'r7', type: 'photo' },
      { id: 'r8', type: 'goto', params: { anchor: 'unload1', speed: 0.8 } },
      { id: 'r9', type: 'unload_cargo' },
      { id: 'r10', type: 'goto', params: { anchor: 'load1', speed: 0.8 } },
      { id: 'r11', type: 'load_cargo' },
      { id: 'r12', type: 'goto', params: { anchor: 'unload1', speed: 0.8 } },
      { id: 'r13', type: 'unload_cargo' },
      { id: 'r14', type: 'goto', params: { anchor: 'unload2', speed: 0.8 } },
      { id: 'r15', type: 'back_to_start' },
    ],
  }),
];

const BASE_LIVING_UNITS: UnitBundle[] = [
  // L1 × 2
  buildUnit({
    id: 'BASE-KT-01',
    title: '积木放回收纳盒',
    sceneId: 'SCN-LIVING-ARM-01',
    modelId: 'ARM-SO101',
    level: 1,
    domain: '家庭服务',
    summary: '帮妈妈整理书桌，把红色积木抓起放进玩具收纳盒。',
    objectives: ['熟悉桌面机械臂基本积木', '完成单件物品收纳'],
    safety: '轻拿轻放，最后回到初始姿态',
    anchors: [
      { id: 'start', type: 'start', label: '底座' },
      { id: 'obj_block', type: 'object', label: '红色积木' },
      { id: 'zone_box1', type: 'target', label: '玩具收纳盒' },
    ],
    goal: { type: 'sort_objects', anchors: [], photo_at: [], recognize_at: [], read_meter_at: [], placements: { obj_block: 'zone_box1' }, require_reset_pose: true },
    whitelist: ['start_task', 'move_above_object', 'move_to_target', 'pick', 'place', 'reset_pose'],
    params: [graspHeightParam(2, 0, 8)],
    seed: 20270601,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'move_above_object', params: { anchor: 'obj_block', arm_speed: 'medium' } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'move_above_object', params: { anchor: 'obj_block', arm_speed: 'medium' } },
      { id: 'r3', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'r4', type: 'move_to_target', params: { anchor: 'zone_box1', arm_speed: 'medium' } },
      { id: 'r5', type: 'place', params: { grasp_height_cm: 2 } },
      { id: 'r6', type: 'reset_pose' },
    ],
  }),
  buildUnit({
    id: 'BASE-KT-02',
    title: '客厅绕茶几巡视',
    sceneId: 'SCN-LIVING-01',
    modelId: 'QUAD-GO2',
    level: 1,
    domain: '家庭服务',
    summary: '从充电桩出发，绕开茶几依次巡视沙发旁、阳台窗边和书柜前。',
    objectives: ['按顺时针绕行家具', '最后回到充电桩'],
    safety: '小心不要撞到中间的矮茶几',
    anchors: [
      { id: 'start', type: 'start', label: '充电桩' },
      { id: 'p1', type: 'checkpoint', label: '沙发旁' },
      { id: 'p2', type: 'checkpoint', label: '阳台窗边' },
      { id: 'p3', type: 'checkpoint', label: '书柜前' },
    ],
    goal: { type: 'visit_in_order', anchors: ['p1', 'p2', 'p3', 'start'], photo_at: [], recognize_at: [], read_meter_at: [] },
    whitelist: ['start_task', 'goto', 'stop', 'back_to_start'],
    params: [quadSpeedParam(0.5)],
    seed: 20270602,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
      { id: 'r3', type: 'goto', params: { anchor: 'p2', speed: 0.5 } },
      { id: 'r4', type: 'goto', params: { anchor: 'p3', speed: 0.5 } },
      { id: 'r5', type: 'back_to_start' },
    ],
  }),
  // L2 × 2
  buildUnit({
    id: 'BASE-KT-03',
    title: '整理书桌三件套',
    sceneId: 'SCN-LIVING-ARM-01',
    modelId: 'ARM-SO101',
    level: 2,
    domain: '家庭服务',
    summary: '将积木、橡皮和魔方依次放进对应的三个收纳盒并拍照。',
    objectives: ['规划多物品整理顺序', '精准控制抓取与放下高度'],
    safety: '每次只抓一件物品',
    anchors: [
      { id: 'start', type: 'start', label: '底座' },
      { id: 'obj_block', type: 'object', label: '红色积木' },
      { id: 'obj_eraser', type: 'object', label: '蓝色橡皮' },
      { id: 'obj_cube', type: 'object', label: '绿色魔方' },
      { id: 'zone_box1', type: 'target', label: '玩具收纳盒' },
      { id: 'zone_box2', type: 'target', label: '文具收纳盒' },
      { id: 'zone_box3', type: 'target', label: '益智收纳盒' },
    ],
    goal: {
      type: 'sort_objects',
      anchors: [],
      photo_at: [],
      recognize_at: [],
      read_meter_at: [],
      placements: { obj_block: 'zone_box1', obj_eraser: 'zone_box2', obj_cube: 'zone_box3' },
      require_reset_pose: true,
    },
    whitelist: ['start_task', 'move_above_object', 'move_to_target', 'pick', 'place', 'reset_pose', 'photo'],
    params: [graspHeightParam(2, 0, 8)],
    seed: 20270603,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'move_above_object', params: { anchor: 'obj_block', arm_speed: 'medium' } },
      { id: 'b3', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'b4', type: 'move_to_target', params: { anchor: 'zone_box1', arm_speed: 'medium' } },
      { id: 'b5', type: 'place', params: { grasp_height_cm: 2 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'move_above_object', params: { anchor: 'obj_block', arm_speed: 'fast' } },
      { id: 'r3', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'r4', type: 'move_to_target', params: { anchor: 'zone_box1', arm_speed: 'fast' } },
      { id: 'r5', type: 'place', params: { grasp_height_cm: 2 } },
      { id: 'r6', type: 'move_above_object', params: { anchor: 'obj_eraser', arm_speed: 'fast' } },
      { id: 'r7', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'r8', type: 'move_to_target', params: { anchor: 'zone_box2', arm_speed: 'fast' } },
      { id: 'r9', type: 'place', params: { grasp_height_cm: 2 } },
      { id: 'r10', type: 'move_above_object', params: { anchor: 'obj_cube', arm_speed: 'fast' } },
      { id: 'r11', type: 'pick', params: { grasp_height_cm: 2 } },
      { id: 'r12', type: 'move_to_target', params: { anchor: 'zone_box3', arm_speed: 'fast' } },
      { id: 'r13', type: 'place', params: { grasp_height_cm: 2 } },
      { id: 'r14', type: 'reset_pose' },
    ],
  }),
  buildUnit({
    id: 'BASE-KT-04',
    title: '寻找客厅红皮球',
    sceneId: 'SCN-LIVING-01',
    modelId: 'QUAD-GO2',
    level: 2,
    domain: '家庭服务',
    summary: '让机器狗巡视客厅，在阳台窗边找到红色皮球并拍照报告。',
    objectives: ['使用检测到物体与拍照积木', '安全绕过家具'],
    safety: '室内巡视保持 0.4 米以上安全距离',
    anchors: [
      { id: 'start', type: 'start', label: '充电桩' },
      { id: 'p1', type: 'checkpoint', label: '沙发旁' },
      { id: 'obj_ball', type: 'object', label: '红色皮球' },
      { id: 'p3', type: 'checkpoint', label: '书柜前' },
    ],
    goal: {
      type: 'patrol_and_read',
      anchors: ['p1', 'obj_ball', 'start'],
      photo_at: ['obj_ball'],
      recognize_at: ['obj_ball'],
      read_meter_at: [],
    },
    whitelist: ['start_task', 'goto', 'guard_obstacle_stop', 'detect_object', 'photo', 'back_to_start'],
    params: [quadSpeedParam(0.5), safetyDistParam(0.4)],
    seed: 20270604,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'guard_obstacle_stop', params: { safety_distance: 0.4 } },
      { id: 'b3', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'guard_obstacle_stop', params: { safety_distance: 0.4 } },
      { id: 'r3', type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
      { id: 'r4', type: 'goto', params: { anchor: 'obj_ball', speed: 0.5 } },
      { id: 'r5', type: 'detect_object', params: { target: 'obj_ball' } },
      { id: 'r6', type: 'photo' },
      { id: 'r7', type: 'goto', params: { anchor: 'p3', speed: 0.5 } },
      { id: 'r8', type: 'back_to_start' },
    ],
  }),
  // L3 × 1
  buildUnit({
    id: 'BASE-KT-05',
    title: '按颜色找蓝色水杯',
    sceneId: 'SCN-LIVING-01',
    modelId: 'QUAD-GO2',
    level: 3,
    domain: '家庭服务',
    summary: '检查沙发旁物品颜色，如果是蓝色水杯就拍照提醒主人喝水。',
    objectives: ['用条件判断区分不同颜色物体', '查看对应的 Python 代码结构'],
    safety: '不要碰到沙发和茶几',
    anchors: [
      { id: 'start', type: 'start', label: '充电桩' },
      { id: 'obj_cup', type: 'object', label: '蓝色水杯' },
      { id: 'obj_ball', type: 'object', label: '红色皮球' },
      { id: 'p3', type: 'checkpoint', label: '书柜前' },
    ],
    goal: {
      type: 'patrol_and_read',
      anchors: ['obj_cup', 'obj_ball', 'start'],
      photo_at: ['obj_cup'],
      recognize_at: ['obj_cup', 'obj_ball'],
      read_meter_at: [],
    },
    whitelist: ['start_task', 'goto', 'recognize_color', 'photo', 'if_do', 'if_else', 'guard_obstacle_stop', 'back_to_start'],
    params: [quadSpeedParam(0.6), safetyDistParam(0.4)],
    seed: 20270605,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'goto', params: { anchor: 'obj_cup', speed: 0.6 } },
      { id: 'b3', type: 'recognize_color', params: { target: 'obj_cup' } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'goto', params: { anchor: 'obj_cup', speed: 0.6 } },
      { id: 'r3', type: 'recognize_color', params: { target: 'obj_cup' } },
      { id: 'r4', type: 'if_do', params: { condition: 'color_is_blue' }, children: [{ id: 'r4a', type: 'photo' }] },
      { id: 'r5', type: 'goto', params: { anchor: 'obj_ball', speed: 0.6 } },
      { id: 'r6', type: 'recognize_color', params: { target: 'obj_ball' } },
      { id: 'r7', type: 'goto', params: { anchor: 'p3', speed: 0.6 } },
      { id: 'r8', type: 'back_to_start' },
    ],
  }),
  // L4 × 1
  buildUnit({
    id: 'BASE-KT-06',
    title: '居家收纳与安全巡护',
    sceneId: 'SCN-LIVING-01',
    modelId: 'QUAD-GO2',
    level: 4,
    domain: '家庭服务',
    summary: '开启安全距离保护，将玄关篮物品运往收纳角，顺路拍照巡视阳台并回充。',
    objectives: ['设计复合巡护与搬运流程', '调节自动得分权重评估方案'],
    safety: '室内载货运行须开启遇障停车',
    anchors: [
      { id: 'start', type: 'start', label: '充电桩' },
      { id: 'load1', type: 'load', label: '玄关篮' },
      { id: 'p2', type: 'checkpoint', label: '阳台窗边' },
      { id: 'unload1', type: 'unload', label: '收纳角' },
    ],
    goal: {
      type: 'transport_cargo',
      anchors: ['load1', 'p2', 'unload1', 'start'],
      photo_at: ['p2'],
      recognize_at: [],
      read_meter_at: [],
      deliveries: 1,
      require_guard: true,
    },
    whitelist: ['start_task', 'goto', 'load_cargo', 'unload_cargo', 'photo', 'guard_obstacle_stop', 'wait', 'back_to_start'],
    params: [quadSpeedParam(0.7), safetyDistParam(0.4)],
    seed: 20270606,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: 'guard_obstacle_stop', params: { safety_distance: 0.4 } },
    ],
    refBlocks: [
      { id: 'r1', type: 'start_task' },
      { id: 'r2', type: 'guard_obstacle_stop', params: { safety_distance: 0.4 } },
      { id: 'r3', type: 'goto', params: { anchor: 'load1', speed: 0.7 } },
      { id: 'r4', type: 'load_cargo' },
      { id: 'r5', type: 'goto', params: { anchor: 'p2', speed: 0.7 } },
      { id: 'r6', type: 'photo' },
      { id: 'r7', type: 'goto', params: { anchor: 'unload1', speed: 0.7 } },
      { id: 'r8', type: 'unload_cargo' },
      { id: 'r9', type: 'back_to_start' },
    ],
  }),
];

// ============================================================================
// 二、扩展场景课程包 PACK-SCN-PARK-1.0（公园巡检，8 个单元）
// ============================================================================

const PARK_UNITS: UnitBundle[] = [
  ['PARK-01', '初探柳岸观景台', 1, ['p1'], [], [], []],
  ['PARK-02', '公园环湖路线', 2, ['p1', 'p2', 'p3', 'start'], ['p2'], [], []],
  ['PARK-03', '爱护花草宣传巡查', 2, ['sign_eco', 'p1', 'p2'], ['sign_eco'], ['sign_eco'], []],
  ['PARK-04', '读取空气气象仪', 2, ['p1', 'meter_air', 'p2'], ['meter_air'], [], ['meter_air']],
  ['PARK-05', '绕开修剪枝堆', 2, ['p1', 'p2', 'p3', 'bypass_n', 'start'], ['p3'], [], []],
  ['PARK-06', '凉亭驿站送水', 2, ['load1', 'unload1'], [], [], []],
  ['PARK-07', '条件判断生态打卡', 3, ['sign_eco', 'p1', 'meter_air', 'p2'], ['meter_air'], ['sign_eco'], ['meter_air']],
  ['PARK-08', '全园智慧巡护优化', 4, ['sign_eco', 'p1', 'meter_air', 'p2', 'p3', 'bypass_n', 'start'], ['p1', 'p2', 'p3'], ['sign_eco'], ['meter_air']],
].map((row, idx) => {
  const [id, title, level, anchors, photoAt, recAt, meterAt] = row as [
    string,
    string,
    DifficultyLevel,
    string[],
    string[],
    string[],
    string[],
  ];
  const isDelivery = id === 'PARK-06';
  const refBlocks: Program['blocks'] = [{ id: 'r0', type: 'start_task' }];
  if (level >= 2) refBlocks.push({ id: 'rg', type: 'guard_obstacle_stop', params: { safety_distance: 0.45 } });
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    if (a === 'start') {
      refBlocks.push({ id: `ra${i}`, type: 'back_to_start' });
    } else {
      refBlocks.push({ id: `ra${i}`, type: 'goto', params: { anchor: a, speed: 0.7 } });
    }
    if (isDelivery && a === 'load1') refBlocks.push({ id: `rl${i}`, type: 'load_cargo' });
    if (isDelivery && a === 'unload1') refBlocks.push({ id: `ru${i}`, type: 'unload_cargo' });
    if (recAt.includes(a)) refBlocks.push({ id: `rr${i}`, type: 'recognize_sign', params: { target: a } });
    if (meterAt.includes(a)) refBlocks.push({ id: `rm${i}`, type: 'read_meter', params: { target: a } });
    if (photoAt.includes(a)) refBlocks.push({ id: `rp${i}`, type: 'photo' });
  }
  return buildUnit({
    id,
    title,
    packId: 'PACK-SCN-PARK-1.0',
    sceneId: 'SCN-PARK-01',
    modelId: 'QUAD-GO2',
    level,
    domain: '生态环保',
    summary: `在公园环湖步道完成「${title}」巡检任务。`,
    objectives: ['熟悉生态公园语义点位', '安全绕开池塘与障碍'],
    safety: '机器狗要远离生态池塘边缘',
    anchors: [
      { id: 'start', type: 'start', label: '公园南门' },
      { id: 'sign_eco', type: 'sign', label: '爱护花草牌' },
      { id: 'p1', type: 'checkpoint', label: '柳岸观景台' },
      { id: 'meter_air', type: 'meter', label: '空气气象仪' },
      { id: 'p2', type: 'checkpoint', label: '八角凉亭' },
      { id: 'p3', type: 'checkpoint', label: '草坪广场' },
      { id: 'bypass_n', type: 'checkpoint', label: '林荫小道' },
      { id: 'load1', type: 'load', label: '补给站' },
      { id: 'unload1', type: 'unload', label: '凉亭驿站' },
      ...(id === 'PARK-05' || id === 'PARK-08'
        ? [{ id: 'box1', type: 'obstacle' as const, label: '修剪枝堆' }]
        : []),
    ],
    goal: {
      type: isDelivery ? 'transport_cargo' : 'patrol_and_read',
      anchors,
      photo_at: photoAt,
      recognize_at: recAt,
      read_meter_at: meterAt,
      deliveries: isDelivery ? 1 : undefined,
      require_guard: level === 4,
    },
    whitelist: [
      'start_task',
      'goto',
      'guard_obstacle_stop',
      'photo',
      'recognize_sign',
      'read_meter',
      'load_cargo',
      'unload_cargo',
      'repeat',
      'if_do',
      'back_to_start',
    ],
    params: [quadSpeedParam(0.7), safetyDistParam(0.45)],
    seed: 20270701 + idx,
    initialBlocks: [{ id: 'b1', type: 'start_task' }],
    refBlocks,
  });
});

// ============================================================================
// 三、P1 增项机型课程包 PACK-BOT-MICRODUCK-1.0（YQ MicroDuck 双足，8 个单元）
// ============================================================================

const MICRODUCK_UNITS: UnitBundle[] = [
  ['DUCK-01', '小鸭客厅见面礼', 'SCN-LIVING-01', 1, ['p1'], ['duck_nod']],
  ['DUCK-02', '开心拍翼巡沙发', 'SCN-LIVING-01', 1, ['p1', 'p2'], ['duck_flap']],
  ['DUCK-03', '阳台问好拍照', 'SCN-LIVING-01', 2, ['p1', 'p2', 'start'], ['duck_greet']],
  ['DUCK-04', '校园走廊迎宾员', 'SCN-CAMPUS-01', 1, ['p1'], ['duck_nod', 'duck_flap']],
  ['DUCK-05', '旗台礼仪小使者', 'SCN-CAMPUS-01', 2, ['p1', 'p2'], ['duck_greet']],
  ['DUCK-06', '书柜寻物互动', 'SCN-LIVING-01', 2, ['p1', 'p2', 'p3', 'start'], ['duck_nod']],
  ['DUCK-07', '校园标志礼貌播报', 'SCN-CAMPUS-01', 3, ['sign_safe', 'p1', 'p2'], ['duck_greet']],
  ['DUCK-08', '双足全线巡游优化', 'SCN-CAMPUS-01', 4, ['p1', 'p2', 'p3', 'p4', 'start'], ['duck_nod', 'duck_flap', 'duck_greet']],
].map((row, idx) => {
  const [id, title, sceneId, level, anchors, actions] = row as [
    string,
    string,
    string,
    DifficultyLevel,
    string[],
    string[],
  ];
  const refBlocks: Program['blocks'] = [{ id: 'r0', type: 'start_task' }];
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    if (a === 'start') {
      if (sceneId === 'SCN-LIVING-01' && anchors[i - 1] === 'p2') {
        refBlocks.push({ id: `rmid${i}`, type: 'goto', params: { anchor: 'p3', speed: 0.5 } });
      }
      refBlocks.push({ id: `ra${i}`, type: 'back_to_start' });
    } else {
      refBlocks.push({ id: `ra${i}`, type: 'goto', params: { anchor: a, speed: 0.5 } });
    }
    if (i === 0) {
      for (const act of actions) {
        refBlocks.push({ id: `act_${act}`, type: act });
      }
    }
  }
  return buildUnit({
    id,
    title,
    packId: 'PACK-BOT-MICRODUCK-1.0',
    sceneId,
    modelId: 'BIPED-MICRODUCK',
    level,
    domain: '互动陪伴',
    summary: `控制 YQ MicroDuck 双足机器人完成「${title}」并展示专属动作。`,
    objectives: ['体验双足机器人步行特点', '学会组合机型动作积木'],
    safety: '小鸭走得慢，转弯要稳稳的',
    anchors: [
      { id: 'start', type: 'start', label: sceneId === 'SCN-LIVING-01' ? '充电桩' : '起点' },
      { id: 'p1', type: 'checkpoint', label: sceneId === 'SCN-LIVING-01' ? '沙发旁' : '走廊西口' },
      { id: 'p2', type: 'checkpoint', label: sceneId === 'SCN-LIVING-01' ? '阳台窗边' : '旗台广场' },
      { id: 'p3', type: 'checkpoint', label: sceneId === 'SCN-LIVING-01' ? '书柜前' : '操场东角' },
      ...(sceneId === 'SCN-CAMPUS-01'
        ? [
            { id: 'p4', type: 'checkpoint' as const, label: '器材室门前' },
            { id: 'sign_safe', type: 'sign' as const, label: '小心台阶牌' },
          ]
        : []),
    ],
    goal: {
      type: 'interact_and_greet',
      anchors,
      photo_at: [],
      recognize_at: [],
      read_meter_at: [],
      required_actions: actions,
    },
    whitelist: ['start_task', 'goto', 'duck_nod', 'duck_flap', 'duck_greet', 'photo', 'wait', 'repeat', 'if_do', 'guard_obstacle_stop', 'back_to_start'],
    params: [{ name: 'speed', label: '速度', block: 'goto', min: 0.2, max: 0.6, default: 0.5, step: 0.1, unit: 'm/s' }],
    seed: 20270801 + idx,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: actions[0] },
    ],
    refBlocks,
  });
});

// ============================================================================
// 四、P1 增项机型课程包 PACK-BOT-FENGHUOLUN-1.0（YQ 风火轮双轮，8 个单元）
// ============================================================================

const FENGHUOLUN_UNITS: UnitBundle[] = [
  ['FHL-01', '风火轮安全闪灯出发', 'SCN-WAREHOUSE-01', 1, ['load1'], ['fhl_flash'], false],
  ['FHL-02', '原地旋转展示', 'SCN-XIAOQU-01', 1, ['p1'], ['fhl_spin'], false],
  ['FHL-03', '仓储高速运送', 'SCN-WAREHOUSE-01', 2, ['load1', 'unload1', 'start'], ['fhl_flash'], true],
  ['FHL-04', '小区快速三点巡航', 'SCN-XIAOQU-01', 2, ['p1', 'p2', 'p3', 'start'], ['fhl_boost'], false],
  ['FHL-05', '校园环道巡航闪灯', 'SCN-CAMPUS-01', 2, ['p1', 'p2', 'p3', 'p4', 'start'], ['fhl_flash', 'fhl_boost'], false],
  ['FHL-06', '仓库双趟极速配送', 'SCN-WAREHOUSE-01', 2, ['load1', 'unload1', 'start'], ['fhl_boost'], true],
  ['FHL-07', '智能避障与闪灯预警', 'SCN-XIAOQU-01', 3, ['p1', 'p2', 'p3', 'start'], ['fhl_flash', 'fhl_spin'], false],
  ['FHL-08', '高机动巡检评分挑战', 'SCN-WAREHOUSE-01', 4, ['load1', 'unload1', 'start'], ['fhl_flash', 'fhl_boost'], true],
].map((row, idx) => {
  const [id, title, sceneId, level, anchors, actions, isDelivery] = row as [
    string,
    string,
    string,
    DifficultyLevel,
    string[],
    string[],
    boolean,
  ];
  const deliveries = id === 'FHL-06' || id === 'FHL-08' ? 2 : isDelivery ? 1 : undefined;
  const refBlocks: Program['blocks'] = [
    { id: 'r0', type: 'start_task' },
    ...actions.map((a) => ({ id: `act_${a}`, type: a })),
  ];
  if (isDelivery) {
    const loopCount = deliveries ?? 1;
    for (let k = 0; k < loopCount; k++) {
      refBlocks.push({ id: `rl1_${k}`, type: 'goto', params: { anchor: 'load1', speed: 1.0 } });
      refBlocks.push({ id: `rl2_${k}`, type: 'load_cargo' });
      refBlocks.push({ id: `ru1_${k}`, type: 'goto', params: { anchor: 'unload1', speed: 1.0 } });
      refBlocks.push({ id: `ru2_${k}`, type: 'unload_cargo' });
    }
    refBlocks.push({ id: 'ru_exit', type: 'goto', params: { anchor: 'unload2', speed: 1.0 } });
    refBlocks.push({ id: 'rb', type: 'back_to_start' });
  } else {
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      refBlocks.push(a === 'start' ? { id: `rb${i}`, type: 'back_to_start' } : { id: `rg${i}`, type: 'goto', params: { anchor: a, speed: 1.0 } });
    }
  }
  return buildUnit({
    id,
    title,
    packId: 'PACK-BOT-FENGHUOLUN-1.0',
    sceneId,
    modelId: 'WHEEL-FHL',
    level,
    domain: sceneId === 'SCN-WAREHOUSE-01' ? '智能物流' : '物业服务',
    summary: `驾驶 YQ 风火轮双轮机器人完成「${title}」。`,
    objectives: ['对比双轮与四足的机动速度', '在高速巡航时开启警示灯与安全保护'],
    safety: '高速行驶前先打开警示灯',
    anchors:
      sceneId === 'SCN-WAREHOUSE-01'
        ? [
            { id: 'start', type: 'start', label: '起点' },
            { id: 'load1', type: 'load', label: '装货点' },
            { id: 'unload1', type: 'unload', label: '卸货点' },
            { id: 'unload2', type: 'unload', label: '打包区' },
            { id: 'box1', type: 'obstacle', label: '托盘货箱' },
          ]
        : sceneId === 'SCN-CAMPUS-01'
          ? [
              { id: 'start', type: 'start', label: '起点' },
              { id: 'p1', type: 'checkpoint', label: '走廊西口' },
              { id: 'p2', type: 'checkpoint', label: '旗台广场' },
              { id: 'p3', type: 'checkpoint', label: '操场东角' },
              { id: 'p4', type: 'checkpoint', label: '器材室门前' },
            ]
          : [
              { id: 'start', type: 'start', label: '起点' },
              { id: 'p1', type: 'checkpoint', label: '1 号巡检点' },
              { id: 'p2', type: 'checkpoint', label: '2 号巡检点' },
              { id: 'p3', type: 'checkpoint', label: '3 号巡检点' },
              { id: 'box1', type: 'obstacle', label: '快递箱' },
            ],
    goal: {
      type: isDelivery ? 'transport_cargo' : 'visit_in_order',
      anchors,
      photo_at: [],
      recognize_at: [],
      read_meter_at: [],
      deliveries,
      required_actions: actions,
    },
    whitelist: ['start_task', 'goto', 'load_cargo', 'unload_cargo', 'fhl_spin', 'fhl_flash', 'fhl_boost', 'repeat', 'guard_obstacle_stop', 'photo', 'if_do', 'back_to_start'],
    params: [{ name: 'speed', label: '速度', block: 'goto', min: 0.3, max: 1.4, default: 0.9, step: 0.1, unit: 'm/s' }, safetyDistParam(0.6)],
    seed: 20270901 + idx,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: actions[0] },
    ],
    refBlocks,
  });
});

export const BASE_UNITS: UnitBundle[] = [
  ...BASE_WAREHOUSE_UNITS,
  ...BASE_LIVING_UNITS,
  ...BASE_XIAOQU_UNITS,
  ...BASE_CAMPUS_UNITS,
];

export const ALL_UNITS: UnitBundle[] = [
  ...BASE_UNITS,
  ...PARK_UNITS,
  ...MICRODUCK_UNITS,
  ...FENGHUOLUN_UNITS,
];

export const UNIT_MAP: Record<string, UnitBundle> = Object.fromEntries(
  ALL_UNITS.map((u) => [u.task.unit_id, u]),
);

export function getUnitBundle(unitId: string): UnitBundle | undefined {
  return UNIT_MAP[unitId];
}

export interface TrainedReplayData {
  unit_id: string;
  source: string;
  duration_s: number;
  collisions: number;
  photos: number;
  frames: TrajectoryFrame[];
}

const replayCache = new Map<string, TrainedReplayData>();

/**
 * RT-11 / ST-10：生成并缓存“完整仿真预训练参考结果”回放轨迹
 * 略高于默认教学速度（模拟强化学习最优策略，如 BASE-XQ-03 约 41 秒 vs 学生默认 48 秒）。
 */
export interface SemesterPlanTemplate {
  template_id: 'grade_3_4' | 'grade_5_6' | 'junior_high';
  title: string;
  grade_band: string;
  total_lessons: number;
  policy_alignment: string;
  description: string;
  lessons: Array<{
    lesson_no: number;
    title: string;
    unit_id: string;
    level: DifficultyLevel;
    enable_python_view: boolean;
    focus_point: string;
  }>;
}

/**
 * PRD V2.0 TE-21：新课标 & 广东省中小学人工智能教育“2+1”方案一键学期套餐
 */
export const SEMESTER_PLAN_TEMPLATES: SemesterPlanTemplate[] = [
  {
    template_id: 'grade_3_4',
    title: '三四年级 10 课时 · 具身智能启蒙与感知控制',
    grade_band: '三、四年级（第二学段）',
    total_lessons: 10,
    policy_alignment: '教育部义务教育信息科技新课标（第二学段） + 广东省中小学 AI 教育“2+1”方案小学中段',
    description: '面向小学三四年级零基础学生，从顺序指令、坐标点位、避障规则到机械臂抓取启蒙，10 课时覆盖 4 大核心场景。',
    lessons: [
      { lesson_no: 1, title: '第 1 课时 · 初识四足机器狗：门岗到车棚', unit_id: 'BASE-XQ-01', level: 1, enable_python_view: false, focus_point: '认识起点与顺序执行' },
      { lesson_no: 2, title: '第 2 课时 · 校园导览初体验：走廊西口到旗台', unit_id: 'BASE-XY-01', level: 1, enable_python_view: false, focus_point: '多点位直线规划' },
      { lesson_no: 3, title: '第 3 课时 · 校园环线巡逻与返回起点', unit_id: 'BASE-XY-02', level: 1, enable_python_view: false, focus_point: '闭合路线与安全回航' },
      { lesson_no: 4, title: '第 4 课时 · 认识机械臂：抓取第一个包裹', unit_id: 'BASE-CC-01', level: 1, enable_python_view: false, focus_point: '三维抓取高度调参' },
      { lesson_no: 5, title: '第 5 课时 · 智慧小管家：积木放回收纳盒', unit_id: 'BASE-KT-01', level: 1, enable_python_view: false, focus_point: '桌面机械臂精准放置' },
      { lesson_no: 6, title: '第 6 课时 · 家庭安全巡视：客厅绕茶几', unit_id: 'BASE-KT-02', level: 1, enable_python_view: false, focus_point: '绕障路线规划' },
      { lesson_no: 7, title: '第 7 课时 · 避障安全距离实验：绕开快递箱', unit_id: 'BASE-XQ-02', level: 2, enable_python_view: false, focus_point: '控制变量法对比三次结果' },
      { lesson_no: 8, title: '第 8 课时 · 小区多点巡检与自动拍照', unit_id: 'BASE-XQ-03', level: 2, enable_python_view: false, focus_point: '巡检拍照任务闭环' },
      { lesson_no: 9, title: '第 9 课时 · 视觉初探：识别校园安全标识牌', unit_id: 'BASE-XY-03', level: 2, enable_python_view: false, focus_point: '图像识别积木应用' },
      { lesson_no: 10, title: '第 10 课时 · 期末综合挑战：整理书桌三件套', unit_id: 'BASE-KT-03', level: 2, enable_python_view: false, focus_point: '多物品有序分拣展示' },
    ],
  },
  {
    template_id: 'grade_5_6',
    title: '五六年级 10 课时 · 过程与控制及智能调度',
    grade_band: '五、六年级（第三学段）',
    total_lessons: 10,
    policy_alignment: '教育部义务教育信息科技新课标（第三学段·过程与控制） + 广东省 AI 教育“2+1”方案小学高段',
    description: '围绕“输入—计算—输出”闭环控制、循环搬运、视觉颜色识别与参数调优设计，高阶课时可选开启 Python 代码对照。',
    lessons: [
      { lesson_no: 1, title: '第 1 课时 · 避障参数控制：绕开快递箱', unit_id: 'BASE-XQ-02', level: 2, enable_python_view: false, focus_point: '安全距离与速度权衡' },
      { lesson_no: 2, title: '第 2 课时 · 社区安防闭环：巡检三个点位', unit_id: 'BASE-XQ-03', level: 2, enable_python_view: false, focus_point: '多点位巡检与三次参数对比' },
      { lesson_no: 3, title: '第 3 课时 · 智慧物流：驿站快递运送', unit_id: 'BASE-XQ-04', level: 2, enable_python_view: false, focus_point: '装卸点状态约束' },
      { lesson_no: 4, title: '第 4 课时 · 校园标识视觉识别巡逻', unit_id: 'BASE-XY-03', level: 2, enable_python_view: false, focus_point: '标志识别与拍照留档' },
      { lesson_no: 5, title: '第 5 课时 · 智慧校园：图书角送书到教室', unit_id: 'BASE-XY-04', level: 2, enable_python_view: false, focus_point: '校园搬运闭环任务' },
      { lesson_no: 6, title: '第 6 课时 · 机械臂双色包裹智能分拣', unit_id: 'BASE-CC-02', level: 2, enable_python_view: false, focus_point: '多目标颜色分类放置' },
      { lesson_no: 7, title: '第 7 课时 · 智慧仓储：装货点到卸货点', unit_id: 'BASE-CC-03', level: 2, enable_python_view: false, focus_point: '工业仓储搬运协议' },
      { lesson_no: 8, title: '第 8 课时 · 循环算法提效：往返运货两次', unit_id: 'BASE-CC-04', level: 2, enable_python_view: true, focus_point: 'repeat 循环与 Python 对照初识' },
      { lesson_no: 9, title: '第 9 课时 · 家庭视觉搜寻：寻找客厅红皮球', unit_id: 'BASE-KT-04', level: 2, enable_python_view: true, focus_point: '颜色感知定位' },
      { lesson_no: 10, title: '第 10 课时 · 传感器读数进阶：读取消防栓仪表', unit_id: 'BASE-XQ-05', level: 3, enable_python_view: true, focus_point: '仪表读取与条件分支实战' },
    ],
  },
  {
    template_id: 'junior_high',
    title: '初中 10 课时 · 具身智能算法、Python 衔接与多目标优化',
    grade_band: '初中（第四学段 · 7–9 年级）',
    total_lessons: 10,
    policy_alignment: '教育部义务教育信息科技新课标（第四学段·智能系统） + 广东省 AI 教育“2+1”方案初中及白名单赛事衔接',
    description: '全学期默认开启「积木 / Python 代码实时对照」，覆盖条件分支、循环变量、传感器判别、动态障碍等待与多目标评分权重优化。',
    lessons: [
      { lesson_no: 1, title: '第 1 课时 · 物流搬运建模与 Python 代码映射', unit_id: 'BASE-XQ-04', level: 2, enable_python_view: true, focus_point: '积木语句与 Python API 一一对照' },
      { lesson_no: 2, title: '第 2 课时 · 循环调度与代码结构分析', unit_id: 'BASE-CC-04', level: 3, enable_python_view: true, focus_point: 'for 循环效率与路径缩短' },
      { lesson_no: 3, title: '第 3 课时 · 传感器反馈与仪表状态判别', unit_id: 'BASE-XQ-05', level: 3, enable_python_view: true, focus_point: 'read_meter 与 if 条件分支' },
      { lesson_no: 4, title: '第 4 课时 · 校园消防柜压力自动巡查系统', unit_id: 'BASE-XY-05', level: 3, enable_python_view: true, focus_point: '多点传感采集与异常响应' },
      { lesson_no: 5, title: '第 5 课时 · 机械臂视觉分拣条件分支算法', unit_id: 'BASE-CC-05', level: 3, enable_python_view: true, focus_point: 'if_else 双路分拣控制' },
      { lesson_no: 6, title: '第 6 课时 · 居家视觉目标检索与状态变量', unit_id: 'BASE-KT-05', level: 3, enable_python_view: true, focus_point: '视觉条件检索与变量计数' },
      { lesson_no: 7, title: '第 7 课时 · 动态避障与多目标评分优化', unit_id: 'BASE-XQ-06', level: 4, enable_python_view: true, focus_point: '动态障碍等待与权重博弈' },
      { lesson_no: 8, title: '第 8 课时 · 全校园综合巡检系统级优化', unit_id: 'BASE-XY-06', level: 4, enable_python_view: true, focus_point: '速度/安全/耗时多指标权衡' },
      { lesson_no: 9, title: '第 9 课时 · 智慧仓储盘点与调度优化实战', unit_id: 'BASE-CC-06', level: 4, enable_python_view: true, focus_point: '高并发工业物流策略' },
      { lesson_no: 10, title: '第 10 课时 · 综合项目答辩：居家收纳与安全巡护', unit_id: 'BASE-KT-06', level: 4, enable_python_view: true, focus_point: '综合系统设计与大屏展演答辩' },
    ],
  },
];

export function getSemesterPlanTemplate(templateId: string): SemesterPlanTemplate | undefined {
  return SEMESTER_PLAN_TEMPLATES.find((t) => t.template_id === templateId);
}

export function getTrainedReplay(unitId: string, overrideSceneId?: string | null): TrainedReplayData | null {
  const key = `${unitId}::${overrideSceneId ?? ''}`;
  const cached = replayCache.get(key);
  if (cached) return cached;

  const bundle = getUnitBundle(unitId);
  if (!bundle || !bundle.task.replay.trajectory) return null;

  const sceneId = overrideSceneId ?? bundle.task.scene.scene_id;
  const scene = getSceneDefinition(sceneId);
  const backend = new LightweightKinematicBackend();
  backend.loadScene(scene, bundle.task.scene.anchors);

  const fastParams: Record<string, number> = {};
  for (const p of bundle.task.params) {
    if (p.name === 'speed') {
      // 训练好的策略速度略快约 18%，不超过上限
      fastParams.speed = Math.min(p.max, Math.round(p.default * 1.18 * 100) / 100);
    } else {
      fastParams[p.name] = p.default;
    }
  }

  const res = backend.executeProgram(bundle.task, bundle.referenceProgram, fastParams, {
    seed: bundle.task.seed,
  });

  const data: TrainedReplayData = {
    unit_id: unitId,
    source: '标准示范参考轨迹',
    duration_s: res.durationS,
    collisions: res.hadCollision ? 1 : 0,
    photos: res.photosCount,
    frames: res.frames,
  };
  replayCache.set(key, data);
  return data;
}
