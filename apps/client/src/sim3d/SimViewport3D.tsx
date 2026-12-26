import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { getRobotSpec } from '@yq-edu/shared';
import { ARM_HOME_ANGLES, ARM_HOME_POS, detectObstacleAhead, resolveSceneLayout } from '@yq-edu/sim-engine';
import { Eye, Compass, Move3D, RotateCcw, Radar, ScanSearch } from 'lucide-react';
import { RubberSegment } from '../components/RubberSegment';
import { localizeAnchorLabel, pickLocaleText, useI18n } from '../i18n';
import {
  createGroundPbrSet,
  createSkyGradientTexture,
  createVergeTexture,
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
import { addLandscape } from './landscape';
import { addInterior } from './interiors';
import { buildTravelTrack, poseDrive } from './robot-motion';
import type { SparkSceneLayer } from './spark-layer';
import { FallbackCanvas2D } from './FallbackCanvas2D';
import {
  COLOR_HEX,
  interpolateFrame,
  sceneNeedsSparkLayer,
  nearestObstacle,
  routeHitsObstacle,
  type CameraMode,
  type SimViewport3DProps,
  type SimViewportHandle,
} from './sim-math';

export type { CameraMode, SimViewport3DProps, SimViewportHandle };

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
    const { locale, t, tx, tScene } = useI18n();
    const viewportWrapperRef = useRef<HTMLDivElement | null>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const labelsContainerRef = useRef<HTMLDivElement | null>(null);
    const labelMetaRef = useRef<
      Array<{ entry: LabelAnchorEntry; raw: string; isCollision?: boolean; textEl?: HTMLSpanElement; domLbl?: { measured: boolean } }>
    >([]);
    const markLabelsDirtyRef = useRef<(() => void) | null>(null);
    const sensorHudRef = useRef<HTMLDivElement | null>(null);
    const timerHudRef = useRef<HTMLDivElement | null>(null);
    const progressBarRef = useRef<HTMLDivElement | null>(null);
    const [internalMode, setInternalMode] = useState<CameraMode>('follow');
    const [webglFailed, setWebglFailed] = useState(false);
    const [webglRestoreEpoch, setWebglRestoreEpoch] = useState(0);
    const [routeHasWarning, setRouteHasWarning] = useState(false);
    const [isNarrow, setIsNarrow] = useState(false);
    const cameraMode = controlledMode ?? internalMode;
    const normalSensors = useState(showSensors ?? !compact);
    const closeSensors = useState(false);
    const [sensorsEnabled, setSensorsEnabled] = cameraMode === 'close' ? closeSensors : normalSensors;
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
      locale,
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
      locale,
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
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.92;
      container.replaceChildren(renderer.domElement);

      const threeScene = new THREE.Scene();
      const skyTex = createSkyGradientTexture(scene.sceneId, scene.mode);
      threeScene.background = skyTex;
      threeScene.fog = new THREE.Fog(
        scene.fogColor,
        scene.mode === 'tabletop' ? 1.6 : 14,
        scene.mode === 'tabletop' ? 4.5 : 34,
      );
      const camera = new THREE.PerspectiveCamera(44, 16 / 10, 0.02, 100);
      threeApiRef.current = { renderer, threeScene, camera };
      const isTable = scene.mode === 'tabletop';
      const indoors = isTable || scene.sceneId === 'SCN-LIVING-01' || scene.sceneId === 'SCN-WAREHOUSE-01';
      const guides = new THREE.Group();
      threeScene.add(guides);
      const labelEntries: LabelAnchorEntry[] = [];
      labelMetaRef.current = [];

      // RoomEnvironment IBL 环境反射光照（让玻璃窗、阳极铝、清漆车壳与水面呈现真实环境高光）
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      const envRT = pmrem.fromScene(roomEnv, 0.04);
      roomEnv.dispose();
      threeScene.environment = envRT.texture;
      threeScene.environmentIntensity = isTable ? 0.48 : 0.28;

      // 在入场门廊上方抬高视线，防止雨棚挡住机器人和出发点。
      const hasEntrance = scene.props.some((p) => p.kind === 'gate' || p.kind === 'arch');
      const { freePos, freeTarget, followOffset, topHeight } = scene.cameraPresets;
      const overview = isTable
        ? new THREE.Vector3(...followOffset).multiplyScalar(1.35)
        : hasEntrance
          ? new THREE.Vector3(0, 14.8, -7.8)
          : new THREE.Vector3(freePos[0], freePos[1] + 2.1, freePos[2] - 2.9);
      const overviewTarget = isTable
        ? new THREE.Vector3(0, 0.06, 0.06)
        : new THREE.Vector3(freeTarget[0], freeTarget[1], hasEntrance ? -0.32 : freeTarget[2] - 0.15);
      const topPos = new THREE.Vector3(0, topHeight * (isTable ? 1.36 : 1.38), isTable ? -0.02 : -0.2);
      const topTarget = new THREE.Vector3(0, 0, isTable ? 0.05 : -0.15);
      const startsTop = liveRef.current.cameraMode === 'top';
      camera.position.copy(startsTop ? topPos : overview);
      camera.lookAt(startsTop ? topTarget : overviewTarget);

      orbitRef.current.radius = isTable ? 0.72 : 11.2;
      orbitRef.current.theta = isTable ? 0.72 : 0.0;
      orbitRef.current.phi = isTable ? 0.84 : 0.86;

      // 三点自然光：冷暖天光半球、暖金主阳光和天蓝色轮廓补光
      const hemi = new THREE.HemisphereLight('#D2E5FF', '#968472', indoors ? 0.55 : 0.68);
      threeScene.add(hemi);
      const dir = new THREE.DirectionalLight(indoors ? '#FFF6E6' : '#FFE7C5', indoors ? 2.65 : 3.55);
      dir.position.set(isTable ? 1.45 : 8.5, isTable ? 1.95 : 13.2, isTable ? -1.0 : -7.5);
      dir.castShadow = true;
      const shadowMapRes = compact ? 1024 : 1536;
      dir.shadow.mapSize.set(shadowMapRes, shadowMapRes);
      dir.shadow.radius = indoors ? 3 : 1.8;
      dir.shadow.bias = -0.00012;
      dir.shadow.normalBias = isTable ? 0.00065 : 0.006;
      const dBound = isTable ? 0.78 : 8.6;
      dir.shadow.camera.near = isTable ? 1.4 : 5;
      dir.shadow.camera.far = isTable ? 4.5 : 35;
      dir.shadow.camera.left = -dBound;
      dir.shadow.camera.right = dBound;
      dir.shadow.camera.top = dBound;
      dir.shadow.camera.bottom = -dBound;
      dir.shadow.camera.updateProjectionMatrix();
      threeScene.add(dir);
      const rim = new THREE.DirectionalLight('#BDD6FF', indoors ? 0.48 : 0.35);
      rim.position.set(isTable ? -1.1 : -7, isTable ? 1.4 : 6.5, isTable ? 1.1 : 8);
      threeScene.add(rim);

      // 室外场景远景延伸地面，与大气雾效无缝过渡
      if (!isTable && scene.sceneId !== 'SCN-LIVING-01' && scene.sceneId !== 'SCN-WAREHOUSE-01') {
        const apron = new THREE.Mesh(
          new THREE.PlaneGeometry(72, 72),
          new THREE.MeshStandardMaterial({ map: createVergeTexture(scene.sceneId), roughness: 0.98 }),
        );
        apron.rotation.x = -Math.PI / 2;
        apron.position.y = -0.012;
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
      if (scene.sceneId === 'SCN-XIAOQU-01') {
        // 延续原车道和路缘线，复用同一张地面纹理。
        const [w, d] = scene.floorSize;
        const roadMap = groundPbr.map.clone();
        roadMap.wrapS = THREE.MirroredRepeatWrapping;
        roadMap.repeat.set(1, 2.82 / d);
        roadMap.offset.y = 1 - roadMap.repeat.y;
        const road = new THREE.Mesh(new THREE.PlaneGeometry(w, 2.82),
          new THREE.MeshStandardMaterial({ map: roadMap, roughness: 0.94 }));
        road.rotation.x = -Math.PI / 2;
        road.position.set(-w, 0, -d / 2 + 1.41);
        road.receiveShadow = true;
        const other = road.clone();
        other.position.x = w;
        threeScene.add(road, other);
      }

      const grid = new THREE.GridHelper(
        Math.max(scene.floorSize[0], scene.floorSize[1]),
        isTable ? 16 : 14,
        scene.gridColor,
        scene.gridColor,
      );
      grid.position.y = isTable ? 0.001 : 0.004;
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = isTable ? 0.1 : 0.09;
      guides.add(grid);

      // 高逼真 PBR 3D 场景道具 + 外围院墙栅栏景深环境细节
      const beforePropsLen = labelEntries.length;
      for (const p of scene.props) {
        addRealisticProp(threeScene, p, isTable, labelEntries);
      }
      for (let i = beforePropsLen; i < labelEntries.length; i++) {
        const entry = labelEntries[i];
        const raw = entry.text;
        entry.text = localizeAnchorLabel(raw, liveRef.current.locale);
        labelMetaRef.current.push({ entry, raw });
      }
      addSceneEnvironmentDetails(threeScene, scene);
      addLandscape(threeScene, scene, compact);
      addInterior(threeScene, scene);

      // Spark.js 3D Gaussian Splatting 体积植被/光效增强层（按需异步动态加载，纯桌面/无植被场景与 compact 缩略视口零下载开销）
      let disposed = false;
      let contextLost = false;
      let sparkLayer: SparkSceneLayer | null = null;
      let shadowSettleFrames = 3;
      let needsImmediateRender = true;
      if (!compact && renderer.capabilities.isWebGL2 && sceneNeedsSparkLayer(scene, splatUrl)) {
        void import('./spark-layer')
          .then(({ createSparkSceneLayer }) => {
            if (disposed || contextLost) return;
            sparkLayer = createSparkSceneLayer(renderer, threeScene, scene, {
              splatUrl, compact, onDirty: () => { needsImmediateRender = true; },
            });
            shadowSettleFrames = 2;
            needsImmediateRender = true;
          })
          .catch((err) => {
            console.warn('[SparkLayer] lazy load failed, continuing with pure Three.js PBR:', err);
          });
      }

      const movingObstacleMeshes = new Map<string, THREE.Group>();
      const body = getRobotSpec(modelId).boundingBox;
      const dynamicObjectMeshes = new Map<string, THREE.Mesh>();
      const anchorRingRefs = new Map<string, { ring: THREE.Mesh; dot: THREE.Mesh; baseColor: string }>();

      const { activeAnchors: anchorMap, colliders } = resolveSceneLayout(scene, taskAnchors);
      for (const a of anchorMap.values()) {
        const [ax, ay, az] = a.position;
        if (a.type === 'obstacle') {
          const beforeObsLen = labelEntries.length;
          const grp = buildRealisticObstacle(a, labelEntries);
          for (let i = beforeObsLen; i < labelEntries.length; i++) {
            const entry = labelEntries[i];
            const raw = entry.text;
            entry.text = localizeAnchorLabel(raw, liveRef.current.locale);
            labelMetaRef.current.push({ entry, raw });
          }
          threeScene.add(grp);
          if (a.moving) movingObstacleMeshes.set(a.id, grp);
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

          const labelMetaList = labelMetaRef.current;
          const lblText = localizeAnchorLabel(a.label, liveRef.current.locale);
          const beforeLen = labelEntries.length;
          registerWorldLabel(cube, lblText, [0, 0.055, 0], labelEntries, {
            bg: '#FFFFFF',
            fg: '#0F172A',
            border: col,
            accentDot: col,
            priority: 2,
            kind: 'point',
          });
          if (labelEntries.length > beforeLen) {
            labelMetaList.push({ entry: labelEntries[labelEntries.length - 1], raw: a.label });
          }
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

          const lblText = localizeAnchorLabel(a.label, liveRef.current.locale);
          const beforeLen = labelEntries.length;
          registerWorldLabel(threeScene, lblText, [ax, 0.055, az], labelEntries, {
            bg: '#FFFFFF',
            fg: '#0F172A',
            border: col,
            accentDot: col,
            priority: 1,
            kind: 'point',
          });
          if (labelEntries.length > beforeLen) {
            labelMetaRef.current.push({ entry: labelEntries[labelEntries.length - 1], raw: a.label });
          }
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
            new THREE.RingGeometry(rInner, rOuter, 56),
            new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, transparent: true, opacity: 0.84, depthWrite: false }),
          );
          ring.rotation.x = -Math.PI / 2;
          const markerY = 0.015;
          ring.position.set(ax, markerY, az);
          guides.add(ring);

          const dot = new THREE.Mesh(
            new THREE.CircleGeometry(rInner * 0.72, 20),
            new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.25, side: THREE.DoubleSide }),
          );
          dot.rotation.x = -Math.PI / 2;
          dot.position.set(ax, markerY - 0.002, az);
          guides.add(dot);
          anchorRingRefs.set(a.id, { ring, dot, baseColor: col });

          addAnchorDetailMesh(threeScene, a, col, isTable, guides);

          if (!isTable || a.id !== 'start') {
            const zBias = !isTable && a.type === 'start' ? 0.48 : 0;
            const lblText = localizeAnchorLabel(a.label, liveRef.current.locale);
            const beforeLen = labelEntries.length;
            registerWorldLabel(threeScene, lblText, [ax, isTable ? 0.068 : 0.72, az + zBias], labelEntries, {
              bg: a.type === 'start' ? '#0E3386' : '#FFFFFF',
              fg: a.type === 'start' ? '#FFFFFF' : '#0F172A',
              border: col,
              accentDot: a.type === 'start' ? '#FDBA74' : col,
              priority: a.type === 'start' ? 3 : 2,
              kind: 'point',
            });
            if (labelEntries.length > beforeLen) {
              labelMetaRef.current.push({ entry: labelEntries[labelEntries.length - 1], raw: a.label });
            }
          }
        }
      }

      // 实时积木规划路线虚线组（安全路段蓝色、穿过静态障碍路段橙色预警）
      const previewGroup = new THREE.Group();
      guides.add(previewGroup);
      let lastPreviewKey: string | null = null;

      // 3D 传感器可视化层（地面激光雷达扇区/扫描线/最近障碍锁定 + 机械臂垂直激光对准）
      const sensorGroup = new THREE.Group();
      sensorGroup.visible = false;
      threeScene.add(sensorGroup);

      const fanAngle = Math.PI * 0.48;
      let groundSensors: {
        groundSensorLocal: THREE.Group;
        lidarFan: THREE.Mesh;
        lidarFanMat: THREE.MeshBasicMaterial;
        lidarRim: THREE.Line;
        lidarRimMat: THREE.LineBasicMaterial;
        sweepMat: THREE.LineBasicMaterial;
        sweepPosArr: Float32Array;
        sweepPosAttr: THREE.BufferAttribute;
        lockLineMat: THREE.LineBasicMaterial;
        lockPosArr: Float32Array;
        lockPosAttr: THREE.BufferAttribute;
        lockLine: THREE.Line;
        lockRingMat: THREE.MeshBasicMaterial;
        lockRing: THREE.Mesh;
      } | null = null;
      let tableSensors: {
        armLaserPosArr: Float32Array;
        armLaserPosAttr: THREE.BufferAttribute;
        armSpotRing: THREE.Mesh;
      } | null = null;

      if (isTable) {
        const armLaserMat = new THREE.LineBasicMaterial({ color: '#06B6D4', transparent: true, opacity: 0.9 });
        const armLaserPosArr = new Float32Array(6);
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
        sensorGroup.add(armLaserLine, armSpotRing);
        tableSensors = { armLaserPosArr, armLaserPosAttr, armSpotRing };
      } else {
        const lidarFanGeo = new THREE.CircleGeometry(1, 28, Math.PI / 2 - fanAngle / 2, fanAngle);
        lidarFanGeo.rotateX(Math.PI / 2);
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

        sensorGroup.add(groundSensorLocal, lockLine, lockRing);
        groundSensors = {
          groundSensorLocal,
          lidarFan,
          lidarFanMat,
          lidarRim,
          lidarRimMat,
          sweepMat,
          sweepPosArr,
          sweepPosAttr,
          lockLineMat,
          lockPosArr,
          lockPosAttr,
          lockLine,
          lockRingMat,
          lockRing,
        };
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
          if (Math.hypot(bx - ax, bz - az) <= 0.03) continue;
          const crosses = routeHitsObstacle(a.position, b.position, body, colliders);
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
      let travelAt = buildTravelTrack([]);
      rig.root.traverse((part) => {
        if (part instanceof THREE.Mesh && part.material instanceof THREE.MeshStandardMaterial) {
          part.receiveShadow = true;
        }
      });
      threeScene.add(rig.root);

      // 实际运行轨迹线（粗实线）
      const trailMat = new THREE.LineBasicMaterial({ color: '#0E3386', linewidth: 2 });
      const trailGeo = new THREE.BufferGeometry();
      const trailLine = new THREE.Line(trailGeo, trailMat);
      guides.add(trailLine);

      // 碰撞红圈标注（E203 / ST-08）
      const collisionMarker = new THREE.Group();
      const colRing = new THREE.Mesh(
        new THREE.RingGeometry(isTable ? 0.03 : 0.35, isTable ? 0.05 : 0.56, 32),
        new THREE.MeshBasicMaterial({ color: '#DC2626', side: THREE.DoubleSide }),
      );
      colRing.rotation.x = -Math.PI / 2;
      colRing.position.y = 0.05;
      collisionMarker.add(colRing);
      const colLblBefore = labelEntries.length;
      registerWorldLabel(
        collisionMarker,
        pickLocaleText(liveRef.current.locale, '碰撞位置', 'Colisão', 'Collision'),
        [0, isTable ? 0.11 : 0.96, 0],
        labelEntries,
        {
          bg: '#FEECEB',
          fg: '#B91C1C',
          border: '#DC2626',
          accentDot: '#DC2626',
          priority: 5,
          kind: 'alert',
        },
      );
      if (labelEntries.length > colLblBefore) {
        labelMetaRef.current.push({ entry: labelEntries[labelEntries.length - 1], raw: '碰撞位置', isCollision: true });
      }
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
        labelHost.replaceChildren();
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
          const domLbl = { entry, el, w: 68, h: 24, measured: false, shown: false, lastTx: NaN, lastTy: NaN };
          domLabels.push(domLbl);
          const meta = labelMetaRef.current.find((m) => m.entry === entry);
          if (meta) {
            meta.textEl = txt;
            meta.domLbl = domLbl;
          }
        }
      }

      let cachedVpW = Math.max(100, container.clientWidth || 640);
      let cachedVpH = Math.max(100, container.clientHeight || 420);
      const baseDpr = renderer.getPixelRatio();
      const syncDpr = () => {
        const near = liveRef.current.cameraMode === 'close' && !compact;
        const desired = near && cachedVpW * cachedVpH < 850_000 ? Math.max(baseDpr, 1.4) : baseDpr;
        if (renderer.getPixelRatio() !== desired) renderer.setPixelRatio(desired);
      };
      let labelsDirty = true;
      markLabelsDirtyRef.current = () => {
        labelsDirty = true;
        needsImmediateRender = true;
      };
      let resizeRaf = 0;
      const handleResize = () => {
        if (disposed || contextLost) return;
        const w = Math.max(100, container.clientWidth);
        const h = Math.max(100, container.clientHeight);
        cachedVpW = w;
        cachedVpH = h;
        syncDpr();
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
      const closeOrbit = {
        theta: isTable ? 2.28 : 0.882,
        phi: isTable ? 1.02 : 1.183,
        radius: isTable ? 0.58 : modelId === 'QUAD-GO2' ? 1.13 : modelId === 'WHEEL-FHL' ? 0.96 : 0.9,
      };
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
          if (!['free', 'close'].includes(liveRef.current.cameraMode)) {
            syncOrbitFromCamera();
            setModeRef.current('free');
          }
        }
        const dx = e.clientX - orbitRef.current.lastX;
        const dy = e.clientY - orbitRef.current.lastY;
        orbitRef.current.lastX = e.clientX;
        orbitRef.current.lastY = e.clientY;
        const close = liveRef.current.cameraMode === 'close';
        const orbit = close ? closeOrbit : orbitRef.current;
        orbit.theta += (close ? 1 : -1) * dx * 0.008;
        orbit.phi = THREE.MathUtils.clamp(orbit.phi - dy * 0.006, 0.22, 1.42);
        needsImmediateRender = true;
        labelsDirty = true;
      };
      const onUp = () => {
        orbitRef.current.dragging = false;
        orbitRef.current.moved = false;
      };
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 1.08 : 0.92;
        if (liveRef.current.cameraMode === 'close') {
          closeOrbit.radius = THREE.MathUtils.clamp(closeOrbit.radius * factor, isTable ? 0.32 : 0.62, isTable ? 1.25 : 2.2);
          needsImmediateRender = true;
          return;
        }
        if (liveRef.current.cameraMode !== 'free') {
          syncOrbitFromCamera();
          setModeRef.current('free');
        }
        orbitRef.current.radius = isTable
          ? Math.max(0.32, Math.min(1.5, orbitRef.current.radius * factor))
          : Math.max(3.5, Math.min(20, orbitRef.current.radius * factor));
        needsImmediateRender = true;
        labelsDirty = true;
      };
      const onContextLost = (ev: Event) => {
        ev.preventDefault();
        contextLost = true;
        // 深度排序可能仍在等待读回 GPU 数据。立即停止 Spark，恢复时由新视窗重新创建。
        sparkLayer?.dispose();
        sparkLayer = null;
        threeApiRef.current = null;
        if (animId) {
          cancelAnimationFrame(animId);
          animId = 0;
        }
        setWebglFailed(true);
      };
      const onContextRestored = () => {
        if (disposed) return;
        contextLost = false;
        setWebglFailed(false);
        setWebglRestoreEpoch((v) => v + 1);
      };
      dom.addEventListener('pointerdown', onDown);
      dom.addEventListener('pointermove', onMove);
      dom.addEventListener('pointerup', onUp);
      dom.addEventListener('pointercancel', onUp);
      dom.addEventListener('lostpointercapture', onUp);
      dom.addEventListener('wheel', onWheel, { passive: false });
      dom.addEventListener('webglcontextlost', onContextLost);
      dom.addEventListener('webglcontextrestored', onContextRestored);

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

      let renderingSkipped = false;

      const renderLoop = (nowMs: number) => {
        if (disposed || document.hidden || contextLost || renderingSkipped) {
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
        if (prevCamMode !== cur.cameraMode) syncDpr();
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
        const close = cur.cameraMode === 'close';
        guides.visible = !close;
        if (rig.heading) rig.heading.visible = !close;
        if (cur.frames !== lastFramesRef && !isTable) travelAt = buildTravelTrack(cur.frames);
        const activelyMoving = cur.frames.length > 0 && curTime > 0.02;

        if (isTable && rig.armBase && rig.armShoulder && rig.armElbow && rig.armWrist) {
          const ang = frame?.armAngles ?? ARM_HOME_ANGLES;
          rig.armBase.rotation.y = ang[0];
          rig.armShoulder.rotation.x = ang[1];
          rig.armElbow.rotation.x = ang[2];
          rig.armWrist.rotation.x = ang[3];
          if (rig.jaws) {
            const opening = frame?.heldObjectId ? 0.022 : 0.031;
            rig.jaws[0].position.x = -opening;
            rig.jaws[1].position.x = opening;
          }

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
          poseDrive(rig, travelAt(curTime), Boolean(frame?.waitingObstacle));

          rig.root.position.set(rx, ry, rz);
          rig.root.rotation.y = yaw;

          if (rig.cargo) rig.cargo.visible = Boolean(frame?.carrying);
          if (rig.photoFlash) {
            rig.photoFlash.visible = Boolean(cur.photoFlashActive);
            if (cur.photoFlashActive) {
              const fs = 0.8 + Math.sin(nowMs * 0.03) * 0.35;
              rig.photoFlash.scale.set(fs, fs, fs);
            }
          }

          if (rig.wings && rig.wings.length === 2) {
            const flap =
              frame?.actionAnim === 'duck_flap' || frame?.actionAnim === 'duck_greet'
                ? 0.08 + Math.abs(Math.sin(curTime * 13)) * 0.95
                : 0.08;
            rig.wings[0].rotation.z = -flap;
            rig.wings[1].rotation.z = flap;
          }
          if (rig.head && cur.modelId === 'BIPED-MICRODUCK') {
            rig.head.rotation.x = frame?.actionAnim === 'duck_nod' ? Math.sin(curTime * 12) * 0.36 : 0;
          }
          if (rig.beacon) {
            const mat = rig.beacon.material as THREE.MeshStandardMaterial;
            mat.emissiveIntensity =
              frame?.actionAnim === 'fhl_flash' ? (Math.sin(curTime * 25) > 0 ? 1.8 : 0.1) : 0.25;
          }
          if (rig.guardArc) {
            rig.guardArc.visible = Boolean(cur.guardActive && (!close || cur.sensorsEnabled));
            if (cur.guardActive) {
              const sd = Math.max(0.2, Math.min(1.5, cur.safetyDistance));
              rig.guardArc.scale.set(1, sd / 0.5, 1);
              rig.guardArc.position.z = body[0] / 2 + sd / 2;
              const waiting = Boolean(frame?.waitingObstacle);
              if (waiting !== lastGuardWait) {
                lastGuardWait = waiting;
                (rig.guardArc.material as THREE.MeshBasicMaterial).color.set(waiting ? '#EA5B18' : '#2E7D52');
              }
            }
          }
        }

        // 拖动回放进度或清空轨迹后，模型与雷达均读取同一帧的绝对坐标。
        for (const [id, group] of movingObstacleMeshes) {
          const pos = frame?.obstacleOffsets?.[id] ?? anchorMap.get(id)!.position;
          group.position.set(pos[0], group.position.y, pos[2]);
        }

        // 更新传感器和距离气泡，无需触发 React 重渲染。
        const hudEl = sensorHudRef.current;
        if (cur.sensorsEnabled && !compact) {
          sensorGroup.visible = true;
          if (isTable && tableSensors) {
            const { armLaserPosArr, armLaserPosAttr, armSpotRing } = tableSensors;
            const end = frame?.armEnd ?? ARM_HOME_POS;
            armLaserPosArr[0] = end[0];
            armLaserPosArr[1] = end[1];
            armLaserPosArr[2] = end[2];
            armLaserPosArr[3] = end[0];
            armLaserPosArr[4] = 0.01;
            armLaserPosArr[5] = end[2];
            armLaserPosAttr.needsUpdate = true;
            armSpotRing.position.set(end[0], 0.01, end[2]);
            const pulse = 1 + Math.sin(nowMs * 0.008) * 0.18;
            armSpotRing.scale.set(pulse, pulse, 1);
            const hCm = Math.max(0, end[1] * 100);
            const nextTxt = pickLocaleText(
              cur.locale,
              `激光对准高度 ${hCm.toFixed(1)} cm`,
              `Laser altura ${hCm.toFixed(1)} cm`,
              `Laser height ${hCm.toFixed(1)} cm`,
            );
            if (hudEl && nextTxt !== lastHudText) {
              lastHudText = nextTxt;
              hudEl.textContent = nextTxt;
              hudEl.dataset.tone = 'info';
            }
          } else if (groundSensors) {
            const {
              groundSensorLocal,
              lidarFan,
              lidarFanMat,
              lidarRim,
              lidarRimMat,
              sweepMat,
              sweepPosArr,
              sweepPosAttr,
              lockLineMat,
              lockPosArr,
              lockPosAttr,
              lockLine,
              lockRingMat,
              lockRing,
            } = groundSensors;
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

            const { distance: minDist, hitX, hitZ } = nearestObstacle(rx, rz, colliders, frame?.obstacleOffsets);
            const lastFrameT = cur.frames.length > 0 ? cur.frames[cur.frames.length - 1].t : 0;
            const isCollided = Boolean(cur.collisionPos && curTime >= Math.max(0, lastFrameT - 0.15));
            const isWarn = Boolean(frame?.waitingObstacle || minDist <= sd ||
              detectObstacleAhead(rx, rz, yaw, body[0], body[1], sd, colliders, curTime));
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
              ? pickLocaleText(
                  cur.locale,
                  `碰撞触发 · 最近障碍 ${minDist.toFixed(2)} m`,
                  `Colisão · obstáculo ${minDist.toFixed(2)} m`,
                  `Collision · obstacle ${minDist.toFixed(2)} m`,
                )
              : isWarn
                ? pickLocaleText(
                    cur.locale,
                    `避障预警 · 最近障碍 ${minDist.toFixed(2)} m (安全 ${sd.toFixed(1)} m)`,
                    `Aviso · obstáculo ${minDist.toFixed(2)} m (seg. ${sd.toFixed(1)} m)`,
                    `Alert · obstacle ${minDist.toFixed(2)} m (safe ${sd.toFixed(1)} m)`,
                  )
                : Number.isFinite(minDist) && minDist < 9
                  ? pickLocaleText(
                      cur.locale,
                      `雷达测距 ${minDist.toFixed(2)} m · 安全`,
                      `LiDAR ${minDist.toFixed(2)} m · Seguro`,
                      `LiDAR ${minDist.toFixed(2)} m · Safe`,
                    )
                  : pickLocaleText(
                      cur.locale,
                      '雷达扫描中 · 安全',
                      'LiDAR ativo · Seguro',
                      'LiDAR scanning · Safe',
                    );
            if (hudEl && nextTxt !== lastHudText) {
              lastHudText = nextTxt;
              hudEl.textContent = nextTxt;
              hudEl.dataset.tone = isCollided ? 'red' : isWarn ? 'warn' : 'ok';
            }
          }
        } else {
          sensorGroup.visible = false;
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

        // 近看视角的旋转中心跟随机体移动，独立保留自由视角的参数。
        const focusX = isTable ? 0 : frame ? frame.x : startPos[0];
        const focusZ = isTable ? 0.08 : frame ? frame.z : startPos[2];
        const prevCamX = camera.position.x;
        const prevCamY = camera.position.y;
        const prevCamZ = camera.position.z;

        if (prevCamMode === 'close' && !close) camera.position.copy(cur.cameraMode === 'top' ? topPos : overview);
        if (close) {
          const { theta, phi, radius } = closeOrbit;
          const height = isTable ? 0.16 : cur.modelId === 'BIPED-MICRODUCK' ? 0.22 : cur.modelId === 'WHEEL-FHL' ? 0.21 : 0.2;
          const z = isTable ? 0.04 : focusZ;
          const distance = radius * Math.max(1, 1.22 / camera.aspect);
          camera.position.set(
            focusX + distance * Math.sin(phi) * Math.sin(theta),
            height + distance * Math.cos(phi),
            z + distance * Math.sin(phi) * Math.cos(theta),
          );
          camera.lookAt(focusX, height, z);
        } else if (cur.cameraMode === 'top') {
          camera.position.lerp(topPos, 0.14);
          camera.lookAt(topTarget);
        } else if (cur.cameraMode === 'follow') {
          if (isTable || !activelyMoving) {
            camera.position.lerp(overview, isTable ? 0.12 : 0.08);
            camera.lookAt(overviewTarget);
          } else {
            const nearGate = hasEntrance ? THREE.MathUtils.smoothstep(-focusZ, 0, 2.4) : 0;
            tmpCamTarget.set(focusX * 0.42, 7.2 + nearGate * 5, focusZ * 0.42 - 8.8 + nearGate * 3);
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
        if (shadowSettleFrames > 0 || cur.isPlaying || curTime !== lastShadowTime || prevCamMode !== cur.cameraMode) {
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
              if ((close && item.entry.kind !== 'alert') || !isTreeVisible(item.entry.object)) {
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
              const rightHudW = cur.cameraMode === 'free' ? 372 : 292;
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
                    const rightHudW = cur.cameraMode === 'free' ? 372 : 292;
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

      const syncLoopLifecycle = () => {
        if (disposed) return;
        if (document.hidden || renderingSkipped || contextLost) {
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

      const onVisibilityChange = () => syncLoopLifecycle();
      document.addEventListener('visibilitychange', onVisibilityChange);

      // Efficient background processing: pause WebGL rAF when offscreen via contentvisibilityautostatechange
      // with IntersectionObserver fallback for older browsers.
      const wrapperEl = viewportWrapperRef.current;
      const onContentVisibilityChange = (ev: Event) => {
        renderingSkipped = Boolean((ev as Event & { skipped?: boolean }).skipped);
        syncLoopLifecycle();
      };
      let offscreenObserver: IntersectionObserver | null = null;
      const supportsContentVisibility =
        typeof document !== 'undefined' && 'contentVisibility' in document.documentElement.style;
      if (wrapperEl) {
        if (supportsContentVisibility) {
          wrapperEl.addEventListener('contentvisibilityautostatechange', onContentVisibilityChange);
        } else if (typeof IntersectionObserver !== 'undefined') {
          offscreenObserver = new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              if (!entry) return;
              renderingSkipped = !entry.isIntersecting;
              syncLoopLifecycle();
            },
            { rootMargin: '200px' },
          );
          offscreenObserver.observe(wrapperEl);
        }
      }

      if (!document.hidden && !renderingSkipped) {
        animId = requestAnimationFrame(renderLoop);
      }

      return () => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        wrapperEl?.removeEventListener('contentvisibilityautostatechange', onContentVisibilityChange);
        offscreenObserver?.disconnect();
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
        dom.removeEventListener('webglcontextrestored', onContextRestored);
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
          if (obj instanceof THREE.InstancedMesh) obj.dispose();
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
          labelHost.replaceChildren();
        }
        markLabelsDirtyRef.current = null;
        labelMetaRef.current = [];
        threeApiRef.current = null;
      };
    }, [scene.sceneId, modelId, JSON.stringify(taskAnchors), splatUrl, compact, webglRestoreEpoch]);

    // Update projected 3D label DOM text in-place when language switches (zero WebGL teardown)
    useEffect(() => {
      for (const item of labelMetaRef.current) {
        const nextText = item.isCollision
          ? pickLocaleText(locale, '碰撞位置', 'Colisão', 'Collision')
          : localizeAnchorLabel(item.raw, locale);
        item.entry.text = nextText;
        if (item.textEl) item.textEl.textContent = nextText;
        if (item.domLbl) item.domLbl.measured = false;
      }
      markLabelsDirtyRef.current?.();
    }, [locale]);

    const progressPct = totalDurationS > 0 ? Math.min(100, (currentTime / totalDurationS) * 100) : 0;
    const localizedSceneName = tScene(scene.sceneId, scene.name);

    return (
      <div
        ref={viewportWrapperRef}
        className="yq-sim3d-viewport relative h-full w-full overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#E2E8F0] shadow-[0_1px_2px_rgba(20,20,20,0.04)] select-none"
      >
        {webglFailed && (
          <FallbackCanvas2D
            scene={scene}
            taskAnchors={taskAnchors}
            frames={frames}
            currentTime={currentTime}
            collisionPos={collisionPos}
          />
        )}
        <div
          ref={containerRef}
          className={
            webglFailed
              ? 'invisible absolute inset-0 pointer-events-none'
              : 'h-full w-full cursor-grab active:cursor-grabbing'
          }
        />

        {/* 屏幕投影 Retina 高清 3D 对象铭牌层（与 WebGL 解耦，文字始终清晰不糊） */}
        {!webglFailed && (
          <div
            ref={labelsContainerRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
          />
        )}

        {/* 左上角场景标签与传感器开关 */}
        {!compact && webglFailed && (
          <span className="absolute top-2.5 left-2.5 rounded-lg bg-[#16202A]/82 px-2.5 py-1 text-xs font-semibold text-white">
            {localizedSceneName} · {tx('2D 俯视图', 'Vista 2D', '2D top view')}
          </span>
        )}
        {!compact && !webglFailed && (
          <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5">
            {showFpsBadge && (!isNarrow || !showCameraControls) && (
              <span className="pointer-events-none rounded-lg bg-[#16202A]/82 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-md">
                {isNarrow ? localizedSceneName : `${localizedSceneName} · ${tx('3D 仿真', 'Simulação 3D', '3D Sim')}`}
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
              title={sensorsEnabled ? tx('隐藏 3D 传感器扫描', 'Ocultar sensores 3D', 'Hide 3D sensors') : tx('显示 3D 传感器扫描', 'Mostrar sensores 3D', 'Show 3D sensors')}
            >
              <Radar className="h-3.5 w-3.5" />
              {t('sim.sensors')}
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
                {scene.mode === 'tabletop'
                  ? tx('激光对准就绪', 'Laser pronto', 'Laser ready')
                  : tx('雷达扫描中 · 安全', 'LiDAR ativo · Seguro', 'LiDAR scanning · Safe')}
              </div>
            )}
            {routeHasWarning && !webglFailed && !isPlaying && (
              <div className="rounded-full border border-[#F4C4AC] bg-[#FFF3EC]/95 px-3 py-1 text-xs font-bold text-[#9A3412] shadow-xs">
                ⚠ {t('sim.routeWarn')}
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

        {/* 右上角视角切换（跟随 / 俯视 / 近看 / 自由） */}
        {showCameraControls && !webglFailed && (
          <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5">
            {cameraMode === 'free' && !isNarrow && (
              <button
                type="button"
                onClick={() => setMode('follow')}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-[#E2E8F0] bg-white/92 px-2.5 text-xs font-bold text-[#0E3386] shadow-sm backdrop-blur-sm transition hover:bg-[#EAEFFA] cursor-pointer"
                title={t('sim.resetCam')}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {tx('复位', 'Repor', 'Reset')}
              </button>
            )}
            <RubberSegment
              aria-label={tx('3D 视角切换', 'Câmara 3D', '3D camera view')}
              value={cameraMode}
              onChange={(v) => setMode(v as CameraMode)}
              items={[
                { value: 'follow', label: t('sim.camFollow'), icon: <Eye className="h-3.5 w-3.5" /> },
                { value: 'top', label: t('sim.camTop'), icon: <Compass className="h-3.5 w-3.5" /> },
                { value: 'close', label: tx('近看', 'Detalhe', 'Close-up'), icon: <ScanSearch className="h-3.5 w-3.5" /> },
                { value: 'free', label: t('sim.camFree'), icon: <Move3D className="h-3.5 w-3.5" /> },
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
        {(cameraMode === 'free' || cameraMode === 'close') && !isNarrow && !compact && !webglFailed && (
          <div className="pointer-events-none absolute right-2.5 bottom-3 rounded-lg border border-[#E2E8F0] bg-white/90 px-2.5 py-1 text-[11px] font-medium text-[#475569] backdrop-blur-xs">
            {tx('拖拽旋转 · 滚轮缩放', 'Arrastar: rodar · Roda: zoom', 'Drag to orbit · Scroll to zoom')}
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
