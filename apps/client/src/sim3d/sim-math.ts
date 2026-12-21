import type React from 'react';
import type { RobotModelId, SceneAnchor, TrajectoryFrame } from '@yq-edu/shared';
import type { SceneDefinition } from '@yq-edu/sim-engine';

export const SPARK_GROUND_SCENE_IDS = new Set([
  'SCN-XIAOQU-01',
  'SCN-CAMPUS-01',
  'SCN-PARK-01',
  'SCN-CAMPUS-CUSTOM-01',
]);

export function sceneNeedsSparkLayer(scene: SceneDefinition, splatUrl?: string): boolean {
  const sceneSplatUrl = splatUrl ?? (scene as SceneDefinition & { splatUrl?: string }).splatUrl;
  if (sceneSplatUrl) return true;
  if (scene.mode === 'ground' && SPARK_GROUND_SCENE_IDS.has(scene.sceneId)) return true;
  return scene.props.some((p) => {
    if (p.kind === 'tree' || p.kind === 'plant' || p.kind === 'lamp' || p.kind === 'pond') return true;
    if (p.kind === 'bench') {
      const col = p.color.toLowerCase();
      return col.includes('6e9a') || col.includes('5b9a');
    }
    return false;
  });
}

export type CameraMode = 'follow' | 'top' | 'free';

export interface SimViewportHandle {
  capturePhotoAtPose: (pos: [number, number, number], lookAt: [number, number, number]) => string | null;
  captureSnapshot: () => string | null;
}

export interface SimViewport3DProps {
  scene: SceneDefinition;
  taskAnchors: SceneAnchor[];
  modelId: RobotModelId;
  frames: TrajectoryFrame[];
  currentTime: number;
  /** 可选高频时间 Ref：3D 渲染循环直接读取以保持 60fps 丝滑动画，同时允许外层 React 降频重渲染 */
  liveTimeRef?: React.RefObject<number>;
  totalDurationS?: number;
  isPlaying?: boolean;
  collisionPos?: [number, number, number] | null;
  safetyDistance?: number;
  guardActive?: boolean;
  cameraMode?: CameraMode;
  onCameraModeChange?: (mode: CameraMode) => void;
  showCameraControls?: boolean;
  showFpsBadge?: boolean;
  showSensors?: boolean;
  /** 根据当前积木实时计算的规划路线点位 ID 序列（绘制虚线预览 + 障碍交叉橙色预警） */
  plannedRouteAnchors?: string[];
  /** 回放中已到达的点位 ID 列表（圆环变绿反馈） */
  reachedAnchorIds?: string[];
  /** 拍照瞬间闪烁光环反馈 */
  photoFlashActive?: boolean;
  activeOverlayLabel?: string | null;
  /** 可选外部真实 3DGS 实景扫描文件 URL（.spz / .ply / .splat / .sog），由 Spark.js 原生加载 */
  splatUrl?: string;
  compact?: boolean;
  onTelemetry?: (info: { loadTimeMs: number; fps: number }) => void;
}

export const COLOR_HEX: Record<string, string> = {
  red: '#DC2626',
  blue: '#2563EB',
  green: '#16A34A',
  yellow: '#D97706',
};

/** 检测 2D 线段 (ax,az)->(bx,bz) 是否与以 (cx,cz) 为中心、半宽 (hx,hz) 的矩形相交（含机器人半径余量） */
export function segmentIntersectsBox2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  hx: number,
  hz: number,
  margin = 0.24,
): boolean {
  const steps = 18;
  const rx = hx + margin;
  const rz = hz + margin;
  for (let i = 1; i < steps; i++) {
    const u = i / steps;
    const px = ax + (bx - ax) * u;
    const pz = az + (bz - az) * u;
    if (Math.abs(px - cx) <= rx && Math.abs(pz - cz) <= rz) return true;
  }
  return false;
}

export function interpolateFrame(frames: TrajectoryFrame[], t: number): TrajectoryFrame | null {
  if (frames.length === 0) return null;
  if (t <= frames[0].t) return frames[0];
  const last = frames[frames.length - 1];
  if (t >= last.t) return last;

  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const u = (t - a.t) / Math.max(1e-5, b.t - a.t);
  let dyaw = b.yaw - a.yaw;
  while (dyaw > Math.PI) dyaw -= Math.PI * 2;
  while (dyaw < -Math.PI) dyaw += Math.PI * 2;

  const armEnd: [number, number, number] | undefined =
    a.armEnd && b.armEnd
      ? [
          a.armEnd[0] + (b.armEnd[0] - a.armEnd[0]) * u,
          a.armEnd[1] + (b.armEnd[1] - a.armEnd[1]) * u,
          a.armEnd[2] + (b.armEnd[2] - a.armEnd[2]) * u,
        ]
      : a.armEnd;

  const armAngles: [number, number, number, number] | undefined =
    a.armAngles && b.armAngles
      ? [
          a.armAngles[0] + (b.armAngles[0] - a.armAngles[0]) * u,
          a.armAngles[1] + (b.armAngles[1] - a.armAngles[1]) * u,
          a.armAngles[2] + (b.armAngles[2] - a.armAngles[2]) * u,
          a.armAngles[3] + (b.armAngles[3] - a.armAngles[3]) * u,
        ]
      : a.armAngles;

  return {
    ...a,
    t,
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u,
    z: a.z + (b.z - a.z) * u,
    yaw: a.yaw + dyaw * u,
    gaitPhase: a.gaitPhase + (b.gaitPhase - a.gaitPhase) * u,
    armEnd,
    armAngles,
    objectPositions: u < 0.5 ? a.objectPositions : b.objectPositions,
    obstacleOffsets: u < 0.5 ? a.obstacleOffsets : b.obstacleOffsets,
  };
}
