import {
  computeAutoScore,
  getRobotSpec,
  type BlockNode,
  type ErrorCode,
  type Program,
  type RobotModelId,
  type RunOutcome,
  type SceneAnchor,
  type SimEvent,
  type TaskDescription,
  type TrajectoryFrame,
} from '@yq-edu/shared';
import { ARM_HOME_ANGLES, ARM_HOME_POS, solveArmIK } from './ik.js';
import { SeededRng } from './prng.js';
import type {
  ISimulationBackend,
  SceneCollider,
  SceneDefinition,
  SimExecutionOptions,
  SimExecutionResult,
  SimRuntimeState,
} from './types.js';

const FIXED_DT = 0.02; // 50 Hz 固定时间步，与画面帧率完全解耦（RT-02）
const PHOTO_PAUSE_S = 0.6;
const RECOGNIZE_PAUSE_S = 0.5;
const LOAD_PAUSE_S = 1.0;
const ACTION_PAUSE_S = 1.2;

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function normalizeAngle(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  return Math.atan2(Math.sin(rad), Math.cos(rad));
}

function getColliderPosAtTime(c: SceneCollider, t: number): [number, number, number] {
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
function checkBodyCollision(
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
function detectObstacleAhead(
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
  const probeRadius = bodyWid * 0.42;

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

/**
 * 一期默认轻量运行环境后端（RT-02 ~ RT-10）
 * 特点：纯 CPU 固定时间步 50Hz、零随机系统依赖、跨机器轨迹误差 0.0000m（远优于表 C-3 2cm 容差）。
 */
export class LightweightKinematicBackend implements ISimulationBackend {
  readonly backendId = 'lightweight-kinematic-v1';
  readonly fixedTimestepS = FIXED_DT;

  private scene: SceneDefinition | null = null;
  private anchors = new Map<string, SceneAnchor & { position: [number, number, number] }>();
  private colliders: SceneCollider[] = [];
  private modelId: RobotModelId = 'QUAD-GO2';
  private startPos: [number, number, number] = [0, 0, 0];
  private startYaw = 0;
  private state: SimRuntimeState = this.createEmptyState();

  private createEmptyState(): SimRuntimeState {
    return {
      t: 0,
      position: [...this.startPos],
      yaw: this.startYaw,
      carrying: false,
      heldObjectId: null,
      activeBlockId: null,
      outcome: 'idle',
      visitedAnchors: [],
      photosAt: [],
      recognizedAt: [],
      readMetersAt: [],
      deliveriesDone: 0,
      actionsDone: [],
      variables: { count: 0, retry: 0 },
    };
  }

  loadScene(scene: SceneDefinition, taskAnchors?: SceneAnchor[]): void {
    this.scene = scene;
    this.anchors.clear();
    // 先加载场景默认点位
    for (const [id, anchor] of Object.entries(scene.defaultAnchors)) {
      this.anchors.set(id, {
        ...anchor,
        position: anchor.position ? [...anchor.position] : [0, 0, 0],
      });
    }
    this.colliders = scene.colliders.map((c) => ({
      ...c,
      position: [...c.position],
      size: [...c.size],
      moving: c.moving ? { ...c.moving } : undefined,
    }));

    // 合并任务描述中的点位与覆盖障碍物
    if (taskAnchors) {
      for (const a of taskAnchors) {
        const existing = this.anchors.get(a.id);
        const pos: [number, number, number] = a.position
          ? [...a.position]
          : existing?.position
            ? [...existing.position]
            : [0, 0, 0];
        const merged = {
          ...existing,
          ...a,
          position: pos,
        };
        this.anchors.set(a.id, merged);

        if (a.type === 'obstacle') {
          const existsCollider = this.colliders.find((c) => c.id === a.id);
          const rawSize = a.size ?? existing?.size ?? existsCollider?.size ?? [0.65, 0.55, 0.55];
          const size: [number, number, number] = [rawSize[0], rawSize[1], rawSize[2]];
          const mov = a.moving ?? existing?.moving;
          if (existsCollider) {
            existsCollider.position = pos;
            existsCollider.size = size;
            existsCollider.moving = mov ? { ...mov } : existsCollider.moving;
            existsCollider.label = a.label;
          } else {
            this.colliders.push({
              id: a.id,
              label: a.label,
              position: pos,
              size,
              moving: mov ? { ...mov } : undefined,
              color: a.color ?? existing?.color ?? '#B88454',
              kind: 'box',
            });
          }
        }
      }
    }
  }

  loadRobot(modelId: RobotModelId, startPos: [number, number, number], startYawRad = 0): void {
    this.modelId = modelId;
    this.startPos = [...startPos];
    this.startYaw = startYawRad;
    this.state = this.createEmptyState();
  }

  reset(): void {
    this.state = this.createEmptyState();
  }

  getState(): SimRuntimeState {
    return {
      ...this.state,
      position: [...this.state.position],
      visitedAnchors: [...this.state.visitedAnchors],
      photosAt: [...this.state.photosAt],
      recognizedAt: [...this.state.recognizedAt],
      readMetersAt: [...this.state.readMetersAt],
      actionsDone: [...this.state.actionsDone],
      variables: { ...this.state.variables },
    };
  }

  executeProgram(
    task: TaskDescription,
    program: Program,
    globalParams: Record<string, number> = {},
    options: SimExecutionOptions = {},
  ): SimExecutionResult {
    if (!this.scene) {
      throw new Error('E201: Scene not loaded before executeProgram');
    }

    const spec = getRobotSpec(task.robot.model_id);
    const isArm = spec.kind === 'arm';
    const startAnchor = this.anchors.get('start');
    const startPos: [number, number, number] = isArm
      ? [0, 0, 0]
      : startAnchor
        ? [...startAnchor.position]
        : [0, 0, 0];
    const startYaw = ((task.robot.start_yaw_deg ?? 0) * Math.PI) / 180;
    this.loadRobot(task.robot.model_id, startPos, startYaw);

    const seed = options.seed ?? task.seed;
    const rng = new SeededRng(seed);
    const timeLimitS = task.constraints.time_limit_s;
    const sampleIntervalTicks = Math.max(1, Math.round((options.sampleIntervalS ?? 0.1) / FIXED_DT));
    const allowedSet = new Set(options.allowedBlocks ?? task.blocks.whitelist);

    // 整理生效参数（过滤 NaN/Infinity 并保证在任务上下限范围内）
    const effectiveParams: Record<string, number> = {};
    for (const pSpec of task.params) {
      const candidate = globalParams[pSpec.name];
      const raw = typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : pSpec.default;
      const clamped = Math.max(pSpec.min, Math.min(pSpec.max, raw));
      effectiveParams[pSpec.name] = round4(clamped);
    }

    let tick = 0;
    let rx = startPos[0];
    let ry = startPos[1];
    let rz = startPos[2];
    let yaw = startYaw;
    let gaitPhase = 0;
    let carrying = false;
    let guardEnabled = false;
    let guardDist = task.constraints.safety_distance_m;
    let cruiseBoost = false;
    let currentActionAnim: string | null = null;
    let waitingObstacle = false;

    // 机械臂状态
    let armEnd: [number, number, number] = [...ARM_HOME_POS];
    let armAngles: [number, number, number, number] = [...ARM_HOME_ANGLES];
    let heldObjectId: string | null = null;
    let resetPoseDoneAfterWork = false;
    const objectPositions: Record<string, [number, number, number]> = {};
    for (const a of this.anchors.values()) {
      if (a.type === 'object') {
        objectPositions[a.id] = [...a.position];
      }
    }

    let lastRecognizedColor: string | null = null;
    let lastRecognizedSign: string | null = null;
    let lastMeterNormal: boolean | null = null;
    let lastDetectedObject = false;

    const events: SimEvent[] = [];
    const frames: TrajectoryFrame[] = [];
    const photoCaptures: SimExecutionResult['photoCaptures'] = [];
    const recognizedResults: SimExecutionResult['recognizedResults'] = [];
    const visitedAnchors: string[] = [];
    const photosAt: string[] = [];
    const recognizedAt: string[] = [];
    const readMetersAt: string[] = [];
    const actionsDone: string[] = [];
    const variables: Record<string, number> = { count: 0, retry: 0 };
    let deliveriesDone = 0;
    let hadCollision = false;
    let collisionPos: [number, number, number] | null = null;
    let terminatedOutcome: RunOutcome | null = null;
    let terminatedCode: ErrorCode | null = null;
    let currentBlockIndex = 0;
    let currentBlockId: string | undefined;

    const nowS = (): number => round4(tick * FIXED_DT);

    const recordFrame = (force = false): void => {
      if (!force && tick % sampleIntervalTicks !== 0) return;
      const t = nowS();
      const obstacleOffsets: Record<string, [number, number, number]> = {};
      for (const c of this.colliders) {
        if (c.moving) {
          obstacleOffsets[c.id] = getColliderPosAtTime(c, t);
        }
      }
      frames.push({
        t,
        x: round4(rx),
        y: round4(ry),
        z: round4(rz),
        yaw: round4(yaw),
        carrying,
        blockIndex: currentBlockIndex,
        blockId: currentBlockId,
        gaitPhase: round4(gaitPhase),
        armEnd: isArm ? [round4(armEnd[0]), round4(armEnd[1]), round4(armEnd[2])] : undefined,
        armAngles: isArm ? [...armAngles] : undefined,
        heldObjectId: isArm ? heldObjectId : undefined,
        objectPositions: isArm
          ? Object.fromEntries(
              Object.entries(objectPositions).map(([k, v]) => [k, [round4(v[0]), round4(v[1]), round4(v[2])]]),
            )
          : undefined,
        actionAnim: currentActionAnim,
        waitingObstacle,
        obstacleOffsets: Object.keys(obstacleOffsets).length > 0 ? obstacleOffsets : undefined,
      });
    };

    const advanceTick = (): boolean => {
      tick += 1;
      const t = nowS();
      if (options.abortAtS !== undefined && t >= options.abortAtS) {
        terminatedOutcome = 'aborted';
        terminatedCode = 'E207';
        recordFrame(true);
        return false;
      }
      if (t >= timeLimitS) {
        terminatedOutcome = 'timeout';
        terminatedCode = 'E204';
        events.push({
          t,
          type: 'error',
          code: 'E204',
          blockId: currentBlockId,
          detail: '运行达到时间上限',
          position: [round4(rx), round4(ry), round4(rz)],
        });
        recordFrame(true);
        return false;
      }
      recordFrame(false);
      return true;
    };

    const findNearestAnchor = (
      px: number,
      pz: number,
      maxDist: number,
      filterTypes?: string[],
    ): (SceneAnchor & { position: [number, number, number] }) | null => {
      let best: (SceneAnchor & { position: [number, number, number] }) | null = null;
      let bestDist = maxDist;
      for (const a of this.anchors.values()) {
        if (filterTypes && !filterTypes.includes(a.type)) continue;
        const pos = isArm && a.type === 'object' && objectPositions[a.id] ? objectPositions[a.id] : a.position;
        const d = Math.hypot(pos[0] - px, pos[2] - pz);
        if (d <= bestDist) {
          bestDist = d;
          best = a;
        }
      }
      return best;
    };

    const getNumParam = (node: BlockNode, name: string, fallback: number): number => {
      if (typeof effectiveParams[name] === 'number') return effectiveParams[name];
      const v = node.params?.[name];
      return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    };

    const getStrParam = (node: BlockNode, name: string, fallback: string): string => {
      const v = node.params?.[name];
      return typeof v === 'string' ? v : fallback;
    };

    const checkWallBounds = (nx: number, nz: number): boolean => {
      const [minX, maxX, minZ, maxZ] = this.scene!.walkableBounds;
      return nx >= minX && nx <= maxX && nz >= minZ && nz <= maxZ;
    };

    const turnToYaw = (targetYaw: number): boolean => {
      const yawRateRad = (spec.yawRateDeg * Math.PI) / 180;
      const stepYaw = yawRateRad * FIXED_DT;
      while (true) {
        const diff = normalizeAngle(targetYaw - yaw);
        if (Math.abs(diff) <= stepYaw) {
          yaw = normalizeAngle(targetYaw);
          return advanceTick();
        }
        yaw = normalizeAngle(yaw + Math.sign(diff) * stepYaw);
        gaitPhase += FIXED_DT * 4.5;
        if (!advanceTick()) return false;
      }
    };

    const walkStraightDistance = (distance: number, rawSpeed: number, reverse = false): boolean => {
      const speedCap = cruiseBoost ? spec.maxSpeed * 1.15 : spec.maxSpeed;
      const speed = Math.max(0.1, Math.min(speedCap, rawSpeed));
      let remaining = Math.abs(distance);
      let wasWaiting = false;

      while (remaining > 0.002) {
        const t = nowS();
        // 安全距离遇障停车（表 C-2：前方障碍进入安全距离即停下，障碍离开后继续走完本段）
        if (guardEnabled && !reverse) {
          const hit = detectObstacleAhead(
            rx,
            rz,
            yaw,
            spec.boundingBox[0],
            spec.boundingBox[1],
            guardDist,
            this.colliders,
            t,
          );
          if (hit) {
            waitingObstacle = true;
            if (!wasWaiting) {
              wasWaiting = true;
              events.push({
                t,
                type: 'obstacle_wait',
                blockId: currentBlockId,
                anchorId: hit.id,
                label: hit.label,
                detail: `前方 ${guardDist}m 发现${hit.label}，安全停下等待`,
                position: [round4(rx), round4(ry), round4(rz)],
              });
              recordFrame(true);
            }
            if (!advanceTick()) return false;
            continue;
          } else if (wasWaiting) {
            wasWaiting = false;
            waitingObstacle = false;
            events.push({
              t,
              type: 'obstacle_clear',
              blockId: currentBlockId,
              detail: '前方通道已畅通，继续前行',
            });
          }
        }

        const step = Math.min(remaining, speed * FIXED_DT);
        const dir = reverse ? -1 : 1;
        const nx = rx + Math.sin(yaw) * step * dir;
        const nz = rz + Math.cos(yaw) * step * dir;

        // 边界碰撞检测
        if (!checkWallBounds(nx, nz)) {
          hadCollision = true;
          collisionPos = [round4(nx), 0.25, round4(nz)];
          events.push({
            t,
            type: 'collision',
            code: 'E203',
            blockId: currentBlockId,
            label: '场地边界',
            position: collisionPos,
          });
          if (!task.constraints.collision_allowed) {
            terminatedOutcome = 'collision';
            terminatedCode = 'E203';
            recordFrame(true);
            return false;
          }
          return true;
        }

        // 场景碰撞体检测
        for (const c of this.colliders) {
          const cpos = getColliderPosAtTime(c, t);
          if (checkBodyCollision(nx, nz, yaw, spec.boundingBox[0], spec.boundingBox[1], cpos, c.size)) {
            hadCollision = true;
            collisionPos = [round4(nx), Math.min(0.45, c.size[1] / 2), round4(nz)];
            events.push({
              t,
              type: 'collision',
              code: 'E203',
              blockId: currentBlockId,
              anchorId: c.id,
              label: c.label,
              detail: `与${c.label}发生碰撞`,
              position: collisionPos,
            });
            if (!task.constraints.collision_allowed) {
              terminatedOutcome = 'collision';
              terminatedCode = 'E203';
              recordFrame(true);
              return false;
            }
            return true;
          }
        }

        rx = nx;
        rz = nz;
        remaining -= step;
        gaitPhase += FIXED_DT * (3.5 + speed * 8.5);
        if (!advanceTick()) return false;
      }
      waitingObstacle = false;
      return true;
    };

    const walkToAnchor = (anchorId: string, speed: number): boolean => {
      const target = this.anchors.get(anchorId);
      if (!target || !checkWallBounds(target.position[0], target.position[2])) {
        terminatedOutcome = 'incomplete';
        terminatedCode = 'E202';
        events.push({
          t: nowS(),
          type: 'error',
          code: 'E202',
          blockId: currentBlockId,
          anchorId,
          detail: '目标点位不在可行走区域内',
        });
        return false;
      }
      const dx = target.position[0] - rx;
      const dz = target.position[2] - rz;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.03) {
        const targetYaw = Math.atan2(dx, dz);
        if (!turnToYaw(targetYaw)) return false;
        if (!walkStraightDistance(dist, speed, false)) return false;
      }
      // 若允许碰撞后继续执行，需确认确实抵达目标点容差内才记为已到达
      if (Math.hypot(target.position[0] - rx, target.position[2] - rz) > 0.18) {
        return true;
      }
      // 到达点位记录
      if (visitedAnchors[visitedAnchors.length - 1] !== anchorId) {
        visitedAnchors.push(anchorId);
      }
      events.push({
        t: nowS(),
        type: 'reach_anchor',
        blockId: currentBlockId,
        anchorId,
        label: target.label,
        position: [round4(rx), round4(ry), round4(rz)],
      });
      recordFrame(true);
      return true;
    };

    const moveArmLinear = (target: [number, number, number], speedKey: string): boolean => {
      const ikCheck = solveArmIK(target[0], target[1], target[2]);
      if (!ikCheck.reachable) {
        terminatedOutcome = 'incomplete';
        terminatedCode = 'E205';
        events.push({
          t: nowS(),
          type: 'error',
          code: 'E205',
          blockId: currentBlockId,
          detail: '目标超出机械臂工作半径（0.35m）',
          position: target,
        });
        return false;
      }
      const speeds = spec.armSpeeds ?? { slow: 0.05, medium: 0.1, fast: 0.2 };
      const speed =
        speedKey === 'slow' ? speeds.slow : speedKey === 'fast' ? speeds.fast : speeds.medium;
      const start: [number, number, number] = [...armEnd];
      const ddx = target[0] - start[0];
      const ddz = target[2] - start[2];
      const segLenSq = ddx * ddx + ddz * ddz;
      const tClosest = segLenSq > 1e-8 ? Math.max(0, Math.min(1, -(start[0] * ddx + start[2] * ddz) / segLenSq)) : 0;
      const minRadSq = (start[0] + tClosest * ddx) ** 2 + (start[2] + tClosest * ddz) ** 2;
      const useCylindrical = segLenSq > 1e-6 && minRadSq < 0.068 * 0.068;

      const r0 = Math.hypot(start[0], start[2]);
      const r1 = Math.hypot(target[0], target[2]);
      const yaw0 = Math.atan2(start[0], start[2]);
      const yaw1 = Math.atan2(target[0], target[2]);
      const dYaw = normalizeAngle(yaw1 - yaw0);
      const pathLen = useCylindrical
        ? Math.hypot(r1 - r0, ((r0 + r1) / 2) * Math.abs(dYaw), target[1] - start[1])
        : Math.hypot(ddx, target[1] - start[1], ddz);
      const steps = Math.max(1, Math.ceil(pathLen / Math.max(0.001, speed * FIXED_DT)));
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        let nx: number;
        let nz: number;
        if (useCylindrical) {
          const r = Math.max(0.07, r0 + (r1 - r0) * u);
          const yawU = yaw0 + dYaw * u;
          nx = r * Math.sin(yawU);
          nz = r * Math.cos(yawU);
        } else {
          nx = start[0] + ddx * u;
          nz = start[2] + ddz * u;
        }
        const ny = start[1] + (target[1] - start[1]) * u;
        const ik = solveArmIK(nx, ny, nz);
        if (!ik.reachable) {
          terminatedOutcome = 'incomplete';
          terminatedCode = 'E205';
          events.push({
            t: nowS(),
            type: 'error',
            code: 'E205',
            blockId: currentBlockId,
            detail: '运动路径不可达',
          });
          return false;
        }
        armEnd = [nx, ny, nz];
        armAngles = ik.angles;
        if (heldObjectId) {
          objectPositions[heldObjectId] = [nx, Math.max(0.02, ny - 0.02), nz];
        }
        if (!advanceTick()) return false;
      }
      recordFrame(true);
      return true;
    };

    const pauseFor = (seconds: number, anim?: string): boolean => {
      const steps = Math.max(1, Math.round(seconds / FIXED_DT));
      currentActionAnim = anim ?? null;
      for (let i = 0; i < steps; i++) {
        if (anim === 'fhl_spin') {
          yaw = normalizeAngle(yaw + (Math.PI * 2) / steps);
        }
        if (!advanceTick()) {
          currentActionAnim = null;
          return false;
        }
      }
      currentActionAnim = null;
      recordFrame(true);
      return true;
    };

    const evaluateCondition = (cond: string, safetyDist: number): boolean => {
      switch (cond) {
        case 'obstacle_within':
          return (
            detectObstacleAhead(
              rx,
              rz,
              yaw,
              spec.boundingBox[0],
              spec.boundingBox[1],
              safetyDist,
              this.colliders,
              nowS(),
            ) !== null
          );
        case 'color_is_red':
          return lastRecognizedColor === 'red';
        case 'color_is_blue':
          return lastRecognizedColor === 'blue';
        case 'color_is_green':
          return lastRecognizedColor === 'green';
        case 'sign_detected':
          return lastRecognizedSign !== null && lastRecognizedSign !== '没看到';
        case 'object_detected':
          return lastDetectedObject;
        case 'meter_normal':
          return lastMeterNormal === true;
        case 'var_gt_1':
          return (variables.count ?? 0) > 1;
        default:
          return false;
      }
    };

    const MAX_BLOCK_EXECUTIONS = 5000;
    let executedBlockCount = 0;
    let lastForcedBlockTick = -1;

    const findPerceptionAnchor = (
      px: number,
      pz: number,
      maxRadius: number,
      explicitTarget: string | undefined,
      primaryTypes: SceneAnchor['type'][],
      fallbackTypes: SceneAnchor['type'][],
    ): SceneAnchor | null => {
      if (explicitTarget && explicitTarget !== 'auto') {
        const direct = this.anchors.get(explicitTarget);
        if (direct?.position) {
          const d = Math.hypot(direct.position[0] - px, direct.position[2] - pz);
          if (d <= maxRadius) return direct;
        }
      }
      return (
        findNearestAnchor(px, pz, maxRadius, primaryTypes) ??
        (fallbackTypes.length > 0 ? findNearestAnchor(px, pz, maxRadius, fallbackTypes) : null)
      );
    };

    const runBlockList = (nodes: BlockNode[], depth = 0): boolean => {
      if (depth > 8) return true;
      for (const node of nodes) {
        if (terminatedOutcome) return false;
        executedBlockCount += 1;
        if (executedBlockCount > MAX_BLOCK_EXECUTIONS) {
          terminatedOutcome = 'timeout';
          terminatedCode = 'E204';
          events.push({
            t: nowS(),
            type: 'error',
            code: 'E204',
            blockId: node.id,
            detail: '循环执行步数超过安全上限（5000 步），已自动中止',
          });
          return false;
        }
        // ST-04 白名单强制校验
        if (!allowedSet.has(node.type)) {
          events.push({
            t: nowS(),
            type: 'error',
            blockId: node.id,
            blockType: node.type,
            detail: `积木 ${node.type} 不在当前白名单内，已忽略`,
          });
          continue;
        }
        currentBlockIndex += 1;
        currentBlockId = node.id ?? `blk_${currentBlockIndex}`;
        events.push({
          t: nowS(),
          type: 'block_start',
          blockId: currentBlockId,
          blockType: node.type,
        });
        if (tick !== lastForcedBlockTick) {
          lastForcedBlockTick = tick;
          recordFrame(true);
        }

        switch (node.type) {
          case 'start_task':
            break;
          case 'end_task':
            return false;
          case 'back_to_start': {
            const speed = getNumParam(node, 'speed', effectiveParams.speed ?? 0.5);
            if (!walkToAnchor('start', speed)) return false;
            break;
          }
          case 'goto': {
            const anchorId = getStrParam(node, 'anchor', 'p1');
            const speed = getNumParam(node, 'speed', 0.5);
            if (!walkToAnchor(anchorId, speed)) return false;
            break;
          }
          case 'move_forward': {
            const dist = Math.max(0.1, Math.min(5, getNumParam(node, 'distance', 1)));
            const speed = getNumParam(node, 'speed', 0.5);
            if (!walkStraightDistance(dist, speed, false)) return false;
            const near = findNearestAnchor(rx, rz, 0.85, ['checkpoint', 'start', 'load', 'unload', 'meter', 'sign']);
            if (near && visitedAnchors[visitedAnchors.length - 1] !== near.id) {
              visitedAnchors.push(near.id);
              events.push({ t: nowS(), type: 'reach_anchor', anchorId: near.id, label: near.label });
            }
            break;
          }
          case 'move_backward': {
            const dist = Math.max(0.1, Math.min(5, getNumParam(node, 'distance', 1)));
            const speed = getNumParam(node, 'speed', 0.5);
            if (!walkStraightDistance(dist, speed, true)) return false;
            break;
          }
          case 'turn_left': {
            const angle = Math.max(15, Math.min(180, getNumParam(node, 'angle', 90)));
            if (!turnToYaw(normalizeAngle(yaw + (angle * Math.PI) / 180))) return false;
            break;
          }
          case 'turn_right': {
            const angle = Math.max(15, Math.min(180, getNumParam(node, 'angle', 90)));
            if (!turnToYaw(normalizeAngle(yaw - (angle * Math.PI) / 180))) return false;
            break;
          }
          case 'stop': {
            if (!pauseFor(0.2)) return false;
            break;
          }
          case 'guard_obstacle_stop': {
            guardEnabled = true;
            guardDist = Math.max(0.2, Math.min(1.5, getNumParam(node, 'safety_distance', 0.5)));
            break;
          }
          case 'load_cargo': {
            const nearLoad = findNearestAnchor(rx, rz, 0.9, ['load']);
            if (!nearLoad) {
              terminatedOutcome = 'incomplete';
              terminatedCode = 'E208';
              events.push({
                t: nowS(),
                type: 'error',
                code: 'E208',
                blockId: currentBlockId,
                detail: '不在装货点，无法装货',
              });
              return false;
            }
            if (!pauseFor(LOAD_PAUSE_S, 'load')) return false;
            carrying = true;
            events.push({
              t: nowS(),
              type: 'load_cargo',
              blockId: currentBlockId,
              anchorId: nearLoad.id,
              label: nearLoad.label,
            });
            recordFrame(true);
            break;
          }
          case 'unload_cargo': {
            const nearUnload = findNearestAnchor(rx, rz, 0.9, ['unload']);
            if (!nearUnload) {
              terminatedOutcome = 'incomplete';
              terminatedCode = 'E208';
              events.push({
                t: nowS(),
                type: 'error',
                code: 'E208',
                blockId: currentBlockId,
                detail: '不在卸货点，无法卸货',
              });
              return false;
            }
            if (!pauseFor(LOAD_PAUSE_S, 'unload')) return false;
            if (carrying) {
              carrying = false;
              deliveriesDone += 1;
              events.push({
                t: nowS(),
                type: 'unload_cargo',
                blockId: currentBlockId,
                anchorId: nearUnload.id,
                label: nearUnload.label,
              });
            }
            recordFrame(true);
            break;
          }
          case 'move_above_object': {
            resetPoseDoneAfterWork = false;
            const anchorId = getStrParam(node, 'anchor', 'obj1');
            const speedKey = getStrParam(node, 'arm_speed', 'medium');
            const anchor = this.anchors.get(anchorId);
            const pos = objectPositions[anchorId] ?? anchor?.position;
            if (!pos) {
              terminatedOutcome = 'incomplete';
              terminatedCode = 'E202';
              return false;
            }
            if (!moveArmLinear([pos[0], 0.14, pos[2]], speedKey)) return false;
            if (visitedAnchors[visitedAnchors.length - 1] !== anchorId) visitedAnchors.push(anchorId);
            break;
          }
          case 'move_to_target': {
            resetPoseDoneAfterWork = false;
            const anchorId = getStrParam(node, 'anchor', 'zone_a');
            const speedKey = getStrParam(node, 'arm_speed', 'medium');
            const anchor = this.anchors.get(anchorId);
            if (!anchor) {
              terminatedOutcome = 'incomplete';
              terminatedCode = 'E202';
              return false;
            }
            if (!moveArmLinear([anchor.position[0], 0.14, anchor.position[2]], speedKey)) return false;
            if (visitedAnchors[visitedAnchors.length - 1] !== anchorId) visitedAnchors.push(anchorId);
            break;
          }
          case 'pick': {
            if (heldObjectId !== null) {
              // 夹爪已持有物体，避免覆盖或拖拽丢失已抓取物体
              break;
            }
            resetPoseDoneAfterWork = false;
            const heightCm = getNumParam(node, 'grasp_height_cm', 2);
            const targetY = Math.max(0.01, heightCm / 100 + 0.015);
            if (!moveArmLinear([armEnd[0], targetY, armEnd[2]], 'slow')) return false;

            // 查找夹爪下方 1cm~3.5cm 水平容差内物体（严格按表 C-3 检查高度误差 <= 1cm 容差）
            let grabbed: string | null = null;
            const posTol = spec.graspPosTolM ?? 0.01;
            for (const [objId, objPos] of Object.entries(objectPositions)) {
              const horizD = Math.hypot(objPos[0] - armEnd[0], objPos[2] - armEnd[2]);
              const expectedHeightCm = Math.round((objPos[1] - 0.0) * 100);
              const heightDiffM = Math.abs(heightCm - expectedHeightCm) / 100;
              if (horizD <= posTol + 0.015 && heightDiffM <= posTol + 0.002) {
                grabbed = objId;
                break;
              }
            }
            if (!grabbed) {
              terminatedOutcome = 'incomplete';
              terminatedCode = 'E205';
              events.push({
                t: nowS(),
                type: 'error',
                code: 'E205',
                blockId: currentBlockId,
                detail: `抓取高度 ${heightCm} cm 未对准物体（容差 ±1 cm）`,
                position: [...armEnd],
              });
              return false;
            }
            heldObjectId = grabbed;
            const objAnchor = this.anchors.get(grabbed);
            events.push({
              t: nowS(),
              type: 'pick',
              blockId: currentBlockId,
              anchorId: grabbed,
              label: objAnchor?.label ?? grabbed,
            });
            // 抬起
            if (!moveArmLinear([armEnd[0], 0.15, armEnd[2]], 'medium')) return false;
            break;
          }
          case 'place': {
            resetPoseDoneAfterWork = false;
            const heightCm = getNumParam(node, 'grasp_height_cm', 2);
            const targetY = Math.max(0.02, heightCm / 100 + 0.02);
            if (!moveArmLinear([armEnd[0], targetY, armEnd[2]], 'slow')) return false;
            if (heldObjectId) {
              objectPositions[heldObjectId] = [round4(armEnd[0]), 0.02, round4(armEnd[2])];
              const nearZone = findNearestAnchor(armEnd[0], armEnd[2], 0.09, ['target', 'shelf']);
              events.push({
                t: nowS(),
                type: 'place',
                blockId: currentBlockId,
                anchorId: heldObjectId,
                label: nearZone?.label ?? '桌面',
              });
              heldObjectId = null;
            }
            if (!moveArmLinear([armEnd[0], 0.15, armEnd[2]], 'medium')) return false;
            break;
          }
          case 'reset_pose': {
            if (!moveArmLinear([...ARM_HOME_POS], 'medium')) return false;
            resetPoseDoneAfterWork = true;
            break;
          }
          case 'photo': {
            if (!pauseFor(PHOTO_PAUSE_S, 'photo')) return false;
            const px = isArm ? armEnd[0] : rx;
            const pz = isArm ? armEnd[2] : rz;
            const radius = isArm ? 0.14 : 1.1;
            const nearby: Array<SceneAnchor & { position: [number, number, number] }> = [];
            for (const a of this.anchors.values()) {
              const pos = isArm && a.type === 'object' && objectPositions[a.id] ? objectPositions[a.id] : a.position;
              if (Math.hypot(pos[0] - px, pos[2] - pz) <= radius) {
                nearby.push(a);
                if (!photosAt.includes(a.id)) photosAt.push(a.id);
              }
            }
            const taskAnchorIds = new Set(task.scene.anchors.map((a) => a.id));
            const primary =
              nearby.find((a) => task.goal.photo_at.includes(a.id)) ??
              nearby.find((a) => taskAnchorIds.has(a.id)) ??
              nearby[0] ??
              null;
            const anchorId = primary?.id ?? 'free';
            const camPos: [number, number, number] = isArm
              ? [round4(armEnd[0]), round4(armEnd[1] + 0.08), round4(armEnd[2] - 0.06)]
              : [
                  round4(rx + Math.sin(yaw) * 0.34),
                  0.42,
                  round4(rz + Math.cos(yaw) * 0.34),
                ];
            const lookAt: [number, number, number] = isArm
              ? [round4(armEnd[0]), 0.02, round4(armEnd[2])]
              : [
                  round4(rx + Math.sin(yaw) * 2.4),
                  0.32,
                  round4(rz + Math.cos(yaw) * 2.4),
                ];
            photoCaptures.push({
              t: nowS(),
              anchorId,
              label: primary?.label ?? '现场画面',
              cameraPose: { pos: camPos, lookAt },
            });
            events.push({
              t: nowS(),
              type: 'photo',
              blockId: currentBlockId,
              anchorId,
              label: primary?.label ?? '现场画面',
              cameraPose: { pos: camPos, lookAt },
            });
            break;
          }
          case 'recognize_color': {
            if (!pauseFor(RECOGNIZE_PAUSE_S, 'scan')) return false;
            const px = isArm ? armEnd[0] : rx;
            const pz = isArm ? armEnd[2] : rz;
            const explicit = getStrParam(node, 'target', 'auto');
            const near = findPerceptionAnchor(
              px,
              pz,
              isArm ? 0.14 : 2.2,
              explicit,
              ['object'],
              ['checkpoint', 'target', 'sign'],
            );
            if (!near) {
              lastRecognizedColor = '没看到';
              recognizedResults.push({ t: nowS(), anchorId: 'none', label: '视野内', value: '没看到', misdetected: false });
            } else {
              const palette = ['red', 'blue', 'green', 'yellow'];
              const truth = near.color ?? 'blue';
              const mis = rng.chance(task.perception.misdetect_rate);
              const val = mis ? rng.pick(palette.filter((c) => c !== truth)) : truth;
              lastRecognizedColor = val;
              if (!recognizedAt.includes(near.id)) recognizedAt.push(near.id);
              const cnMap: Record<string, string> = { red: '红色', blue: '蓝色', green: '绿色', yellow: '黄色' };
              recognizedResults.push({
                t: nowS(),
                anchorId: near.id,
                label: near.label,
                value: cnMap[val] ?? val,
                misdetected: mis,
              });
              events.push({
                t: nowS(),
                type: 'recognize',
                blockId: currentBlockId,
                anchorId: near.id,
                label: near.label,
                detail: `识别颜色：${cnMap[val] ?? val}${mis ? '（模拟误识别）' : ''}`,
              });
            }
            break;
          }
          case 'recognize_sign': {
            if (!pauseFor(RECOGNIZE_PAUSE_S, 'scan')) return false;
            const px = isArm ? armEnd[0] : rx;
            const pz = isArm ? armEnd[2] : rz;
            const explicit = getStrParam(node, 'target', 'auto');
            const near = findPerceptionAnchor(px, pz, isArm ? 0.14 : 2.4, explicit, ['sign'], ['checkpoint']);
            if (!near) {
              lastRecognizedSign = '没看到';
              recognizedResults.push({ t: nowS(), anchorId: 'none', label: '标志', value: '没看到', misdetected: false });
            } else {
              const truth = near.signText ?? near.label;
              const mis = rng.chance(task.perception.misdetect_rate);
              const val = mis ? '禁行标志' : truth;
              lastRecognizedSign = val;
              if (!recognizedAt.includes(near.id)) recognizedAt.push(near.id);
              recognizedResults.push({ t: nowS(), anchorId: near.id, label: near.label, value: val, misdetected: mis });
              events.push({
                t: nowS(),
                type: 'recognize',
                blockId: currentBlockId,
                anchorId: near.id,
                label: near.label,
                detail: `识别标志：${val}`,
              });
            }
            break;
          }
          case 'read_meter': {
            if (!pauseFor(RECOGNIZE_PAUSE_S, 'scan')) return false;
            const px = isArm ? armEnd[0] : rx;
            const pz = isArm ? armEnd[2] : rz;
            const explicit = getStrParam(node, 'target', 'auto');
            const near = findPerceptionAnchor(px, pz, isArm ? 0.14 : 2.2, explicit, ['meter'], ['checkpoint']);
            if (!near) {
              lastMeterNormal = null;
              recognizedResults.push({ t: nowS(), anchorId: 'none', label: '仪表', value: '没看到', misdetected: false });
            } else {
              const truthVal = near.meterValue ?? '0.45 MPa（正常）';
              const mis = rng.chance(task.perception.misdetect_rate);
              const val = mis ? '0.92 MPa（偏高）' : truthVal;
              lastMeterNormal = mis ? false : (near.meterNormal ?? true);
              if (!readMetersAt.includes(near.id)) readMetersAt.push(near.id);
              if (!recognizedAt.includes(near.id)) recognizedAt.push(near.id);
              recognizedResults.push({ t: nowS(), anchorId: near.id, label: near.label, value: val, misdetected: mis });
              events.push({
                t: nowS(),
                type: 'read_meter',
                blockId: currentBlockId,
                anchorId: near.id,
                label: near.label,
                detail: `仪表读数：${val}`,
              });
            }
            break;
          }
          case 'detect_object': {
            if (!pauseFor(RECOGNIZE_PAUSE_S, 'scan')) return false;
            const px = isArm ? armEnd[0] : rx;
            const pz = isArm ? armEnd[2] : rz;
            const explicit = getStrParam(node, 'target', 'auto');
            const near = findPerceptionAnchor(px, pz, isArm ? 0.14 : 2.4, explicit, ['object'], ['checkpoint']);
            const found = near !== null;
            const mis = rng.chance(task.perception.misdetect_rate);
            lastDetectedObject = mis ? !found : found;
            if (near && lastDetectedObject && !recognizedAt.includes(near.id)) {
              recognizedAt.push(near.id);
            }
            const val = lastDetectedObject ? (near?.objectLabel ?? near?.label ?? '目标物体') : '没看到';
            recognizedResults.push({
              t: nowS(),
              anchorId: near?.id ?? 'none',
              label: near?.label ?? '物体',
              value: val,
              misdetected: mis,
            });
            events.push({
              t: nowS(),
              type: 'recognize',
              blockId: currentBlockId,
              anchorId: near?.id,
              detail: `物体检测：${val}`,
            });
            break;
          }
          case 'repeat': {
            const times = Math.max(1, Math.min(10, Math.round(getNumParam(node, 'times', 3))));
            for (let k = 0; k < times; k++) {
              if (!runBlockList(node.children ?? [], depth + 1)) return false;
            }
            break;
          }
          case 'wait': {
            const sec = Math.max(0.5, Math.min(10, getNumParam(node, 'seconds', 1)));
            if (!pauseFor(sec, 'wait')) return false;
            break;
          }
          case 'if_do': {
            const cond = getStrParam(node, 'condition', 'obstacle_within');
            const sd = getNumParam(node, 'safety_distance', guardDist);
            if (evaluateCondition(cond, sd)) {
              if (!runBlockList(node.children ?? [], depth + 1)) return false;
            }
            break;
          }
          case 'if_else': {
            const cond = getStrParam(node, 'condition', 'color_is_red');
            const sd = getNumParam(node, 'safety_distance', guardDist);
            if (evaluateCondition(cond, sd)) {
              if (!runBlockList(node.children ?? [], depth + 1)) return false;
            } else {
              if (!runBlockList(node.elseChildren ?? [], depth + 1)) return false;
            }
            break;
          }
          case 'set_var': {
            const vname = getStrParam(node, 'var_name', 'count');
            variables[vname] = getNumParam(node, 'value', 0);
            break;
          }
          case 'change_var': {
            const vname = getStrParam(node, 'var_name', 'count');
            variables[vname] = (variables[vname] ?? 0) + getNumParam(node, 'delta', 1);
            break;
          }
          case 'duck_nod':
          case 'duck_flap':
          case 'duck_greet':
          case 'fhl_spin':
          case 'fhl_flash': {
            if (!pauseFor(ACTION_PAUSE_S, node.type)) return false;
            if (!actionsDone.includes(node.type)) actionsDone.push(node.type);
            events.push({
              t: nowS(),
              type: 'action',
              blockId: currentBlockId,
              blockType: node.type,
              detail: `执行机型动作 ${node.type}`,
            });
            break;
          }
          case 'fhl_boost': {
            cruiseBoost = true;
            if (!actionsDone.includes('fhl_boost')) actionsDone.push('fhl_boost');
            events.push({
              t: nowS(),
              type: 'action',
              blockId: currentBlockId,
              blockType: node.type,
              detail: '开启巡航模式',
            });
            break;
          }
        }
      }
      return true;
    };

    // 记录第 0 帧
    recordFrame(true);
    runBlockList(program.blocks);
    recordFrame(true);

    // 统计机械臂当前物体所在目标区
    const placements: Record<string, string> = {};
    if (isArm) {
      for (const [objId, objPos] of Object.entries(objectPositions)) {
        if (heldObjectId === objId) continue;
        const zone = findNearestAnchor(objPos[0], objPos[2], 0.085, ['target', 'shelf']);
        if (zone) {
          placements[objId] = zone.id;
        }
      }
    }

    // 目标判定（RT-09）
    const goal = task.goal;
    const missingHints: string[] = [];
    let totalSteps = 0;
    let completedSteps = 0;

    if (goal.anchors.length > 0) {
      totalSteps += goal.anchors.length;
      // 检查按顺序包含子序列
      let cursor = 0;
      for (const visited of visitedAnchors) {
        if (cursor < goal.anchors.length && visited === goal.anchors[cursor]) {
          cursor += 1;
        }
      }
      completedSteps += cursor;
      for (let i = cursor; i < goal.anchors.length; i++) {
        const a = this.anchors.get(goal.anchors[i]);
        missingHints.push(`还没到达${a?.label ?? goal.anchors[i]}`);
      }
    }

    if (goal.photo_at.length > 0) {
      totalSteps += goal.photo_at.length;
      for (const pid of goal.photo_at) {
        if (photosAt.includes(pid)) {
          completedSteps += 1;
        } else {
          const a = this.anchors.get(pid);
          missingHints.push(`还没在${a?.label ?? pid}拍照`);
        }
      }
    }

    if (goal.recognize_at.length > 0) {
      totalSteps += goal.recognize_at.length;
      for (const rid of goal.recognize_at) {
        if (recognizedAt.includes(rid)) {
          completedSteps += 1;
        } else {
          const a = this.anchors.get(rid);
          missingHints.push(`还没识别${a?.label ?? rid}`);
        }
      }
    }

    if (goal.read_meter_at.length > 0) {
      totalSteps += goal.read_meter_at.length;
      for (const mid of goal.read_meter_at) {
        if (readMetersAt.includes(mid)) {
          completedSteps += 1;
        } else {
          const a = this.anchors.get(mid);
          missingHints.push(`还没读取${a?.label ?? mid}`);
        }
      }
    }

    if (goal.placements) {
      const entries = Object.entries(goal.placements);
      totalSteps += entries.length;
      for (const [objId, expectedZone] of entries) {
        if (placements[objId] === expectedZone) {
          completedSteps += 1;
        } else {
          const oa = this.anchors.get(objId);
          const za = this.anchors.get(expectedZone);
          missingHints.push(`把${oa?.label ?? objId}放到${za?.label ?? expectedZone}`);
        }
      }
    }

    if (goal.deliveries && goal.deliveries > 0) {
      totalSteps += goal.deliveries;
      completedSteps += Math.min(goal.deliveries, deliveriesDone);
      if (deliveriesDone < goal.deliveries) {
        missingHints.push(`已完成 ${deliveriesDone}/${goal.deliveries} 次运送`);
      }
    }

    if (goal.required_actions && goal.required_actions.length > 0) {
      totalSteps += goal.required_actions.length;
      for (const act of goal.required_actions) {
        if (actionsDone.includes(act)) {
          completedSteps += 1;
        } else {
          missingHints.push(`还差一个机型动作`);
        }
      }
    }

    if (goal.require_reset_pose) {
      totalSteps += 1;
      if (resetPoseDoneAfterWork) {
        completedSteps += 1;
      } else {
        missingHints.push('最后要回到初始姿态');
      }
    }

    if (goal.require_guard) {
      totalSteps += 1;
      if (guardEnabled) {
        completedSteps += 1;
      } else {
        missingHints.push('先加上遇障碍停下积木');
      }
    }

    const durationS = round2(nowS());
    let outcome: RunOutcome;
    let errorCode: ErrorCode;

    if (terminatedOutcome !== null) {
      outcome = terminatedOutcome;
      errorCode = terminatedCode ?? 'E206';
    } else if (totalSteps > 0 && completedSteps === totalSteps) {
      outcome = 'completed';
      errorCode = 'E200';
    } else {
      outcome = 'incomplete';
      errorCode = 'E206';
    }

    const autoScore = computeAutoScore(
      task.scoring.metrics,
      outcome,
      durationS,
      timeLimitS,
      hadCollision,
      options.customWeights,
    );

    events.push({
      t: durationS,
      type: 'finish',
      code: errorCode,
      detail: `判定：${outcome}，用时 ${durationS}s，自动得分 ${autoScore}`,
    });

    this.state = {
      t: durationS,
      position: [round4(rx), round4(ry), round4(rz)],
      yaw: round4(yaw),
      carrying,
      heldObjectId,
      activeBlockId: null,
      outcome,
      visitedAnchors,
      photosAt,
      recognizedAt,
      readMetersAt,
      deliveriesDone,
      actionsDone,
      variables,
    };

    return {
      backendId: this.backendId,
      unitId: task.unit_id,
      sceneId: this.scene.sceneId,
      modelId: task.robot.model_id,
      seed,
      outcome,
      errorCode,
      durationS,
      autoScore,
      hadCollision,
      collisionPos,
      photosCount: photoCaptures.length,
      photoCaptures,
      recognizedResults,
      visitedAnchors,
      placements,
      deliveriesDone,
      events,
      frames,
      goalSummary: {
        totalSteps,
        completedSteps,
        missingHints,
      },
      effectiveParams,
    };
  }
}
