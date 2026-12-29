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
      return 'L1 启蒙探索 · 认识机器人';
    case 2:
      return 'L2 进阶挑战 · 感知与避障';
    case 3:
      return 'L3 编程思维 · 循环与判断';
    case 4:
      return 'L4 创意进阶 · 综合规划';
  }
}

export function robotNameCn(modelId: RobotModelId): string {
  switch (modelId) {
    case 'QUAD-GO2':
      return '四足机器狗';
    case 'ARM-SO101':
      return '桌面机械臂';
    case 'BIPED-MICRODUCK':
      return '小鸭机器人';
    case 'WHEEL-FHL':
      return '风火轮小车';
  }
}

export function sceneContext(sceneId: string): {
  place: string;
  cases: string[];
  ethics: string;
} {
  if (sceneId.includes('WAREHOUSE')) {
    return {
      place: '智慧仓库',
      cases: ['快递分拣机械臂', '仓库搬货小机器人', '水果自动挑拣机'],
      ethics: '机器人在仓库干活时，大家要站在安全线外，别伸手进去哦！',
    };
  }
  if (sceneId.includes('HOME') || sceneId.includes('LIVING')) {
    return {
      place: '温馨客厅',
      cases: ['家里扫地小机器人', '帮老人端水的小助手', '桌面整理机械臂'],
      ethics: '家里的机器人要保护大家隐私，遇到小朋友和老人要主动慢下来！',
    };
  }
  if (sceneId.includes('CAMPUS')) {
    return {
      place: '智慧校园',
      cases: ['校园送书小车', '走廊安全巡逻机器狗', '科技馆迎宾小机器人'],
      ethics: '校园里同学多，机器人要慢慢走、礼让行人，不挡住走廊通道！',
    };
  }
  if (sceneId.includes('PARK')) {
    return {
      place: '生态公园',
      cases: ['公园巡逻机器狗', '爱护花草提醒小助手', '空气质量监测小车'],
      ethics: '在公园里要爱护草坪、远离池塘边，遇到散步的人先停下让路！',
    };
  }
  return {
    place: '智慧小区',
    cases: ['小区巡逻机器狗', '医院送药小车', '快递无人配送车'],
    ethics: '在小区遇到巡逻机器人时，别突然挡在它前面，保持安全距离最棒！',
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
 * 为全部 48 个实训单元生成面向小学 1–6 年级的简洁故事、四格「看·想·动·再看」拆解、
 * 2 张生活化原理卡、小预测、鼓励式提示、小测验与标准课堂节奏。
 */
export function buildUnitLessonContent(input: UnitLessonInput): LessonContent {
  const exact = HANDCRAFTED_LESSONS[input.id];
  if (exact) return exact;

  const mod = pickModule(input);
  const robotCn = robotNameCn(input.modelId);
  const sCtx = sceneContext(input.sceneId);
  const isArm = input.modelId === 'ARM-SO101';
  const isLivingArm = input.sceneId === 'SCN-LIVING-ARM-01';
  const isGreet = input.goal.type === 'interact_and_greet' || input.modelId === 'BIPED-MICRODUCK';
  const isTransport = input.goal.type === 'transport_cargo';
  const isMultiDelivery = isTransport && (input.goal.deliveries ?? 1) > 1;
  const isReadOrRecog = input.goal.read_meter_at.length > 0 || input.goal.recognize_at.length > 0;
  const isPhoto = input.goal.photo_at.length > 0;
  const duckRequiredActions = input.goal.required_actions ?? [];
  const duckActionText = duckRequiredActions.includes('duck_flap')
    ? '拍翼问好'
    : duckRequiredActions.includes('duck_greet')
      ? '打招呼'
      : '点头示意';

  const shortPlace = sCtx.place.slice(-2);

  const storyTitle = isArm
    ? `巧手机械臂：${input.title}`
    : isGreet
      ? input.title.includes('小鸭')
        ? `快乐打招呼：${input.title}`
        : `小鸭登场：${input.title}`
      : isTransport
        ? input.title.includes('快递')
          ? `出发去送货：${input.title}`
          : `小小快递员：${input.title}`
        : isReadOrRecog
          ? `火眼小侦探：${input.title}`
          : input.title.includes(shortPlace)
            ? `出发去探险：${input.title}`
            : `${shortPlace}小探险：${input.title}`;

  const storyHook = isArm
    ? `在${sCtx.place}里，${robotCn}准备好了，今天要完成「${input.title}」挑战！`
    : isGreet
      ? `${robotCn}摇摇摆摆来到${sCtx.place}，要用俏皮动作完成「${input.title}」！`
      : isTransport
        ? `${sCtx.place}忙起来啦，快派${robotCn}又稳又快完成「${input.title}」！`
        : isReadOrRecog
          ? `${robotCn}睁大电子眼来到${sCtx.place}，寻找线索完成「${input.title}」！`
          : `${robotCn}出发来到${sCtx.place}，快帮它规划路线完成「${input.title}」！`;

  const storyQuestion = isArm
    ? isReadOrRecog
      ? '机械臂怎么分清红、蓝、绿，还能稳稳抓起来呢？'
      : '机械臂怎么知道抓多高，才不会抓空或碰桌子？'
    : isGreet
      ? '小鸭走路摇摇摆摆的，怎样排路线和动作最稳？'
      : isTransport
        ? '往返送货时，怎样才能不撞东西又跑得更快呢？'
        : isReadOrRecog
          ? '机器人没有真眼睛，怎么看懂标志和仪表数字呢？'
          : input.level === 1
            ? '机器人听不懂悄悄话，怎样一步步告诉它往哪走？'
            : '路上有障碍物挡道，怎么帮机器人安全绕过去呢？';

  const concepts: LessonContent['concepts'] = [];
  if (isArm && isReadOrRecog) {
    concepts.push({
      title: '把颜色变成数字信号',
      explain: '颜色传感器把红、蓝、绿变成信号，告诉机械臂放进哪个框。',
      analogy: '就像红绿灯，看到红灯停、绿灯行一样清楚！',
      subject_link: '信息科技 · 颜色识别与判断',
    });
    concepts.push({
      title: '先看再选：如果…就…',
      explain: '用条件判断积木，机器人就能先看颜色，再自己决定放哪里。',
      analogy: '就像分垃圾，纸盒放蓝桶、果皮放绿桶！',
      subject_link: '信息科技 · 条件判断',
    });
  } else if (isArm) {
    concepts.push({
      title: '会转弯的灵活关节',
      explain: '多个会转动的关节一起配合，才能把夹爪准确送到物品上方。',
      analogy: '就像我们的肩膀、手肘和手腕一起弯着去拿铅笔！',
      subject_link: '科学 · 仿生结构与运动',
    });
    concepts.push({
      title: '刚刚好的抓取高度',
      explain: '抓手太高会抓空，太低会碰桌子，调到 1 到 3 厘米最稳当。',
      analogy: '就像玩抓娃娃机，爪子降得不高不低才抓得住！',
      subject_link: '科学 · 测量与控制',
    });
  } else if (isGreet) {
    concepts.push({
      title: '双足小鸭的小碎步',
      explain: '小鸭用两只脚轮流迈步，走得慢一点，转弯时才稳稳不晃倒。',
      analogy: '就像企鹅走路，小步慢走稳稳当当不摔跤！',
      subject_link: '科学 · 平衡与运动',
    });
    concepts.push({
      title: '按顺序编排见面礼',
      explain: '把走路和点头、拍翼按先后排好，小鸭就会乖乖表演动作。',
      analogy: '就像按舞步口令排练，先走两步再敬个礼！',
      subject_link: '信息科技 · 顺序与互动',
    });
  } else {
    concepts.push({
      title: input.level === 1 ? '按顺序听懂每一步' : '边看边想再行动',
      explain:
        input.level === 1
          ? '机器人严格按积木从上到下的顺序行动，每一步都要说清楚。'
          : '机器人边走边用雷达看路，想好怎么躲再迈步，错了马上改。',
      analogy:
        input.level === 1
          ? '就像照着乐高说明书，一步步拼才能拼出完整造型！'
          : '就像骑车看红绿灯，眼睛看、脑子想、手脚跟着动！',
      subject_link: input.level === 1 ? '信息科技 · 顺序小积木' : '信息科技 · 感知与控制',
    });
    if (isReadOrRecog) {
      concepts.push({
        title: '把线索变成数字信号',
        explain: '电子眼和读表器把标志、刻度变成数字，机器人才能做判断。',
        analogy: '就像电子体温计，把发没发烧变成清楚的数字！',
        subject_link: '信息科技 · 信息信号与判断',
      });
    } else if (isTransport) {
      concepts.push(
        isMultiDelivery
          ? {
              title: '定点装卸与重复循环',
              explain: '走到指定位置才能装卸货，用重复积木还能让多趟送货更省事。',
              analogy: '就像公交车到站才开门，一圈圈重复跑不用重画图！',
              subject_link: '信息科技 · 重复循环',
            }
          : {
              title: '定点装卸与安全送达',
              explain: '机器人必须先走到装货点圆环再装货，送到卸货点圆环才能卸货。',
              analogy: '就像快递车要先开到驿站门口装箱，再到目的地交货！',
              subject_link: '信息科技 · 顺序与状态约束',
            },
      );
    } else if (input.level === 4) {
      concepts.push({
        title: '又快又稳的平衡术',
        explain: '跑太快容易撞，太小心又会超时，一次只改一个数，才能调出合适的速度和安全距离。',
        analogy: '就像骑滑板车，既要赶时间，又要提前刹车不撞人！',
        subject_link: '科学 · 速度与对比实验',
      });
    } else if (input.hasSafetyParam) {
      concepts.push({
        title: '跑越快越要早刹车',
        explain: '速度越快冲劲越大，把安全距离留足，遇到障碍才能稳稳刹住。',
        analogy: '就像跑得飞快时喊停，总要多滑出两步才停得住！',
        subject_link: '科学 · 速度与安全距离',
      });
    } else {
      concepts.push({
        title: '看清路标稳稳出发',
        explain: '按起点到终点的顺序连接点位积木，速度适中就能平稳不跑偏。',
        analogy: '就像跟着地面箭头慢慢走，一步不错就能到达终点！',
        subject_link: '科学 · 方向与顺序规划',
      });
    }
  }

  const predictPrompt: LessonContent['predict_prompt'] = isArm
    ? {
        question: '猜一猜：把抓取高度调到 7 厘米（太高啦），机械臂会怎样？',
        options: ['物品自己飞进爪子里', '爪子悬在半空抓个空', '机械臂自己弯腰去够'],
        answer_index: 1,
        hint: '机械臂很听话，高度设太高就会够不到，调到 1 到 3 厘米试试！',
      }
    : isGreet
      ? {
          question: '猜一猜：忘了放打招呼动作积木，小鸭走到终点后会怎样？',
          options: ['只会停在原地，不会做动作', '自己发明一套新舞蹈', '原地转圈飞起来'],
          answer_index: 0,
          hint: '机器人不会自己加戏，只有把点头、拍翼或打招呼积木拼上去才会做动作哦！',
        }
      : isTransport
        ? {
            question: '猜一猜：还没走到装货点就按「装货」，机器人会怎样？',
            options: ['隔空把货物变到背上', '瞬间闪现到装货点', '提示没到位置，不能装货'],
            answer_index: 2,
            hint: '就像快递车要开到驿站门口才能搬箱子，先走到装货点再装货哦！',
          }
        : input.hasSafetyParam
          ? {
              question: '猜一猜：速度开到最快、安全距离设到最小，容易发生什么？',
              options: ['来不及刹车，容易撞上障碍', '跑得又快又稳绝不会撞', '机器人会直接跳过去'],
              answer_index: 0,
              hint: '跑得越快冲劲越大，把安全距离留足一点，机器人才能稳稳刹住！',
            }
          : {
              question: '猜一猜：少拼了中间必经点位的积木，机器人跑完后会怎样？',
              options: ['会提示还差目标点没走到', '机器人自己补上漏掉的点', '原地变成超级英雄'],
              answer_index: 0,
              hint: '机器人只执行主链里拼好的积木，别漏掉任何一个目标点位哦！',
            };

  const badge = isArm
    ? { name: '巧手小达人', tagline: `完成「${input.title}」机械臂挑战！` }
    : isGreet
      ? { name: '小鸭好伙伴', tagline: `和小鸭一起完成「${input.title}」！` }
      : isTransport
        ? { name: '金牌小快递员', tagline: `稳稳完成「${input.title}」运送任务！` }
        : isReadOrRecog
          ? { name: '火眼小侦探', tagline: `细心完成「${input.title}」观察任务！` }
          : { name: '安全小指挥官', tagline: `零碰撞完成「${input.title}」巡逻挑战！` };

  return {
    module_id: mod.id,
    module_name: mod.name,
    tier_label: tierLabelForLevel(input.level),
    theme_line: '看一看 · 想一想 · 动起来 · 变更好',
    story: {
      title: storyTitle,
      scene_hook: storyHook,
      question: storyQuestion,
    },
    loop_breakdown: {
      see: isArm
        ? isReadOrRecog
          ? '先看清包裹颜色，再用红点激光量高度。'
          : '用红点激光看清物品的位置和高矮。'
        : isGreet
          ? '看清周围路况和打招呼的目标点。'
          : isReadOrRecog
            ? '用雷达找路，再看清标志或仪表数字。'
            : '用头顶雷达量一量前方离障碍有多远。',
      think: isArm
        ? isReadOrRecog
          ? '用“如果…就…”选好颜色框，定好抓手高度。'
          : '想好抓、搬、放的顺序和抓手高度。'
        : isGreet
          ? '排好走路顺序，选好要做的可爱动作。'
          : isTransport
            ? '算好装货、卸货的往返路线和次数。'
            : '按顺序排好路线，决定哪里减速或绕行。',
      act: isArm
        ? '转动灵活关节，稳稳抓起物品放进框。'
        : isGreet
          ? '摇摆着迈步前进，到点点头拍翼问好。'
          : isTransport
            ? '沿着安全路线稳稳跑，按时完成装卸货。'
            : isPhoto
              ? '沿路线平稳前进，到指定点位咔嚓拍照。'
              : isReadOrRecog
                ? '平稳走到目标前，仔细看清标志或仪表。'
                : '迈开步子出发，稳稳走到每个目标圆环。',
      feedback: isArm
        ? '看有没有抓空，每次微调高度再试一次。'
        : '看回放查碰撞和用时，每次改一个数再试。',
    },
    concepts,
    predict_prompt: predictPrompt,
    failure_insights: {
      E200: {
        title: '太棒啦，任务成功！',
        body: `${robotCn}顺利完成「${input.title}」！看看回放，试着微调速度挑战更快吧！`,
      },
      E203: {
        title: '哎呀，撞到障碍啦',
        body: '看看红圈撞在哪里，加个绕行点，或者调慢速度、留大安全距离再试！',
      },
      E204: {
        title: '时间用完啦，再加快点',
        body: '可能是速度太慢，或安全距离太大总在等，每次微调一个数试试看！',
      },
      E205: {
        title: '抓手高度差了一点点',
        body: '太高会抓空、太低会碰桌子，把抓取高度调到 1 到 3 厘米再试吧！',
      },
      E206: {
        title: '还差几步就完成啦',
        body: '对照任务目标查一查，有没有漏掉拍照、看标志，或忘记回到起点哦！',
      },
      E208: {
        title: '还没走到装卸点哦',
        body: '请先让机器人走到装货点或卸货点圆环里，再执行装货和卸货积木！',
      },
    },
    real_world: {
      cases: sCtx.cases,
      safety_ethics: sCtx.ethics,
    },
    quiz: [
      {
        question: `完成「${input.title}」时，机器人工作的正确顺序是？`,
        options: ['闭着眼睛一直往前冲', '先看清环境，再想好办法，最后动起来', '随便乱走碰运气'],
        answer_index: 1,
        explanation: '机器人和我们一样，先看、再想、最后动，出错后再调整就会越来越棒！',
      },
      isArm
        ? {
            question: isLivingArm ? '机械臂总是抓空书桌上的物品，最先应该检查什么？' : '机械臂总是抓空包裹，最先应该检查什么？',
            options: ['把抓取高度调到 1 到 3 厘米试试', '把电脑屏幕调亮一点', '把音量开到最大'],
            answer_index: 0,
            explanation: isLivingArm
              ? '抓取高度太高就会够不到桌面物品，先调准高度就能稳稳抓起来啦！'
              : '抓取高度太高就会够不到包裹，先调准高度就能稳稳抓起来啦！',
          }
        : isGreet
          ? {
              question: `想让小鸭走到点位后准时完成「${duckActionText}」，积木要怎么拼？`,
              options: ['只放走路积木就行', '先把走路积木和动作积木按顺序接好', '把积木随便散落在屏幕里'],
              answer_index: 1,
              explanation: '只有把积木按先后顺序接在一起，小鸭才会乖乖一步步照做！',
            }
          : {
              question: '想找出最合适的速度，哪种调试办法最管用？',
              options: ['同时把路线、速度、距离全改掉', '撞了也不看回放，直接重跑', '路线不变，每次只改速度再对比结果'],
              answer_index: 2,
              explanation: '一次只改一个数，才能一眼看清到底是哪个调整让机器人变更好！',
            },
    ],
    reflection: isArm
      ? '如果让桌面机械臂帮忙夹起一颗娇嫩的草莓，你觉得还要注意什么呢？'
      : isGreet
        ? '如果你有一只小鸭机器人小伙伴，你最想教它在学校或家里帮什么忙？'
        : `如果在真实的${sCtx.place}遇到小朋友跑过，你希望${robotCn}第一时间怎么做？`,
    badge,
    classroom_pacing:
      input.level >= 4
        ? [
            { phase: '挑战导入', minutes: '5 分钟', teacher_action: `展示${sCtx.place}综合任务，明确安全第一的原则。`, student_action: '观察场景路线，完成任务前小预测。' },
            { phase: '搭好基础版', minutes: '12 分钟', teacher_action: '引导先拼出能安全跑通的基础积木程序。', student_action: '运行基础方案，观察路线和用时。' },
            { phase: '创意大优化', minutes: '18 分钟', teacher_action: '鼓励尝试不同路线、速度和保护距离组合。', student_action: '对比多轮回放，找到又快又稳的方案。' },
            { phase: '展示与评议', minutes: '5 分钟', teacher_action: '大屏对比优秀方案，讨论机器人安全礼仪。', student_action: '分享调优心得，完成测验领取徽章。' },
          ]
        : [
            { phase: '故事导入', minutes: '5 分钟', teacher_action: `播放${sCtx.place} 3D 场景，聊聊今天的机器人任务。`, student_action: '看图找起点和目标点，说说任务要求。' },
            { phase: '看图学原理', minutes: '8 分钟', teacher_action: '带大家看「看·想·动」四格画，一起猜一猜结果。', student_action: '读懂 2 张小卡片，选出自己的小预测。' },
            { phase: '动手拼积木', minutes: '20 分钟', teacher_action: '巡堂指导拼积木，鼓励每次只改一个数对比效果。', student_action: '拼积木运行 3D 动画，看看回放再优化。' },
            { phase: '分享领徽章', minutes: '7 分钟', teacher_action: '大屏展示有趣方案，总结安全小规则。', student_action: '提交作品，答对 2 道小测验领徽章。' },
          ],
  };
}
