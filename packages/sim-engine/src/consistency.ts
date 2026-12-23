import type { TrajectoryFrame } from '@yq-edu/shared';
import { normalizeAngle } from './collision.js';
import type { SimExecutionResult } from './types.js';

export interface ConsistencyThresholds {
  /** 最大允许位置偏差（米）；表 C-3 跨机器重复为 0.02m，轻量 vs 完整仿真默认 0.10m */
  maxPosDiffM: number;
  /** 最大允许朝向偏差（度）；表 C-3 跨机器重复为 2° */
  maxYawDiffDeg: number;
  /** 最大允许用时偏差（秒） */
  maxDurationDiffS: number;
}

export interface ConsistencyReport {
  passed: boolean;
  unitId: string;
  outcomeMatch: boolean;
  baselineOutcome: string;
  candidateOutcome: string;
  durationDiffS: number;
  maxPosDiffM: number;
  maxYawDiffDeg: number;
  reasons: string[];
}

function sampleFrameAt(frames: TrajectoryFrame[], t: number): TrajectoryFrame {
  if (frames.length === 0) {
    return { t: 0, x: 0, y: 0, z: 0, yaw: 0, carrying: false, blockIndex: 0, gaitPhase: 0 };
  }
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
  const span = Math.max(1e-6, b.t - a.t);
  const u = (t - a.t) / span;
  const yawDelta = normalizeAngle(b.yaw - a.yaw);
  return {
    ...a,
    t,
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u,
    z: a.z + (b.z - a.z) * u,
    yaw: normalizeAngle(a.yaw + yawDelta * u),
  };
}

/**
 * RT-03 / RT-13 确定性与一致性比对器
 */
export function compareSimResults(
  baseline: SimExecutionResult,
  candidate: SimExecutionResult,
  thresholds: ConsistencyThresholds = {
    maxPosDiffM: 0.02,
    maxYawDiffDeg: 2,
    maxDurationDiffS: 0.05,
  },
): ConsistencyReport {
  const reasons: string[] = [];
  const outcomeMatch = baseline.outcome === candidate.outcome && baseline.errorCode === candidate.errorCode;
  if (!outcomeMatch) {
    reasons.push(`判定不一致：基线 ${baseline.outcome}(${baseline.errorCode}) vs 候选 ${candidate.outcome}(${candidate.errorCode})`);
  }

  const durationDiffS = Math.round(Math.abs(baseline.durationS - candidate.durationS) * 1000) / 1000;
  if (durationDiffS > thresholds.maxDurationDiffS) {
    reasons.push(`用时偏差 ${durationDiffS}s 超过阈值 ${thresholds.maxDurationDiffS}s`);
  }

  const maxT = Math.min(baseline.durationS, candidate.durationS);
  const samples = Math.max(10, Math.ceil(maxT / 0.25));
  let maxPosDiffM = 0;
  let maxYawDiffDeg = 0;

  for (let i = 0; i <= samples; i++) {
    const t = (maxT * i) / samples;
    const fa = sampleFrameAt(baseline.frames, t);
    const fb = sampleFrameAt(candidate.frames, t);
    const posDiff = Math.hypot(fa.x - fb.x, fa.y - fb.y, fa.z - fb.z);
    let dyaw = Math.abs(fa.yaw - fb.yaw);
    while (dyaw > Math.PI) dyaw = Math.abs(dyaw - Math.PI * 2);
    const yawDeg = (dyaw * 180) / Math.PI;
    if (posDiff > maxPosDiffM) maxPosDiffM = posDiff;
    if (yawDeg > maxYawDiffDeg) maxYawDiffDeg = yawDeg;
  }

  maxPosDiffM = Math.round(maxPosDiffM * 10000) / 10000;
  maxYawDiffDeg = Math.round(maxYawDiffDeg * 1000) / 1000;

  if (maxPosDiffM > thresholds.maxPosDiffM) {
    reasons.push(`轨迹位置最大偏差 ${maxPosDiffM}m 超过阈值 ${thresholds.maxPosDiffM}m`);
  }
  if (maxYawDiffDeg > thresholds.maxYawDiffDeg) {
    reasons.push(`朝向最大偏差 ${maxYawDiffDeg}° 超过阈值 ${thresholds.maxYawDiffDeg}°`);
  }

  return {
    passed: reasons.length === 0,
    unitId: baseline.unitId,
    outcomeMatch,
    baselineOutcome: baseline.outcome,
    candidateOutcome: candidate.outcome,
    durationDiffS,
    maxPosDiffM,
    maxYawDiffDeg,
    reasons,
  };
}
