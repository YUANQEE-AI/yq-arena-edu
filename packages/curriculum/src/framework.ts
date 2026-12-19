import type { EmbodiedModuleId } from '@yq-edu/shared';

export interface CurriculumDimension {
  id: EmbodiedModuleId;
  order: number;
  name: string;
  enName: string;
  focus: string;
  keyTopics: string[];
}

export interface AgeTierOverview {
  tier: string;
  grades: string;
  ageRange: string;
  hoursBaseline: string;
  subjectAnchor: string;
  operationStyle: string;
  redline: string;
  outcome: string;
}

export interface SampleLessonDigest {
  code: string;
  gradeBand: string;
  title: string;
  robotBody: string;
  scene: string;
  corePrinciples: string[];
  hookStory: string;
  ethicsTakeaway: string;
}

export interface VirtualLabPillar {
  id: string;
  title: string;
  summary: string;
  metric: string;
}

/**
 * 面向初高中无真机实训教室沉淀的具身智能 3D 虚拟仿真课程总纲。
 * 保留五维知识框架与六阶学段映射（兼容既有全学段课程库），突出纯浏览器零硬件 3D 探究。
 */
export const CURRICULUM_FRAMEWORK = {
  theme: '看、想、动：以 3D 虚拟仿真掌握具身智能闭环',
  subtitle: '面向初高中无真机教室的纯浏览器具身智能虚拟仿真课程体系',
  publisher: '珠海元企科技有限公司（YUANQEE）',
  academicSupport: '暨南大学可信空间计算与具身智能实验室',
  secondaryFocus: {
    targetGrades: '初中 7–9 年级 / 高中 10–12 年级',
    hardwareMode: '零真机依赖（纯浏览器 3D 仿真 + 确定性运动学内核）',
    defaultDualView: 'L3–L4 课程默认开启「积木 ↔ Python 实时对照」',
    positioning: '在无实体机器人条件下，通过可重复、可量化、可回放的 3D 虚拟实验完成传感器建模、控制闭环、Python 逻辑映射与多目标工程权衡训练。',
  },
  virtualLabPillars: [
    {
      id: 'sim_first',
      title: '零真机 3D 虚拟实验台',
      summary: '浏览器直接运行确定性运动学与逆运动学仿真，45–90 席机房零硬件采购与耗损成本即可同步实验。',
      metric: '48 个单元 · 4 类虚拟本体',
    },
    {
      id: 'sensor_vis',
      title: '实时传感器与物理约束可视化',
      summary: '内置 3D 激光雷达扫掠扇面、障碍锁定射线与机械臂垂直对准激光，把抽象测距与工作空间边界转为直观数字。',
      metric: 'LiDAR + IK 激光实时遥测',
    },
    {
      id: 'python_bridge',
      title: '积木 ↔ Python 双向实时对照',
      summary: '初中进阶与高中课时默认并排展示高亮同步的 Python 控制流代码，无缝衔接新课标《数据与计算》与赛事编程。',
      metric: 'L3–L4 默认双视图联动',
    },
    {
      id: 'scientific_loop',
      title: '单步调试与单变量对照复盘',
      summary: '支持实验前预测、逐块单步执行、1×/2×/4× 倍速回放及双屏参考轨迹对比，培养严谨的工程实验方法。',
      metric: '10× 确定性可复现验证',
    },
  ] satisfies VirtualLabPillar[],
  principles: [
    '以「感知—判断—行动—反馈」为主线，用 3D 物理现象与量化遥测替代纯理论讲授。',
    '无真机探究式实验：先预测结果、再单变量调参、再对比回放，建立工程实证思维。',
    '积木与文本双向桥接：L3–L4 默认开启 Python 实时对照，兼顾课堂上手效率与算法进阶。',
    '坚持人机协同中的人类主导原则，确定性安全护栏优先级永远高于效率优化。',
  ],
  fiveDimensions: [
    {
      id: 'embodiment' as EmbodiedModuleId,
      order: 1,
      name: '身体与物理世界',
      enName: 'Embodiment & Physics',
      focus: '通过虚拟本体模型理解结构与功能对应关系、自由度、运动学工作空间与制动惯性',
      keyTopics: ['轮式/四足/机械臂/双足构型适配', '关节自由度与 IK 可达空间', '质心、平衡、惯性与制动距离'],
    },
    {
      id: 'perception' as EmbodiedModuleId,
      order: 2,
      name: '多模态环境感知',
      enName: 'Perception',
      focus: '理解虚拟激光测距、颜色视觉、仪表读数如何转化为数字编码与状态判定条件',
      keyTopics: ['激光测距与距离数字编码', 'RGB 颜色特征与识别阈值', '多传感器互补与误判过滤'],
    },
    {
      id: 'control' as EmbodiedModuleId,
      order: 3,
      name: '规划与控制决策',
      enName: 'Planning & Control',
      focus: '掌握顺序控制、条件分支、循环调度、路径规划与闭环状态机设计',
      keyTopics: ['感知—决策—执行控制闭环', '安全距离与巡航速度权衡', '条件分支、循环与有限状态机'],
    },
    {
      id: 'learning' as EmbodiedModuleId,
      order: 4,
      name: '具身学习与仿真',
      enName: 'Embodied AI & Learning',
      focus: '在零硬件仿真环境中通过对照实验、指标权重与轨迹对比理解系统优化',
      keyTopics: ['单变量对照与双屏轨迹复盘', '采样质量、置信度与偏差分析', '多目标权重优化与仿真迁移'],
    },
    {
      id: 'ethics' as EmbodiedModuleId,
      order: 5,
      name: '协同应用与安全伦理',
      enName: 'Collaboration & Safety',
      focus: '在社区、校园、仓储、救援与康养仿真场景中建立安全红线与工程伦理意识',
      keyTopics: ['确定性安全护栏防失控', '公共空间隐私保护规范', '自主可控与人类主导原则'],
    },
  ] satisfies CurriculumDimension[],
  sixTiers: [
    {
      tier: '选配 L0',
      grades: '小学 1–2 年级',
      ageRange: '6–8 岁',
      hoursBaseline: '6 课时 / 学年',
      subjectAnchor: '数字设备体验与安全习惯',
      operationStyle: '纯图形点选、无代码、离线内网',
      redline: '不写文字代码，禁用开放式对话模型',
      outcome: '区分生物与机器人，养成公共场所人机安全习惯',
    },
    {
      tier: '第一阶 Tier 1',
      grades: '小学 3–4 年级',
      ageRange: '8–10 岁',
      hoursBaseline: '≥ 6 课时 / 学年',
      subjectAnchor: '信息科技《数据与编码》、科学（力与运动）',
      operationStyle: '情境导学 + 基础顺序积木 + 直观参数档位',
      redline: '控制专业术语难度，不引入复杂公式与开放式生成模型',
      outcome: '理解距离与颜色的数字编码，建立「看—想—动」闭环认知',
    },
    {
      tier: '第二阶 Tier 2',
      grades: '小学 5–6 年级',
      ageRange: '10–12 岁',
      hoursBaseline: '≥ 10 课时 / 学年',
      subjectAnchor: '信息科技《身边的算法》《过程与控制》',
      operationStyle: '单层条件积木 + 精确参数滑块 + 样本与对照实验',
      redline: '以图形化积木为主，不要求手写文本代码，禁用开放式生成模型',
      outcome: '用积木验证过程控制，解决速度与安全的双变量权衡',
    },
    {
      tier: '第三阶 Tier 3',
      grades: '初一（7 年级）',
      ageRange: '12–13 岁',
      hoursBaseline: '每两周 1 课时',
      subjectAnchor: '坐标系、有理数、监督学习基本流程',
      operationStyle: '条件循环积木 + 状态机 + 识别与误判检验',
      redline: '不涉及微积分与矩阵推导，不留存未成年人声纹',
      outcome: '能搭建状态机闭环，辨识传感器误判与指令歧义',
    },
    {
      tier: '第四阶 Tier 4',
      grades: '初二主阵地（初三选修）',
      ageRange: '13–14 岁',
      hoursBaseline: '每两周 1 课时',
      subjectAnchor: '初中物理力学/光学、《物联网实践》',
      operationStyle: '进阶积木闭环 + 默认 Python 实时对照',
      redline: '不涉及深度学习底层框架编写',
      outcome: '掌握多传感互补与协同调度，衔接文本编程思维',
    },
    {
      tier: '第五阶 Tier 5',
      grades: '高一主阵地',
      ageRange: '15–16 岁',
      hoursBaseline: '每两周 1 课时',
      subjectAnchor: '牛顿力学、向量、《数据与计算》Python',
      operationStyle: '引导原理实验 + Python 逻辑对照与多目标权重调优',
      redline: '遵循高中信息科技课标边界，不引入大学工科超纲推导',
      outcome: '理解控制约束、算力延迟权衡与确定性安全护栏',
    },
    {
      tier: '第六阶 Tier 6',
      grades: '高二主阵地（高三竞赛）',
      ageRange: '16–17 岁',
      hoursBaseline: '每两周 1 课时',
      subjectAnchor: '概率统计、《人工智能初步》、系统优化',
      operationStyle: '开放课题攻关 + 指标权重实验 + 四维伦理审查',
      redline: '兼顾物理约束、工程权衡与安全伦理规范',
      outcome: '具备系统工程权衡能力与负责任的 AI 创新视野',
    },
  ] satisfies AgeTierOverview[],
  sampleLessons: [
    {
      code: 'M1',
      gradeBand: '初中 7 年级（无真机入门）',
      title: '激光测距与制动边界：社区通道动态避障实验',
      robotBody: '四足巡检机器狗（QUAD-GO2）',
      scene: '智慧社区主干道（3D 仿真）',
      corePrinciples: ['三维坐标与航向角变换', 'LiDAR 距离数字化编码', '速度、惯性与安全制动距离耦合'],
      hookStory: '无需购买实体机器狗，在 3D 虚拟通道内复现直线碰撞与守卫停等，直观定量验证“看见障碍 ≠ 能够刹停”。',
      ethicsTakeaway: '公共通道中安全距离属于硬性约束，任何效率指标都不可覆盖安全阈值。',
    },
    {
      code: 'M2',
      gradeBand: '初中 7–8 年级（算法与感知）',
      title: '运动学可达空间：六轴机械臂视觉分拣闭环',
      robotBody: '桌面协作机械臂（ARM-SO101）',
      scene: '智慧仓储分拣台（3D 仿真）',
      corePrinciples: ['多自由度逆运动学（IK）约束', 'RGB 颜色数值区间分类', '条件分支与有效高度阈值控制'],
      hookStory: '在虚拟实验台中观察夹爪垂直激光与抓取高度偏差，理解“偏高抓空、偏低碰台”背后的几何与阈值边界。',
      ethicsTakeaway: '工业分拣设备需设置物理/软件安全围栏，提升良率的同时保护操作员安全。',
    },
    {
      code: 'M3',
      gradeBand: '初中 8–9 年级（Python 衔接）',
      title: '循环调度与仪表识别：校园消防巡查状态机',
      robotBody: '四足巡检机器狗（QUAD-GO2）',
      scene: '智慧校园走廊（3D 仿真）',
      corePrinciples: ['read_meter 仪表数值采集', 'if/else 条件状态转移', '积木结构与 Python API 实时映射'],
      hookStory: '将重复往返的巡检路线抽象为循环与条件状态机，对照右侧 Python 代码完成从图形化到文本编程的过渡。',
      ethicsTakeaway: '消防与安防巡检需严格校验传感器异常值，避免漏报与误报带来安全隐患。',
    },
    {
      code: 'H1',
      gradeBand: '高中 高一（系统约束）',
      title: '动态行人冲突消解与确定性安全护栏',
      robotBody: '四足巡检机器狗（QUAD-GO2）',
      scene: '夜间社区混合通道（3D 仿真）',
      corePrinciples: ['动态障碍物相对运动等待', '确定性安全护栏（一票否决权）', 'Python 控制流与事件日志溯源'],
      hookStory: '面对不可预测的移动行人，验证“主动停等礼让 + 通道清空续行”如何在零碰撞与限时完工之间求得可行解。',
      ethicsTakeaway: '自主系统的底层安全规则必须由确定性代码硬编码约束，不可交由黑箱模型随意覆盖。',
    },
    {
      code: 'H2',
      gradeBand: '高中 高二（工程权衡）',
      title: '多目标权重优化：全场景巡检调度 Pareto 权衡',
      robotBody: '多机型协同虚拟仿真库',
      scene: '校园 / 仓储 / 社区综合场景',
      corePrinciples: ['完成度 / 用时 / 无碰撞加权评分模型', '单变量控制法与双屏轨迹对比', '系统工程伦理与隐私边界审查'],
      hookStory: '在有限课时内通过调整评价权重与速度/路径策略，对比多轮仿真回放数据，量化分析效率提升与安全裕度的权衡。',
      ethicsTakeaway: '负责任的 AI 工程不仅追求最优得分，还须兼顾可解释性、数据本地化与公共隐私边界。',
    },
  ] satisfies SampleLessonDigest[],
  pacingModels: {
    guided45: [
      { phase: '情境导入', minutes: '5 分钟', desc: '呈现真实应用场景与环境约束，明确本课 3D 虚拟实验目标。' },
      { phase: '看·想·动原理课', minutes: '8 分钟', desc: '讲解核心物理与控制原理并完成实验前预测，建立变量假设。' },
      { phase: '分层实践调试', minutes: '20 分钟', desc: '按单变量控制原则搭建程序与调参，对照 Python 代码与 3D 传感器实时观测。' },
      { phase: '综合验收与投屏', minutes: '7 分钟', desc: '提交最终方案，通过大屏双轨回放对比典型成功轨迹与异常案例。' },
      { phase: '测验与思辨', minutes: '5 分钟', desc: '完成原理巩固测验获取本课徽章，开展安全边界与工程伦理讨论。' },
    ],
    inquiry45: [
      { phase: '工程问题导入', minutes: '4 分钟', desc: '分析真实场景中的多目标约束（效率、安全、稳定性）与评价权重。' },
      { phase: '原理对照实验', minutes: '14 分钟', desc: '完成实验前预测并运行基准方案，结合 Python 代码与 3D 轨迹定位瓶颈。' },
      { phase: '开放优化攻坚', minutes: '20 分钟', desc: '自主重构路径、条件守卫与指标权重，多轮迭代比较回放数据。' },
      { phase: '复盘与伦理思辨', minutes: '7 分钟', desc: '对比大屏最优方案与风险案例，完成原理测验与伦理审查讨论。' },
    ],
  },
};
