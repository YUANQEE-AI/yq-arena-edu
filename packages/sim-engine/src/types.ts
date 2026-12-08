import type {
  ErrorCode,
  Program,
  RobotModelId,
  RunOutcome,
  SceneAnchor,
  SimEvent,
  TaskDescription,
  TrajectoryFrame,
} from '@yq-edu/shared';

export interface SceneCollider {
  id: string;
  label: string;
  /** 中心坐标 [x, y, z] (m) */
  position: [number, number, number];
  /** 尺寸 [width(x), height(y), depth(z)] (m) */
  size: [number, number, number];
  /** 若关联动态障碍物 */
  moving?: {
    axis: 'x' | 'z';
    amplitude: number;
    periodS: number;
    leaveAfterS?: number;
  };
  color?: string;
  kind?: 'box' | 'wall' | 'shelf' | 'furniture' | 'hydrant' | 'tree' | 'bench' | 'pillar' | 'cone';
}

export interface SceneProp {
  kind:
    | 'building'
    | 'tree'
    | 'lamp'
    | 'bench'
    | 'shelf'
    | 'conveyor'
    | 'table'
    | 'sofa'
    | 'rug'
    | 'plant'
    | 'flagpole'
    | 'track'
    | 'gate'
    | 'bikeshed'
    | 'hydrant'
    | 'signpost'
    | 'pond'
    | 'gazebo'
    | 'wall'
    | 'stripe'
    | 'dock'
    | 'bookshelf'
    | 'arch';
  position: [number, number, number];
  size: [number, number, number];
  rotationY?: number;
  color: string;
  accentColor?: string;
  label?: string;
}

export interface SceneDefinition {
  sceneId: string;
  version: string;
  name: string;
  packId: string;
  mode: 'ground' | 'tabletop';
  description: string;
  /** 可行走范围 [minX, maxX, minZ, maxZ] (m) */
  walkableBounds: [number, number, number, number];
  /** 视觉渲染地面大小 */
  floorSize: [number, number];
  floorColor: string;
  gridColor: string;
  skyColor: string;
  fogColor: string;
  /** 默认语义点位坐标（单元 JSON 可按 id 引用或覆盖） */
  defaultAnchors: Record<string, SceneAnchor>;
  /** 静态场景碰撞体 */
  colliders: SceneCollider[];
  /** 装饰性低多边形 3D 道具 */
  props: SceneProp[];
  /** 推荐相机默认位置 [跟随偏移, 俯视高度, 自由视角] */
  cameraPresets: {
    followOffset: [number, number, number];
    topHeight: number;
    freePos: [number, number, number];
    freeTarget: [number, number, number];
  };
}

export interface SimExecutionOptions {
  /** 允许的积木白名单（来自课堂计划，默认取任务描述白名单） */
  allowedBlocks?: string[];
  /** 第四档学生自定义评分权重 */
  customWeights?: Record<string, number>;
  /** 覆盖随机种子 */
  seed?: number;
  /** 若提供，在第 N 秒强制中止（用于测试中止 E207） */
  abortAtS?: number;
  /** 轨迹采样步长（秒），默认 0.1s */
  sampleIntervalS?: number;
}

export interface SimRuntimeState {
  t: number;
  position: [number, number, number];
  yaw: number;
  carrying: boolean;
  heldObjectId: string | null;
  activeBlockId: string | null;
  outcome: RunOutcome | 'running' | 'idle';
  visitedAnchors: string[];
  photosAt: string[];
  recognizedAt: string[];
  readMetersAt: string[];
  deliveriesDone: number;
  actionsDone: string[];
  variables: Record<string, number>;
}

export interface SimExecutionResult {
  backendId: string;
  unitId: string;
  sceneId: string;
  modelId: RobotModelId;
  seed: number;
  outcome: RunOutcome;
  errorCode: ErrorCode;
  durationS: number;
  autoScore: number;
  hadCollision: boolean;
  collisionPos: [number, number, number] | null;
  photosCount: number;
  photoCaptures: Array<{
    t: number;
    anchorId: string;
    label: string;
    cameraPose: { pos: [number, number, number]; lookAt: [number, number, number] };
  }>;
  recognizedResults: Array<{ t: number; anchorId: string; label: string; value: string; misdetected: boolean }>;
  visitedAnchors: string[];
  placements: Record<string, string>;
  deliveriesDone: number;
  events: SimEvent[];
  frames: TrajectoryFrame[];
  goalSummary: {
    totalSteps: number;
    completedSteps: number;
    missingHints: string[];
  };
  /** 参数快照（统一生效后的值） */
  effectiveParams: Record<string, number>;
}

/**
 * RT-12　运行环境抽象层接口
 * 一期由 LightweightKinematicBackend 实现；二期可无缝接入 MuJoCoAdapterBackend / 完整物理仿真服务。
 */
export interface ISimulationBackend {
  readonly backendId: string;
  readonly fixedTimestepS: number;
  loadScene(scene: SceneDefinition, taskAnchors?: SceneAnchor[]): void;
  loadRobot(modelId: RobotModelId, startPos: [number, number, number], startYawRad?: number): void;
  reset(): void;
  getState(): SimRuntimeState;
  executeProgram(
    task: TaskDescription,
    program: Program,
    globalParams?: Record<string, number>,
    options?: SimExecutionOptions,
  ): SimExecutionResult;
}
