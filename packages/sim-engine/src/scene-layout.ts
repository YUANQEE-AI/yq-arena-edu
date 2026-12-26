import type { SceneAnchor } from '@yq-edu/shared';
import type { SceneCollider, SceneDefinition } from './types.js';

type PlacedAnchor = SceneAnchor & { position: [number, number, number] };

/** 物理引擎、路线预览和两种画布共用任务覆盖规则。只有任务选中的障碍点才参与碰撞。 */
export function resolveSceneLayout(scene: SceneDefinition, taskAnchors: SceneAnchor[] = []) {
  const anchors = new Map<string, PlacedAnchor>();
  for (const [id, anchor] of Object.entries(scene.defaultAnchors)) {
    anchors.set(id, { ...anchor, position: anchor.position ? [...anchor.position] : [0, 0, 0] });
  }
  const colliders: SceneCollider[] = scene.colliders.map((c) => ({
    ...c, position: [...c.position], size: [...c.size], moving: c.moving && { ...c.moving },
  }));
  const activeAnchors = new Map<string, PlacedAnchor>();
  for (const a of taskAnchors) {
    const base = anchors.get(a.id);
    const position: PlacedAnchor['position'] = [...(a.position ?? base?.position ?? [0, 0, 0])];
    const merged: PlacedAnchor = { ...base, ...a, position };
    anchors.set(a.id, merged);
    activeAnchors.set(a.id, merged);
    if (a.type !== 'obstacle') continue;

    const existing = colliders.find((c) => c.id === a.id);
    const size: SceneCollider['size'] = [...(a.size ?? base?.size ?? existing?.size ?? [0.65, 0.55, 0.55])];
    const moving = a.moving ?? base?.moving ?? existing?.moving;
    const obstacle = {
      id: a.id, label: a.label, position, size, moving: moving && { ...moving },
    };
    if (existing) Object.assign(existing, obstacle);
    else colliders.push({ ...obstacle, color: a.color ?? base?.color ?? '#B88454', kind: 'box' });
    merged.size = size;
    merged.moving = moving;
  }
  return { anchors, activeAnchors, colliders };
}
