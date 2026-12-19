import type {
  DifficultyLevel,
  EmbodiedModuleId,
  GoalSpec,
  LessonContent,
  RobotModelId,
} from '@yq-edu/shared';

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

export function tierLabelForLevel(level: DifficultyLevel): string {
  switch (level) {
    case 1:
      return 'L1 基础入门 · 顺序控制与本体认知';
    case 2:
      return 'L2 进阶应用 · 感知编码与过程控制';
    case 3:
      return 'L3 初中核心 · 算法闭环与 Python 衔接';
    case 4:
      return 'L4 高中拓展 · 系统建模与多目标优化';
  }
}

export function robotNameCn(modelId: RobotModelId): string {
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

export function sceneContext(sceneId: string): {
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
  if (sceneId.includes('HOME') || sceneId.includes('LIVING')) {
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
      ethics: '校园内人流密集，机器人必须礼让师生、不占消防通道，数据仅在本地内网留存。',
    };
  }
  if (sceneId.includes('PARK')) {
    return {
      place: '城市生态公园与绿道',
      cases: ['公园绿道智能巡检与文明提示机器人', '景区环境监测与设施排查机器人', '户外防走失应急呼叫终端'],
      ethics: '户外公共空间中要保护生态设施、避让行人，将公共安全置于效率之上。',
    };
  }
  return {
    place: '智慧社区与生活园区',
    cases: ['社区安防与环境巡检机器狗', '医院药房激光避障送药车', '新能源变电站户外自主巡检机器人'],
    ethics: '公共场所机器人必须将人员安全置于首位，效率指标不能突破安全红线。',
  };
}

export function pickModule(input: UnitLessonInput): { id: EmbodiedModuleId; name: string } {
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

import { HANDCRAFTED_LESSONS } from './handcrafted.js';

/**
 * 为全部 48 个实训单元生成面向 3D 虚拟仿真实验的情境导学、原理卡、实验前预测、
 * 异常诊断解析、课后巩固测验与 45 分钟标准课堂节奏。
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
        : `${sCtx.place}仿真实验：${input.title}`;

  const storyHook = `在${sCtx.place} 3D 虚拟实验场景中，${robotCn}承担任务——「${input.summary}」。无须实体硬件，你需要在虚拟环境里为它设计完整的「感知—判断—行动—反馈」自主控制方案并量化验证效果。`;

  const storyQuestion = isArm
    ? `机械臂如何通过坐标定位与高度阈值控制，同时避免抓空与碰撞工作台面？`
    : isTransport
      ? `往返搬运时，怎样兼顾指定工位装卸规范与路径循环效率，在零碰撞前提下缩短总耗时？`
      : isReadOrRecog
        ? `机器人如何将仪表刻度或视觉特征转化为数字编码，并结合条件分支触发正确响应？`
        : `在${sCtx.place}虚拟通道内执行「${input.title}」时，如何协调路径规划与安全距离实现零碰撞达标？`;

  const concepts: LessonContent['concepts'] = [];
  if (isArm) {
    concepts.push({
      title: '多自由度联动与运动学工作空间',
      explain: '多关节机械臂通过基座、大臂、小臂与腕部转动轴串联协作，将关节角度映射为末端夹爪的三维可达坐标空间。',
      analogy: '与工业机器人逆运动学（IK）求解一致：给定目标点坐标，系统反推各关节旋转角度。',
      subject_link: input.level <= 2 ? '物理与工程：关节结构与仿生设计' : '数学：三维空间坐标与运动可达域',
    });
    concepts.push({
      title: '阈值区间控制与激光高度遥测',
      explain: '抓取高度需落在目标物体对应的有效容差区间内：高于上限会抓空，低于下限可能干涉工作台面。',
      analogy: '类似于工业传感器的闭环公差带，实测值必须落入上下阈值之间方可触发执行。',
      subject_link: '信息科技：数据编码与阈值区间判定',
    });
  } else {
    concepts.push({
      title: input.level === 1 ? '本体构型与场景适配' : '感知—决策—执行控制闭环',
      explain:
        input.level === 1
          ? `${robotCn}依托特定移动机构适应${sCtx.place}地形，按确定性顺序指令完成任务执行。`
          : `${robotCn}周期性采集激光距离与环境状态，经由控制规则解算动作指令并驱动执行，形成可观测的反馈闭环。`,
      analogy: '相当于自动控制系统中的「传感器采样 → 控制器解算 → 执行器响应 → 状态反馈」四环节。',
      subject_link: input.level === 1 ? '信息科技：顺序控制与《数据与编码》' : '信息科技与物理：《过程与控制》闭环系统',
    });
    if (isReadOrRecog) {
      concepts.push({
        title: '物理信号的数字编码与判别',
        explain: '传感器将压力仪表刻度、颜色通道或标志图像转换为离散类别与数值，控制程序再依据阈值触发分支逻辑。',
        analogy: '如同数字温度计或 ADC 模数转换，把连续物理量映射为可供程序比较的数值。',
        subject_link: '信息科技：《数据与编码》与特征分类',
      });
    } else if (isTransport) {
      concepts.push({
        title: '协议约束与循环调度优化',
        explain: '装货和卸货必须满足指定工位坐标约束，结合循环结构与合理巡航速度可显著提升往返吞吐效率。',
        analogy: '对应自动导引车（AGV）与产线调度协议：状态前置校验通过后才允许执行装卸动作。',
        subject_link: '信息科技：循环控制流与流程优化',
      });
    } else {
      concepts.push({
        title: input.level >= 3 ? '安全护栏与速度—制动权衡' : '速度与安全距离的耦合平衡',
        explain: '速度越高动能与制动距离越大；安全距离过小易引发碰撞，过大又可能导致窄道频繁停等超时，须用单变量实验找出可行区间。',
        analogy: '与物理中的制动距离公式及自动驾驶 AEB 阈值标定同理，需要平衡安全裕度与通行效率。',
        subject_link: input.level >= 3 ? '物理与信息科技：惯性、制动与多目标权衡' : '科学：控制变量对照实验',
      });
    }
  }

  if (input.level === 4) {
    concepts.push({
      title: '量化评估与工程迭代',
      explain: '结合完成度、用时与零碰撞三项加权指标，利用双屏回放与 Python 代码对照持续迭代最优控制策略。',
      subject_link: '高中信息技术：系统建模、优化与评价权重',
    });
  }

  const predictPrompt: LessonContent['predict_prompt'] = isArm
    ? {
        question: '实验前预测：若将抓取高度设为过高值（如 7 cm 以上），机械臂执行抓取会出现什么结果？',
        options: ['夹爪高于物体有效区间导致抓空', '物体会自动吸附至夹爪', '机械臂自动缩短至物体表面'],
        answer_index: 0,
        hint: '虚拟仿真严格按照设定的高度参数解算，超出物体有效高度容差带将触发抓空诊断。',
      }
    : isTransport
      ? {
          question: '实验前预测：尚未到达指定装货工位就调用「装货」指令，系统会如何响应？',
          options: ['触发工位校验失败提示，拒绝执行装货', '远程完成隔空装货', '自动瞬移至目标工位'],
          answer_index: 0,
          hint: '仿真引擎模拟真实物流工位协议，需先满足位置前置条件才能触发装卸状态变更。',
        }
      : {
          question: '实验前预测：同时将速度调至最大、将安全距离调至最小，运行时最易出现什么现象？',
          options: ['在障碍物附近制动余量不足触发碰撞', '绝对安全且用时最短', '机器人自动跨越静止障碍'],
          answer_index: 0,
          hint: '速度与安全制动距离正相关，建议保持路线不变，通过单变量对照验证边界。',
        };

  const badgeName = isArm
    ? '运动学分拣工程师'
    : isTransport
      ? '智慧物流调度员'
      : isReadOrRecog
        ? '多模态感知工程师'
        : input.level === 4
          ? '系统优化工程师'
          : '闭环控制先锋';

  return {
    module_id: mod.id,
    module_name: mod.name,
    tier_label: tierLabelForLevel(input.level),
    theme_line: '以 3D 虚拟仿真理解「感知—判断—行动—反馈」',
    story: {
      title: storyTitle,
      scene_hook: storyHook,
      question: storyQuestion,
    },
    loop_breakdown: {
      see: isArm
        ? '通过激光对准与坐标识别确定目标物体在桌面上的位置与高度。'
        : isReadOrRecog
          ? '通过激光测距扫描障碍距离，并读取目标点位仪表或视觉标识数据。'
          : '通过激光测距扇面持续感知障碍距离与自身位姿。',
      think: isArm
        ? '规划抓取、抬升、移动、放置顺序，并校核抓取高度是否处于有效区间。'
        : isTransport
          ? '规划装货工位与卸货工位之间的往返路径与循环控制结构。'
          : '依据航点顺序、安全距离阈值与作业条件生成决策指令。',
      act: isArm
        ? `${robotCn}解算多关节角度，平稳完成抓取与分拣投放。`
        : `${robotCn}沿规划轨迹移动${isPhoto ? '并在指定点位拍照记录' : isReadOrRecog ? '并完成识别读数' : isTransport ? '并按工位规范装卸' : ''}。`,
      feedback: '基于运行诊断、轨迹回放与 Python 代码对照，每次仅改变一个变量迭代优化。',
    },
    concepts,
    predict_prompt: predictPrompt,
    failure_insights: {
      E200: {
        title: '闭环实验验证通过',
        body: `${robotCn}已完成「${input.title}」。建议通过双屏轨迹回放对比耗时，单变量调整参数检验性能边界。`,
      },
      E203: {
        title: '路径规划或安全余量不足引发碰撞',
        body: '请结合红圈碰撞坐标检查航线是否穿越障碍包络区，增加绕行点并适当降低速度或增大安全距离。',
      },
      E204: {
        title: '停等或耗时超出限时阈值',
        body: '安全距离偏大或巡航速度过低会在通道内频繁触发停等，建议每次仅调整单个参数后重新仿真。',
      },
      E205: {
        title: '抓取高度偏离有效公差区间',
        body: '末端高度偏高会抓空、偏低会干涉台面，请观察 3D 垂直激光读数并将抓取高度调至 1–3 cm 区间。',
      },
      E206: {
        title: '目标状态未全部达成',
        body: '程序运行完毕但仍有必达航点、拍照取证、识别或返航步骤缺失，请对照课程指南核查指令序列。',
      },
      E208: {
        title: '装卸工位前置条件不满足',
        body: '必须在指定装货或卸货坐标范围内方可触发装卸动作，符合真实产线工位互锁协议。',
      },
    },
    real_world: {
      cases: sCtx.cases,
      safety_ethics: sCtx.ethics,
    },
    quiz: [
      {
        question: `在「${input.title}」虚拟仿真任务中，自主控制的核心闭环是？`,
        options: ['感知（采集）→ 判断（决策）→ 行动（执行）→ 反馈修正', '无传感器输入直接开环盲走', '仅固定轨迹运行而不作条件判断'],
        answer_index: 0,
        explanation: '具身智能系统通过持续感知环境、依据规则决策、驱动执行并利用反馈迭代修正，形成闭环。',
      },
      {
        question: isArm
          ? '要定量找出机械臂最稳定的抓取高度区间，以下哪种实验方法最严谨？'
          : '要准确评估某个控制参数对耗时与安全的影响，最科学的实验方法是？',
        options: ['保持其余条件不变，每次仅修改一个变量并对比仿真数据', '一次性同时修改全部参数与路径', '出现异常后不查看诊断直接重复运行'],
        answer_index: 0,
        explanation: '单变量控制法能够分离并定量观测每个参数对系统结果的真实贡献。',
      },
    ],
    reflection: `若将${robotCn}从虚拟仿真迁移部署到真实${sCtx.place}，除现有安全规则外还需考虑哪些现实不确定因素（如光照、地面摩擦或传感器噪声）？`,
    badge: {
      name: badgeName,
      tagline: `完成「${input.title}」3D 虚拟仿真实验与原理验证`,
    },
    classroom_pacing:
      input.level >= 4
        ? [
            { phase: '工程问题导入', minutes: '4 分钟', teacher_action: `展示${sCtx.place}仿真约束与评分权重。`, student_action: '明确约束条件，完成实验前预测。' },
            { phase: '原理对照实验', minutes: '14 分钟', teacher_action: '解析控制闭环与关键物理约束，演示基准轨迹。', student_action: '运行基准方案并对照 Python 控制流。' },
            { phase: '开放优化攻坚', minutes: '20 分钟', teacher_action: '巡场指导单变量调优与双屏回放诊断。', student_action: '多轮迭代优化速度、路径与安全策略。' },
            { phase: '复盘与思辨', minutes: '7 分钟', teacher_action: '大屏展演最优与异常案例，引导工程伦理讨论。', student_action: '提交方案，完成测验与迁移反思。' },
          ]
        : [
            { phase: '情境导入', minutes: '5 分钟', teacher_action: `呈现${sCtx.place}虚拟场景，明确探究问题。`, student_action: '观察 3D 场景约束，理解实验目标。' },
            { phase: '看·想·动原理课', minutes: '8 分钟', teacher_action: '讲解核心物理/算法原理卡，组织完成实验前预测。', student_action: '学习原理并提交预测假设。' },
            { phase: '分层实践调试', minutes: '20 分钟', teacher_action: '指导单变量调试，通过课堂看板关注卡点座位。', student_action: '搭建程序运行 3D 仿真，对照传感器遥测与 Python 代码。' },
            { phase: '投屏与测验复盘', minutes: '7 分钟', teacher_action: '大屏对比成功与异常回放，总结安全边界。', student_action: '提交方案，完成测验获取本课徽章。' },
          ],
  };
}
