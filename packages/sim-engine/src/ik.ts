/**
 * SO-101 桌面机械臂解析逆运动学求解器（RT-05）
 * 工作半径 0.35 m，夹爪默认保持竖直向下便于吸附抓取。
 */
export interface ArmIkResult {
  reachable: boolean;
  /** [baseYaw, shoulderPitch, elbowPitch, wristPitch] (rad) */
  angles: [number, number, number, number];
  distanceFromBase: number;
}

const BASE_HEIGHT = 0.08;
const LINK1 = 0.20;
const LINK2 = 0.19;
const WRIST_DROP = 0.05;
const MAX_WORK_RADIUS = 0.35;
const MIN_WORK_RADIUS = 0.06;

/** 与视窗共享关节间距和工具中心点，单位为米。 */
export const ARM_GEOMETRY = {
  baseHeight: BASE_HEIGHT, upperArm: LINK1, forearm: LINK2, wristDrop: WRIST_DROP, radius: MAX_WORK_RADIUS,
} as const;

export function solveArmIK(x: number, y: number, z: number): ArmIkResult {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return {
      reachable: false,
      angles: [0, -0.3, 1.1, 0.7],
      distanceFromBase: 0,
    };
  }
  const horiz = Math.hypot(x, z);
  const baseYaw = Math.atan2(x, z);

  // 末端目标向上回推腕关节高度
  const wristY = y + WRIST_DROP - BASE_HEIGHT;
  const reach = Math.hypot(horiz, wristY);

  if (
    !Number.isFinite(horiz) ||
    !Number.isFinite(reach) ||
    horiz > MAX_WORK_RADIUS + 0.002 ||
    horiz < MIN_WORK_RADIUS - 0.002 ||
    y < -0.01 ||
    y > 0.36 ||
    reach > LINK1 + LINK2 - 0.002 ||
    reach < Math.abs(LINK1 - LINK2) + 0.01
  ) {
    return {
      reachable: false,
      angles: [baseYaw, -0.3, 1.1, 0.7],
      distanceFromBase: Math.round(horiz * 1000) / 1000,
    };
  }

  const cosElbow = Math.max(
    -1,
    Math.min(1, (LINK1 * LINK1 + LINK2 * LINK2 - reach * reach) / (2 * LINK1 * LINK2)),
  );
  const elbowInterior = Math.acos(cosElbow);
  const elbowPitch = Math.PI - elbowInterior; // 向下弯曲

  const elev = Math.atan2(wristY, horiz);
  const cosAlpha = Math.max(
    -1,
    Math.min(1, (LINK1 * LINK1 + reach * reach - LINK2 * LINK2) / (2 * LINK1 * reach)),
  );
  const alpha = Math.acos(cosAlpha);
  const shoulderPitch = Math.PI / 2 - (elev + alpha);
  // 保持末端竖直向下
  const wristPitch = Math.PI - shoulderPitch - elbowPitch;

  return {
    reachable: true,
    angles: [
      Math.round(baseYaw * 10000) / 10000,
      Math.round(shoulderPitch * 10000) / 10000,
      Math.round(elbowPitch * 10000) / 10000,
      Math.round(wristPitch * 10000) / 10000,
    ],
    distanceFromBase: Math.round(horiz * 1000) / 1000,
  };
}

export const ARM_HOME_POS: [number, number, number] = [0, 0.22, 0.16];
export const ARM_HOME_ANGLES: [number, number, number, number] = solveArmIK(
  ARM_HOME_POS[0],
  ARM_HOME_POS[1],
  ARM_HOME_POS[2],
).angles;
