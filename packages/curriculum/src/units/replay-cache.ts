import type { TrajectoryFrame } from '@yq-edu/shared';
import { LightweightKinematicBackend } from '@yq-edu/sim-engine';
import { getSceneDefinition } from '../scenes.js';
import { getUnitBundle } from './expansion-units.js';

export interface TrainedReplayData {
  unit_id: string;
  source: string;
  duration_s: number;
  collisions: number;
  photos: number;
  frames: TrajectoryFrame[];
}

const replayCache = new Map<string, TrainedReplayData>();

/**
 * RT-11 / ST-10：生成并缓存“标准示范参考结果”回放轨迹
 * 略高于默认教学速度（模拟优化参考策略，如 BASE-XQ-03 约 41 秒 vs 学生默认 48 秒）。
 */
export function getTrainedReplay(unitId: string, overrideSceneId?: string | null): TrainedReplayData | null {
  const key = `${unitId}::${overrideSceneId ?? ''}`;
  const cached = replayCache.get(key);
  if (cached) return cached;

  const bundle = getUnitBundle(unitId);
  if (!bundle || !bundle.task.replay.trajectory) return null;

  const sceneId = overrideSceneId ?? bundle.task.scene.scene_id;
  const scene = getSceneDefinition(sceneId);
  const backend = new LightweightKinematicBackend();
  backend.loadScene(scene, bundle.task.scene.anchors);

  const fastParams: Record<string, number> = {};
  for (const p of bundle.task.params) {
    if (p.name === 'speed') {
      fastParams.speed = Math.min(p.max, Math.round(p.default * 1.18 * 100) / 100);
    } else {
      fastParams[p.name] = p.default;
    }
  }

  const res = backend.executeProgram(bundle.task, bundle.referenceProgram, fastParams, {
    seed: bundle.task.seed,
  });

  const data: TrainedReplayData = {
    unit_id: unitId,
    source: '标准示范参考轨迹',
    duration_s: res.durationS,
    collisions: res.hadCollision ? 1 : 0,
    photos: res.photosCount,
    frames: res.frames,
  };
  replayCache.set(key, data);
  return data;
}
