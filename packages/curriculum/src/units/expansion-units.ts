import type { DifficultyLevel, Program } from '@yq-edu/shared';
import { buildUnit, quadSpeedParam, safetyDistParam, type UnitBundle } from './unit-factory.js';
import { BASE_UNITS } from './base-units.js';

/**
 * 扩展场景与虚拟机型课程包（共 24 个单元：生态公园8 + 双足 MicroDuck8 + 风火轮8）。
 */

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
    summary: isDelivery
      ? `在公园环湖步道完成「${title}」补给运送任务。`
      : `在公园环湖步道完成「${title}」巡检任务。`,
    objectives: ['认识生态公园各个点位', '安全绕开池塘与障碍'],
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
    whitelist:
      level === 1
        ? ['start_task', 'goto', 'back_to_start']
        : level === 2
          ? [
              'start_task',
              'goto',
              'guard_obstacle_stop',
              'photo',
              ...(recAt.length > 0 ? ['recognize_sign'] : []),
              ...(meterAt.length > 0 ? ['read_meter'] : []),
              ...(isDelivery ? ['load_cargo', 'unload_cargo'] : []),
              'repeat',
              'back_to_start',
            ]
          : [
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
    params: level === 1 ? [quadSpeedParam(0.7)] : [quadSpeedParam(0.7), safetyDistParam(0.45)],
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
  const isPhotoUnit = id === 'DUCK-03';
  const isSignUnit = id === 'DUCK-07';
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
    if (isSignUnit && a === 'sign_safe') {
      refBlocks.push({ id: `rs_${a}`, type: 'recognize_sign', params: { target: 'sign_safe' } });
    }
    if (i === 0) {
      for (const act of actions) {
        refBlocks.push({ id: `act_${act}`, type: act });
      }
    }
    if (isPhotoUnit && a === 'p2') {
      refBlocks.push({ id: 'rp_p2', type: 'photo' });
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
      photo_at: isPhotoUnit ? ['p2'] : [],
      recognize_at: isSignUnit ? ['sign_safe'] : [],
      read_meter_at: [],
      required_actions: actions,
    },
    whitelist:
      level === 1
        ? ['start_task', 'goto', 'duck_nod', 'duck_flap', 'back_to_start']
        : level === 2
          ? ['start_task', 'goto', 'duck_nod', 'duck_flap', 'duck_greet', 'photo', 'wait', 'repeat', 'guard_obstacle_stop', 'back_to_start']
          : [
              'start_task',
              'goto',
              'duck_nod',
              'duck_flap',
              'duck_greet',
              ...(isSignUnit ? ['recognize_sign'] : []),
              'photo',
              'wait',
              'repeat',
              'if_do',
              'guard_obstacle_stop',
              'back_to_start',
            ],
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
    whitelist:
      level === 1
        ? ['start_task', 'goto', 'fhl_spin', 'fhl_flash', 'back_to_start']
        : level === 2
          ? [
              'start_task',
              'goto',
              ...(isDelivery ? ['load_cargo', 'unload_cargo'] : []),
              'fhl_spin',
              'fhl_flash',
              'fhl_boost',
              'repeat',
              'guard_obstacle_stop',
              'photo',
              'back_to_start',
            ]
          : ['start_task', 'goto', 'load_cargo', 'unload_cargo', 'fhl_spin', 'fhl_flash', 'fhl_boost', 'repeat', 'guard_obstacle_stop', 'photo', 'if_do', 'back_to_start'],
    params:
      level === 1
        ? [{ name: 'speed', label: '速度', block: 'goto', min: 0.3, max: 1.4, default: 0.9, step: 0.1, unit: 'm/s' }]
        : [{ name: 'speed', label: '速度', block: 'goto', min: 0.3, max: 1.4, default: 0.9, step: 0.1, unit: 'm/s' }, safetyDistParam(0.6)],
    seed: 20270901 + idx,
    initialBlocks: [
      { id: 'b1', type: 'start_task' },
      { id: 'b2', type: actions[0] },
    ],
    refBlocks,
  });
});

export { PARK_UNITS, MICRODUCK_UNITS, FENGHUOLUN_UNITS };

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
