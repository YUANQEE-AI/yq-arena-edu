import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { getSceneDefinition, getUnitBundle } from '@yq-edu/curriculum';
import { getRobotSpec, type TrajectoryFrame } from '@yq-edu/shared';
import { ARM_GEOMETRY, ARM_HOME_ANGLES, ARM_HOME_POS, LightweightKinematicBackend, resolveSceneLayout } from '@yq-edu/sim-engine';
import { buildRobotRig } from '../src/sim3d/robot-models';
import { buildTravelTrack, poseDrive, WHEEL_RADIUS } from '../src/sim3d/robot-motion';
import { interpolateFrame, nearestObstacle, routeHitsObstacle, sceneNeedsSparkLayer } from '../src/sim3d/sim-math';

// The contact shadow is painted on a DOM canvas. Keep the actual Three.js rig and matrix calculations.
vi.mock('../src/sim3d/scene-textures', () => ({
  makeContactShadowMesh: () => new THREE.Group(),
  createCardboardTexture: () => new THREE.Texture(),
}));

describe('Simulation viewport and engine agreement', () => {
  it.each(['QUAD-GO2', 'BIPED-MICRODUCK'] as const)('keeps %s support feet level on the ground, including on rewind', (id) => {
    const rig = buildRobotRig(id);
    const legs = rig.legs!;
    const positions = (progress: number, waiting = false, steer = 0) => {
      poseDrive(rig, { progress, distance: progress, angle: 0, forward: steer ? 0 : 1, steer }, waiting);
      rig.root.updateMatrixWorld(true);
      return legs.map(({ ankle, soleHeight }) => {
        const up = new THREE.Vector3(0, 1, 0).transformDirection(ankle.matrixWorld);
        expect(up.y).toBeCloseTo(1, 6);
        return ankle.localToWorld(new THREE.Vector3(0, -soleHeight, 0));
      });
    };
    const first = positions(0.043);
    for (const steer of [0, 6.25, -6.25]) {
      for (let i = 0; i <= 50; i++) {
        const feet = positions(i / 50, false, steer);
        expect(feet.every(p => p.y >= -1e-6)).toBe(true);
        expect(feet.filter(p => Math.abs(p.y) < 1e-6).length).toBeGreaterThanOrEqual(legs.length / 2);
      }
    }
    expect(positions(0.043)).toEqual(first);
    expect(positions(0.043, true).every(p => Math.abs(p.y) < 1e-6)).toBe(true);
    expect(first.some(p => p.y > 0.01)).toBe(true);
    const planted = positions(0.035)[0];
    expect(planted.z + 0.035).toBeCloseTo(first[0].z + 0.043, 6);
  });

  it('rolls with signed wheel distance and turns the wheels oppositely on an in-place pivot', () => {
    const rig = buildRobotRig('WHEEL-FHL');
    const frame = (t: number, z: number, yaw: number): TrajectoryFrame => ({
      t, x: 0, y: 0, z, yaw, carrying: false, blockIndex: 0, gaitPhase: 0,
    });
    const at = buildTravelTrack([frame(0, 0, 0), frame(1, 1, 0), frame(2, 0, 0), frame(3, 0, Math.PI / 2)]);
    const roll = (t: number) => {
      poseDrive(rig, at(t), false);
      return rig.wheels!.map(w => w.rotation.x * WHEEL_RADIUS);
    };
    expect(roll(0.5)).toEqual([0.5, 0.5]);
    expect(roll(1.75)).toEqual([0.25, 0.25]);
    const [left, right] = roll(3);
    expect(left).toBeGreaterThan(0);
    expect(left).toBeCloseTo(-right);
    expect(roll(0.5)).toEqual([0.5, 0.5]);
    expect(buildTravelTrack([frame(0, 0, 3.1), frame(1, 0, -3.1)])(1).angle).toBeCloseTo(2 * Math.PI - 6.2);
  });

  it('warns about the same direct shortcut that fails with E203, but leaves the patrol route clear', () => {
    const { task, referenceProgram } = getUnitBundle('BASE-XQ-03')!;
    const scene = getSceneDefinition(task.scene.scene_id);
    const { anchors, colliders } = resolveSceneLayout(scene, task.scene.anchors);
    const body = getRobotSpec(task.robot.model_id).boundingBox;
    const warns = (a: string, b: string) =>
      routeHitsObstacle(anchors.get(a)!.position, anchors.get(b)!.position, body, colliders);
    expect(warns('start', 'p2')).toBe(true);
    for (const [a, b] of [['start', 'p1'], ['p1', 'p2'], ['p2', 'p3'], ['p3', 'start']]) {
      expect(warns(a, b)).toBe(false);
    }
    const engine = new LightweightKinematicBackend();
    engine.loadScene(scene, task.scene.anchors);
    expect(engine.executeProgram(task, {
      ...referenceProgram, blocks: [{ type: 'start_task' }, { type: 'goto', params: { anchor: 'p2' } }],
    }).errorCode).toBe('E203');
  });

  it('resolves overrides without duplicating colliders, mutating the scene or adding unused obstacles', () => {
    const scene = getSceneDefinition('SCN-WAREHOUSE-01');
    const original = structuredClone(scene);
    const { activeAnchors, colliders } = resolveSceneLayout(scene, [
      { id: 'shelf_left', type: 'obstacle', label: '货架', position: [1, 0, 2] },
    ]);
    expect(activeAnchors.has('box1')).toBe(false);
    expect(colliders).toHaveLength(2);
    expect(activeAnchors.get('shelf_left')?.size).toEqual(scene.colliders[0].size);
    expect(colliders[0].position).toEqual([1, 0, 2]);
    expect(nearestObstacle(1, -1, colliders).distance).toBeCloseTo(0.8);
    expect(scene).toEqual(original);
  });

  it('tracks the moving cart in the current frame without flagging it as a permanent obstruction', () => {
    const { task, referenceProgram } = getUnitBundle('BASE-XQ-06')!;
    const scene = getSceneDefinition(task.scene.scene_id);
    const { anchors, colliders } = resolveSceneLayout(scene, task.scene.anchors);
    const start = anchors.get('start')!.position;
    expect(routeHitsObstacle(start, anchors.get('p1')!.position, getRobotSpec(task.robot.model_id).boundingBox, colliders)).toBe(false);
    const engine = new LightweightKinematicBackend();
    engine.loadScene(scene, task.scene.anchors);
    const { frames, outcome } = engine.executeProgram(task, referenceProgram);
    const waiting = frames.find((f) => f.waitingObstacle)!;
    const before = nearestObstacle(waiting.x, waiting.z, colliders, waiting.obstacleOffsets);
    const after = nearestObstacle(waiting.x, waiting.z, colliders, frames.at(-1)?.obstacleOffsets);
    expect(after.distance).toBeGreaterThan(before.distance);
    expect(outcome).toBe('completed');
  });

  it('interpolates moving objects and takes the short path across the yaw wrap', () => {
    const a: TrajectoryFrame = {
      t: 1, x: 0, y: 0, z: 0, yaw: 3.1, carrying: false, gaitPhase: 0, blockIndex: 1,
      armAngles: [3.1, 0, 0, 0], objectPositions: { obj: [0, 0.02, 0] }, obstacleOffsets: { cart: [0, 0, 0] },
    };
    const b: TrajectoryFrame = {
      ...a, t: 2, yaw: -3.1, armAngles: [-3.1, 0, 0, 0],
      objectPositions: { obj: [0, 0.1, 0] }, obstacleOffsets: { cart: [1, 0, 0] },
    };
    const mid = interpolateFrame([a, b], 1.5)!;
    expect(mid.armAngles?.[0]).toBeCloseTo(Math.PI);
    expect(mid.yaw).toBeCloseTo(Math.PI);
    expect(mid.objectPositions?.obj[1]).toBeCloseTo(0.06);
    expect(mid.obstacleOffsets?.cart[0]).toBeCloseTo(0.5);
    expect(a.obstacleOffsets?.cart[0]).toBe(0);
  });

  it('puts the rendered tool centre at the home, pick, carry and release coordinates within 0.2 mm', () => {
    const rig = buildRobotRig('ARM-SO101');
    const { task, referenceProgram } = getUnitBundle('BASE-CC-05')!;
    const engine = new LightweightKinematicBackend();
    engine.loadScene(getSceneDefinition(task.scene.scene_id), task.scene.anchors);
    const { frames } = engine.executeProgram(task, referenceProgram);
    expect(frames.some((frame) => frame.heldObjectId)).toBe(true);
    let maxError = 0;
    for (const frame of [{ armAngles: ARM_HOME_ANGLES, armEnd: ARM_HOME_POS }, ...frames]) {
      const [yaw, shoulder, elbow, wrist] = frame.armAngles!;
      rig.armBase!.rotation.y = yaw;
      rig.armShoulder!.rotation.x = shoulder;
      rig.armElbow!.rotation.x = elbow;
      rig.armWrist!.rotation.x = wrist;
      const centre = rig.armWrist!.localToWorld(new THREE.Vector3(0, ARM_GEOMETRY.wristDrop, 0));
      maxError = Math.max(maxError, centre.distanceTo(new THREE.Vector3(...frame.armEnd!)));
    }
    expect(maxError).toBeLessThan(0.0002);
  });

  it('loads Spark only where vegetation, light effects or a scan require it', () => {
    const table = getSceneDefinition('SCN-WAREHOUSE-ARM-01');
    expect(sceneNeedsSparkLayer(table)).toBe(false);
    expect(sceneNeedsSparkLayer(table, '/scan.spz')).toBe(true);
    expect(sceneNeedsSparkLayer(getSceneDefinition('SCN-WAREHOUSE-01'))).toBe(false);
    expect(sceneNeedsSparkLayer(getSceneDefinition('SCN-PARK-01'))).toBe(true);
    expect(sceneNeedsSparkLayer(getSceneDefinition('SCN-LIVING-01'))).toBe(true);
  });
});
