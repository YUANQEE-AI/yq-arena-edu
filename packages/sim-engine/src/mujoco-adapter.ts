import type {
  Program,
  RobotModelId,
  SceneAnchor,
  TaskDescription,
} from '@yq-edu/shared';
import { LightweightKinematicBackend } from './kinematic-backend.js';
import type {
  ISimulationBackend,
  SceneDefinition,
  SimExecutionOptions,
  SimExecutionResult,
  SimRuntimeState,
} from './types.js';

/**
 * RT-12：可替换模拟后端（验收用例：换用模拟后端后，客户端不改代码即可加载场景并运行一个单元）
 * 二期可替换为真正连接 MuJoCo / Isaac Lab / 元企完整仿真服务的 RPC 适配器。
 */
export class MockFullSimBackend implements ISimulationBackend {
  readonly backendId = 'mock-mujoco-fullsim-v1';
  readonly fixedTimestepS = 0.002; // 模拟完整物理仿真 500Hz 时间步声明
  private inner = new LightweightKinematicBackend();
  private injectedJitterM: number;

  constructor(options?: { injectedJitterM?: number }) {
    this.injectedJitterM = options?.injectedJitterM ?? 0.004; // 默认 4mm 微小物理差异，用于 RT-13 一致性对照
  }

  loadScene(scene: SceneDefinition, taskAnchors?: SceneAnchor[]): void {
    this.inner.loadScene(scene, taskAnchors);
  }

  loadRobot(modelId: RobotModelId, startPos: [number, number, number], startYawRad?: number): void {
    this.inner.loadRobot(modelId, startPos, startYawRad);
  }

  reset(): void {
    this.inner.reset();
  }

  getState(): SimRuntimeState {
    return this.inner.getState();
  }

  executeProgram(
    task: TaskDescription,
    program: Program,
    globalParams?: Record<string, number>,
    options?: SimExecutionOptions,
  ): SimExecutionResult {
    const res = this.inner.executeProgram(task, program, globalParams, options);
    const j = this.injectedJitterM;
    return {
      ...res,
      backendId: this.backendId,
      frames: res.frames.map((f, idx) => {
        const wave = idx === 0 ? 0 : Math.sin(idx * 0.7) * j;
        return {
          ...f,
          x: Math.round((f.x + wave) * 10000) / 10000,
          z: Math.round((f.z + wave * 0.5) * 10000) / 10000,
        };
      }),
    };
  }
}

export type BackendFactoryType = 'lightweight' | 'mock-fullsim';

export function createSimulationBackend(type: BackendFactoryType = 'lightweight'): ISimulationBackend {
  if (type === 'mock-fullsim') {
    return new MockFullSimBackend();
  }
  return new LightweightKinematicBackend();
}
