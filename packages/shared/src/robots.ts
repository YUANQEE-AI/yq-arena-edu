export type RobotKind = 'quadruped' | 'arm' | 'biped' | 'wheeled';

export type RobotModelId =
  | 'QUAD-GO2'
  | 'ARM-SO101'
  | 'BIPED-MICRODUCK'
  | 'WHEEL-FHL';

export interface RobotSpec {
  modelId: RobotModelId;
  name: string;
  shortName: string;
  referenceModel: string;
  kind: RobotKind;
  priority: 'P0' | 'P1';
  packId: string;
  /** 机身包围体 [长, 宽, 高] (m)，机械臂为底座尺寸 */
  boundingBox: [number, number, number];
  /** 移动最大速度 (m/s) */
  maxSpeed: number;
  /** 转向角速度 (deg/s) */
  yawRateDeg: number;
  /** 0.5 m/s 时最大制动距离 (m) */
  brakingDistanceAt05: number;
  /** 机械臂工作半径 (m) */
  workRadius?: number;
  /** 机械臂末端三档速度 (m/s) */
  armSpeeds?: { slow: number; medium: number; fast: number };
  /** 机械臂抓取容差 */
  graspPosTolM?: number;
  graspAngleTolDeg?: number;
  /** 跨机器重复运行轨迹容差 */
  repeatPosTolM: number;
  repeatYawTolDeg: number;
  description: string;
  licenseNote: string;
}

/**
 * 表 C-3　机型运动参数（建议值）及 P1 增项机型参数
 */
export const ROBOT_SPECS: Record<RobotModelId, RobotSpec> = {
  'QUAD-GO2': {
    modelId: 'QUAD-GO2',
    name: '四足机器人',
    shortName: '机器狗',
    referenceModel: '宇树 Go2（运动学简化模型）',
    kind: 'quadruped',
    priority: 'P0',
    packId: 'PACK-BASE-1.0',
    boundingBox: [0.70, 0.31, 0.40],
    maxSpeed: 1.0,
    yawRateDeg: 90,
    brakingDistanceAt05: 0.15,
    repeatPosTolM: 0.02,
    repeatYawTolDeg: 2,
    description: '适用于小区巡检、校园巡检、家庭寻物与仓储搬运，采用运动学驱动与四足步态动画。',
    licenseNote: '程序化低多边形几何体（自研）；如替换为外部 URDF/网格需核对对应开源许可证。',
  },
  'ARM-SO101': {
    modelId: 'ARM-SO101',
    name: '桌面机械臂',
    shortName: '机械臂',
    referenceModel: 'SO-101（解析逆运动学模型）',
    kind: 'arm',
    priority: 'P0',
    packId: 'PACK-BASE-1.0',
    boundingBox: [0.18, 0.18, 0.42],
    maxSpeed: 0.2,
    yawRateDeg: 120,
    brakingDistanceAt05: 0.01,
    workRadius: 0.35,
    armSpeeds: { slow: 0.05, medium: 0.10, fast: 0.20 },
    graspPosTolM: 0.01,
    graspAngleTolDeg: 10,
    repeatPosTolM: 0.02,
    repeatYawTolDeg: 2,
    description: '适用于仓储分拣与桌面整理，解析逆运动学移动末端，吸附式夹爪容差 1 厘米 / 10 度。',
    licenseNote: '程序化低多边形几何体（自研）；参考 SO-101 尺寸参数，商用替换网格前需核对 Apache-2.0 许可。',
  },
  'BIPED-MICRODUCK': {
    modelId: 'BIPED-MICRODUCK',
    name: 'YQ MicroDuck 双足机器人',
    shortName: '小鸭机器人',
    referenceModel: 'YQ MicroDuck（P1 增项机型）',
    kind: 'biped',
    priority: 'P1',
    packId: 'PACK-BOT-MICRODUCK-1.0',
    boundingBox: [0.32, 0.26, 0.42],
    maxSpeed: 0.6,
    yawRateDeg: 100,
    brakingDistanceAt05: 0.10,
    repeatPosTolM: 0.02,
    repeatYawTolDeg: 2,
    description: '灵巧双足互动机器人，支持点头、拍翼与打招呼等机型专属动作，适合客厅与校园互动任务。',
    licenseNote: '自研增项机型参数；若参考开源双足设计，商用发布前须完成外观与许可证核查。',
  },
  'WHEEL-FHL': {
    modelId: 'WHEEL-FHL',
    name: 'YQ 风火轮机器人',
    shortName: '风火轮',
    referenceModel: 'YQ 风火轮双轮平衡机器人（P1 增项机型）',
    kind: 'wheeled',
    priority: 'P1',
    packId: 'PACK-BOT-FENGHUOLUN-1.0',
    boundingBox: [0.48, 0.42, 0.36],
    maxSpeed: 1.4,
    yawRateDeg: 140,
    brakingDistanceAt05: 0.12,
    repeatPosTolM: 0.02,
    repeatYawTolDeg: 2,
    description: '高机动双轮运送与巡检机器人，支持原地旋转、灯光闪烁与快速巡航，适合仓储与巡检场景。',
    licenseNote: '元企科技自研增项机型。',
  },
};

export function getRobotSpec(modelId: string): RobotSpec {
  return ROBOT_SPECS[modelId as RobotModelId] ?? ROBOT_SPECS['QUAD-GO2'];
}
