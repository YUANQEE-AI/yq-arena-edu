import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { RobotModelId, SceneAnchor, TrajectoryFrame } from '@yq-edu/shared';
import type { SceneDefinition } from '@yq-edu/sim-engine';
import { Eye, Compass, Move3D, RotateCcw, Radar } from 'lucide-react';
import { RubberSegment } from '../components/RubberSegment';
import {
  createGroundPbrSet,
  createSkyGradientTexture,
  registerWorldLabel,
  type LabelAnchorEntry,
} from './scene-textures';
import {
  addAnchorDetailMesh,
  addRealisticProp,
  addSceneEnvironmentDetails,
  buildRealisticObstacle,
} from './scene-props';
import { buildRobotRig } from './robot-models';
import type { SparkSceneLayer } from './spark-layer';

const SPARK_GROUND_SCENE_IDS = new Set([
  'SCN-XIAOQU-01',
  'SCN-CAMPUS-01',
  'SCN-PARK-01',
  'SCN-CAMPUS-CUSTOM-01',
]);

function sceneNeedsSparkLayer(scene: SceneDefinition, splatUrl?: string): boolean {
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

const COLOR_HEX: Record<string, string> = {
  red: '#DC2626',
  blue: '#2563EB',
  green: '#16A34A',
  yellow: '#D97706',
};

/** 检测 2D 线段 (ax,az)->(bx,bz) 是否与以 (cx,cz) 为中心、半宽 (hx,hz) 的矩形相交（含机器人半径余量） */
function segmentIntersectsBox2D(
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

function interpolateFrame(frames: TrajectoryFrame[], t: number): TrajectoryFrame | null {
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

function FallbackCanvas2D({
  scene,
  taskAnchors,
  frames,
  currentTime,
  collisionPos,
}: {
  scene: SceneDefinition;
  taskAnchors: SceneAnchor[];
  frames: TrajectoryFrame[];
  currentTime: number;
  collisionPos?: [number, number, number] | null;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const w = c.width;
    const h = c.height;
    ctx.fillStyle = scene.floorColor;
    ctx.fillRect(0, 0, w, h);

    const isTable = scene.mode === 'tabletop';
    const scale = isTable ? Math.min(w, h) * 1.05 : Math.min(w, h) / 11.5;
    const toX = (x: number) => w / 2 + x * scale;
    const toY = (z: number) => h / 2 - z * scale;

    ctx.strokeStyle = scene.gridColor;
    ctx.lineWidth = 1;
    const step = isTable ? 0.1 : 1;
    for (let g = -6; g <= 6; g += step) {
      ctx.beginPath(); ctx.moveTo(toX(g), 0); ctx.lineTo(toX(g), h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, toY(g)); ctx.lineTo(w, toY(g)); ctx.stroke();
    }

    for (const col of scene.colliders) {
      ctx.fillStyle = col.color ?? '#8B7355';
      const rw = col.size[0] * scale;
      const rh = col.size[2] * scale;
      ctx.fillRect(toX(col.position[0]) - rw / 2, toY(col.position[2]) - rh / 2, rw, rh);
    }

    if (frames.length > 1) {
      ctx.strokeStyle = '#0E3386';
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i < frames.length; i++) {
        const f = frames[i];
        if (f.t > currentTime) break;
        const fx = isTable && f.armEnd ? f.armEnd[0] : f.x;
        const fz = isTable && f.armEnd ? f.armEnd[2] : f.z;
        if (i === 0) ctx.moveTo(toX(fx), toY(fz));
        else ctx.lineTo(toX(fx), toY(fz));
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const merged = taskAnchors.map((a) => ({
      ...scene.defaultAnchors[a.id],
      ...a,
      position: a.position ?? scene.defaultAnchors[a.id]?.position ?? [0, 0, 0],
    }));
    for (const a of merged) {
      const px = toX(a.position[0]);
      const py = toY(a.position[2]);
      if (a.type === 'obstacle') {
        ctx.fillStyle = '#B88454';
        ctx.fillRect(px - 16, py - 14, 32, 28);
      } else {
        ctx.fillStyle = a.type === 'start' ? '#0E3386' : a.color ? (COLOR_HEX[a.color] ?? '#2E7D52') : '#FFFFFF';
        ctx.strokeStyle = '#0E3386';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(px, py, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
      const tw = ctx.measureText(a.label).width + 14;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      ctx.roundRect(px - tw / 2, py - 30, tw, 20, 10);
      ctx.fill();
      ctx.strokeStyle = a.type === 'obstacle' ? '#EA5B18' : '#0E3386';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'center';
      ctx.fillText(a.label, px, py - 15.5);
    }

    const cur = interpolateFrame(frames, currentTime);
    const rx = cur ? (isTable && cur.armEnd ? cur.armEnd[0] : cur.x) : (merged[0]?.position[0] ?? 0);
    const rz = cur ? (isTable && cur.armEnd ? cur.armEnd[2] : cur.z) : (merged[0]?.position[2] ?? 0);
    ctx.fillStyle = '#252C34';
    ctx.beginPath();
    ctx.arc(toX(rx), toY(rz), 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText('R', toX(rx), toY(rz) + 3);

    if (collisionPos) {
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(toX(collisionPos[0]), toY(collisionPos[2]), 20, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [scene, taskAnchors, frames, currentTime, collisionPos]);

  return <canvas ref={ref} width={640} height={420} className="w-full h-full object-contain" />;
}

export const SimViewport3D = React.memo(
  React.forwardRef<SimViewportHandle, SimViewport3DProps>(
  function SimViewport3D(
    {
      scene,
      taskAnchors,
      modelId,
      frames,
      currentTime,
      liveTimeRef,
      totalDurationS = 0,
      isPlaying = false,
      collisionPos = null,
      safetyDistance = 0.5,
      guardActive = false,
      cameraMode: controlledMode,
      onCameraModeChange,
      showCameraControls = true,
      showFpsBadge = true,
      showSensors,
      plannedRouteAnchors,
      reachedAnchorIds,
      photoFlashActive = false,
      activeOverlayLabel = null,
      splatUrl,
      compact = false,
      onTelemetry,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const labelsContainerRef = useRef<HTMLDivElement | null>(null);
    const sensorHudRef = useRef<HTMLDivElement | null>(null);
    const timerHudRef = useRef<HTMLDivElement | null>(null);
    const progressBarRef = useRef<HTMLDivElement | null>(null);
    const [internalMode, setInternalMode] = useState<CameraMode>('follow');
    const [webglFailed, setWebglFailed] = useState(false);
    const [routeHasWarning, setRouteHasWarning] = useState(false);
    const [isNarrow, setIsNarrow] = useState(false);
    const [sensorsEnabled, setSensorsEnabled] = useState<boolean>(showSensors ?? !compact);

    const cameraMode = controlledMode ?? internalMode;
    const setMode = (m: CameraMode) => {
      setInternalMode(m);
      onCameraModeChange?.(m);
    };

    const liveRef = useRef({
      frames,
      currentTime,
      liveTimeRef,
      totalDurationS,
      isPlaying,
      collisionPos,
      safetyDistance,
      guardActive,
      cameraMode,
      scene,
      modelId,
      plannedRouteAnchors: plannedRouteAnchors ?? [],
      reachedAnchorIds: reachedAnchorIds ?? [],
      photoFlashActive,
      sensorsEnabled,
    });
    liveRef.current = {
      frames,
      currentTime,
      liveTimeRef,
      totalDurationS,
      isPlaying,
      collisionPos,
      safetyDistance,
      guardActive,
      cameraMode,
      scene,
      modelId,
      plannedRouteAnchors: plannedRouteAnchors ?? [],
      reachedAnchorIds: reachedAnchorIds ?? [],
      photoFlashActive,
      sensorsEnabled,
    };

    const onTelemetryRef = useRef(onTelemetry);
    onTelemetryRef.current = onTelemetry;

    const threeApiRef = useRef<{
      renderer: THREE.WebGLRenderer;
      threeScene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
    } | null>(null);

    useImperativeHandle(ref, () => ({
      capturePhotoAtPose(pos, lookAt) {
        const api = threeApiRef.current;
        if (!api) return null;
        try {
          const dom = api.renderer.domElement;
          const aspect = dom.width > 0 && dom.height > 0 ? dom.width / dom.height : 4 / 3;
          const cam = new THREE.PerspectiveCamera(58, aspect, 0.05, 60);
          cam.position.set(pos[0], pos[1], pos[2]);
          cam.lookAt(lookAt[0], lookAt[1], lookAt[2]);
          api.renderer.render(api.threeScene, cam);
          const dataUrl = dom.toDataURL('image/jpeg', 0.78);
          // 立即恢复主相机画面，避免拍照瞬间闪帧
          api.renderer.render(api.threeScene, api.camera);
          return dataUrl;
        } catch {
          return null;
        }
      },
      captureSnapshot() {
        const api = threeApiRef.current;
        if (!api) return null;
        try {
          api.renderer.render(api.threeScene, api.camera);
          return api.renderer.domElement.toDataURL('image/png');
        } catch {
          return null;
        }
      },
    }));

    const orbitRef = useRef({
      dragging: false,
      moved: false,
      lastX: 0,
      lastY: 0,
      startX: 0,
      startY: 0,
      theta: scene.mode === 'tabletop' ? 0.72 : 0.0,
      phi: scene.mode === 'tabletop' ? 0.84 : 0.86,
      radius: scene.mode === 'tabletop' ? 0.72 : 11.2,
    });
    const setModeRef = useRef(setMode);
    setModeRef.current = setMode;

    const plannedKey = (plannedRouteAnchors ?? []).join('>');

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      const tStart = performance.now();

      let renderer: THREE.WebGLRenderer;
      try {
        // antialias: false 为 Spark.js 3DGS 官方推荐配置；captureSnapshot/capturePhotoAtPose 在 toDataURL 前会显式 render，因此无需 preserveDrawingBuffer 额外拷贝开销
        renderer = new THREE.WebGLRenderer({
          antialias: false,
          powerPreference: 'default',
          preserveDrawingBuffer: false,
        });
      } catch {
        setWebglFailed(true);
        return;
      }
      setWebglFailed(false);
      // 3D 铭牌采用独立 Retina HTML 叠加层，限制 WebGL DPR 上限可在高分屏/核显设备上大幅降低像素填充负载
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, compact ? 1.25 : 1.5));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const threeScene = new THREE.Scene();
      const skyTex = createSkyGradientTexture(scene.sceneId, scene.mode);
      threeScene.background = skyTex;
      threeScene.fog = new THREE.Fog(
        scene.fogColor,
        scene.mode === 'tabletop' ? 3.2 : 20,
        scene.mode === 'tabletop' ? 7.5 : 46,
      );
      const camera = new THREE.PerspectiveCamera(44, 16 / 10, 0.02, 100);
      threeApiRef.current = { renderer, threeScene, camera };
      const isTable = scene.mode === 'tabletop';
      const labelEntries: LabelAnchorEntry[] = [];

      // RoomEnvironment IBL 环境反射光照（让玻璃窗、阳极铝、清漆车壳与水面呈现真实环境高光）
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      threeScene.environment = envRT.texture;
      threeScene.environmentIntensity = isTable ? 0.72 : 0.56;

      // 首帧直接定位于对应初始视角，预留充足四边边距防止门岗/巡检点铭牌裁切
      if (liveRef.current.cameraMode === 'top') {
        camera.position.set(0, scene.cameraPresets.topHeight * (isTable ? 1.28 : 1.38), isTable ? -0.02 : -0.2);
        camera.lookAt(0, 0, isTable ? 0.05 : -0.15);
      } else if (isTable) {
        const off = scene.cameraPresets.followOffset;
        camera.position.set(off[0] * 1.24, off[1] * 1.24, off[2] * 1.24);
        camera.lookAt(0, 0.06, 0.08);
      } else if (scene.sceneId === 'SCN-XIAOQU-01') {
        camera.position.set(-0.35, 12.2, -10.8);
        camera.lookAt(0, 0.15, -0.35);
      } else {
        camera.position.set(
          scene.cameraPresets.freePos[0],
          scene.cameraPresets.freePos[1] + 2.1,
          scene.cameraPresets.freePos[2] - 2.9,
        );
        camera.lookAt(scene.cameraPresets.freeTarget[0], scene.cameraPresets.freeTarget[1], scene.cameraPresets.freeTarget[2] - 0.15);
      }

      orbitRef.current.radius = isTable ? 0.72 : 11.2;
      orbitRef.current.theta = isTable ? 0.72 : 0.0;
      orbitRef.current.phi = isTable ? 0.84 : 0.86;

      // 三点自然光：冷暖天光半球 + 2048 暖金主阳光 + 天蓝色轮廓补光
      const hemi = new THREE.HemisphereLight('#D4E8FF', '#9B9286', 0.62);
      threeScene.add(hemi);
      const dir = new THREE.DirectionalLight('#FFF5E4', 1.5);
      dir.position.set(isTable ? 1.2 : 8.5, isTable ? 2.4 : 14.5, isTable ? -1.0 : -7.5);
      dir.castShadow = true;
      const shadowMapRes = compact ? 1024 : 1536;
      dir.shadow.mapSize.set(shadowMapRes, shadowMapRes);
      dir.shadow.radius = 2.5;
      dir.shadow.bias = -0.0004;
      dir.shadow.normalBias = 0.025;
      const dBound = isTable ? 0.9 : 9.5;
      dir.shadow.camera.left = -dBound;
      dir.shadow.camera.right = dBound;
      dir.shadow.camera.top = dBound;
      dir.shadow.camera.bottom = -dBound;
      threeScene.add(dir);
      const rim = new THREE.DirectionalLight('#C2DCFA', 0.36);
      rim.position.set(isTable ? -1.1 : -7, isTable ? 1.4 : 6.5, isTable ? 1.1 : 8);
      threeScene.add(rim);

      // 室外场景远景延伸地面，与大气雾效无缝过渡
      if (!isTable && scene.sceneId !== 'SCN-LIVING-01' && scene.sceneId !== 'SCN-WAREHOUSE-01') {
        const outerCol = scene.sceneId === 'SCN-PARK-01' ? '#7EAD6E' : '#CFCBC2';
        const apron = new THREE.Mesh(
          new THREE.PlaneGeometry(72, 72),
          new THREE.MeshStandardMaterial({ color: outerCol, roughness: 0.98 }),
        );
        apron.rotation.x = -Math.PI / 2;
        apron.position.y = -0.025;
        apron.receiveShadow = true;
        threeScene.add(apron);
      }

      // 1024×1024 同步 PBR 地面贴图组（map + bumpMap + roughnessMap）
      const groundPbr = createGroundPbrSet(scene.sceneId, scene.mode, scene.floorColor);
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(scene.floorSize[0], scene.floorSize[1]),
        new THREE.MeshStandardMaterial({
          map: groundPbr.map,
          bumpMap: groundPbr.bumpMap,
          bumpScale: scene.sceneId === 'SCN-XIAOQU-01' || scene.sceneId === 'SCN-CAMPUS-01' ? 0.035 : 0.015,
          roughnessMap: groundPbr.roughnessMap,
          roughness: 1.0,
          metalness: scene.sceneId === 'SCN-WAREHOUSE-01' ? 0.14 : 0.02,
        }),
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = isTable ? -0.08 : 0;
      floor.receiveShadow = true;
      threeScene.add(floor);

      const grid = new THREE.GridHelper(
        Math.max(scene.floorSize[0], scene.floorSize[1]),
        isTable ? 16 : 14,
        scene.gridColor,
        scene.gridColor,
      );
      grid.position.y = isTable ? 0.001 : 0.004;
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = isTable ? 0.1 : 0.09;
      threeScene.add(grid);

      // 高逼真 PBR 3D 场景道具 + 外围院墙栅栏景深环境细节
      for (const p of scene.props) {
        addRealisticProp(threeScene, p, isTable, labelEntries);
      }
      addSceneEnvironmentDetails(threeScene, scene);

      // Spark.js 3D Gaussian Splatting 体积植被/光效增强层（按需异步动态加载，纯桌面/无植被场景与 compact 缩略视口零下载开销）
      let disposed = false;
      let sparkLayer: SparkSceneLayer | null = null;
      let shadowSettleFrames = 3;
      let needsImmediateRender = true;
      if (!compact && renderer.capabilities.isWebGL2 && sceneNeedsSparkLayer(scene, splatUrl)) {
        void import('./spark-layer')
          .then(({ createSparkSceneLayer }) => {
            if (disposed) return;
            sparkLayer = createSparkSceneLayer(renderer, threeScene, scene, { splatUrl, compact });
            shadowSettleFrames = 2;
            needsImmediateRender = true;
          })
          .catch((err) => {
            console.warn('[SparkLayer] lazy load failed, continuing with pure Three.js PBR:', err);
          });
      }

      const movingObstacleMeshes = new Map<string, THREE.Group>();
      const dynamicObjectMeshes = new Map<string, THREE.Mesh>();
      const anchorRingRefs = new Map<string, { ring: THREE.Mesh; dot: THREE.Mesh; baseColor: string }>();

      const anchorMap = new Map<string, SceneAnchor & { position: [number, number, number] }>();
      for (const a of taskAnchors) {
        const base = scene.defaultAnchors[a.id];
        anchorMap.set(a.id, {
          ...base,
          ...a,
          position: a.position ?? base?.position ?? [0, 0, 0],
        });
      }

      const obstacleBoxes: Array<{ pos: [number, number, number]; size: [number, number, number] }> = scene.colliders.map((c) => ({
        pos: c.position,
        size: c.size,
      }));

      for (const a of anchorMap.values()) {
        const [ax, ay, az] = a.position;
        if (a.type === 'obstacle') {
          const sz = a.size ?? [0.75, 0.54, 0.65];
          if (!a.moving) obstacleBoxes.push({ pos: [ax, ay, az], size: sz });
          const grp = buildRealisticObstacle(a, labelEntries);
          threeScene.add(grp);
          movingObstacleMeshes.set(a.id, grp);
        } else if (a.type === 'object' && isTable) {
          const col = a.color ? (COLOR_HEX[a.color] ?? '#2563EB') : '#2563EB';
          const cube = new THREE.Mesh(
            new RoundedBoxGeometry(0.044, 0.042, 0.044, 3, 0.006),
            new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.25, clearcoat: 0.65 }),
          );
          cube.position.set(ax, ay, az);
          cube.castShadow = true;
          threeScene.add(cube);
          dynamicObjectMeshes.set(a.id, cube);

          registerWorldLabel(cube, a.label, [0, 0.055, 0], labelEntries, {
            bg: '#FFFFFF',
            fg: '#0F172A',
            border: col,
            accentDot: col,
            priority: 2,
            kind: 'point',
          });
        } else if (a.type === 'target' && isTable) {
          const col = a.color ? (COLOR_HEX[a.color] ?? '#0E3386') : '#0E3386';
          const trayBase = new THREE.Mesh(
            new RoundedBoxGeometry(0.102, 0.008, 0.102, 2, 0.002),
            new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.35, clearcoat: 0.35, transparent: true, opacity: 0.38 }),
          );
          trayBase.position.set(ax, 0.004, az);
          trayBase.receiveShadow = true;
          threeScene.add(trayBase);
          const rimMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.4, metalness: 0.2 });
          for (const [rx, rz, rw, rd] of [
            [0, -0.049, 0.102, 0.005],
            [0, 0.049, 0.102, 0.005],
            [-0.049, 0, 0.005, 0.094],
            [0.049, 0, 0.005, 0.094],
          ] as const) {
            const wall = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.015, rd), rimMat);
            wall.position.set(ax + rx, 0.008, az + rz);
            threeScene.add(wall);
          }

          registerWorldLabel(threeScene, a.label, [ax, 0.055, az], labelEntries, {
            bg: '#FFFFFF',
            fg: '#0F172A',
            border: col,
            accentDot: col,
            priority: 1,
            kind: 'point',
          });
        } else {
          const colorMap: Record<string, string> = {
            start: '#0E3386',
            checkpoint: '#2D66A8',
            load: '#1F7A7A',
            unload: '#EA5B18',
            meter: '#C9402C',
            sign: '#CA8A04',
            object: a.color ? (COLOR_HEX[a.color] ?? '#DC2626') : '#DC2626',
          };
          const col = colorMap[a.type] ?? '#0E3386';
          const rOuter = isTable ? 0.035 : 0.44;
          const rInner = isTable ? 0.022 : 0.29;
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(rInner, rOuter, 28),
            new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }),
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.set(ax, 0.015, az);
          threeScene.add(ring);

          const dot = new THREE.Mesh(
            new THREE.CircleGeometry(rInner * 0.72, 20),
            new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.25, side: THREE.DoubleSide }),
          );
          dot.rotation.x = -Math.PI / 2;
          dot.position.set(ax, 0.012, az);
          threeScene.add(dot);
          anchorRingRefs.set(a.id, { ring, dot, baseColor: col });

          if (a.type === 'object' && !isTable) {
            const propBall = new THREE.Mesh(
              new THREE.SphereGeometry(0.16, 16, 16),
              new THREE.MeshStandardMaterial({ color: col, roughness: 0.35 }),
            );
            propBall.position.set(ax, 0.16, az);
            propBall.castShadow = true;
            threeScene.add(propBall);
          }

          addAnchorDetailMesh(threeScene, a, col, isTable);

          if (!isTable || a.id !== 'start') {
            const zBias = !isTable && a.type === 'start' ? 0.48 : 0;
            registerWorldLabel(threeScene, a.label, [ax, isTable ? 0.068 : 0.72, az + zBias], labelEntries, {
              bg: a.type === 'start' ? '#0E3386' : '#FFFFFF',
              fg: a.type === 'start' ? '#FFFFFF' : '#0F172A',
              border: col,
              accentDot: a.type === 'start' ? '#FDBA74' : col,
              priority: a.type === 'start' ? 3 : 2,
              kind: 'point',
            });
          }
        }
      }

      // 实时积木规划路线虚线组（安全路段蓝色、穿过静态障碍路段橙色预警）
      const previewGroup = new THREE.Group();
      threeScene.add(previewGroup);
      let lastPreviewKey = '';

      // 3D 传感器可视化层（地面激光雷达扇区/扫描线/最近障碍锁定 + 机械臂垂直激光对准）
      const sensorGroup = new THREE.Group();
      sensorGroup.visible = false;
      threeScene.add(sensorGroup);

      const fanAngle = Math.PI * 0.48;
      const lidarFanGeo = new THREE.CircleGeometry(1, 28, Math.PI / 2 - fanAngle / 2, fanAngle);
      lidarFanGeo.rotateX(-Math.PI / 2);
      const lidarFanMat = new THREE.MeshBasicMaterial({
        color: '#10B981',
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const lidarFan = new THREE.Mesh(lidarFanGeo, lidarFanMat);

      const rimPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 28; i++) {
        const a = -fanAngle / 2 + (i / 28) * fanAngle;
        rimPts.push(new THREE.Vector3(Math.sin(a), 0.005, Math.cos(a)));
      }
      const lidarRimMat = new THREE.LineBasicMaterial({ color: '#10B981', transparent: true, opacity: 0.72 });
      const lidarRim = new THREE.Line(new THREE.BufferGeometry().setFromPoints(rimPts), lidarRimMat);

      const sweepMat = new THREE.LineBasicMaterial({ color: '#34D399', transparent: true, opacity: 0.92 });
      const sweepPosArr = new Float32Array([0, 0.012, 0.12, 0, 0.012, 1.0]);
      const sweepPosAttr = new THREE.BufferAttribute(sweepPosArr, 3);
      sweepPosAttr.setUsage(THREE.DynamicDrawUsage);
      const sweepGeo = new THREE.BufferGeometry();
      sweepGeo.setAttribute('position', sweepPosAttr);
      const sweepLine = new THREE.Line(sweepGeo, sweepMat);

      const groundSensorLocal = new THREE.Group();
      groundSensorLocal.position.y = 0.068;
      groundSensorLocal.add(lidarFan, lidarRim, sweepLine);

      const lockLineMat = new THREE.LineBasicMaterial({ color: '#EA5B18', transparent: true, opacity: 0.9 });
      const lockPosArr = new Float32Array([0, 0.14, 0, 0, 0.14, 0.01]);
      const lockPosAttr = new THREE.BufferAttribute(lockPosArr, 3);
      lockPosAttr.setUsage(THREE.DynamicDrawUsage);
      const lockLineGeo = new THREE.BufferGeometry();
      lockLineGeo.setAttribute('position', lockPosAttr);
      const lockLine = new THREE.Line(lockLineGeo, lockLineMat);
      lockLine.visible = false;

      const lockRingMat = new THREE.MeshBasicMaterial({
        color: '#EA5B18',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      });
      const lockRing = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.17, 24), lockRingMat);
      lockRing.rotation.x = -Math.PI / 2;
      lockRing.position.y = 0.025;
      lockRing.visible = false;

      const armLaserMat = new THREE.LineBasicMaterial({ color: '#06B6D4', transparent: true, opacity: 0.9 });
      const armLaserPosArr = new Float32Array([0, 0.28, 0.14, 0, 0.004, 0.14]);
      const armLaserPosAttr = new THREE.BufferAttribute(armLaserPosArr, 3);
      armLaserPosAttr.setUsage(THREE.DynamicDrawUsage);
      const armLaserGeo = new THREE.BufferGeometry();
      armLaserGeo.setAttribute('position', armLaserPosAttr);
      const armLaserLine = new THREE.Line(armLaserGeo, armLaserMat);
      const armSpotMat = new THREE.MeshBasicMaterial({
        color: '#06B6D4',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const armSpotRing = new THREE.Mesh(new THREE.RingGeometry(0.018, 0.032, 24), armSpotMat);
      armSpotRing.rotation.x = -Math.PI / 2;
      armSpotRing.position.y = 0.005;

      if (isTable) {
        sensorGroup.add(armLaserLine, armSpotRing);
      } else {
        sensorGroup.add(groundSensorLocal, lockLine, lockRing);
      }
      let lastHudText = '';

      const rebuildPreviewRoute = (ids: string[]) => {
        while (previewGroup.children.length > 0) {
          const child = previewGroup.children.pop() as THREE.Line;
          child.geometry?.dispose();
          (child.material as THREE.Material)?.dispose();
        }
        if (isTable || ids.length < 2) {
          setRouteHasWarning(false);
          return;
        }
        let anyWarn = false;
        for (let i = 0; i < ids.length - 1; i++) {
          const a = anchorMap.get(ids[i]) ?? scene.defaultAnchors[ids[i]];
          const b = anchorMap.get(ids[i + 1]) ?? scene.defaultAnchors[ids[i + 1]];
          if (!a?.position || !b?.position) continue;
          const [ax, , az] = a.position;
          const [bx, , bz] = b.position;
          if (Math.hypot(bx - ax, bz - az) < 0.05) continue;
          const crosses = obstacleBoxes.some((ob) =>
            segmentIntersectsBox2D(ax, az, bx, bz, ob.pos[0], ob.pos[2], ob.size[0] / 2, ob.size[2] / 2),
          );
          if (crosses) anyWarn = true;
          const geo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(ax, 0.032, az),
            new THREE.Vector3(bx, 0.032, bz),
          ]);
          const mat = new THREE.LineDashedMaterial({
            color: crosses ? '#EA5B18' : '#2D66A8',
            dashSize: 0.24,
            gapSize: 0.16,
            transparent: true,
            opacity: crosses ? 0.88 : 0.52,
          });
          const line = new THREE.Line(geo, mat);
          line.computeLineDistances();
          previewGroup.add(line);
        }
        setRouteHasWarning(anyWarn);
      };

      const rig = buildRobotRig(modelId);
      threeScene.add(rig.root);

      // 实际运行轨迹线（粗实线）
      const trailMat = new THREE.LineBasicMaterial({ color: '#0E3386', linewidth: 2 });
      const trailGeo = new THREE.BufferGeometry();
      const trailLine = new THREE.Line(trailGeo, trailMat);
      threeScene.add(trailLine);

      // 碰撞红圈标注（E203 / ST-08）
      const collisionMarker = new THREE.Group();
      const colRing = new THREE.Mesh(
        new THREE.RingGeometry(isTable ? 0.03 : 0.35, isTable ? 0.05 : 0.56, 32),
        new THREE.MeshBasicMaterial({ color: '#DC2626', side: THREE.DoubleSide }),
      );
      colRing.rotation.x = -Math.PI / 2;
      colRing.position.y = 0.05;
      collisionMarker.add(colRing);
      registerWorldLabel(collisionMarker, '碰撞位置', [0, isTable ? 0.11 : 0.96, 0], labelEntries, {
        bg: '#FEECEB',
        fg: '#B91C1C',
        border: '#DC2626',
        accentDot: '#DC2626',
        priority: 5,
        kind: 'alert',
      });
      collisionMarker.visible = false;
      threeScene.add(collisionMarker);

      // 屏幕投影高清 HTML/CSS 铭牌节点（零 React 重渲染，Retina 级文字锐度 + 缓存尺寸零强制回流 + 避让防重叠）
      const labelHost = labelsContainerRef.current;
      const domLabels: Array<{
        entry: LabelAnchorEntry;
        el: HTMLDivElement;
        w: number;
        h: number;
        measured: boolean;
        shown: boolean;
        lastTx: number;
        lastTy: number;
      }> = [];
      if (labelHost) {
        labelHost.innerHTML = '';
        for (const entry of labelEntries) {
          const el = document.createElement('div');
          el.style.position = 'absolute';
          el.style.left = '0';
          el.style.top = '0';
          el.style.pointerEvents = 'none';
          el.style.display = 'none';
          el.style.alignItems = 'center';
          el.style.gap = compact ? '3px' : '5px';
          el.style.whiteSpace = 'nowrap';
          el.style.borderRadius = '999px';
          el.style.background = entry.bg;
          el.style.color = entry.fg;
          el.style.border = `${compact ? '1px' : '1.5px'} solid ${entry.border}`;
          el.style.boxShadow = '0 3px 10px rgba(15, 23, 42, 0.2), 0 1px 2px rgba(15, 23, 42, 0.12)';
          el.style.padding = compact
            ? '1.5px 6px'
            : entry.kind === 'landmark' || entry.kind === 'alert'
              ? '3px 9px'
              : '2.5px 8px';
          el.style.fontSize = compact
            ? '10px'
            : entry.kind === 'alert'
              ? '13px'
              : entry.kind === 'landmark'
                ? '12.5px'
                : '12px';
          el.style.fontWeight = entry.kind === 'landmark' || entry.kind === 'alert' ? '800' : '700';
          el.style.lineHeight = '1.2';
          el.style.letterSpacing = '0.01em';
          el.style.fontFamily = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
          el.style.setProperty('-webkit-font-smoothing', 'antialiased');
          el.style.willChange = 'transform';
          el.style.zIndex = String(10 + (entry.priority ?? 1));

          if (entry.accentDot) {
            const dot = document.createElement('span');
            dot.style.display = 'inline-block';
            dot.style.width = compact ? '5px' : '7px';
            dot.style.height = compact ? '5px' : '7px';
            dot.style.borderRadius = '999px';
            dot.style.background = entry.accentDot;
            dot.style.flexShrink = '0';
            el.appendChild(dot);
          }

          const txt = document.createElement('span');
          txt.textContent = entry.text;
          el.appendChild(txt);

          // 底部指向小三角，强化与物理对象的对应关系
          const tip = document.createElement('span');
          tip.style.position = 'absolute';
          tip.style.left = '50%';
          tip.style.bottom = '-4.5px';
          tip.style.width = '7px';
          tip.style.height = '7px';
          tip.style.background = entry.bg;
          tip.style.borderRight = `${compact ? '1px' : '1.5px'} solid ${entry.border}`;
          tip.style.borderBottom = `${compact ? '1px' : '1.5px'} solid ${entry.border}`;
          tip.style.transform = 'translateX(-50%) rotate(45deg)';
          el.appendChild(tip);

          labelHost.appendChild(el);
          domLabels.push({ entry, el, w: 68, h: 24, measured: false, shown: false, lastTx: NaN, lastTy: NaN });
        }
      }

      let cachedVpW = Math.max(100, container.clientWidth || 640);
      let cachedVpH = Math.max(100, container.clientHeight || 420);
      let labelsDirty = true;
      let resizeRaf = 0;
      const handleResize = () => {
        const w = Math.max(100, container.clientWidth);
        const h = Math.max(100, container.clientHeight);
        cachedVpW = w;
        cachedVpH = h;
        for (const lbl of domLabels) {
          lbl.measured = false;
        }
        labelsDirty = true;
        needsImmediateRender = true;
        setIsNarrow(w < 490);
        renderer.setSize(w, h, false);
        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      handleResize();
      const ro = new ResizeObserver(() => {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(handleResize);
      });
      ro.observe(container);

      const dom = renderer.domElement;
      const syncOrbitFromCamera = () => {
        const tgtX = 0;
        const tgtY = isTable ? 0.08 : 0.25;
        const tgtZ = isTable ? 0.06 : 0.15;
        const dx = camera.position.x - tgtX;
        const dy = camera.position.y - tgtY;
        const dz = camera.position.z - tgtZ;
        const r = Math.max(isTable ? 0.32 : 3.5, Math.hypot(dx, dy, dz));
        orbitRef.current.radius = r;
        orbitRef.current.phi = Math.max(0.22, Math.min(1.42, Math.acos(Math.max(-1, Math.min(1, dy / r)))));
        orbitRef.current.theta = Math.atan2(dx, -dz);
      };
      const onDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        orbitRef.current.dragging = true;
        orbitRef.current.moved = false;
        orbitRef.current.lastX = e.clientX;
        orbitRef.current.lastY = e.clientY;
        orbitRef.current.startX = e.clientX;
        orbitRef.current.startY = e.clientY;
        dom.setPointerCapture(e.pointerId);
      };
      const onMove = (e: PointerEvent) => {
        if (!orbitRef.current.dragging) return;
        if (!orbitRef.current.moved) {
          if (Math.hypot(e.clientX - orbitRef.current.startX, e.clientY - orbitRef.current.startY) < 4) return;
          orbitRef.current.moved = true;
          if (liveRef.current.cameraMode !== 'free') {
            syncOrbitFromCamera();
            setModeRef.current('free');
          }
        }
        const dx = e.clientX - orbitRef.current.lastX;
        const dy = e.clientY - orbitRef.current.lastY;
        orbitRef.current.lastX = e.clientX;
        orbitRef.current.lastY = e.clientY;
        orbitRef.current.theta -= dx * 0.008;
        orbitRef.current.phi = Math.max(0.22, Math.min(1.42, orbitRef.current.phi - dy * 0.006));
        needsImmediateRender = true;
        labelsDirty = true;
      };
      const onUp = () => {
        orbitRef.current.dragging = false;
        orbitRef.current.moved = false;
      };
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        if (liveRef.current.cameraMode !== 'free') {
          syncOrbitFromCamera();
          setModeRef.current('free');
        }
        const factor = e.deltaY > 0 ? 1.08 : 0.92;
        orbitRef.current.radius = isTable
          ? Math.max(0.32, Math.min(1.5, orbitRef.current.radius * factor))
          : Math.max(3.5, Math.min(20, orbitRef.current.radius * factor));
        needsImmediateRender = true;
        labelsDirty = true;
      };
      const onContextLost = (ev: Event) => {
        ev.preventDefault();
        setWebglFailed(true);
      };
      dom.addEventListener('pointerdown', onDown);
      dom.addEventListener('pointermove', onMove);
      dom.addEventListener('pointerup', onUp);
      dom.addEventListener('pointercancel', onUp);
      dom.addEventListener('lostpointercapture', onUp);
      dom.addEventListener('wheel', onWheel, { passive: false });
      dom.addEventListener('webglcontextlost', onContextLost);

      const loadTimeMs = Math.round(performance.now() - tStart);
      let frameCount = 0;
      let lastFpsTick = performance.now();
      let reportedTelemetry = false;
      let animId = 0;
      let lastFramesRef: typeof liveRef.current.frames | null = null;
      let lastTrailTime = -1;
      let lastTrailCount = -1;
      let lastPlannedRef: string[] | null = null;
      let lastReachedRef: string[] | null = null;
      let reachedSet = new Set<string>();
      let lastSensorCol = '';
      let lastGuardWait: boolean | null = null;
      let lastRenderMs = 0;
      let lastRenderedTime = -1;
      let lastShadowTime = -1;
      let lastCamMode: CameraMode | null = null;
      let lastCamSig = '';
      let lastTimerTxt = '';
      let lastProgressWidth = '';
      const tmpCamTarget = new THREE.Vector3();
      const tmpProjVec = new THREE.Vector3();
      const placedLabels: Array<{
        item: (typeof domLabels)[number];
        x: number;
        y: number;
        w: number;
        h: number;
      }> = [];

      const isTreeVisible = (obj: THREE.Object3D): boolean => {
        let curNode: THREE.Object3D | null = obj;
        while (curNode) {
          if (!curNode.visible) return false;
          curNode = curNode.parent;
        }
        return true;
      };

      const startPos = anchorMap.get('start')?.position ?? scene.defaultAnchors.start?.position ?? [0, 0, 0];

      const renderLoop = (nowMs: number) => {
        if (disposed || document.hidden) {
          animId = 0;
          return;
        }
        animId = requestAnimationFrame(renderLoop);
        const cur = liveRef.current;
        const curTime = cur.liveTimeRef ? cur.liveTimeRef.current : cur.currentTime;

        const isInteractive =
          cur.isPlaying ||
          orbitRef.current.dragging ||
          cur.photoFlashActive ||
          curTime !== lastRenderedTime ||
          cur.cameraMode !== lastCamMode ||
          cur.plannedRouteAnchors !== lastPlannedRef ||
          cur.reachedAnchorIds !== lastReachedRef ||
          needsImmediateRender;

        // 待机静止期间自动降频至 ~24fps（仍保持雷达温和扫掠与呼吸动画），学生拼积木时降低约 60% GPU/CPU 占用
        if (!isInteractive && nowMs - lastRenderMs < 40) {
          return;
        }
        lastRenderMs = nowMs;
        needsImmediateRender = false;
        const prevCamMode = lastCamMode;
        lastCamMode = cur.cameraMode;
        const timeChanged = curTime !== lastRenderedTime;
        lastRenderedTime = curTime;

        // 动态更新规划路线虚线（引用未变时跳过 join 与遍历）
        if (cur.plannedRouteAnchors !== lastPlannedRef) {
          lastPlannedRef = cur.plannedRouteAnchors;
          const pk = cur.plannedRouteAnchors.join('>');
          if (pk !== lastPreviewKey) {
            lastPreviewKey = pk;
            rebuildPreviewRoute(cur.plannedRouteAnchors);
          }
        }

        // 动态点位到达变绿光环反馈（仅在集合变更时更新颜色）
        if (cur.reachedAnchorIds !== lastReachedRef) {
          lastReachedRef = cur.reachedAnchorIds;
          reachedSet = new Set(cur.reachedAnchorIds);
          for (const [aid, refs] of anchorRingRefs.entries()) {
            const isReached = aid !== 'start' && reachedSet.has(aid);
            const col = isReached ? '#16A34A' : refs.baseColor;
            (refs.ring.material as THREE.MeshBasicMaterial).color.set(col);
            (refs.dot.material as THREE.MeshBasicMaterial).color.set(col);
            if (!isReached) refs.ring.scale.set(1, 1, 1);
          }
        }
        if (reachedSet.size > 0) {
          const sc = 1.08 + Math.sin(nowMs * 0.006) * 0.04;
          for (const aid of reachedSet) {
            if (aid === 'start') continue;
            const refs = anchorRingRefs.get(aid);
            if (refs) refs.ring.scale.set(sc, sc, 1);
          }
        }

        const frame = interpolateFrame(cur.frames, curTime);
        const activelyMoving = cur.frames.length > 0 && curTime > 0.02;

        if (isTable && rig.armBase && rig.armShoulder && rig.armElbow && rig.armWrist) {
          const ang = frame?.armAngles ?? [0, 0.32, 1.35, 1.47];
          rig.armBase.rotation.y = ang[0];
          rig.armShoulder.rotation.x = ang[1];
          rig.armElbow.rotation.x = ang[2];
          rig.armWrist.rotation.x = ang[3];

          if (frame?.objectPositions) {
            for (const [oid, opos] of Object.entries(frame.objectPositions)) {
              const m = dynamicObjectMeshes.get(oid);
              if (m) m.position.set(opos[0], opos[1], opos[2]);
            }
          } else {
            for (const a of anchorMap.values()) {
              if (a.type === 'object') {
                const m = dynamicObjectMeshes.get(a.id);
                if (m) m.position.set(a.position[0], a.position[1], a.position[2]);
              }
            }
          }
        } else {
          const rx = frame ? frame.x : startPos[0];
          const ry = frame ? frame.y : 0;
          const rz = frame ? frame.z : startPos[2];
          const yaw = frame ? frame.yaw : 0;
          const gp = frame ? frame.gaitPhase : 0;

          rig.root.position.set(rx, ry, rz);
          rig.root.rotation.y = yaw;

          // 待机柔和呼吸感微动
          if (rig.bodyGroup) {
            rig.bodyGroup.position.y = !cur.isPlaying ? Math.sin(nowMs * 0.0032) * 0.009 : 0;
          }

          if (rig.cargo) rig.cargo.visible = Boolean(frame?.carrying);
          if (rig.photoFlash) {
            rig.photoFlash.visible = Boolean(cur.photoFlashActive);
            if (cur.photoFlashActive) {
              const fs = 0.8 + Math.sin(nowMs * 0.03) * 0.35;
              rig.photoFlash.scale.set(fs, fs, fs);
            }
          }

          if (rig.legs && rig.legs.length === 4) {
            const walking = Boolean(frame && !frame.waitingObstacle);
            const swing = walking ? Math.sin(gp) * 0.34 : 0;
            rig.legs[0].rotation.x = swing;
            rig.legs[3].rotation.x = swing;
            rig.legs[1].rotation.x = -swing;
            rig.legs[2].rotation.x = -swing;
            if (rig.lowerLegs && rig.lowerLegs.length === 4) {
              const bendA = walking ? Math.max(0, -Math.cos(gp)) * 0.28 : 0;
              const bendB = walking ? Math.max(0, Math.cos(gp)) * 0.28 : 0;
              rig.lowerLegs[0].rotation.x = bendA;
              rig.lowerLegs[3].rotation.x = bendA;
              rig.lowerLegs[1].rotation.x = bendB;
              rig.lowerLegs[2].rotation.x = bendB;
            }
          }
          if (rig.legs && rig.legs.length === 2) {
            const swing = frame ? Math.sin(gp) * 0.35 : 0;
            rig.legs[0].rotation.x = swing;
            rig.legs[1].rotation.x = -swing;
          }
          if (rig.wings && rig.wings.length === 2) {
            const flap =
              frame?.actionAnim === 'duck_flap' || frame?.actionAnim === 'duck_greet'
                ? Math.abs(Math.sin(nowMs * 0.016)) * 0.85
                : 0.08;
            rig.wings[0].rotation.z = flap;
            rig.wings[1].rotation.z = -flap;
          }
          if (rig.head && cur.modelId === 'BIPED-MICRODUCK') {
            rig.head.rotation.x = frame?.actionAnim === 'duck_nod' ? Math.sin(nowMs * 0.014) * 0.4 : 0;
          }
          if (rig.wheels) {
            for (const w of rig.wheels) w.rotation.x = gp * 1.4;
          }
          if (rig.beacon) {
            const mat = rig.beacon.material as THREE.MeshStandardMaterial;
            mat.emissiveIntensity =
              frame?.actionAnim === 'fhl_flash' ? (Math.sin(nowMs * 0.025) > 0 ? 1.8 : 0.1) : 0.25;
          }
          if (rig.guardArc) {
            rig.guardArc.visible = Boolean(cur.guardActive);
            if (cur.guardActive) {
              const sd = Math.max(0.2, Math.min(1.5, cur.safetyDistance));
              rig.guardArc.scale.set(1, sd / 0.5, 1);
              rig.guardArc.position.z = 0.35 + sd / 2;
              const waiting = Boolean(frame?.waitingObstacle);
              if (waiting !== lastGuardWait) {
                lastGuardWait = waiting;
                (rig.guardArc.material as THREE.MeshBasicMaterial).color.set(waiting ? '#EA5B18' : '#2E7D52');
              }
            }
          }
        }

        // 更新 3D 传感器可视化与实时距离遥测气泡（零分配原位缓冲更新 + 零 React 重渲染）
        const hudEl = sensorHudRef.current;
        if (cur.sensorsEnabled && !compact) {
          sensorGroup.visible = true;
          if (isTable) {
            const end = frame?.armEnd ?? [0, 0.28, 0.14];
            armLaserPosArr[0] = end[0];
            armLaserPosArr[1] = end[1];
            armLaserPosArr[2] = end[2];
            armLaserPosArr[3] = end[0];
            armLaserPosArr[4] = 0.005;
            armLaserPosArr[5] = end[2];
            armLaserPosAttr.needsUpdate = true;
            armSpotRing.position.set(end[0], 0.005, end[2]);
            const pulse = 1 + Math.sin(nowMs * 0.008) * 0.18;
            armSpotRing.scale.set(pulse, pulse, 1);
            const hCm = Math.max(0, end[1] * 100);
            const nextTxt = `激光对准高度 ${hCm.toFixed(1)} cm`;
            if (hudEl && nextTxt !== lastHudText) {
              lastHudText = nextTxt;
              hudEl.textContent = nextTxt;
              hudEl.dataset.tone = 'info';
            }
          } else {
            const rx = frame ? frame.x : startPos[0];
            const rz = frame ? frame.z : startPos[2];
            const yaw = frame ? frame.yaw : 0;
            const sd = Math.max(0.2, Math.min(1.5, cur.safetyDistance));
            const fanR = Math.max(1.15, sd * 2.2);
            groundSensorLocal.position.set(rx, 0.068, rz);
            groundSensorLocal.rotation.y = yaw;
            lidarFan.scale.set(fanR, 1, fanR);
            lidarRim.scale.set(fanR, 1, fanR);
            const sweepAng = Math.sin(nowMs * 0.0042) * (fanAngle * 0.46);
            sweepPosArr[0] = 0;
            sweepPosArr[1] = 0.012;
            sweepPosArr[2] = 0.14;
            sweepPosArr[3] = Math.sin(sweepAng) * fanR;
            sweepPosArr[4] = 0.012;
            sweepPosArr[5] = Math.cos(sweepAng) * fanR;
            sweepPosAttr.needsUpdate = true;

            let minDist = Infinity;
            let hitX = rx;
            let hitZ = rz;
            for (let i = 0; i < obstacleBoxes.length; i++) {
              const ob = obstacleBoxes[i];
              const d = Math.max(0, Math.hypot(ob.pos[0] - rx, ob.pos[2] - rz) - Math.hypot(ob.size[0], ob.size[2]) * 0.42);
              if (d < minDist) {
                minDist = d;
                hitX = ob.pos[0];
                hitZ = ob.pos[2];
              }
            }
            for (const grp of movingObstacleMeshes.values()) {
              const d = Math.max(0, Math.hypot(grp.position.x - rx, grp.position.z - rz) - 0.35638);
              if (d < minDist) {
                minDist = d;
                hitX = grp.position.x;
                hitZ = grp.position.z;
              }
            }

            const lastFrameT = cur.frames.length > 0 ? cur.frames[cur.frames.length - 1].t : 0;
            const isCollided = Boolean(cur.collisionPos && curTime >= Math.max(0, lastFrameT - 0.15));
            const isWarn = Boolean(frame?.waitingObstacle || minDist <= sd + 0.25);
            const sensorCol = isCollided ? '#EF4444' : isWarn ? '#EA5B18' : '#10B981';
            if (sensorCol !== lastSensorCol) {
              lastSensorCol = sensorCol;
              lidarFanMat.color.set(sensorCol);
              lidarRimMat.color.set(sensorCol);
              sweepMat.color.set(isCollided ? '#FCA5A5' : isWarn ? '#FDBA74' : '#34D399');
              lidarFanMat.opacity = isCollided ? 0.28 : isWarn ? 0.24 : 0.14;
              lockLineMat.color.set(sensorCol);
              lockRingMat.color.set(sensorCol);
            }

            if (minDist <= 2.8) {
              lockLine.visible = true;
              lockRing.visible = true;
              lockPosArr[0] = rx;
              lockPosArr[1] = 0.14;
              lockPosArr[2] = rz;
              lockPosArr[3] = hitX;
              lockPosArr[4] = 0.14;
              lockPosArr[5] = hitZ;
              lockPosAttr.needsUpdate = true;
              lockRing.position.set(hitX, 0.025, hitZ);
              const rp = 1 + Math.sin(nowMs * 0.01) * 0.2;
              lockRing.scale.set(rp, rp, 1);
            } else {
              lockLine.visible = false;
              lockRing.visible = false;
            }

            const nextTxt = isCollided
              ? `碰撞触发 · 最近障碍 ${minDist.toFixed(2)} m`
              : isWarn
                ? `避障预警 · 最近障碍 ${minDist.toFixed(2)} m (安全 ${sd.toFixed(1)} m)`
                : Number.isFinite(minDist) && minDist < 9
                  ? `雷达测距 ${minDist.toFixed(2)} m · 安全`
                  : `雷达扫描中 · 安全`;
            if (hudEl && nextTxt !== lastHudText) {
              lastHudText = nextTxt;
              hudEl.textContent = nextTxt;
              hudEl.dataset.tone = isCollided ? 'red' : isWarn ? 'warn' : 'ok';
            }
          }
        } else {
          sensorGroup.visible = false;
        }

        // 动态障碍物同步
        if (frame?.obstacleOffsets) {
          for (const [oid, opos] of Object.entries(frame.obstacleOffsets)) {
            const grp = movingObstacleMeshes.get(oid);
            if (grp) grp.position.set(opos[0], grp.position.y, opos[2]);
          }
        } else {
          for (const a of anchorMap.values()) {
            if (a.type === 'obstacle') {
              const grp = movingObstacleMeshes.get(a.id);
              if (grp) grp.position.set(a.position[0], grp.position.y, a.position[2]);
            }
          }
        }

        // 实际轨迹线（仅在 frames 变更时一次性上传顶点缓冲，播放期间仅通过 setDrawRange O(log N) 更新，零 GC/VBO 抖动）
        if (cur.frames !== lastFramesRef) {
          lastFramesRef = cur.frames;
          lastTrailTime = -1;
          lastTrailCount = -1;
          const n = cur.frames.length;
          const arr = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) {
            const f = cur.frames[i];
            if (isTable && f.armEnd) {
              arr[i * 3] = f.armEnd[0];
              arr[i * 3 + 1] = f.armEnd[1];
              arr[i * 3 + 2] = f.armEnd[2];
            } else {
              arr[i * 3] = f.x;
              arr[i * 3 + 1] = 0.052;
              arr[i * 3 + 2] = f.z;
            }
          }
          trailGeo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
          trailGeo.computeBoundingSphere();
          trailGeo.setDrawRange(0, 0);
        }
        if (curTime !== lastTrailTime) {
          lastTrailTime = curTime;
          const n = cur.frames.length;
          let count = 0;
          if (n > 0) {
            const limit = curTime + 0.001;
            if (cur.frames[n - 1].t <= limit) {
              count = n;
            } else if (cur.frames[0].t <= limit) {
              let lo = 0;
              let hi = n - 1;
              while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (cur.frames[mid].t <= limit) lo = mid;
                else hi = mid - 1;
              }
              count = lo + 1;
            }
          }
          if (count !== lastTrailCount) {
            lastTrailCount = count;
            trailGeo.setDrawRange(0, count);
          }
        }

        // 实时同步底部细长进度条与左下计时器（与 liveTimeRef 60fps 联动，零 React 重渲染）
        if (!compact && cur.totalDurationS > 0 && cur.frames.length > 0) {
          const tEl = timerHudRef.current;
          if (tEl) {
            const nextTimer = `${curTime.toFixed(1)}s / ${cur.totalDurationS.toFixed(1)}s`;
            if (nextTimer !== lastTimerTxt) {
              lastTimerTxt = nextTimer;
              tEl.textContent = nextTimer;
            }
          }
          const pEl = progressBarRef.current;
          if (pEl) {
            const pct = Math.min(100, (curTime / cur.totalDurationS) * 100);
            const nextW = `${pct.toFixed(1)}%`;
            if (nextW !== lastProgressWidth) {
              lastProgressWidth = nextW;
              pEl.style.width = nextW;
            }
          }
        }

        // 碰撞红圈脉动
        const lastT = cur.frames.length > 0 ? cur.frames[cur.frames.length - 1].t : 0;
        const nextCollisionVis = Boolean(cur.collisionPos && curTime >= Math.max(0, lastT - 0.15));
        if (nextCollisionVis !== collisionMarker.visible) {
          collisionMarker.visible = nextCollisionVis;
          labelsDirty = true;
        }
        if (nextCollisionVis && cur.collisionPos) {
          collisionMarker.position.set(cur.collisionPos[0], 0, cur.collisionPos[2]);
          const pulse = 1 + Math.sin(nowMs * 0.01) * 0.14;
          colRing.scale.set(pulse, pulse, 1);
        }

        // 三种视角（ST-06）：零 Vector3 分配平滑跟踪
        const focusX = isTable ? 0 : frame ? frame.x : startPos[0];
        const focusZ = isTable ? 0.08 : frame ? frame.z : startPos[2];
        const prevCamX = camera.position.x;
        const prevCamY = camera.position.y;
        const prevCamZ = camera.position.z;

        if (cur.cameraMode === 'top') {
          tmpCamTarget.set(
            0,
            cur.scene.cameraPresets.topHeight * (isTable ? 1.28 : 1.38),
            isTable ? -0.02 : -0.2,
          );
          camera.position.lerp(tmpCamTarget, 0.14);
          camera.lookAt(0, 0, isTable ? 0.05 : -0.15);
        } else if (cur.cameraMode === 'follow') {
          if (isTable) {
            const off = cur.scene.cameraPresets.followOffset;
            tmpCamTarget.set(off[0] * 1.24, off[1] * 1.24, off[2] * 1.24);
            camera.position.lerp(tmpCamTarget, 0.12);
            camera.lookAt(0, 0.06, 0.08);
          } else if (!activelyMoving) {
            if (cur.scene.sceneId === 'SCN-XIAOQU-01') {
              tmpCamTarget.set(-0.35, 12.2, -10.8);
              camera.position.lerp(tmpCamTarget, 0.08);
              camera.lookAt(0, 0.15, -0.35);
            } else {
              // 全景英雄构图：充足四边边距，确保小区门岗、非机动车棚与巡检点铭牌完整无遮挡
              const fp = cur.scene.cameraPresets.freePos;
              const ft = cur.scene.cameraPresets.freeTarget;
              tmpCamTarget.set(fp[0], fp[1] + 2.1, fp[2] - 2.9);
              camera.position.lerp(tmpCamTarget, 0.08);
              camera.lookAt(ft[0], ft[1], ft[2] - 0.15);
            }
          } else {
            tmpCamTarget.set(focusX * 0.42, 7.2, focusZ * 0.42 - 8.8);
            camera.position.lerp(tmpCamTarget, 0.08);
            camera.lookAt(focusX * 0.6, 0.25, focusZ * 0.6);
          }
        } else {
          const o = orbitRef.current;
          const cx = o.radius * Math.sin(o.phi) * Math.sin(o.theta);
          const cy = o.radius * Math.cos(o.phi);
          const cz = -o.radius * Math.sin(o.phi) * Math.cos(o.theta);
          camera.position.set(cx, Math.max(isTable ? 0.12 : 0.8, cy), cz);
          camera.lookAt(0, isTable ? 0.08 : 0.25, isTable ? 0.06 : 0.15);
        }

        // 若镜头仍在向目标插值，下一帧保持 60fps 直至平稳落位
        const camDeltaSq =
          (camera.position.x - prevCamX) ** 2 +
          (camera.position.y - prevCamY) ** 2 +
          (camera.position.z - prevCamZ) ** 2;
        if (camDeltaSq > 1e-5) {
          needsImmediateRender = true;
        }

        // 按需刷新阴影贴图：仅在首帧稳定、场景运动或时间步变更时重绘阴影，待机时 0 次阴影渲染开销
        if (shadowSettleFrames > 0 || cur.isPlaying || curTime !== lastShadowTime) {
          renderer.shadowMap.needsUpdate = true;
          lastShadowTime = curTime;
          if (shadowSettleFrames > 0) shadowSettleFrames--;
        }

        renderer.render(threeScene, camera);

        // 实时屏幕投影 3D 铭牌（缓存视口与铭牌宽高，镜头与动态对象未变时跳过投影，零强制回流）
        if (domLabels.length > 0) {
          const camSig = `${camera.position.x.toFixed(3)},${camera.position.y.toFixed(3)},${camera.position.z.toFixed(3)},${camera.quaternion.x.toFixed(3)},${camera.quaternion.y.toFixed(3)},${cur.cameraMode}`;
          if (labelsDirty || timeChanged || cur.isPlaying || camSig !== lastCamSig || prevCamMode !== cur.cameraMode) {
            labelsDirty = false;
            lastCamSig = camSig;
            const vpW = cachedVpW;
            const vpH = cachedVpH;
            placedLabels.length = 0;

            for (let i = 0; i < domLabels.length; i++) {
              const item = domLabels[i];
              if (!isTreeVisible(item.entry.object)) {
                if (item.shown) {
                  item.el.style.display = 'none';
                  item.shown = false;
                }
                continue;
              }
              item.entry.object.getWorldPosition(tmpProjVec);
              if (item.entry.localOffset) {
                tmpProjVec.x += item.entry.localOffset[0];
                tmpProjVec.y += item.entry.localOffset[1];
                tmpProjVec.z += item.entry.localOffset[2];
              }
              tmpProjVec.project(camera);
              if (tmpProjVec.z < -1 || tmpProjVec.z > 1) {
                if (item.shown) {
                  item.el.style.display = 'none';
                  item.shown = false;
                }
                continue;
              }
              const rawX = (tmpProjVec.x * 0.5 + 0.5) * vpW;
              const rawY = (-tmpProjVec.y * 0.5 + 0.5) * vpH;
              if (rawX < -36 || rawX > vpW + 36 || rawY < -28 || rawY > vpH + 28) {
                if (item.shown) {
                  item.el.style.display = 'none';
                  item.shown = false;
                }
                continue;
              }

              if (!item.shown) {
                item.el.style.display = 'inline-flex';
                item.shown = true;
              }
              if (!item.measured) {
                const rw = item.el.offsetWidth;
                const rh = item.el.offsetHeight;
                if (rw > 0 && rh > 0) {
                  item.w = rw;
                  item.h = rh;
                  item.measured = true;
                }
              }
              const rw = item.w;
              const rh = item.h;

              const padX = rw / 2 + 8;
              const rightHudW = cur.cameraMode === 'free' ? 316 : 240;
              const topSafe = (rawX < 180 || rawX > vpW - rightHudW) && !compact ? 50 + rh : 10 + rh;
              const botSafe = vpH - 10;
              const x = Math.max(padX, Math.min(vpW - padX, rawX));
              const y = Math.max(topSafe, Math.min(botSafe, rawY));
              placedLabels.push({ item, x, y, w: rw, h: rh });
            }

            placedLabels.sort((a, b) => (b.item.entry.priority ?? 1) - (a.item.entry.priority ?? 1));
            for (let pass = 0; pass < 2; pass++) {
              for (let i = 0; i < placedLabels.length; i++) {
                const a = placedLabels[i];
                for (let j = i + 1; j < placedLabels.length; j++) {
                  const b = placedLabels[j];
                  const dx = Math.abs(a.x - b.x);
                  const dy = Math.abs(a.y - b.y);
                  const minW = (a.w + b.w) / 2 + 6;
                  const minH = (a.h + b.h) / 2 + 5;
                  if (dx < minW && dy < minH) {
                    const push = minH - dy;
                    const dir = b.y >= a.y ? 1 : -1;
                    const rightHudW = cur.cameraMode === 'free' ? 316 : 240;
                    const topBound = (b.x < 180 || b.x > vpW - rightHudW) && !compact ? 50 + b.h : 10 + b.h;
                    const nextY = b.y + dir * push;
                    if (nextY >= topBound && nextY <= vpH - 10) {
                      b.y = nextY;
                    } else {
                      b.y = Math.max(topBound, Math.min(vpH - 10, b.y - dir * push));
                    }
                  }
                }
              }
            }

            for (let i = 0; i < placedLabels.length; i++) {
              const p = placedLabels[i];
              const tx = Math.round(p.x - p.w / 2);
              const ty = Math.round(p.y - p.h);
              if (tx !== p.item.lastTx || ty !== p.item.lastTy) {
                p.item.lastTx = tx;
                p.item.lastTy = ty;
                p.item.el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
              }
            }
          }
        }

        frameCount++;
        if (nowMs - lastFpsTick >= 1000) {
          const measured = Math.round((frameCount * 1000) / (nowMs - lastFpsTick));
          if (!reportedTelemetry && onTelemetryRef.current) {
            reportedTelemetry = true;
            onTelemetryRef.current({ loadTimeMs, fps: measured });
          }
          frameCount = 0;
          lastFpsTick = nowMs;
        }
      };

      const onVisibilityChange = () => {
        if (disposed) return;
        if (document.hidden) {
          if (animId) {
            cancelAnimationFrame(animId);
            animId = 0;
          }
        } else if (!animId) {
          needsImmediateRender = true;
          labelsDirty = true;
          lastFpsTick = performance.now();
          frameCount = 0;
          animId = requestAnimationFrame(renderLoop);
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      if (!document.hidden) {
        animId = requestAnimationFrame(renderLoop);
      }

      return () => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        cancelAnimationFrame(animId);
        cancelAnimationFrame(resizeRaf);
        ro.disconnect();
        orbitRef.current.dragging = false;
        dom.removeEventListener('pointerdown', onDown);
        dom.removeEventListener('pointermove', onMove);
        dom.removeEventListener('pointerup', onUp);
        dom.removeEventListener('pointercancel', onUp);
        dom.removeEventListener('lostpointercapture', onUp);
        dom.removeEventListener('wheel', onWheel);
        dom.removeEventListener('webglcontextlost', onContextLost);
        // 完整释放 Spark.js、IBL 环境光与全部 Three.js PBR 贴图资源，防止切单元耗尽 WebGL 上下文
        disposed = true;
        sparkLayer?.dispose();
        sparkLayer = null;
        threeScene.environment = null;
        envRT.dispose();
        pmrem.dispose();
        threeScene.traverse((obj) => {
          const disposable = obj as THREE.Object3D & {
            geometry?: THREE.BufferGeometry;
            material?: THREE.Material | THREE.Material[];
          };
          disposable.geometry?.dispose();
          const mats = Array.isArray(disposable.material)
            ? disposable.material
            : disposable.material
              ? [disposable.material]
              : [];
          for (const m of mats) {
            const pbr = m as THREE.Material & {
              map?: THREE.Texture | null;
              bumpMap?: THREE.Texture | null;
              roughnessMap?: THREE.Texture | null;
              normalMap?: THREE.Texture | null;
              alphaMap?: THREE.Texture | null;
            };
            pbr.map?.dispose();
            pbr.bumpMap?.dispose();
            pbr.roughnessMap?.dispose();
            pbr.normalMap?.dispose();
            pbr.alphaMap?.dispose();
            m.dispose();
          }
        });
        if (threeScene.background instanceof THREE.Texture) {
          threeScene.background.dispose();
        }
        trailGeo.dispose();
        trailMat.dispose();
        renderer.dispose();
        try {
          renderer.forceContextLoss();
        } catch {
          // ignore
        }
        if (dom.parentNode === container) {
          container.removeChild(dom);
        }
        if (labelHost) {
          labelHost.innerHTML = '';
        }
        threeApiRef.current = null;
      };
    }, [scene.sceneId, modelId, JSON.stringify(taskAnchors), splatUrl, compact]);

    void plannedKey;
    const progressPct = totalDurationS > 0 ? Math.min(100, (currentTime / totalDurationS) * 100) : 0;

    return (
      <div className="relative h-full w-full overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#E2E8F0] shadow-[0_1px_2px_rgba(20,20,20,0.04)] select-none">
        {webglFailed ? (
          <FallbackCanvas2D
            scene={scene}
            taskAnchors={taskAnchors}
            frames={frames}
            currentTime={currentTime}
            collisionPos={collisionPos}
          />
        ) : (
          <div ref={containerRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
        )}

        {/* 屏幕投影 Retina 高清 3D 对象铭牌层（与 WebGL 解耦，文字始终清晰不糊） */}
        {!webglFailed && (
          <div
            ref={labelsContainerRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
          />
        )}

        {/* 左上角场景标签与传感器开关 */}
        {!compact && (
          <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5">
            {showFpsBadge && (
              <span className="pointer-events-none rounded-lg bg-[#16202A]/82 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-md">
                {isNarrow ? scene.name : `${scene.name} · 3D 仿真`}
              </span>
            )}
            <button
              type="button"
              onClick={() => setSensorsEnabled((v) => !v)}
              className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-bold backdrop-blur-md transition cursor-pointer ${
                sensorsEnabled
                  ? 'bg-emerald-600/90 text-white shadow-xs hover:bg-emerald-600'
                  : 'bg-[#16202A]/72 text-slate-200 hover:bg-[#16202A]/90'
              }`}
              title={sensorsEnabled ? '隐藏 3D 传感器扫描' : '显示 3D 传感器扫描'}
            >
              <Radar className="h-3.5 w-3.5" />
              传感器
            </button>
          </div>
        )}

        {/* 左下角 HUD 堆叠容器（传感器实时测距 + 障碍预警 + 实时计时） */}
        {!compact && (
          <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex flex-col items-start gap-1.5">
            {sensorsEnabled && !webglFailed && (
              <div
                ref={sensorHudRef}
                data-tone="ok"
                className="rounded-lg bg-[#16202A]/85 px-2.5 py-1 font-mono text-[11px] font-bold text-emerald-300 backdrop-blur-md data-[tone=warn]:bg-[#9A3412]/90 data-[tone=warn]:text-amber-100 data-[tone=red]:bg-red-700/90 data-[tone=red]:text-white data-[tone=info]:text-cyan-200"
              >
                {scene.mode === 'tabletop' ? '激光对准就绪' : '雷达扫描中 · 安全'}
              </div>
            )}
            {routeHasWarning && !isPlaying && (
              <div className="rounded-full border border-[#F4C4AC] bg-[#FFF3EC]/95 px-3 py-1 text-xs font-bold text-[#9A3412] shadow-xs">
                ⚠ 橙色虚线经过障碍物，注意绕行
              </div>
            )}
            {totalDurationS > 0 && frames.length > 0 && (
              <div
                ref={timerHudRef}
                className="rounded-lg bg-[#16202A]/82 px-2.5 py-1 font-mono text-xs font-bold text-white backdrop-blur-md"
              >
                {currentTime.toFixed(1)}s / {totalDurationS.toFixed(1)}s
              </div>
            )}
          </div>
        )}

        {/* 右上角视角切换（跟随 / 俯视 / 自由 + 自由视角一键复位） */}
        {showCameraControls && (
          <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5">
            {cameraMode === 'free' && (
              <button
                type="button"
                onClick={() => setMode('follow')}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-[#E2E8F0] bg-white/92 px-2.5 text-xs font-bold text-[#0E3386] shadow-sm backdrop-blur-sm transition hover:bg-[#EAEFFA] cursor-pointer"
                title="一键回到默认跟随视角"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                复位
              </button>
            )}
            <RubberSegment
              aria-label="3D 视角切换"
              value={cameraMode}
              onChange={(v) => setMode(v as CameraMode)}
              items={[
                { value: 'follow', label: '跟随', icon: <Eye className="h-3.5 w-3.5" /> },
                { value: 'top', label: '俯视', icon: <Compass className="h-3.5 w-3.5" /> },
                { value: 'free', label: '自由', icon: <Move3D className="h-3.5 w-3.5" /> },
              ]}
              size="sm"
              radius={999}
              inset={3}
              trackColor="rgba(255, 255, 255, 0.92)"
              thumbColor="#0F172A"
              textColor="#334155"
              activeTextColor="#FFFFFF"
              className="shadow-sm backdrop-blur-sm"
            />
          </div>
        )}

        {/* 实时事件/识别标注气泡 */}
        {activeOverlayLabel && (
          <div className="yq-scale-in pointer-events-none absolute bottom-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#0E3386] px-4 py-1.5 text-sm font-bold text-white shadow-md">
            {activeOverlayLabel}
          </div>
        )}

        {/* 自由视角提示 */}
        {cameraMode === 'free' && !compact && (
          <div className="pointer-events-none absolute right-2.5 bottom-3 rounded-lg border border-[#E2E8F0] bg-white/90 px-2.5 py-1 text-[11px] font-medium text-[#475569] backdrop-blur-xs">
            拖拽旋转 · 滚轮缩放
          </div>
        )}

        {/* 底部细长播放进度条 */}
        {totalDurationS > 0 && frames.length > 0 && !compact && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/10">
            <div
              ref={progressBarRef}
              className="h-full bg-[#0E3386]"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
      </div>
    );
  },
  ),
);
