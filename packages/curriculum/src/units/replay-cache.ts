import type { TrajectoryFrame } from '@yq-edu/shared';
import { LightweightKinematicBackend } from '@yq-edu/sim-engine';
import { getSceneDefinition, SCENE_DEFINITIONS } from '../scenes.js';
import { getUnitBundle } from './expansion-units.js';

export interface TrainedReplayData {
  unit_id: string;
  source: string;
  duration_s: number;
  collisions: number;
  photos: number;
  frames: TrajectoryFrame[];
}

const MAX_REPLAY_CACHE_ENTRIES = 128;
const replayCache = new Map<string, TrainedReplayData>();

export function getReplayCacheSize(): number {
  return replayCache.size;
}

/**
 * RT-11 / ST-10：生成并缓存“标准示范参考结果”回放轨迹
 * 略高于默认教学速度（模拟优化参考策略，如 BASE-XQ-03 约 41 秒 vs 学生默认 48 秒）。
 */
export function getTrainedReplay(unitId: string, overrideSceneId?: string | null): TrainedReplayData | null {
  const bundle = getUnitBundle(unitId);
  if (!bundle || !bundle.task.replay.trajectory) return null;

  const hasOverride = typeof overrideSceneId === 'string' && overrideSceneId.length > 0;
  if (hasOverride && !Object.prototype.hasOwnProperty.call(SCENE_DEFINITIONS, overrideSceneId)) {
    return null;
  }

  const sceneId = hasOverride ? overrideSceneId : bundle.task.scene.scene_id;
  if (!Object.prototype.hasOwnProperty.call(SCENE_DEFINITIONS, sceneId)) {
    return null;
  }

  const key = `${unitId}::${sceneId}`;
  const cached = replayCache.get(key);
  if (cached) {
    // 刷新 LRU 顺序
    replayCache.delete(key);
    replayCache.set(key, cached);
    return cached;
  }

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
  while (replayCache.size >= MAX_REPLAY_CACHE_ENTRIES) {
    const oldestKey = replayCache.keys().next().value;
    if (oldestKey === undefined) break;
    replayCache.delete(oldestKey);
  }
  replayCache.set(key, data);
  return data;
}
