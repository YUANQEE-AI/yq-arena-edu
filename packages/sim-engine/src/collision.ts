import type { SceneCollider } from './types.js';

export const FIXED_DT = 0.02; // 50 Hz 固定时间步，与画面帧率完全解耦（RT-02）
export const PHOTO_PAUSE_S = 0.6;
export const RECOGNIZE_PAUSE_S = 0.5;
export const LOAD_PAUSE_S = 1.0;
export const ACTION_PAUSE_S = 1.2;

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function normalizeAngle(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  return Math.atan2(Math.sin(rad), Math.cos(rad));
}

export function getColliderPosAtTime(c: SceneCollider, t: number): [number, number, number] {
  if (!c.moving) return c.position;
  if (c.moving.leaveAfterS !== undefined && t >= c.moving.leaveAfterS) {
    // 动态障碍物在 leaveAfterS 后平稳移开通道
    const elapsed = Math.min(3, t - c.moving.leaveAfterS);
    const shift = elapsed * 1.1;
    return [
      round4(c.position[0] + (c.moving.axis === 'x' ? shift : 0)),
      c.position[1],
      round4(c.position[2] + (c.moving.axis === 'z' ? shift : 0)),
    ];
  }
  const offset = Math.sin((2 * Math.PI * t) / Math.max(0.5, c.moving.periodS)) * c.moving.amplitude;
  return [
    round4(c.position[0] + (c.moving.axis === 'x' ? offset : 0)),
    c.position[1],
    round4(c.position[2] + (c.moving.axis === 'z' ? offset : 0)),
  ];
}

/** OBB(近似双圆/外接半径)与轴对齐碰撞体(AABB)精确碰撞判定 */
export function checkBodyCollision(
  rx: number,
  rz: number,
  yaw: number,
  bodyLen: number,
  bodyWid: number,
  colliderPos: [number, number, number],
  colliderSize: [number, number, number],
): boolean {
  const halfX = colliderSize[0] / 2;
  const halfZ = colliderSize[2] / 2;
  const cx = colliderPos[0];
  const cz = colliderPos[2];
  // 将机身近似为前、中、后三个采样圆，兼具精度与 O(1) 确定性性能
  const radius = bodyWid * 0.46;
  const offset = Math.max(0, bodyLen / 2 - radius);
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const samples = [
    [rx, rz],
    [rx + sinY * offset, rz + cosY * offset],
    [rx - sinY * offset, rz - cosY * offset],
  ];
  for (const [sx, sz] of samples) {
    const closestX = Math.max(cx - halfX, Math.min(sx, cx + halfX));
    const closestZ = Math.max(cz - halfZ, Math.min(sz, cz + halfZ));
    const dx = sx - closestX;
    const dz = sz - closestZ;
    if (dx * dx + dz * dz < radius * radius) {
      return true;
    }
  }
  return false;
}

/** 沿机器人前方检测安全距离内是否有障碍（RT-08 / 表 C-2） */
export function detectObstacleAhead(
  rx: number,
  rz: number,
  yaw: number,
  bodyLen: number,
  bodyWid: number,
  safetyDistance: number,
  colliders: SceneCollider[],
  t: number,
): SceneCollider | null {
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const noseDist = bodyLen / 2;
  const steps = Math.max(4, Math.ceil(safetyDistance / 0.08));
  // Probe radius must be >= body collision radius (bodyWid * 0.46) so obstacles grazed by the body are always caught first
  const probeRadius = bodyWid * 0.48;

  for (let i = 1; i <= steps; i++) {
    const d = noseDist + (safetyDistance * i) / steps;
    const px = rx + sinY * d;
    const pz = rz + cosY * d;
    for (const c of colliders) {
      const cpos = getColliderPosAtTime(c, t);
      const hx = c.size[0] / 2;
      const hz = c.size[2] / 2;
      const closestX = Math.max(cpos[0] - hx, Math.min(px, cpos[0] + hx));
      const closestZ = Math.max(cpos[2] - hz, Math.min(pz, cpos[2] + hz));
      const dx = px - closestX;
      const dz = pz - closestZ;
      if (dx * dx + dz * dz < probeRadius * probeRadius) {
        return c;
      }
    }
  }
  return null;
}
