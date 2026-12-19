import type { RobotKind } from './robots.js';

export type BlockCategory =
  | 'task'
  | 'motion'
  | 'manipulation'
  | 'transport'
  | 'perception'
  | 'control'
  | 'robot_action';

export type BlockType =
  // 任务
  | 'start_task'
  | 'end_task'
  | 'back_to_start'
  // 移动
  | 'goto'
  | 'move_forward'
  | 'move_backward'
  | 'turn_left'
  | 'turn_right'
  | 'stop'
  // 操作（机械臂）
  | 'move_above_object'
  | 'move_to_target'
  | 'pick'
  | 'place'
  | 'reset_pose'
  // 搬运
  | 'load_cargo'
  | 'unload_cargo'
  // 感知
  | 'photo'
  | 'guard_obstacle_stop'
  | 'recognize_color'
  | 'recognize_sign'
  | 'read_meter'
  | 'detect_object'
  | 'see_obstacle'
  // 控制
  | 'repeat'
  | 'wait'
  | 'if_do'
  | 'if_else'
  | 'set_var'
  | 'change_var'
  // 机型动作（P1）
  | 'duck_nod'
  | 'duck_flap'
  | 'duck_greet'
  | 'fhl_spin'
  | 'fhl_flash'
  | 'fhl_boost';

export interface BlockCategoryMeta {
  id: BlockCategory;
  label: string;
  color: string;
  bgTint: string;
  borderColor: string;
  icon: string;
}

export const BLOCK_CATEGORIES: Record<BlockCategory, BlockCategoryMeta> = {
  task: {
    id: 'task',
    label: '任务',
    color: '#E56522',
    bgTint: '#FFF3EC',
    borderColor: '#F39B6D',
    icon: 'Flag',
  },
  motion: {
    id: 'motion',
    label: '移动',
    color: '#256FE8',
    bgTint: '#EEF5FF',
    borderColor: '#6BA3F7',
    icon: 'Navigation',
  },
  manipulation: {
    id: 'manipulation',
    label: '操作',
    color: '#744EE8',
    bgTint: '#F4F0FF',
    borderColor: '#A388F5',
    icon: 'Hand',
  },
  transport: {
    id: 'transport',
    label: '搬运',
    color: '#0C9199',
    bgTint: '#ECFAFB',
    borderColor: '#4FC3CA',
    icon: 'Package',
  },
  perception: {
    id: 'perception',
    label: '感知',
    color: '#159957',
    bgTint: '#EDF9F2',
    borderColor: '#57C78C',
    icon: 'Eye',
  },
  control: {
    id: 'control',
    label: '控制',
    color: '#D9820B',
    bgTint: '#FFF8EB',
    borderColor: '#F0B44C',
    icon: 'Repeat',
  },
  robot_action: {
    id: 'robot_action',
    label: '动作',
    color: '#C83E7D',
    bgTint: '#FDF0F6',
    borderColor: '#E57DAE',
    icon: 'Sparkles',
  },
};

export interface BlockParamDef {
  name: string;
  label: string;
  kind: 'number' | 'anchor' | 'enum' | 'condition' | 'object' | 'string';
  min?: number;
  max?: number;
  step?: number;
  defaultValue: string | number;
  unit?: string;
  options?: Array<{ value: string; label: string }>;
}

export interface BlockDefinition {
  type: BlockType;
  label: string;
  ttsText: string;
  category: BlockCategory;
  robots: RobotKind[] | 'all';
  minLevel: 1 | 2 | 3 | 4;
  hasChildren?: boolean;
  hasElseChildren?: boolean;
  isConditionOnly?: boolean;
  isHat?: boolean;
  params: BlockParamDef[];
  /** 是否属于 P1 增项 */
  p1?: boolean;
}

/**
 * 表 C-1　基础机型的积木 + P1 增项机型动作积木
 */
export const BLOCK_CATALOG: Record<BlockType, BlockDefinition> = {
  // === 任务 ===
  start_task: {
    type: 'start_task',
    label: '开始任务',
    ttsText: '开始任务，放在程序最前面',
    category: 'task',
    robots: 'all',
    minLevel: 1,
    isHat: true,
    params: [],
  },
  end_task: {
    type: 'end_task',
    label: '结束任务',
    ttsText: '结束任务，停在当前位置',
    category: 'task',
    robots: 'all',
    minLevel: 1,
    params: [],
  },
  back_to_start: {
    type: 'back_to_start',
    label: '回到起点',
    ttsText: '回到起点位置',
    category: 'task',
    robots: ['quadruped', 'biped', 'wheeled'],
    minLevel: 1,
    params: [],
  },

  // === 移动 ===
  goto: {
    type: 'goto',
    label: '走到点位',
    ttsText: '朝选好的点位直线走过去',
    category: 'motion',
    robots: ['quadruped', 'biped', 'wheeled'],
    minLevel: 1,
    params: [
      { name: 'anchor', label: '点位', kind: 'anchor', defaultValue: 'p1' },
      { name: 'speed', label: '速度', kind: 'number', min: 0.2, max: 1.0, step: 0.1, defaultValue: 0.5, unit: 'm/s' },
    ],
  },
  move_forward: {
    type: 'move_forward',
    label: '前进',
    ttsText: '向前直走一段距离',
    category: 'motion',
    robots: ['quadruped', 'biped', 'wheeled'],
    minLevel: 1,
    params: [
      { name: 'distance', label: '距离', kind: 'number', min: 0.1, max: 5.0, step: 0.1, defaultValue: 1.0, unit: 'm' },
      { name: 'speed', label: '速度', kind: 'number', min: 0.2, max: 1.0, step: 0.1, defaultValue: 0.5, unit: 'm/s' },
    ],
  },
  move_backward: {
    type: 'move_backward',
    label: '后退',
    ttsText: '向后退一段距离',
    category: 'motion',
    robots: ['quadruped', 'biped', 'wheeled'],
    minLevel: 1,
    params: [
      { name: 'distance', label: '距离', kind: 'number', min: 0.1, max: 5.0, step: 0.1, defaultValue: 1.0, unit: 'm' },
      { name: 'speed', label: '速度', kind: 'number', min: 0.2, max: 1.0, step: 0.1, defaultValue: 0.5, unit: 'm/s' },
    ],
  },
  turn_left: {
    type: 'turn_left',
    label: '左转',
    ttsText: '向左转一个角度',
    category: 'motion',
    robots: ['quadruped', 'biped', 'wheeled'],
    minLevel: 1,
    params: [
      { name: 'angle', label: '角度', kind: 'number', min: 15, max: 180, step: 15, defaultValue: 90, unit: '°' },
    ],
  },
  turn_right: {
    type: 'turn_right',
    label: '右转',
    ttsText: '向右转一个角度',
    category: 'motion',
    robots: ['quadruped', 'biped', 'wheeled'],
    minLevel: 1,
    params: [
      { name: 'angle', label: '角度', kind: 'number', min: 15, max: 180, step: 15, defaultValue: 90, unit: '°' },
    ],
  },
  stop: {
    type: 'stop',
    label: '停下',
    ttsText: '立刻停下来',
    category: 'motion',
    robots: ['quadruped', 'biped', 'wheeled'],
    minLevel: 1,
    params: [],
  },

  // === 操作（机械臂）===
  move_above_object: {
    type: 'move_above_object',
    label: '移到物体上方',
    ttsText: '把夹爪移到选好物体的上方',
    category: 'manipulation',
    robots: ['arm'],
    minLevel: 1,
    params: [
      { name: 'anchor', label: '物体', kind: 'anchor', defaultValue: 'obj1' },
      {
        name: 'arm_speed',
        label: '速度',
        kind: 'enum',
        defaultValue: 'medium',
        options: [
          { value: 'slow', label: '慢' },
          { value: 'medium', label: '中' },
          { value: 'fast', label: '快' },
        ],
      },
    ],
  },
  move_to_target: {
    type: 'move_to_target',
    label: '移到目标区',
    ttsText: '把夹爪移到目标区上方',
    category: 'manipulation',
    robots: ['arm'],
    minLevel: 1,
    params: [
      { name: 'anchor', label: '目标区', kind: 'anchor', defaultValue: 'zone_a' },
      {
        name: 'arm_speed',
        label: '速度',
        kind: 'enum',
        defaultValue: 'medium',
        options: [
          { value: 'slow', label: '慢' },
          { value: 'medium', label: '中' },
          { value: 'fast', label: '快' },
        ],
      },
    ],
  },
  pick: {
    type: 'pick',
    label: '抓取',
    ttsText: '下降夹爪并抓起物体',
    category: 'manipulation',
    robots: ['arm'],
    minLevel: 1,
    params: [
      { name: 'grasp_height_cm', label: '抓取高度', kind: 'number', min: 0, max: 10, step: 1, defaultValue: 2, unit: 'cm' },
    ],
  },
  place: {
    type: 'place',
    label: '放下',
    ttsText: '下降夹爪并轻轻放下物体',
    category: 'manipulation',
    robots: ['arm'],
    minLevel: 1,
    params: [
      { name: 'grasp_height_cm', label: '放下高度', kind: 'number', min: 0, max: 10, step: 1, defaultValue: 2, unit: 'cm' },
    ],
  },
  reset_pose: {
    type: 'reset_pose',
    label: '回到初始姿态',
    ttsText: '机械臂回到开始时的姿势',
    category: 'manipulation',
    robots: ['arm'],
    minLevel: 1,
    params: [],
  },

  // === 搬运 ===
  load_cargo: {
    type: 'load_cargo',
    label: '装货',
    ttsText: '在装货点把货物装到背上',
    category: 'transport',
    robots: ['quadruped', 'wheeled'],
    minLevel: 2,
    params: [],
  },
  unload_cargo: {
    type: 'unload_cargo',
    label: '卸货',
    ttsText: '在卸货点把货物卸下来',
    category: 'transport',
    robots: ['quadruped', 'wheeled'],
    minLevel: 2,
    params: [],
  },

  // === 感知 ===
  photo: {
    type: 'photo',
    label: '拍照',
    ttsText: '用机器人相机拍一张照片',
    category: 'perception',
    robots: 'all',
    minLevel: 2,
    params: [],
  },
  guard_obstacle_stop: {
    type: 'guard_obstacle_stop',
    label: '移动时遇到障碍就停下',
    ttsText: '后面走路时遇到障碍保持安全距离停下',
    category: 'perception',
    robots: ['quadruped', 'biped', 'wheeled'],
    minLevel: 2,
    params: [
      { name: 'safety_distance', label: '安全距离', kind: 'number', min: 0.2, max: 1.5, step: 0.1, defaultValue: 0.5, unit: 'm' },
    ],
  },
  recognize_color: {
    type: 'recognize_color',
    label: '识别颜色',
    ttsText: '识别眼前物体的颜色',
    category: 'perception',
    robots: 'all',
    minLevel: 2,
    params: [
      { name: 'target', label: '对象', kind: 'object', defaultValue: 'auto' },
    ],
  },
  recognize_sign: {
    type: 'recognize_sign',
    label: '识别标志',
    ttsText: '识别前面的标志牌',
    category: 'perception',
    robots: 'all',
    minLevel: 2,
    params: [
      { name: 'target', label: '标志', kind: 'object', defaultValue: 'auto' },
    ],
  },
  read_meter: {
    type: 'read_meter',
    label: '读取仪表',
    ttsText: '读取仪表的数字',
    category: 'perception',
    robots: 'all',
    minLevel: 2,
    params: [
      { name: 'target', label: '仪表', kind: 'object', defaultValue: 'auto' },
    ],
  },
  detect_object: {
    type: 'detect_object',
    label: '检测到物体',
    ttsText: '看看前面有没有目标物体',
    category: 'perception',
    robots: 'all',
    minLevel: 2,
    params: [
      { name: 'target', label: '物体', kind: 'object', defaultValue: 'auto' },
    ],
  },
  see_obstacle: {
    type: 'see_obstacle',
    label: '看到障碍',
    ttsText: '判断前方安全距离内有没有障碍',
    category: 'perception',
    robots: ['quadruped', 'biped', 'wheeled'],
    minLevel: 3,
    isConditionOnly: true,
    params: [
      { name: 'safety_distance', label: '安全距离', kind: 'number', min: 0.2, max: 1.5, step: 0.1, defaultValue: 0.5, unit: 'm' },
    ],
  },

  // === 控制 ===
  repeat: {
    type: 'repeat',
    label: '重复',
    ttsText: '把里面的积木重复做几次',
    category: 'control',
    robots: 'all',
    minLevel: 2,
    hasChildren: true,
    params: [
      { name: 'times', label: '次数', kind: 'number', min: 1, max: 10, step: 1, defaultValue: 3, unit: '次' },
    ],
  },
  wait: {
    type: 'wait',
    label: '等待',
    ttsText: '原地等一小会儿',
    category: 'control',
    robots: 'all',
    minLevel: 2,
    params: [
      { name: 'seconds', label: '时间', kind: 'number', min: 0.5, max: 10, step: 0.5, defaultValue: 1, unit: '秒' },
    ],
  },
  if_do: {
    type: 'if_do',
    label: '如果……就……',
    ttsText: '如果条件成立，就执行里面的积木',
    category: 'control',
    robots: 'all',
    minLevel: 3,
    hasChildren: true,
    params: [
      {
        name: 'condition',
        label: '条件',
        kind: 'condition',
        defaultValue: 'obstacle_within',
        options: [
          { value: 'obstacle_within', label: '看到障碍' },
          { value: 'color_is_red', label: '颜色是红色' },
          { value: 'color_is_blue', label: '颜色是蓝色' },
          { value: 'color_is_green', label: '颜色是绿色' },
          { value: 'sign_detected', label: '识别到标志' },
          { value: 'object_detected', label: '检测到物体' },
          { value: 'meter_normal', label: '仪表正常' },
          { value: 'var_gt_1', label: '计数大于 1' },
        ],
      },
      { name: 'safety_distance', label: '安全距离', kind: 'number', min: 0.2, max: 1.5, step: 0.1, defaultValue: 0.5, unit: 'm' },
    ],
  },
  if_else: {
    type: 'if_else',
    label: '如果……否则……',
    ttsText: '如果条件成立做第一组，不成立做第二组',
    category: 'control',
    robots: 'all',
    minLevel: 3,
    hasChildren: true,
    hasElseChildren: true,
    params: [
      {
        name: 'condition',
        label: '条件',
        kind: 'condition',
        defaultValue: 'color_is_red',
        options: [
          { value: 'obstacle_within', label: '看到障碍' },
          { value: 'color_is_red', label: '颜色是红色' },
          { value: 'color_is_blue', label: '颜色是蓝色' },
          { value: 'color_is_green', label: '颜色是绿色' },
          { value: 'sign_detected', label: '识别到标志' },
          { value: 'object_detected', label: '检测到物体' },
          { value: 'meter_normal', label: '仪表正常' },
          { value: 'var_gt_1', label: '计数大于 1' },
        ],
      },
      { name: 'safety_distance', label: '安全距离', kind: 'number', min: 0.2, max: 1.5, step: 0.1, defaultValue: 0.5, unit: 'm' },
    ],
  },
  set_var: {
    type: 'set_var',
    label: '设置计数',
    ttsText: '把计数设为指定数字',
    category: 'control',
    robots: 'all',
    minLevel: 3,
    params: [
      {
        name: 'var_name',
        label: '变量',
        kind: 'enum',
        defaultValue: 'count',
        options: [
          { value: 'count', label: '计数' },
          { value: 'retry', label: '重试次数' },
        ],
      },
      { name: 'value', label: '数值', kind: 'number', min: 0, max: 20, step: 1, defaultValue: 0 },
    ],
  },
  change_var: {
    type: 'change_var',
    label: '计数增加',
    ttsText: '把计数加上一个数字',
    category: 'control',
    robots: 'all',
    minLevel: 3,
    params: [
      {
        name: 'var_name',
        label: '变量',
        kind: 'enum',
        defaultValue: 'count',
        options: [
          { value: 'count', label: '计数' },
          { value: 'retry', label: '重试次数' },
        ],
      },
      { name: 'delta', label: '增加', kind: 'number', min: -5, max: 5, step: 1, defaultValue: 1 },
    ],
  },

  // === 机型动作（P1）===
  duck_nod: {
    type: 'duck_nod',
    label: '点头示意',
    ttsText: '小鸭机器人点点头',
    category: 'robot_action',
    robots: ['biped'],
    minLevel: 1,
    params: [],
    p1: true,
  },
  duck_flap: {
    type: 'duck_flap',
    label: '拍拍翅膀',
    ttsText: '小鸭机器人开心地拍拍翅膀',
    category: 'robot_action',
    robots: ['biped'],
    minLevel: 1,
    params: [],
    p1: true,
  },
  duck_greet: {
    type: 'duck_greet',
    label: '打招呼',
    ttsText: '小鸭机器人向大家打招呼',
    category: 'robot_action',
    robots: ['biped'],
    minLevel: 2,
    params: [],
    p1: true,
  },
  fhl_spin: {
    type: 'fhl_spin',
    label: '原地旋转一圈',
    ttsText: '风火轮原地转一圈展示',
    category: 'robot_action',
    robots: ['wheeled'],
    minLevel: 1,
    params: [],
    p1: true,
  },
  fhl_flash: {
    type: 'fhl_flash',
    label: '警示灯闪烁',
    ttsText: '风火轮闪烁安全提示灯',
    category: 'robot_action',
    robots: ['wheeled'],
    minLevel: 1,
    params: [],
    p1: true,
  },
  fhl_boost: {
    type: 'fhl_boost',
    label: '开启巡航模式',
    ttsText: '风火轮切换为平稳巡航模式',
    category: 'robot_action',
    robots: ['wheeled'],
    minLevel: 2,
    params: [],
    p1: true,
  },
};

export function isBlockAllowedForRobot(blockType: BlockType, kind: RobotKind): boolean {
  const def = BLOCK_CATALOG[blockType];
  if (!def) return false;
  return def.robots === 'all' || def.robots.includes(kind);
}

/**
 * TE-08：同时开放的参数个数按难度档限制
 * 第一档 1 个，第二档 1 至 2 个，第三、四档按任务开放
 */
export function maxOpenParamsForLevel(level: 1 | 2 | 3 | 4): number {
  if (level === 1) return 1;
  if (level === 2) return 2;
  return 99;
}

export const LEVEL_LABELS: Record<1 | 2 | 3 | 4, { title: string; grades: string; summary: string }> = {
  1: { title: '第一档', grades: '三、四年级', summary: '基础顺序积木，最多开放 1 个参数' },
  2: { title: '第二档', grades: '五、六年级', summary: '感知、搬运与重复，开放 1 至 2 个参数' },
  3: { title: '第三档', grades: '初中', summary: '条件判断与变量，可开启 Python 对照' },
  4: { title: '第四档', grades: '高中', summary: '完整控制流、自动得分与权重调节' },
};
