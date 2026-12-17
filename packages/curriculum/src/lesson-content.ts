import type {
  DifficultyLevel,
  EmbodiedModuleId,
  GoalSpec,
  LessonContent,
  RobotModelId,
} from '@yq-edu/shared';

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

/**
 * 源自《具身智能教学体系大纲》《中小学具身智能3D仿真线上课程体系全景方案（V2.0）》
 * 与《分年龄层具身智能3D仿真课程精细化拆分方案（V2.0）》的核心课程架构总览。
 */
export const CURRICULUM_FRAMEWORK = {
  theme: '机器人怎样学会看、想、动',
  subtitle: '以「感知（看）— 判断（想）— 行动（动）— 反馈」为主线的具身智能课程体系',
  publisher: '珠海元企科技有限公司（YUANQEE）',
  academicSupport: '暨南大学可信空间计算与具身智能实验室',
  principles: [
    '以「感知—判断—行动—反馈」为主线，不以干巴巴的工具操作代替原理学习。',
    '做中学：先预测、再动手、再比较，一次只改一个条件。',
    '坚持「人机协同中的人类主导」，任何场景下生命安全高于任务效率。',
    '严格分龄：小学段禁用开放式生成对话并降维术语；初中强化逻辑检验与监督学习；高中强化系统权衡与确定性安全护栏。',
  ],
  fiveDimensions: [
    {
      id: 'embodiment' as EmbodiedModuleId,
      order: 1,
      name: '身体与物理世界',
      enName: 'Embodiment & Physics',
      focus: '认识不同机器人的身体结构与物理规律，理解「结构决定功能」',
      keyTopics: ['轮式/四足/机械臂/双足构型适配', '关节数量与运动范围', '重心、平衡、惯性与摩擦力'],
    },
    {
      id: 'perception' as EmbodiedModuleId,
      order: 2,
      name: '多模态环境感知',
      enName: 'Perception',
      focus: '看懂传感器如何把现实世界的距离、颜色、温度和力气变成数字编码',
      keyTopics: ['激光测距与距离数字编码', '颜色与目标识别', '触觉/力控区间与多传感器互补'],
    },
    {
      id: 'control' as EmbodiedModuleId,
      order: 3,
      name: '规划与控制决策',
      enName: 'Planning & Control',
      focus: '从顺序指令、条件判断到路径规划与闭环控制，让机器人学会做决定',
      keyTopics: ['感知—决策—执行闭环', '安全距离与速度权衡', '条件分支、循环与有限状态机'],
    },
    {
      id: 'learning' as EmbodiedModuleId,
      order: 4,
      name: '具身学习与仿真',
      enName: 'Embodied AI & Learning',
      focus: '通过对照实验、样本采集与仿真训练理解数据如何驱动机器人变聪明',
      keyTopics: ['单变量对照与回放复盘', '数据样本质量与偏差', '多目标权重优化与仿真迁移'],
    },
    {
      id: 'ethics' as EmbodiedModuleId,
      order: 5,
      name: '协同应用与安全伦理',
      enName: 'Collaboration & Safety',
      focus: '在校园、社区、工厂、救援与养老等真实场景中建立安全边界与责任意识',
      keyTopics: ['人机共融安全护栏', '隐私区域保护', '自主可控与人类主导原则'],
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
      redline: '不堆砌英文缩写与复杂公式，禁用开放式生成模型',
      outcome: '理解距离/颜色变数字编码，建立「看—想—动」闭环直觉',
    },
    {
      tier: '第二阶 Tier 2',
      grades: '小学 5–6 年级',
      ageRange: '10–12 岁',
      hoursBaseline: '≥ 10 课时 / 学年',
      subjectAnchor: '信息科技《身边的算法》《过程与控制》',
      operationStyle: '单层条件积木 + 精确参数滑块 + 样本与对照实验',
      redline: '不强行手敲复杂文本代码，禁用开放式生成模型',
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
      operationStyle: '进阶积木闭环 + 只读 Python 实时对照',
      redline: '不强制手写深度学习训练框架',
      outcome: '掌握多传感互补与协同调度，衔接文本编程思维',
    },
    {
      tier: '第五阶 Tier 5',
      grades: '高一主阵地',
      ageRange: '15–16 岁',
      hoursBaseline: '每两周 1 课时',
      subjectAnchor: '牛顿力学、向量、《数据与计算》Python',
      operationStyle: '引导原理实验 + Python 逻辑对照与多目标权重调优',
      redline: '避免普通高中通识班大学工科化超纲',
      outcome: '理解控制约束、算力延迟权衡与确定性安全护栏',
    },
    {
      tier: '第六阶 Tier 6',
      grades: '高二主阵地（高三竞赛）',
      ageRange: '16–17 岁',
      hoursBaseline: '每两周 1 课时',
      subjectAnchor: '概率统计、《人工智能初步》、系统优化',
      operationStyle: '开放课题攻关 + 指标权重实验 + 四维伦理审查',
      redline: '不脱离真实物理约束与伦理底线空谈算法',
      outcome: '具备系统工程权衡能力与负责任的 AI 创新视野',
    },
  ] satisfies AgeTierOverview[],
  sampleLessons: [
    {
      code: 'L2',
      gradeBand: '小学 3–4 年级',
      title: '不撞人的秘密：智慧药房里的“激光眼”',
      robotBody: '轮式配送机器人',
      scene: '智慧医院社区药房',
      corePrinciples: ['距离变数字编码（《数据与编码》）', '感知—决策—执行闭环', '看见了 ≠ 刹得住（速度与安全权衡）'],
      hookStory: '高峰期药房人来人往、地面刚拖过水，送药机器人既要避开慢行老人，又不能原地卡死超时。',
      ethicsTakeaway: '医院和公共场所中，生命安全永远高于送达速度。',
    },
    {
      code: 'L3',
      gradeBand: '小学 3–4 年级',
      title: '温柔的钢铁手：不捏碎番茄的力控魔法',
      robotBody: '桌面协作机械臂',
      scene: '生鲜果蔬质检分拣线',
      corePrinciples: ['关节数量与活动空间', '力气刻度安全绿区（太轻滑落、太重捏碎）', '颜色变数字编码分拣红青番茄'],
      hookStory: '机械臂能举起汽车门，却容易把番茄捏爆。怎样让它像人手一样既拿得稳又不伤果蔬？',
      ethicsTakeaway: '柔性自动化减少农产品损耗，帮助人从重复劳动中解放出来。',
    },
    {
      code: 'M2',
      gradeBand: '初中 7 年级',
      title: '地震废墟生命线：机器狗的智能搜救闭环',
      robotBody: '四足搜救机器狗',
      scene: '地震废墟与地下管廊',
      corePrinciples: ['非结构化地形步态切换', '姿态倾角防翻保护', '红外温区筛选（35–39℃ 剔除 75℃ 蒸汽管误报）'],
      hookStory: '轮式小车一进碎石堆就被砖块卡死，而四足机器狗面对矮梁和高温暖气管，必须靠严谨逻辑零误报找人。',
      ethicsTakeaway: '高危救灾不能盲信单一传感器，严谨的逻辑边界是生命保障。',
    },
    {
      code: 'M3',
      gradeBand: '初中 7 年级',
      title: '万亩茶园护卫队：无人机三维航线与风扰控制',
      robotBody: '多旋翼植保无人机',
      scene: '山地生态茶园',
      corePrinciples: ['三维坐标与仿地飞行（相对树冠高度）', '识别置信度过滤枯叶干扰', '低电断点返航安全余量'],
      hookStory: '山地梯田高低起伏，固定绝对高度飞到山顶会直接撞山；如何只给病树精准打药并平安返航？',
      ethicsTakeaway: '精准植保减少农药污染，飞行必须遵守低空安全规范。',
    },
    {
      code: 'H5',
      gradeBand: '高中 高一',
      title: '让大模型长出“手脚”：人形机器人的居家养老照护',
      robotBody: '双足人形机器人',
      scene: '智慧居家养老公寓',
      corePrinciples: ['双足质心与支撑面平衡', '大模型规划 + 底层控制解耦', '确定性代码安全护栏防幻觉（防烫、验药、跌倒禁拖拽）'],
      hookStory: '接入大模型的机器人听懂了“拿温水和降压药”，却可能伸手太远摔倒或拿错药瓶。如何用硬编码护栏守住底线？',
      ethicsTakeaway: '大模型提供灵活性，确定性规则守住安全底线，医疗与跌倒处置必须坚持人类主导。',
    },
  ] satisfies SampleLessonDigest[],
  pacingModels: {
    guided45: [
      { phase: '情境导入', minutes: '5 分钟', desc: '抛出真实生活/工程难题，观察 3D 场景中的障碍与约束，领取任务卡。' },
      { phase: '看·想·动原理课', minutes: '8 分钟', desc: '讲清本课核心具身原理，完成「动手前先预测」，观察默认或极端参数带来的现象。' },
      { phase: '分层实践调试', minutes: '20 分钟', desc: '按「一次只改一个条件」搭积木、调参数、运行 3D 仿真，看实时状态灯与原理解析胶囊。' },
      { phase: '综合验收与投屏', minutes: '7 分钟', desc: '完善方案并提交作品，大屏展示典型成功轨迹与典型失误回放。' },
      { phase: '复盘快答与思辨', minutes: '5 分钟', desc: '完成 2 道原理快问快答点亮素养徽章，讨论安全与生活应用思考题。' },
    ],
    inquiry45: [
      { phase: '工程痛点切入', minutes: '4 分钟', desc: '审视真实场景中的多目标约束（效率、安全、稳定性）与评价权重。' },
      { phase: '原理对照实验', minutes: '14 分钟', desc: '先预测并跑通基准方案，对照 Python 代码与 3D 轨迹定位瓶颈。' },
      { phase: '开放优化攻坚', minutes: '20 分钟', desc: '自主重构路径、条件守卫与指标权重，多轮迭代比较回放数据。' },
      { phase: '复盘与伦理思辨', minutes: '7 分钟', desc: '对比大屏最优方案与风险案例，完成原理测验与伦理讨论。' },
    ],
  },
};

export interface UnitLessonInput {
  id: string;
  title: string;
  sceneId: string;
  modelId: RobotModelId;
  level: DifficultyLevel;
  domain: string;
  summary: string;
  objectives: string[];
  safety: string;
  goal: GoalSpec;
  hasSafetyParam: boolean;
  hasSpeedParam: boolean;
  hasHeightParam: boolean;
}

const HANDCRAFTED_LESSONS: Partial<Record<string, LessonContent>> = {
  'BASE-XQ-01': {
    module_id: 'embodiment',
    module_name: '身体与物理世界',
    tier_label: '第一阶 · 3–4 年级（感官启蒙）',
    theme_line: '机器人怎样学会看、想、动',
    story: {
      title: '机器狗的第一趟小区上班路',
      scene_hook: '清晨小区门岗刚开门，物业叔叔想请四足机器狗走到车棚看看有没有乱停车辆。可机器人自己不会认路，它怎么听懂「从门岗出发，安全走到车棚」？',
      question: '同样是从门岗到车棚，为什么小区巡检常用四足机器狗，而不是桌面机械臂？',
    },
    loop_breakdown: {
      see: '确认起点「门岗」和目标「车棚」在小区地图里的位置。',
      think: '把任务拆成清晰的先后顺序：先启动，再前往目标点。',
      act: '四条腿按节奏交替迈步，稳稳走到车棚停下。',
      feedback: '看机器人有没有准确停在车棚圆环里，检查用时和路线。',
    },
    concepts: [
      {
        title: '什么是具身智能？',
        explain: '具身智能就是「聪明大脑 + 物理身体」：它不仅会想，还能通过身体在真实世界里走动、抓取和互动。',
        analogy: '就像我们的大脑负责想路线，双脚负责走路一样。',
        subject_link: '科学：常见机械与仿生形态认知',
      },
      {
        title: '顺序指令：一步一步讲清楚',
        explain: '机器人做事非常认真，但不会自己猜。把动作按先后顺序排好，它就会严格照着一步步完成。',
        analogy: '就像做广播体操，先第一节、再第二节，顺序不能乱。',
        subject_link: '信息科技（3–4 年级）：顺序步骤与指令',
      },
    ],
    predict_prompt: {
      question: '动手前先猜一猜：如果把走路速度调得特别慢（0.2 m/s），到达车棚会怎样？',
      options: ['走得很稳，但花的时间会明显变长', '会直接飞过去更快到达', '机器狗会走反方向'],
      answer_index: 0,
      hint: '速度越慢，走同样路程花的时间越长；速度越快用时越短，但遇到障碍时也更难刹住。',
    },
    failure_insights: {
      E200: { title: '原理小发现：顺序指令成功！', body: '你已经把「起点→目标」排成了清晰的顺序步骤，机器狗的大脑读懂并顺利完成了第一趟巡检。' },
      E203: { title: '原理小发现：为什么撞到了？', body: '机器狗只按直线往目标走，遇到路上的花坛或箱子不会自己拐弯，需要绕开障碍或调整路线。' },
      E206: { title: '原理小发现：离目标还差一步', body: '检查一下你的积木里是不是少了「前往车棚」这一步，把目标点选对再试一次。' },
    },
    real_world: {
      cases: ['小区与园区安防巡检机器狗', '变电站户外巡检机器人', '校园科普迎宾导览机器人'],
      safety_ethics: '在小区里遇到工作中的机器人时，不要突然伸脚拦截或追打它，保持安全距离。',
    },
    quiz: [
      {
        question: '为什么去有台阶和路沿的小区巡逻，更适合派四足机器狗而不是桌面机械臂？',
        options: ['机器狗有四条腿能移动和跨障碍，机械臂固定在桌面上不能走路', '机械臂颜色不好看', '机器狗不需要电'],
        answer_index: 0,
        explanation: '不同机器人身体结构决定了它能干什么活，这就是「结构决定功能」。',
      },
      {
        question: '要让机器人从门岗走到车棚，下面哪种做法最合理？',
        options: ['把「开始任务」和「前往车棚」按先后顺序拼好', '只放一个「开始任务」让它自己猜', '把积木随便乱放'],
        answer_index: 0,
        explanation: '顺序指令要清晰完整，明确告诉机器人要去哪个位置。',
      },
    ],
    reflection: '想一想：如果在你家小区派一台机器狗帮忙，你最希望它帮大家做什么？它需要注意哪些安全规矩？',
    badge: { name: '具身启蒙小先锋', tagline: '完成第一趟「看—想—动」顺序控制任务' },
    classroom_pacing: [
      { phase: '情境导入', minutes: '5 分钟', teacher_action: '展示小区门岗与车棚 3D 场景，对比不同机器人身体形态。', student_action: '观察场景点位，思考为什么要派四足机器狗。' },
      { phase: '原理导学', minutes: '8 分钟', teacher_action: '讲解「大脑 + 身体」概念与顺序指令，组织全班完成课前预测。', student_action: '阅读原理卡片，完成猜想题。' },
      { phase: '动手实践', minutes: '18 分钟', teacher_action: '巡场指导拼接顺序积木并对比不同速度下的用时变化。', student_action: '拼接积木运行仿真，观察 3D 运动与用时。' },
      { phase: '展示复盘', minutes: '9 分钟', teacher_action: '投屏展示不同速度对比结果，引导完成快问快答与安全讨论。', student_action: '提交作品，完成 2 道原理快答并领取徽章。' },
    ],
  },

  'BASE-XQ-02': {
    module_id: 'perception',
    module_name: '多模态环境感知',
    tier_label: '第二阶 · 5–6 年级（感知与避障）',
    theme_line: '机器人怎样学会看、想、动',
    story: {
      title: '主干道上的快递箱危机',
      scene_hook: '双十一刚过，小区主干道正中间堆了一个大快递箱。机器人如果还是像上次那样低头走直线，一头就会撞上去！',
      question: '机器人没有长眼睛，它是靠什么「看见」快递箱的？为什么有时候看见了却还是撞上了？',
    },
    loop_breakdown: {
      see: '用激光测距仪扫描前方，把到快递箱的距离变成数字。',
      think: '拿测到的距离和「安全距离」比大小，并规划经由绕行点的安全路径。',
      act: '先走到侧边安全绕行点，再转向目标点位。',
      feedback: '如果发生碰撞，观察红圈位置，判断是路线没绕开还是速度太快刹不住。',
    },
    concepts: [
      {
        title: '距离变数字：机器人的「激光眼」',
        explain: '机器人看不懂「很近」「有点远」这样的词。它用激光测距仪把真实距离变成数字（例如 0.5 米），大脑才能拿来比较。',
        analogy: '就像一把看不见的尺子，随时量出前面还有几步远。',
        subject_link: '信息科技：《数据与编码》与《过程与控制》',
      },
      {
        title: '看见了 ≠ 刹得住',
        explain: '物体跑得越快，惯性越大，停下来需要的距离就越长。因此速度调快时，安全距离也要留得更充足。',
        analogy: '骑自行车冲下坡时，提前捏刹车才能稳稳停住。',
        subject_link: '科学：运动速度、惯性与制动距离',
      },
    ],
    predict_prompt: {
      question: '动手前先猜一猜：如果不加绕行点，直接让机器人从起点冲向对面，会发生什么？',
      options: ['直直撞上路中间的快递箱，或者停在箱子前过不去', '机器人会自动跳上快递箱翻过去', '快递箱会自动消失'],
      answer_index: 0,
      hint: '开启避障守卫会让机器人遇障停等，想要顺利通过，还需要给它安排绕行路线。',
    },
    failure_insights: {
      E200: { title: '原理小发现：避障闭环跑通了！', body: '合理的绕行路线加上合适的安全距离，让机器人既没碰箱子又顺利到达了终点。' },
      E203: { title: '原理小发现：直走撞上障碍了', body: '路中间有快递箱挡路！试试在前往终点前，先添加一个侧边绕行点，再配上「遇障碍停下」守卫。' },
      E204: { title: '原理小发现：停在障碍前超时了', body: '机器人的「激光眼」看到了快递箱并安全停下，但因为没有规划绕行点，一直停在原地等超时了。' },
    },
    real_world: {
      cases: ['医院药房激光避障送药机器人', '商场与机场自主清洁机器人', '园区无人快递配送车'],
      safety_ethics: '避障规则的第一条永远是「宁可停下等待，也不冒险硬闯」。',
    },
    quiz: [
      {
        question: '机器人头顶的激光测距仪是怎么帮助大脑避开障碍物的？',
        options: ['把障碍物的距离测成数字，让大脑和安全距离作比较', '直接把障碍物推开', '靠猜前面有没有东西'],
        answer_index: 0,
        explanation: '传感器把物理世界中的距离编码为数字，大脑再根据规则做出减速或停下的决策。',
      },
      {
        question: '当机器人只开启了「遇障碍停下」但没规划绕行路线，遇到静止快递箱时会怎样？',
        options: ['安全停在箱子前不动，直到超时', '自己飞过去', '加速撞飞箱子'],
        answer_index: 0,
        explanation: '静态障碍物不会自己离开，除了安全停等守卫，还需要规划绕行路径。',
      },
    ],
    reflection: '生活中你在商场或餐厅见过避障机器人吗？如果前面突然窜出一个小朋友，它应该怎么做？',
    badge: { name: '避障小能手', tagline: '理解激光测距与安全绕行策略' },
    classroom_pacing: [
      { phase: '情境导入', minutes: '5 分钟', teacher_action: '展示被快递箱挡住的小区通道，提问直线走的后果。', student_action: '观察障碍位置，完成课前预测。' },
      { phase: '原理体验', minutes: '8 分钟', teacher_action: '演示直行撞箱与遇障停等对比，讲清距离编码与刹车惯性。', student_action: '理解「感知→决策→执行」避障闭环。' },
      { phase: '动手调试', minutes: '20 分钟', teacher_action: '引导添加绕行点与避障守卫，一次只改一个参数观察用时。', student_action: '拼接绕行路线，调试速度与安全距离。' },
      { phase: '复盘提升', minutes: '7 分钟', teacher_action: '对比快慢两组轨迹回放，组织原理快答。', student_action: '提交作品并完成 2 道原理快问快答。' },
    ],
  },

  'BASE-XQ-03': {
    module_id: 'control',
    module_name: '规划与控制决策',
    tier_label: '第二阶 · 5–6 年级（过程控制与权衡）',
    theme_line: '机器人怎样学会看、想、动',
    story: {
      title: '不撞人、不超时：小区三点巡检挑战',
      scene_hook: '物业希望机器狗在 2 分钟内巡查小区 1 号、2 号、3 号三个垃圾分类点并拍照留证，最后回到门岗。可路中央堆着快递箱，速度调太慢会超时，调太快又容易撞箱！',
      question: '是不是把速度调到最慢、安全距离调到最大就一定最好？怎样在「安全」和「效率」之间找到平衡？',
    },
    loop_breakdown: {
      see: '持续感知前方障碍物距离，并识别是否已到达 1/2/3 号垃圾点。',
      think: '按合理顺序串联三个巡检点与拍照动作，同时监控安全距离守卫。',
      act: '四足机器狗绕过快递箱，依次到达三处点位完成拍照并返回门岗。',
      feedback: '对比三次运行记录表的用时与碰撞情况，一次只改一个参数找到最佳组合。',
    },
    concepts: [
      {
        title: '感知—决策—执行闭环',
        explain: '机器狗每走一步都在重复三件事：测距仪「看」环境、程序「想」要不要绕行或拍照、四条腿「动」起来。',
        analogy: '就像过马路：先看红绿灯和来车，再决定走还是停，最后迈开脚步。',
        subject_link: '信息科技（5–6 年级）：《过程与控制》闭环系统',
      },
      {
        title: '工程权衡：安全与效率的平衡',
        explain: '调参不是越大越好。安全距离太大可能在窄路卡死超时，速度太快又容易刹不住碰撞，需要通过对比实验找「黄金区间」。',
        analogy: '就像开车既要遵守限速保证安全，又不能堵在路上寸步难行。',
        subject_link: '科学：控制变量对照实验（一次只改一个条件）',
      },
      {
        title: '顺序与路径优化',
        explain: '同样巡检三个点，先去最近的还是来回折返，总路程和用时差别很大。合理安排顺序能让机器人省电又高效。',
        analogy: '放学买文具再回家，顺路走比绕远路省一半时间。',
        subject_link: '数学：最短路径与统筹规划',
      },
    ],
    predict_prompt: {
      question: '动手前先猜一猜：把速度设为 0.2 m/s、安全距离设为 1.0 m，巡检三个点最可能出现什么结果？',
      options: ['很稳，但因为走太慢或被过大的安全距离拦住导致超时', '一定拿全场最快纪录', '机器人会跳过拍照'],
      answer_index: 0,
      hint: '太保守的参数虽然不容易撞，但在有限时间里可能完不成任务，待会用对比实验亲眼验证！',
    },
    failure_insights: {
      E200: { title: '原理小发现：找到安全与效率的平衡点了！', body: '你成功跑通了「感知—决策—执行」闭环。试试再微调一次速度或路线顺序，在 0 碰撞前提下看看能否更快！' },
      E203: { title: '原理小发现：速度与路线没配好', body: '碰撞发生在快递箱附近。先检查是否绕开了障碍，再把安全距离适当调大一点点。' },
      E204: { title: '原理小发现：过于保守导致超时', body: '速度太慢或安全距离设得太大，让机器狗在通道里停等太久。试试只改一个参数：把速度适当提高，或把安全距离调回 0.5 m 左右。' },
      E206: { title: '原理小发现：任务还没全部打卡', body: '检查一下三个垃圾点是不是都到达并执行了「拍照」，最后别忘了让机器狗回到起点门岗。' },
    },
    real_world: {
      cases: ['智慧社区无人安防巡检机器狗', '智慧医院药房多窗口定时配送车', '大型光伏与变电站自动巡检系统'],
      safety_ethics: '在社区和校园巡检中，速度不能凌驾于行人安全之上，且拍照仅记录公共设施，不拍摄居民隐私窗口。',
    },
    quiz: [
      {
        question: '为什么在巡检任务中，安全距离不是设得越大越好？',
        options: ['设得太大会把远处的墙和箱子也当成阻挡，导致在通道里走不动或超时', '设得太大会让相机拍不出照片', '安全距离越大走得越快'],
        answer_index: 0,
        explanation: '工程调参需要在安全和通行效率之间寻找合适区间，不能盲目拉满。',
      },
      {
        question: '想要准确知道改「速度」到底带来了多大变化，最科学的实验方法是？',
        options: ['保持路线和安全距离不变，一次只改速度这一个参数再对比', '同时把路线、速度和安全距离全改掉', '完全不看上次结果凭感觉调'],
        answer_index: 0,
        explanation: '控制变量法（一次只改一个条件）能帮我们看清每个参数的真实作用。',
      },
    ],
    reflection: '如果小区通道里突然跑出一位追球的小朋友，而巡检任务只剩 5 秒就要超时，机器人应该怎么做？为什么？',
    badge: { name: '安全巡检小专家', tagline: '掌握三点巡检闭环与安全效率权衡' },
    classroom_pacing: [
      { phase: '情境导入', minutes: '5 分钟', teacher_action: '展示小区三点巡检地图与快递箱障碍，提出「既不撞又不超时」难题。', student_action: '浏览情境卡片，观察 3 个垃圾点与门岗位置。' },
      { phase: '原理与预测', minutes: '8 分钟', teacher_action: '讲清感知—决策—执行闭环与控制变量法，组织全班完成课前预测。', student_action: '查看看·想·动闭环图，提交课前猜想。' },
      { phase: '多轮对照实践', minutes: '20 分钟', teacher_action: '引导学生先跑通，再一次只改一个参数记录对比表；利用大屏关注卡关座位。', student_action: '搭积木巡检拍照，对比 2–3 次调参结果。' },
      { phase: '大屏讲评', minutes: '7 分钟', teacher_action: '在大屏展演中对比 1 例超时/碰撞与 1 例高效零碰撞轨迹。', student_action: '观摩同学路径优化思路并完善提交。' },
      { phase: '快答与思辨', minutes: '5 分钟', teacher_action: '总结安全高于效率原则，点评快问快答正确率。', student_action: '完成 2 道原理快答，点亮「安全巡检小专家」徽章。' },
    ],
  },

  'BASE-CC-01': {
    module_id: 'embodiment',
    module_name: '身体与物理世界',
    tier_label: '第一阶 · 3–4 年级（机械臂与区间控制）',
    theme_line: '机器人怎样学会看、想、动',
    story: {
      title: '温柔的钢铁手：怎样稳稳抓起包裹？',
      scene_hook: '智慧物流分拣台来了新帮手——6 关节桌面机械臂。可如果抓取高度设太高，夹爪会抓个空；设太低又会撞到桌面。怎样让钢铁手像人手一样既准又稳？',
      question: '我们人的手臂为什么能灵活地拿到桌上任意位置的东西？机械臂靠什么模仿人的手臂？',
    },
    loop_breakdown: {
      see: '识别包裹在桌面上的坐标位置与高度。',
      think: '算出机械臂各个关节需要转动的角度和夹爪下探高度。',
      act: '多关节配合伸向包裹、合拢夹爪提起，并平稳放到目标区。',
      feedback: '如果没抓到，查看抓取高度提示，调回合理区间后再试。',
    },
    concepts: [
      {
        title: '关节数量决定灵活度',
        explain: '机械臂像人的肩、肘、腕一样由多个转动关节串在一起。关节越多，它能摆出的姿态和够到的空间就越灵活。',
        analogy: '试着不弯手肘去拿桌上的水杯，你就会发现关节配合有多重要！',
        subject_link: '科学：人体关节结构与仿生机械',
      },
      {
        title: '区间控制：不高不低刚刚好',
        explain: '抓取高度有一个「安全有效区间」：太高够不到物体，太低会碰坏桌面，只有落在合适区间里才能稳稳抓起。',
        analogy: '就像夹娃娃机，爪子停太高抓空，太低又会卡住。',
        subject_link: '信息科技：《数据与编码》与阈值区间直觉',
      },
    ],
    predict_prompt: {
      question: '动手前先猜一猜：把抓取高度调到 7 cm（离桌面太远），机械臂去抓包裹会怎样？',
      options: ['夹爪停在包裹上方抓空，无法完成抓取', '包裹会自动吸到夹爪上', '机械臂会自动变长抓到'],
      answer_index: 0,
      hint: '机械臂严格执行设定好的高度数值，超出包裹有效高度就会抓空。',
    },
    failure_insights: {
      E200: { title: '原理小发现：精准区间抓取成功！', body: '机械臂多关节协同运动，精准落在有效高度区间里完成了抓取与放置。' },
      E205: { title: '原理小发现：抓取高度超出有效区间', body: '夹爪停得太高或太低导致没抓稳。把「抓取高度」调到 1–3 cm 区间内再试一次！' },
      E203: { title: '原理小发现：机械臂碰到了障碍', body: '检查抓取和放置之间的动作顺序，确保先抬起再移动。' },
    },
    real_world: {
      cases: ['生鲜果蔬无损柔性质检分拣线', '快递中心智能包裹分拣机械臂', '医院药房自动配药机械手'],
      safety_ethics: '在真实工厂中，机械臂工作半径内设有安全围栏或急停按钮，人员绝不能随意伸手进入工作区。',
    },
    quiz: [
      {
        question: '为什么机械臂要设计成多个可以转动的关节连在一起？',
        options: ['让末端夹爪能灵活到达空间中的不同位置和角度', '只是为了看起来酷', '为了让它自己到处跑步'],
        answer_index: 0,
        explanation: '多个转动关节（自由度）配合，才能像人手一样灵活到达工作空间内的目标点。',
      },
      {
        question: '如果机械臂总是抓空包裹，最应该先检查调整什么？',
        options: ['抓取高度是否在包裹的有效区间内', '把电脑屏幕调亮', '把房间灯关掉'],
        answer_index: 0,
        explanation: '抓取高度过高会抓空，需要调整到适配物体尺寸的有效区间。',
      },
    ],
    reflection: '如果今天抓的不是硬纸盒，而是一颗脆弱的生鸡蛋或软番茄，机械臂除了调整高度，还需要控制什么？',
    badge: { name: '温柔力控小达人', tagline: '理解机械臂多关节配合与区间抓取控制' },
    classroom_pacing: [
      { phase: '情境导入', minutes: '5 分钟', teacher_action: '抛出“大力士机械臂怎么不捏碎番茄/抓稳包裹”问题，类比人的肩肘腕。', student_action: '观察桌面机械臂结构，完成课前预测。' },
      { phase: '故意翻车与原理', minutes: '8 分钟', teacher_action: '演示高度设太高抓空现象，引出「区间控制」概念。', student_action: '理解多关节配合与有效抓取高度区间。' },
      { phase: '动手分拣', minutes: '20 分钟', teacher_action: '引导调参完成抓取与放置，鼓励对比不同高度的结果。', student_action: '拼积木调高度，完成精准无损抓取。' },
      { phase: '复盘与生活联结', minutes: '7 分钟', teacher_action: '联结生鲜分拣与医疗配药机械臂，组织快答。', student_action: '提交作品并完成原理快问快答。' },
    ],
  },

  'BASE-CC-02': {
    module_id: 'perception',
    module_name: '多模态环境感知',
    tier_label: '第二阶 · 5–6 年级（颜色编码与分拣）',
    theme_line: '机器人怎样学会看、想、动',
    story: {
      title: '给机械臂装上「火眼金睛」',
      scene_hook: '传送带源源不断送来红色和蓝色包裹，它们需要分别送进不同的货框。机械臂自己不认识汉字「红」和「蓝」，怎样让它看懂颜色并准确分流？',
      question: '电脑和机器人是怎么「认出」红色和蓝色的？如果光线变暗认错了怎么办？',
    },
    loop_breakdown: {
      see: '摄像头拍下包裹画面，把颜色编码成数字特征（红/蓝类别）。',
      think: '根据「如果是红色就放红框、蓝色就放蓝框」的规则做判断。',
      act: '机械臂抓起包裹并精准投放到对应颜色的分拣区。',
      feedback: '核对每个货框里有没有放错颜色的包裹，排查规则或抓取高度问题。',
    },
    concepts: [
      {
        title: '颜色变数字：视觉识别第一步',
        explain: '计算机看不懂「红彤彤」的形容词，摄像头会把颜色转换成一串红绿蓝数值编码，机器人靠数值范围就能分清红蓝。',
        analogy: '就像给每种颜色发一张专属数字身份证。',
        subject_link: '信息科技：《数据与编码》图像与颜色数字化',
      },
      {
        title: '条件判断：如果…就…',
        explain: '分拣的核心逻辑是条件分支：先识别特征，再按条件决定动作方向，这就是智能分拣线的基本大脑。',
        analogy: '就像垃圾分类：如果是塑料瓶放可回收，如果是果皮放厨余。',
        subject_link: '信息科技（5–6 年级）：分支结构与算法表达',
      },
    ],
    predict_prompt: {
      question: '动手前先猜一猜：如果不先「识别」就直接抓取投放，红蓝包裹位置互换后会怎样？',
      options: ['可能会把红包裹放进蓝框，造成错分', '机械臂会自己改程序', '包裹会自动变色'],
      answer_index: 0,
      hint: '只有先感知识别、再按结果决策，机器人才能应对变化中的分拣任务。',
    },
    failure_insights: {
      E200: { title: '原理小发现：视觉分拣闭环达成！', body: '你把「颜色识别」和「精准抓取」连成了一条完整的智能分拣流水线。' },
      E205: { title: '原理小发现：抓取高度偏了', body: '识别对了颜色，但夹爪高度不在有效区间内导致抓空，调到 1–3 cm 试试。' },
      E206: { title: '原理小发现：有包裹没分拣到位', body: '检查一下红蓝包裹是不是都放进了各自对应的目标区域。' },
    },
    real_world: {
      cases: ['水果成熟度自动视觉分选线', '快递物流条码与视觉分拣车间', '3C 电子主板良次品 AI 质检'],
      safety_ethics: '训练视觉识别时，采集不同光线和角度的样本能减少误判，避免好产品被误当成次品浪费。',
    },
    quiz: [
      {
        question: '摄像头帮助机械臂分清红包裹和蓝包裹，背后依赖的核心原理是？',
        options: ['把图像颜色转换成数字编码，再按范围判断类别', '机械臂靠闻气味分辨颜色', '靠包裹重量猜颜色'],
        answer_index: 0,
        explanation: '视觉传感器把颜色转化为数字编码，程序再依据编码做分类决策。',
      },
      {
        question: '智能分拣线之所以能应对红蓝交替出现的包裹，靠的是哪种程序思维？',
        options: ['先识别状态，再根据条件决定放到哪个框', '闭着眼睛永远往同一个框里扔', '每次都要人停机手动改一次'],
        answer_index: 0,
        explanation: '「感知 + 条件判断」让机器人能够根据现场变化自动分流。',
      },
    ],
    reflection: '如果分拣线上突然出现一个从未见过的黄色包裹，你觉得机器人应该怎么做才最稳妥？',
    badge: { name: '视觉分拣小达人', tagline: '掌握颜色编码识别与条件分拣闭环' },
    classroom_pacing: [
      { phase: '情境导入', minutes: '5 分钟', teacher_action: '展示电商和生鲜分拣线，提问电脑如何识别颜色。', student_action: '观察红蓝包裹与目标框位置。' },
      { phase: '编码原理', minutes: '8 分钟', teacher_action: '讲解颜色数字编码与「如果…就…」条件决策，完成课前预测。', student_action: '理解先识别再分拣的逻辑。' },
      { phase: '实践调试', minutes: '20 分钟', teacher_action: '指导搭建双色分拣流程并调节抓取高度。', student_action: '完成红蓝双色精准分拣。' },
      { phase: '复盘拓展', minutes: '7 分钟', teacher_action: '讨论未知颜色/光照变化对识别的影响。', student_action: '提交作品并完成快问快答。' },
    ],
  },

  'BASE-XQ-06': {
    module_id: 'learning',
    module_name: '具身学习与仿真',
    tier_label: '第四阶 · 高中 / 进阶（多目标权衡与动态避险）',
    theme_line: '机器人怎样学会看、想、动',
    story: {
      title: '动态行人下的多目标优化挑战',
      scene_hook: '夜幕降临，小区通道不仅有静态快递箱，还有来回散步的动态行人。作为系统工程师，你不仅要确保绝对零碰撞，还要根据评价权重在「完成度」「用时效率」「零碰撞安全」之间交出最优工程方案。',
      question: '面对会移动的行人，单纯追求最快速度为什么会翻车？如何用权重指标衡量一个机器人方案的好坏？',
    },
    loop_breakdown: {
      see: '实时监测动态行人距离与路径上的静态障碍。',
      think: '结合安全守卫与多目标评价权重，权衡通行速度、安全距离与等待时机。',
      act: '遇到移动行人时主动停等礼让，待通道清空后继续高速平稳完成巡检。',
      feedback: '读取多维指标得分与回放曲线，迭代优化速度与安全护栏参数。',
    },
    concepts: [
      {
        title: '动态障碍与确定性安全护栏',
        explain: '面对不可预测的移动行人，必须在底层设置硬性安全守卫（遇近距障碍即停等），绝不能为抢几秒钟牺牲安全底线。',
        analogy: '就像自动驾驶里的自动紧急制动（AEB），永远拥有最高优先级。',
        subject_link: '高中信息科技：智能系统安全护栏与人机共融伦理',
      },
      {
        title: '多目标评价与权重权衡',
        explain: '真实工程没有单一满分标准：完成度、效率、安全性往往互相制约。通过加权评分模型，能把工程偏好量化并指导调优。',
        analogy: '就像选出行方式，要在时间、费用和舒适度之间按权重取舍。',
        subject_link: '数学与通用技术：多目标优化与加权模型',
      },
    ],
    predict_prompt: {
      question: '实验前先预测：遇到横穿通道的移动行人，开启「遇障碍停下」守卫后机器狗会怎样？',
      options: ['先停在安全距离外等待，等行人走过通道清空后再继续前进', '直接原地永久死机', '自动加速抢在行人前面冲过去'],
      answer_index: 0,
      hint: '动态障碍物会移动离开，合理的停等策略既能保安全又不会永久卡死。',
    },
    failure_insights: {
      E200: { title: '工程复盘：动态避险与优化达标！', body: '机器人成功识别移动行人并完成停等礼让。查看右侧 Python 代码与评分细项，思考能否在零碰撞前提下进一步缩短耗时。' },
      E203: { title: '安全复盘：未触发有效礼让导致碰撞', body: '在动态行人场景中，安全距离过小或未启用障碍守卫会导致碰撞。优先确保硬编码安全守卫生效。' },
      E204: { title: '效率复盘：过度保守引发超时', body: '安全距离过大可能让机器人在非冲突区域也频繁停等，尝试结合 3D 回放微调安全距离与巡航速度。' },
    },
    real_world: {
      cases: ['城市 L4 自动驾驶路口动态避险', '居家养老服务机器人突发避让与安全护栏', '黑灯工厂多车动态防死锁调度'],
      safety_ethics: '坚持「确定性规则守住安全底线，优化算法提升运行效率」的工程伦理，杜绝为刷效率分放宽安全红线。',
    },
    quiz: [
      {
        question: '在人机共融的动态场景中，安全守卫规则为什么必须设为最高优先级？',
        options: ['因为人员移动具有不确定性，必须用确定性规则兜底保障绝对零伤害', '因为这样能让程序行数更多', '因为安全守卫可以让机器人飞起来'],
        answer_index: 0,
        explanation: '任何效率优化都不能突破生命安全红线，底层安全护栏拥有一票否决权。',
      },
      {
        question: '在多目标工程评估中，调高「无碰撞」权重、降低「用时」权重会引导系统偏向哪种策略？',
        options: ['更加稳健保守、优先确保零碰撞的运行参数', '不顾碰撞拼命加速', '放弃任务目标'],
        answer_index: 0,
        explanation: '评价权重直接定义了工程优化的目标方向。',
      },
    ],
    reflection: '如果未来社区或养老院大规模部署自主机器人，你认为哪三条安全与隐私红线必须写进不可逾越的底层代码中？',
    badge: { name: '系统优化工程师', tagline: '驾驭动态避险、安全护栏与多目标权重权衡' },
    classroom_pacing: [
      { phase: '工程痛点切入', minutes: '4 分钟', teacher_action: '展示动态行人穿越场景与多目标评分权重，说明零碰撞红线。', student_action: '分析任务约束并完成课前预测。' },
      { phase: '基准与原理实验', minutes: '14 分钟', teacher_action: '引导学生对照 Python 代码跑通带安全守卫的基准方案。', student_action: '观测遇行人停等与清空续行的完整闭环。' },
      { phase: '多轮优化攻坚', minutes: '20 分钟', teacher_action: '巡场指导结合双屏回放与权重指标开展参数迭代。', student_action: '优化速度、安全距离与路径，冲刺高综合分。' },
      { phase: '复盘与伦理思辨', minutes: '7 分钟', teacher_action: '大屏对比最优方案与碰撞反例，组织 3 分钟安全伦理讨论。', student_action: '完成原理测验并提交安全红线思考。' },
    ],
  },
};

function tierLabelForLevel(level: DifficultyLevel): string {
  switch (level) {
    case 1:
      return '第一阶 · 3–4 年级（感官启蒙）';
    case 2:
      return '第二阶 · 5–6 年级（过程控制）';
    case 3:
      return '第三阶 · 7–8 年级（算法与闭环）';
    case 4:
      return '第四阶 · 高中 / 进阶（系统优化）';
  }
}

function robotNameCn(modelId: RobotModelId): string {
  switch (modelId) {
    case 'QUAD-GO2':
      return '四足机器狗';
    case 'ARM-SO101':
      return '六关节桌面机械臂';
    case 'BIPED-MICRODUCK':
      return '双足仿生机器人';
    case 'WHEEL-FHL':
      return '轮式自主导航车';
  }
}

function sceneContext(sceneId: string): {
  place: string;
  cases: string[];
  ethics: string;
} {
  if (sceneId.includes('WAREHOUSE')) {
    return {
      place: '智慧仓储与物流中心',
      cases: ['电商无人云仓自动分拣与顶升搬运', '生鲜果蔬柔性机械臂无损质检线', '智慧工厂 3C 装配工位'],
      ethics: '在自动化仓储与产线中，安全隔离与规范装卸能既保护操作人员，又减少货损浪费。',
    };
  }
  if (sceneId.includes('HOME')) {
    return {
      place: '智慧家居与康养客厅',
      cases: ['居家养老辅助递水与物品归位机器人', '家庭扫拖与安全巡看机器人', '无障碍生活辅助机械手'],
      ethics: '居家机器人必须尊重家庭隐私空间，不随意拍摄私人区域，遇到老人和儿童自动减速礼让。',
    };
  }
  if (sceneId.includes('CAMPUS')) {
    return {
      place: '智慧校园与科创教室',
      cases: ['校园无人图书配送车', '校园安全标识与消防设施巡查机器人', '科技馆互动导览机器人'],
      ethics: '校园内人流密集，机器人必须礼让师生、不占消防通道，数据只留在校内。',
    };
  }
  if (sceneId.includes('PARK')) {
    return {
      place: '城市生态公园与绿道',
      cases: ['公园绿道智能巡检与文明提示机器人', '景区环境监测与设施排查机器人', '户外防走失应急呼叫终端'],
      ethics: '户外公共空间中要爱护花草设施、避让散步市民与宠物，把公共安全放在首位。',
    };
  }
  return {
    place: '智慧社区与生活园区',
    cases: ['社区安防与环境巡检机器狗', '医院药房激光避障送药车', '新能源变电站户外自主巡检机器人'],
    ethics: '公共场所机器人必须把人的安全放在第一位，效率不能凌驾于安全之上。',
  };
}

function pickModule(input: UnitLessonInput): { id: EmbodiedModuleId; name: string } {
  if (input.level === 4) return { id: 'learning', name: '具身学习与仿真' };
  if (
    input.goal.type === 'interact_and_greet' ||
    input.domain === '生态环保' ||
    input.domain === '互动陪伴' ||
    (input.domain === '家庭服务' && input.level >= 2)
  ) {
    return { id: 'ethics', name: '协同应用与安全伦理' };
  }
  if (input.goal.type === 'patrol_and_read' || input.goal.recognize_at.length > 0 || input.goal.read_meter_at.length > 0) {
    return { id: 'perception', name: '多模态环境感知' };
  }
  if (input.goal.type === 'sort_objects' || input.modelId === 'ARM-SO101') {
    return input.level === 1
      ? { id: 'embodiment', name: '身体与物理世界' }
      : { id: 'perception', name: '多模态环境感知' };
  }
  if (input.level === 1) return { id: 'embodiment', name: '身体与物理世界' };
  if (input.goal.type === 'transport_cargo') return { id: 'control', name: '规划与控制决策' };
  return { id: 'control', name: '规划与控制决策' };
}

/**
 * 为平台全部 48 个实训单元生成贴合《具身智能課程內容》的情境导学、原理卡、先预测、
 * 实时原理解析胶囊、课后快问快答与 45 分钟标准课堂节奏。
 */
export function buildUnitLessonContent(input: UnitLessonInput): LessonContent {
  const exact = HANDCRAFTED_LESSONS[input.id];
  if (exact) return exact;

  const mod = pickModule(input);
  const robotCn = robotNameCn(input.modelId);
  const sCtx = sceneContext(input.sceneId);
  const isArm = input.modelId === 'ARM-SO101';
  const isTransport = input.goal.type === 'transport_cargo';
  const isReadOrRecog = input.goal.read_meter_at.length > 0 || input.goal.recognize_at.length > 0;
  const isPhoto = input.goal.photo_at.length > 0;

  const storyTitle = isArm
    ? `${sCtx.place}里的精准机械手：${input.title}`
    : isTransport
      ? `${sCtx.place}高效调度：${input.title}`
      : isReadOrRecog
        ? `看得准、判得清：${input.title}`
        : `${sCtx.place}实景任务：${input.title}`;

  const storyHook = `${sCtx.place}里，${robotCn}接到了一项新任务——「${input.summary}」。现场有固定障碍与明确规则，不能靠人工一直遥控，必须由你来帮它设计「看—想—动」的自主执行方案。`;

  const storyQuestion = isArm
    ? `机械臂怎样知道物体在哪、用多高去抓，才能做到既不抓空又不碰倒旁边的物品？`
    : isTransport
      ? `满载货物来回运送时，怎样既遵守指定装卸点规则，又在安全的前提下尽量省时？`
      : isReadOrRecog
        ? `机器人没有眼睛，它是怎样把仪表刻度或标志信息读成数字，并据此做出正确判断的？`
        : `在${sCtx.place}中执行「${input.title}」时，${robotCn}怎样配合路线与安全距离做到零碰撞完成？`;

  const concepts: LessonContent['concepts'] = [];
  if (isArm) {
    concepts.push({
      title: '多关节配合与工作空间',
      explain: '六关节机械臂通过多个转动轴协同配合，让末端夹爪准确到达桌面上的抓取与放置点位。',
      analogy: '就像人的肩膀、手肘和手腕一起发力，才能稳稳把杯子端起来。',
      subject_link: input.level <= 2 ? '科学：关节结构与仿生设计' : '数学：空间坐标定位与运动范围',
    });
    concepts.push({
      title: '有效区间控制：不高不低刚刚好',
      explain: '抓取高度和目标位置都有明确容许范围，偏高会抓空、偏低会碰撞桌面，必须在绿区内执行。',
      analogy: '就像夹娃娃时找准中心和高度，才能稳稳夹起。',
      subject_link: '信息科技：数据编码与阈值区间判断',
    });
  } else {
    concepts.push({
      title: input.level === 1 ? '身体结构决定能干什么活' : '感知—决策—执行闭环',
      explain:
        input.level === 1
          ? `${robotCn}靠专门的身体结构适应${sCtx.place}地形，再按你排好的顺序步骤稳步完成任务。`
          : `${robotCn}一边用传感器测出距离与状态，一边按程序规则决定前进、停等或作业，形成持续闭环。`,
      analogy: '就像人走路时眼睛看路、大脑判断、双脚配合行动。',
      subject_link: input.level === 1 ? '信息科技（3–4 年级）：顺序步骤与《数据与编码》' : '信息科技（5–6 年级）：《过程与控制》闭环',
    });
    if (isReadOrRecog) {
      concepts.push({
        title: '把现实信息变成数字编码',
        explain: '传感器把压力表读数、安全标识或颜色特征转成数字与类别标签，机器人的大脑才能读懂并判断。',
        analogy: '就像体温计把冷热变成具体的数字刻度。',
        subject_link: '信息科技：《数据与编码》与特征识别',
      });
    } else if (isTransport) {
      concepts.push({
        title: '规则约束与循环调度',
        explain: '装货和卸货必须在指定工位完成，结合循环结构与合理车速能大幅提升往返效率。',
        analogy: '就像公交车必须在站台上下客，既讲规矩又讲准点。',
        subject_link: '信息科技：循环结构与流程优化',
      });
    } else {
      concepts.push({
        title: input.level >= 3 ? '安全护栏与参数权衡' : '速度与安全距离的平衡',
        explain: '跑得越快停下来越难，安全距离设太小易碰撞、设太大又可能卡在通道里超时，需一次只改一个条件对比找出最佳值。',
        analogy: '就像骑车过弯，提前减速留出安全空间才稳当。',
        subject_link: input.level >= 3 ? '物理与信息科技：惯性、制动与多目标优化' : '科学：控制变量对照实验',
      });
    }
  }

  if (input.level === 4) {
    concepts.push({
      title: '量化评估与工程迭代',
      explain: '结合完成度、用时与零碰撞三项加权指标，利用双屏回放与 Python 对照持续打磨最优方案。',
      subject_link: '高中信息技术：系统优化与评价权重',
    });
  }

  const predictPrompt: LessonContent['predict_prompt'] = isArm
    ? {
        question: '动手前先猜一猜：如果把抓取高度调得过高（例如 7 cm 以上），运行时最可能发生什么？',
        options: ['夹爪离物体太远导致抓空', '物体会自动飞进夹爪里', '机械臂会加快一倍速度'],
        answer_index: 0,
        hint: '抓取高度超出有效区间会触发抓空提示，建议先从 2 cm 左右开始测试。',
      }
    : isTransport
      ? {
          question: '动手前先猜一猜：如果还没走到装货点就直接点击「装货」，机器人会怎样？',
          options: ['提示装卸位置不对，无法装货', '隔空把货物变到车上', '自动跳到终点'],
          answer_index: 0,
          hint: '真实物流机器人必须先精准停靠在装货位或卸货位，才能执行装卸动作。',
        }
      : {
          question: '动手前先猜一猜：如果一味把速度拉到最高、又把安全距离调到最小，最容易出现什么情况？',
          options: ['容易在障碍物附近刹不住发生碰撞', '一定更安全且不耗电', '机器人会自动瞬移绕过障碍'],
          answer_index: 0,
          hint: '速度越快惯性越大，安全距离要和速度匹配，动手后记得做对比实验验证！',
        };

  const badgeName = isArm
    ? '智造机械手达人'
    : isTransport
      ? '智慧物流调度员'
      : isReadOrRecog
        ? '感知监测小专家'
        : input.level === 4
          ? '系统优化工程师'
          : '具身巡检小能手';

  return {
    module_id: mod.id,
    module_name: mod.name,
    tier_label: tierLabelForLevel(input.level),
    theme_line: '机器人怎样学会看、想、动',
    story: {
      title: storyTitle,
      scene_hook: storyHook,
      question: storyQuestion,
    },
    loop_breakdown: {
      see: isArm
        ? '识别目标物体在桌面上的位置与高度范围。'
        : isReadOrRecog
          ? '扫描沿途障碍距离，并识别目标点位的标识或仪表读数。'
          : '持续感知前方障碍距离，确认当前位置与目标点位。',
      think: isArm
        ? '按抓取、移动、放置的顺序确定动作与高度参数。'
        : isTransport
          ? '规划装货点与卸货点之间的往返路线与循环步骤。'
          : '结合路线顺序、安全距离与作业动作做出决策。',
      act: isArm
        ? `${robotCn}驱动多关节精准抓取并放置到目标区。`
        : `${robotCn}沿规划路线稳步移动${isPhoto ? '并在指定点位拍照' : isReadOrRecog ? '并完成识别读数' : isTransport ? '并规范装卸货物' : ''}。`,
      feedback: '运行后查看结果与轨迹回放，一次只改一个参数再对比优化。',
    },
    concepts,
    predict_prompt: predictPrompt,
    failure_insights: {
      E200: {
        title: '原理小发现：闭环任务已跑通！',
        body: `你已经让${robotCn}顺利完成「${input.title}」。可以再微调一次参数并对比回放，看看能不能既稳又快。`,
      },
      E203: {
        title: '原理小发现：发生了碰撞',
        body: '看看红圈标出的碰撞点：检查路线是否需要绕行点，并适当放慢速度或增大安全距离。',
      },
      E204: {
        title: '原理小发现：等待或行走超时',
        body: '安全距离设太大或速度设太慢会让任务超时。试试保持路线不变，微调速度或安全距离再测一次。',
      },
      E205: {
        title: '原理小发现：抓取高度不在有效区间',
        body: '夹爪停得太高会抓空、太低会撞台面，请把抓取高度调到 1–3 cm 区间内再试。',
      },
      E206: {
        title: '原理小发现：还差部分目标动作',
        body: '程序运行完了，但还有目标点位、拍照、识别或返回步骤没补齐，对照任务卡逐项核对一下。',
      },
      E208: {
        title: '原理小发现：装卸位置不对',
        body: '机器人必须先移动到指定装货点再装货、到达卸货点再卸货，这就是真实产线的工位规范。',
      },
    },
    real_world: {
      cases: sCtx.cases,
      safety_ethics: sCtx.ethics,
    },
    quiz: [
      {
        question: `在「${input.title}」任务中，机器人完成自主工作最核心的三步闭环是？`,
        options: ['感知（看）→ 决策（想）→ 执行（动）', '只靠猜想直接乱动', '不需要任何传感器只走直线'],
        answer_index: 0,
        explanation: '具身智能通过感知环境、做出判断、驱动身体执行并根据反馈改进，形成完整闭环。',
      },
      {
        question: isArm
          ? '想要找到最稳的抓取高度，下面哪种调参习惯最科学？'
          : '想要比较参数调整带来的真实效果，最科学的调试方法是？',
        options: ['一次只改一个参数，运行并对比前后结果', '每次把所有积木和参数全改乱', '撞到之后不看原因直接重跑'],
        answer_index: 0,
        explanation: '控制变量、一次只改一个条件，才能清楚知道每个参数对物理结果的影响。',
      },
    ],
    reflection: `如果把今天这台${robotCn}真正放进现实中的${sCtx.place}，你觉得最需要给它加上哪条安全守则？`,
    badge: {
      name: badgeName,
      tagline: `完成「${input.title}」原理探究与 3D 实训`,
    },
    classroom_pacing:
      input.level >= 4
        ? [
            { phase: '工程痛点切入', minutes: '4 分钟', teacher_action: `展示${sCtx.place}任务约束与评分权重。`, student_action: '阅读情境与目标，完成课前预测。' },
            { phase: '原理对照实验', minutes: '14 分钟', teacher_action: '剖析看·想·动闭环与关键物理约束，演示基准运行。', student_action: '跑通基准方案并观察 Python 代码映射。' },
            { phase: '开放优化攻坚', minutes: '20 分钟', teacher_action: '巡场指导单变量调优与回放诊断。', student_action: '多轮迭代优化速度、路径与安全策略。' },
            { phase: '复盘与思辨', minutes: '7 分钟', teacher_action: '大屏展演典型案例并引导安全伦理讨论。', student_action: '提交方案，完成原理快答与反思。' },
          ]
        : [
            { phase: '情境导入', minutes: '5 分钟', teacher_action: `引入${sCtx.place}故事，抛出核心探究问题。`, student_action: '看情境故事与场景图，思考机器人如何工作。' },
            { phase: '看·想·动原理课', minutes: '8 分钟', teacher_action: '讲解本课 2 张核心原理卡，组织全班完成课前预测。', student_action: '学习原理卡片并提交猜想。' },
            { phase: '动手分层调试', minutes: '20 分钟', teacher_action: '引导学生一次只改一个参数，借助大屏关注卡关与求助。', student_action: '拼积木运行 3D 仿真，观察大脑状态灯与原理解析。' },
            { phase: '投屏与复盘快答', minutes: '7 分钟', teacher_action: '大屏点评典型成功与失误回放，总结安全规范。', student_action: '提交作品，完成 2 道原理快答点亮素养徽章。' },
          ],
  };
}
