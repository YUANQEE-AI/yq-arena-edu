import { describe, expect, it } from 'vitest';
import {
  computeAutoScore,
  ERROR_CATALOG,
  programToPython,
  type Program,
} from '@yq-edu/shared';
import {
  ALL_UNITS,
  BASE_UNITS,
  canSwitchUnitToScene,
  getSceneDefinition,
  getSceneFamilyName,
  getTrainedReplay,
  getUnitBundle,
} from '@yq-edu/curriculum';
import {
  compareSimResults,
  createSimulationBackend,
  LightweightKinematicBackend,
  solveArmIK,
} from '@yq-edu/sim-engine';

describe('Curriculum & Low-Age Compliance (CL-05, Table 6-3, Table 4-2)', () => {
  it('matches exact Table 6-3 distribution for 24 P0 base units', () => {
    expect(BASE_UNITS).toHaveLength(24);
    const byScene: Record<string, number> = {};
    const byLevel: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const u of BASE_UNITS) {
      const fam = getSceneFamilyName(u.task.scene.scene_id);
      byScene[fam] = (byScene[fam] ?? 0) + 1;
      byLevel[u.task.levels.default] += 1;
    }
    expect(byScene['仓储分拣']).toBe(6);
    expect(byScene['家庭客厅']).toBe(6);
    expect(byScene['小区巡检']).toBe(6);
    expect(byScene['校园巡检']).toBe(6);
    expect(byLevel).toEqual({ 1: 6, 2: 10, 3: 4, 4: 4 });
  });

  it('includes 24 expansion pack units (Park + MicroDuck + Fenghuolun)', () => {
    expect(ALL_UNITS).toHaveLength(48);
  });

  it('keeps every Appendix E student error message <= 20 characters', () => {
    for (const entry of Object.values(ERROR_CATALOG)) {
      if (entry.studentMessage) {
        expect(entry.studentMessage.length, `${entry.code}: ${entry.studentMessage}`).toBeLessThanOrEqual(20);
      }
    }
  });
});

describe('Simulation Engine & Skill Controllers (RT-02 ~ RT-14)', () => {
  it('reproduces Appendix B BASE-XQ-03 reference result (~48s, score 92, 3 photos)', () => {
    const bundle = getUnitBundle('BASE-XQ-03')!;
    const backend = new LightweightKinematicBackend();
    backend.loadScene(getSceneDefinition(bundle.task.scene.scene_id), bundle.task.scene.anchors);
    const res = backend.executeProgram(bundle.task, bundle.referenceProgram);

    expect(res.outcome).toBe('completed');
    expect(res.errorCode).toBe('E200');
    expect(res.hadCollision).toBe(false);
    expect(res.photosCount).toBe(3);
    expect(Math.abs(res.durationS - 48)).toBeLessThan(0.5);
    expect(res.autoScore).toBe(92);
  });

  it('passes all 48 unit reference programs with deterministic 10x repeatability (RT-03)', () => {
    for (const bundle of ALL_UNITS) {
      const scene = getSceneDefinition(bundle.task.scene.scene_id);
      const b0 = new LightweightKinematicBackend();
      b0.loadScene(scene, bundle.task.scene.anchors);
      const base = b0.executeProgram(bundle.task, bundle.referenceProgram);
      expect(base.outcome, bundle.task.unit_id).toBe('completed');

      for (let i = 0; i < 10; i++) {
        const bi = new LightweightKinematicBackend();
        bi.loadScene(scene, bundle.task.scene.anchors);
        const rep = bi.executeProgram(bundle.task, bundle.referenceProgram);
        const cmp = compareSimResults(base, rep, { maxPosDiffM: 0.02, maxYawDiffDeg: 2, maxDurationDiffS: 0 });
        expect(cmp.passed, `${bundle.task.unit_id} run ${i}`).toBe(true);
        expect(cmp.maxPosDiffM).toBe(0);
      }
    }
  });

  it('supports swapping ISimulationBackend without changing caller code (RT-12)', () => {
    const bundle = getUnitBundle('BASE-XQ-03')!;
    const scene = getSceneDefinition(bundle.task.scene.scene_id);
    const lw = createSimulationBackend('lightweight');
    const mockFull = createSimulationBackend('mock-fullsim');
    lw.loadScene(scene, bundle.task.scene.anchors);
    mockFull.loadScene(scene, bundle.task.scene.anchors);

    const r1 = lw.executeProgram(bundle.task, bundle.referenceProgram);
    const r2 = mockFull.executeProgram(bundle.task, bundle.referenceProgram);
    expect(r1.backendId).not.toBe(r2.backendId);
    const report = compareSimResults(r1, r2, { maxPosDiffM: 0.05, maxYawDiffDeg: 2, maxDurationDiffS: 0.2 });
    expect(report.passed).toBe(true);
  });

  it('detects collision (E203) with collision position when cutting straight through obstacle', () => {
    const bundle = getUnitBundle('BASE-XQ-03')!;
    const backend = new LightweightKinematicBackend();
    backend.loadScene(getSceneDefinition(bundle.task.scene.scene_id), bundle.task.scene.anchors);
    const reckless: Program = {
      program_version: '1.0',
      unit_id: 'BASE-XQ-03',
      view: 'blocks',
      blocks: [
        { type: 'start_task' },
        // 从 start[-2.61,-2.61] 直线冲向 p2[2.71,3.01] 会撞到中间快递箱 box1[0.05,0.15]
        { type: 'goto', params: { anchor: 'p2', speed: 0.8 } },
      ],
    };
    const res = backend.executeProgram(bundle.task, reckless);
    expect(res.outcome).toBe('collision');
    expect(res.errorCode).toBe('E203');
    expect(res.collisionPos).not.toBeNull();
  });

  it('waits and times out (E204) when guard_obstacle_stop encounters static obstacle', () => {
    const bundle = getUnitBundle('BASE-XQ-03')!;
    const backend = new LightweightKinematicBackend();
    backend.loadScene(getSceneDefinition(bundle.task.scene.scene_id), bundle.task.scene.anchors);
    const guarded: Program = {
      program_version: '1.0',
      unit_id: 'BASE-XQ-03',
      view: 'blocks',
      blocks: [
        { type: 'start_task' },
        { type: 'guard_obstacle_stop', params: { safety_distance: 0.6 } },
        { type: 'goto', params: { anchor: 'p2', speed: 0.6 } },
      ],
    };
    const res = backend.executeProgram(bundle.task, guarded);
    expect(res.outcome).toBe('timeout');
    expect(res.errorCode).toBe('E204');
    expect(res.events.some((e) => e.type === 'obstacle_wait')).toBe(true);
  });

  it('waits for moving obstacle to clear and completes (BASE-XQ-06)', () => {
    const bundle = getUnitBundle('BASE-XQ-06')!;
    const backend = new LightweightKinematicBackend();
    backend.loadScene(getSceneDefinition(bundle.task.scene.scene_id), bundle.task.scene.anchors);
    const res = backend.executeProgram(bundle.task, bundle.referenceProgram);
    expect(res.outcome).toBe('completed');
    expect(res.events.some((e) => e.type === 'obstacle_wait')).toBe(true);
    expect(res.events.some((e) => e.type === 'obstacle_clear')).toBe(true);
  });

  it('enforces SO-101 arm IK workspace radius & grasp height tolerance (E205, RT-05)', () => {
    expect(solveArmIK(0.0, 0.05, 0.22).reachable).toBe(true);
    expect(solveArmIK(0.0, 0.05, 0.45).reachable).toBe(false);

    const bundle = getUnitBundle('BASE-CC-01')!;
    const backend = new LightweightKinematicBackend();
    backend.loadScene(getSceneDefinition(bundle.task.scene.scene_id), bundle.task.scene.anchors);
    const badHeight = backend.executeProgram(bundle.task, bundle.referenceProgram, { grasp_height_cm: 7 });
    expect(badHeight.outcome).toBe('incomplete');
    expect(badHeight.errorCode).toBe('E205');
  });

  it('rejects cargo load/unload outside designated bays with E208 (RT-07)', () => {
    const bundle = getUnitBundle('BASE-CC-03')!;
    const backend = new LightweightKinematicBackend();
    backend.loadScene(getSceneDefinition(bundle.task.scene.scene_id), bundle.task.scene.anchors);
    const badLoad: Program = {
      program_version: '1.0',
      unit_id: 'BASE-CC-03',
      view: 'blocks',
      blocks: [{ type: 'start_task' }, { type: 'load_cargo' }],
    };
    const res = backend.executeProgram(bundle.task, badLoad);
    expect(res.errorCode).toBe('E208');
  });

  it('enforces block whitelist (ST-04) and handles aborted runs (E207)', () => {
    const bundle = getUnitBundle('BASE-XQ-03')!;
    const backend = new LightweightKinematicBackend();
    backend.loadScene(getSceneDefinition(bundle.task.scene.scene_id), bundle.task.scene.anchors);
    // 禁用 photo 积木后，导入含 photo 的参考程序应忽略 photo 并判定未完成
    const noPhoto = backend.executeProgram(bundle.task, bundle.referenceProgram, {}, {
      allowedBlocks: ['start_task', 'goto', 'guard_obstacle_stop', 'back_to_start'],
    });
    expect(noPhoto.photosCount).toBe(0);
    expect(noPhoto.outcome).toBe('incomplete');
    expect(noPhoto.errorCode).toBe('E206');

    const aborted = backend.executeProgram(bundle.task, bundle.referenceProgram, {}, { abortAtS: 3 });
    expect(aborted.outcome).toBe('aborted');
    expect(aborted.errorCode).toBe('E207');
  });

  it('generates clean read-only Python code matching Phase 2 API names (ST-15)', () => {
    const prog: Program = {
      program_version: '1.0',
      unit_id: 'BASE-XQ-05',
      view: 'blocks',
      blocks: [
        { type: 'start_task' },
        { type: 'goto', params: { anchor: 'p1', speed: 0.5 } },
        { type: 'photo' },
        { type: 'if_do', params: { condition: 'obstacle_within', safety_distance: 0.5 }, children: [{ type: 'stop' }] },
        { type: 'back_to_start' },
      ],
    };
    const py = programToPython(prog, { speed: 0.7 });
    expect(py).toContain('robot.start_task()');
    expect(py).toContain('robot.goto("p1", speed=0.7)');
    expect(py).toContain('if robot.obstacle_within(0.5):');
    expect(py).toContain('    robot.stop()');
    expect(py).toContain('robot.back_to_start()');
  });

  it('supports Level 4 custom scoring weights (ST-16) and trained replay generation (ST-10)', () => {
    const metrics = getUnitBundle('BASE-XQ-03')!.task.scoring.metrics;
    const s1 = computeAutoScore(metrics, 'completed', 48, 120, false, { 完成: 0.6, 用时: 0.2, 无碰撞: 0.2 });
    const s2 = computeAutoScore(metrics, 'completed', 48, 120, false, { 完成: 0.3, 用时: 0.5, 无碰撞: 0.2 });
    expect(s1).toBe(92);
    expect(s2).toBe(80); // 0.3*1 + 0.5*0.6 + 0.2*1 = 0.80 -> 80

    const replay = getTrainedReplay('BASE-XQ-03');
    expect(replay).not.toBeNull();
    expect(replay!.duration_s).toBeLessThan(48);
    expect(replay!.photos).toBe(3);
  });

  it('checks P1 custom campus scene anchor compatibility (CL-09)', () => {
    expect(canSwitchUnitToScene(['start', 'p1', 'p2', 'p3'], 'SCN-CAMPUS-CUSTOM-01').compatible).toBe(true);
    const bad = canSwitchUnitToScene(['start', 'non_existent_anchor'], 'SCN-CAMPUS-CUSTOM-01');
    expect(bad.compatible).toBe(false);
    expect(bad.missing).toContain('non_existent_anchor');
  });
});
