import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import type { RobotModelId, SceneAnchor, TrajectoryFrame } from '@yq-edu/shared';
import type { SceneDefinition } from '@yq-edu/sim-engine';
import { Eye, Compass, Move3D, RotateCcw } from 'lucide-react';
import { RubberSegment } from '../components/RubberSegment';
import {
  createGroundTexture,
  createSkyGradientTexture,
  registerWorldLabel,
  type LabelAnchorEntry,
} from './scene-textures';
import { addAnchorDetailMesh, addRealisticProp, buildRealisticObstacle } from './scene-props';

export type CameraMode = 'follow' | 'top' | 'free';

export interface SimViewportHandle {
  capturePhotoAtPose: (pos: [number, number, number], lookAt: [number, number, number]) => string | null;
}

export interface SimViewport3DProps {
  scene: SceneDefinition;
  taskAnchors: SceneAnchor[];
  modelId: RobotModelId;
  frames: TrajectoryFrame[];
  currentTime: number;
  totalDurationS?: number;
  isPlaying?: boolean;
  collisionPos?: [number, number, number] | null;
  safetyDistance?: number;
  guardActive?: boolean;
  cameraMode?: CameraMode;
  onCameraModeChange?: (mode: CameraMode) => void;
  showCameraControls?: boolean;
  showFpsBadge?: boolean;
  /** 根据当前积木实时计算的规划路线点位 ID 序列（绘制虚线预览 + 障碍交叉橙色预警） */
  plannedRouteAnchors?: string[];
  /** 回放中已到达的点位 ID 列表（圆环变绿反馈） */
  reachedAnchorIds?: string[];
  /** 拍照瞬间闪烁光环反馈 */
  photoFlashActive?: boolean;
  activeOverlayLabel?: string | null;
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

interface RobotRig {
  root: THREE.Group;
  bodyGroup?: THREE.Group;
  legs?: THREE.Mesh[];
  wheels?: THREE.Mesh[];
  wings?: THREE.Mesh[];
  head?: THREE.Group;
  cargo?: THREE.Mesh;
  beacon?: THREE.Mesh;
  guardArc?: THREE.Mesh;
  photoFlash?: THREE.Mesh;
  armBase?: THREE.Group;
  armShoulder?: THREE.Group;
  armElbow?: THREE.Group;
  armWrist?: THREE.Group;
}

function buildRobotRig(modelId: RobotModelId): RobotRig {
  const root = new THREE.Group();

  // 底部柔和接触阴影圆盘，强化机器人接地真实感
  if (modelId !== 'ARM-SO101') {
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(modelId === 'QUAD-GO2' ? 0.36 : 0.25, 24),
      new THREE.MeshBasicMaterial({ color: '#0F172A', transparent: true, opacity: 0.16, depthWrite: false }),
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.009;
    root.add(shadowDisc);
  }

  if (modelId === 'ARM-SO101') {
    const matDark = new THREE.MeshStandardMaterial({ color: '#16202A', roughness: 0.45, metalness: 0.35 });
    const matBlue = new THREE.MeshStandardMaterial({ color: '#0E3386', roughness: 0.35, metalness: 0.25 });
    const matSilver = new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.3, metalness: 0.55 });
    const matOrange = new THREE.MeshStandardMaterial({ color: '#EA5B18', roughness: 0.4 });

    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.08, 0.04, 24), matDark);
    pedestal.position.y = 0.02;
    pedestal.castShadow = true;
    root.add(pedestal);

    // 0.35m 工作半径光环（表 C-3）
    const ringGeo = new THREE.RingGeometry(0.344, 0.354, 64);
    const ringMat = new THREE.MeshBasicMaterial({ color: '#0E3386', side: THREE.DoubleSide, transparent: true, opacity: 0.42 });
    const workRing = new THREE.Mesh(ringGeo, ringMat);
    workRing.rotation.x = -Math.PI / 2;
    workRing.position.y = 0.002;
    root.add(workRing);

    const armBase = new THREE.Group();
    armBase.position.y = 0.04;
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.052, 0.04, 20), matBlue);
    turret.position.y = 0.02;
    turret.castShadow = true;
    armBase.add(turret);
    root.add(armBase);

    const armShoulder = new THREE.Group();
    armShoulder.position.y = 0.04;
    const joint1 = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.055, 16), matOrange);
    joint1.rotation.z = Math.PI / 2;
    armShoulder.add(joint1);
    const link1 = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.20, 0.032), matSilver);
    link1.position.y = 0.10;
    link1.castShadow = true;
    armShoulder.add(link1);
    armBase.add(armShoulder);

    const armElbow = new THREE.Group();
    armElbow.position.y = 0.20;
    const joint2 = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.05, 16), matOrange);
    joint2.rotation.z = Math.PI / 2;
    armElbow.add(joint2);
    const link2 = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.19, 0.026), matBlue);
    link2.position.y = 0.095;
    link2.castShadow = true;
    armElbow.add(link2);
    armShoulder.add(armElbow);

    const armWrist = new THREE.Group();
    armWrist.position.y = 0.19;
    const joint3 = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 12), matDark);
    armWrist.add(joint3);
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.025, 0.028), matDark);
    palm.position.y = 0.025;
    armWrist.add(palm);
    const fingerL = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.034, 0.016), matOrange);
    fingerL.position.set(-0.02, 0.048, 0);
    const fingerR = fingerL.clone();
    fingerR.position.x = 0.02;
    armWrist.add(fingerL, fingerR);
    armElbow.add(armWrist);

    return { root, armBase, armShoulder, armElbow, armWrist };
  }

  // 底部朝向指示箭头（帮助低龄学生直观辨认机器人车头方向）
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(0, 0.56);
  arrowShape.lineTo(-0.14, 0.36);
  arrowShape.lineTo(0.14, 0.36);
  arrowShape.closePath();
  const arrowMesh = new THREE.Mesh(
    new THREE.ShapeGeometry(arrowShape),
    new THREE.MeshBasicMaterial({ color: '#EA5B18', side: THREE.DoubleSide, transparent: true, opacity: 0.78 }),
  );
  arrowMesh.rotation.x = Math.PI / 2;
  arrowMesh.position.y = 0.022;
  root.add(arrowMesh);

  // 安全距离前方探测区
  const guardGeo = new THREE.PlaneGeometry(0.56, 0.5);
  const guardMat = new THREE.MeshBasicMaterial({
    color: '#2E7D52',
    transparent: true,
    opacity: 0.2,
    side: THREE.DoubleSide,
  });
  const guardArc = new THREE.Mesh(guardGeo, guardMat);
  guardArc.rotation.x = -Math.PI / 2;
  guardArc.position.set(0, 0.018, 0.6);
  guardArc.visible = false;
  root.add(guardArc);

  // 拍照瞬间闪光球
  const photoFlash = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 14, 14),
    new THREE.MeshBasicMaterial({ color: '#E0F2FE', transparent: true, opacity: 0.72 }),
  );
  photoFlash.position.set(0, 0.36, 0.52);
  photoFlash.visible = false;
  root.add(photoFlash);

  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  if (modelId === 'BIPED-MICRODUCK') {
    const yellow = new THREE.MeshStandardMaterial({ color: '#FACC15', roughness: 0.35 });
    const blue = new THREE.MeshStandardMaterial({ color: '#0E3386', roughness: 0.35 });
    const orange = new THREE.MeshStandardMaterial({ color: '#EA5B18', roughness: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.3 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.20, 0.26), yellow);
    body.position.y = 0.22;
    body.castShadow = true;
    bodyGroup.add(body);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.03), blue);
    chest.position.set(0, 0.22, 0.13);
    bodyGroup.add(chest);

    const head = new THREE.Group();
    head.position.set(0, 0.36, 0.04);
    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.14, 0.20), yellow);
    skull.castShadow = true;
    const beak = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.04, 0.10), orange);
    beak.position.set(0, -0.02, 0.13);
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 10), dark);
    eyeL.position.set(-0.055, 0.02, 0.095);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.055;
    head.add(skull, beak, eyeL, eyeR);
    bodyGroup.add(head);

    const wingGeo = new THREE.BoxGeometry(0.04, 0.14, 0.16);
    const wingL = new THREE.Mesh(wingGeo, blue);
    wingL.position.set(-0.14, 0.23, 0);
    const wingR = new THREE.Mesh(wingGeo, blue);
    wingR.position.set(0.14, 0.23, 0);
    bodyGroup.add(wingL, wingR);

    const legGeo = new THREE.BoxGeometry(0.07, 0.12, 0.11);
    const legL = new THREE.Mesh(legGeo, orange);
    legL.position.set(-0.07, 0.06, 0);
    const legR = new THREE.Mesh(legGeo, orange);
    legR.position.set(0.07, 0.06, 0);
    root.add(legL, legR);

    return { root, bodyGroup, head, wings: [wingL, wingR], legs: [legL, legR], guardArc, photoFlash };
  }

  if (modelId === 'WHEEL-FHL') {
    const orange = new THREE.MeshStandardMaterial({ color: '#EA5B18', roughness: 0.35, metalness: 0.2 });
    const slate = new THREE.MeshStandardMaterial({ color: '#16202A', roughness: 0.4, metalness: 0.3 });
    const blue = new THREE.MeshStandardMaterial({ color: '#0E3386', roughness: 0.35 });
    const tire = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.8 });

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.36), slate);
    chassis.position.y = 0.22;
    chassis.castShadow = true;
    bodyGroup.add(chassis);

    const shell = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.07, 0.30), orange);
    shell.position.y = 0.33;
    bodyGroup.add(shell);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.03), blue);
    visor.position.set(0, 0.24, 0.18);
    bodyGroup.add(visor);

    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.04, 0.05, 16),
      new THREE.MeshStandardMaterial({ color: '#F59E0B', emissive: '#F59E0B', emissiveIntensity: 0.25 }),
    );
    beacon.position.set(0, 0.39, 0.06);
    bodyGroup.add(beacon);

    const wheelGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.07, 20);
    wheelGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.076, 16);
    hubGeo.rotateZ(Math.PI / 2);
    const hubMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', metalness: 0.65, roughness: 0.3 });
    const wL = new THREE.Mesh(wheelGeo, tire);
    wL.position.set(-0.20, 0.16, 0);
    wL.castShadow = true;
    wL.add(new THREE.Mesh(hubGeo, hubMat));
    const wR = new THREE.Mesh(wheelGeo, tire);
    wR.position.set(0.20, 0.16, 0);
    wR.castShadow = true;
    wR.add(new THREE.Mesh(hubGeo, hubMat));
    root.add(wL, wR);

    const cargo = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.18, 0.24),
      new THREE.MeshStandardMaterial({ color: '#C28A4B', roughness: 0.7 }),
    );
    cargo.position.set(0, 0.46, -0.02);
    cargo.visible = false;
    bodyGroup.add(cargo);

    return { root, bodyGroup, wheels: [wL, wR], beacon, cargo, guardArc, photoFlash };
  }

  // QUAD-GO2 四足机器人（0.70 × 0.31 × 0.40 m，表 C-3）
  const white = new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.3, metalness: 0.16 });
  const navy = new THREE.MeshStandardMaterial({ color: '#0E3386', roughness: 0.35, metalness: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: '#16202A', roughness: 0.45, metalness: 0.3 });
  const orange = new THREE.MeshStandardMaterial({ color: '#EA5B18', roughness: 0.35 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.56), white);
  torso.position.y = 0.29;
  torso.castShadow = true;
  bodyGroup.add(torso);

  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.38), navy);
  saddle.position.set(0, 0.37, -0.02);
  bodyGroup.add(saddle);

  const lidar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.045, 16), dark);
  lidar.position.set(0, 0.39, 0.23);
  bodyGroup.add(lidar);

  const head = new THREE.Group();
  const face = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.15), dark);
  face.position.set(0, 0.30, 0.31);
  face.castShadow = true;
  const eyeBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.032, 0.02),
    new THREE.MeshStandardMaterial({ color: '#38BDF8', emissive: '#0EA5E9', emissiveIntensity: 0.9 }),
  );
  eyeBar.position.set(0, 0.31, 0.385);
  const headlightMat = new THREE.MeshStandardMaterial({ color: '#FFF7ED', emissive: '#FDE68A', emissiveIntensity: 0.85 });
  const hlL = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), headlightMat);
  hlL.position.set(-0.08, 0.27, 0.388);
  const hlR = hlL.clone();
  hlR.position.x = 0.08;
  const lidarRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.044, 0.008, 6, 16),
    new THREE.MeshBasicMaterial({ color: '#38BDF8' }),
  );
  lidarRing.rotation.x = Math.PI / 2;
  lidarRing.position.set(0, 0.41, 0.23);
  head.add(face, eyeBar, hlL, hlR, lidarRing);
  bodyGroup.add(head);

  const legGeo = new THREE.BoxGeometry(0.055, 0.27, 0.065);
  legGeo.translate(0, -0.125, 0);
  const legCoords: Array<[number, number, number]> = [
    [-0.14, 0.26, 0.20],
    [0.14, 0.26, 0.20],
    [-0.14, 0.26, -0.20],
    [0.14, 0.26, -0.20],
  ];
  const pawMat = new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.9 });
  const legs = legCoords.map(([lx, ly, lz]) => {
    const leg = new THREE.Mesh(legGeo, dark);
    leg.position.set(lx, ly, lz);
    leg.castShadow = true;
    const knee = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.042, 0.078), orange);
    knee.position.set(0, -0.12, 0);
    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8), pawMat);
    paw.scale.set(0.9, 0.72, 1.15);
    paw.position.set(0, -0.25, 0.01);
    leg.add(knee, paw);
    root.add(leg);
    return leg;
  });

  const cargo = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.18, 0.30),
    new THREE.MeshStandardMaterial({ color: '#C28A4B', roughness: 0.72 }),
  );
  cargo.position.set(0, 0.47, -0.04);
  cargo.castShadow = true;
  const tape = new THREE.Mesh(
    new THREE.BoxGeometry(0.29, 0.03, 0.06),
    new THREE.MeshStandardMaterial({ color: '#EA5B18' }),
  );
  tape.position.y = 0.08;
  cargo.add(tape);
  cargo.visible = false;
  bodyGroup.add(cargo);

  return { root, bodyGroup, head, legs, cargo, guardArc, photoFlash };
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

export const SimViewport3D = React.forwardRef<SimViewportHandle, SimViewport3DProps>(
  function SimViewport3D(
    {
      scene,
      taskAnchors,
      modelId,
      frames,
      currentTime,
      totalDurationS = 0,
      isPlaying = false,
      collisionPos = null,
      safetyDistance = 0.5,
      guardActive = false,
      cameraMode: controlledMode,
      onCameraModeChange,
      showCameraControls = true,
      showFpsBadge = true,
      plannedRouteAnchors,
      reachedAnchorIds,
      photoFlashActive = false,
      activeOverlayLabel = null,
      compact = false,
      onTelemetry,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const labelsContainerRef = useRef<HTMLDivElement | null>(null);
    const [internalMode, setInternalMode] = useState<CameraMode>('follow');
    const [webglFailed, setWebglFailed] = useState(false);
    const [routeHasWarning, setRouteHasWarning] = useState(false);
    const [isNarrow, setIsNarrow] = useState(false);

    const cameraMode = controlledMode ?? internalMode;
    const setMode = (m: CameraMode) => {
      setInternalMode(m);
      onCameraModeChange?.(m);
    };

    const liveRef = useRef({
      frames,
      currentTime,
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
    });
    liveRef.current = {
      frames,
      currentTime,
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
        renderer = new THREE.WebGLRenderer({
          antialias: true,
          powerPreference: 'default',
          preserveDrawingBuffer: true,
        });
      } catch {
        setWebglFailed(true);
        return;
      }
      setWebglFailed(false);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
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

      // 首帧直接定位于对应初始视角，预留充足四边边距防止门岗/巡检点铭牌裁切
      if (liveRef.current.cameraMode === 'top') {
        camera.position.set(0, scene.cameraPresets.topHeight * (isTable ? 1.28 : 1.38), isTable ? -0.02 : -0.2);
        camera.lookAt(0, 0, isTable ? 0.05 : -0.15);
      } else if (isTable) {
        const off = scene.cameraPresets.followOffset;
        camera.position.set(off[0] * 1.24, off[1] * 1.24, off[2] * 1.24);
        camera.lookAt(0, 0.06, 0.08);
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

      // 三点自然光：半球天光 + 2048 暖色主阳光 + 冷蓝柔和补光
      const hemi = new THREE.HemisphereLight('#FFFFFF', '#CBD5E1', 0.88);
      threeScene.add(hemi);
      const dir = new THREE.DirectionalLight('#FFF9ED', 1.32);
      dir.position.set(isTable ? 1.2 : 8.5, isTable ? 2.4 : 14.5, isTable ? -1.0 : -7.5);
      dir.castShadow = true;
      dir.shadow.mapSize.set(2048, 2048);
      dir.shadow.bias = -0.0004;
      dir.shadow.normalBias = 0.025;
      const dBound = isTable ? 0.9 : 9.2;
      dir.shadow.camera.left = -dBound;
      dir.shadow.camera.right = dBound;
      dir.shadow.camera.top = dBound;
      dir.shadow.camera.bottom = -dBound;
      threeScene.add(dir);
      const rim = new THREE.DirectionalLight('#DCEBFF', 0.42);
      rim.position.set(isTable ? -1.1 : -7, isTable ? 1.4 : 6.5, isTable ? 1.1 : 8);
      threeScene.add(rim);

      // 室外场景远景延伸地面，与大气雾效无缝过渡
      if (!isTable && scene.sceneId !== 'SCN-LIVING-01' && scene.sceneId !== 'SCN-WAREHOUSE-01') {
        const outerCol = scene.sceneId === 'SCN-PARK-01' ? '#88B379' : '#D5D4CC';
        const apron = new THREE.Mesh(
          new THREE.PlaneGeometry(72, 72),
          new THREE.MeshStandardMaterial({ color: outerCol, roughness: 0.98 }),
        );
        apron.rotation.x = -Math.PI / 2;
        apron.position.y = -0.025;
        apron.receiveShadow = true;
        threeScene.add(apron);
      }

      // 1024×1024 程序化真实地面贴图（砖石、柏油路斑马线、草坪、环氧地坪、实木地板）
      const groundTex = createGroundTexture(scene.sceneId, scene.mode, scene.floorColor);
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(scene.floorSize[0], scene.floorSize[1]),
        new THREE.MeshStandardMaterial({ map: groundTex, roughness: scene.sceneId === 'SCN-WAREHOUSE-01' ? 0.62 : 0.9 }),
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
      (grid.material as THREE.Material).opacity = isTable ? 0.14 : 0.12;
      threeScene.add(grid);

      // 拟真模块化低多边形 3D 场景道具（小区门岗岗亭与道闸、幕墙楼宇、非机动车棚等）
      for (const p of scene.props) {
        addRealisticProp(threeScene, p, isTable, labelEntries);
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
            new THREE.BoxGeometry(0.044, 0.042, 0.044),
            new THREE.MeshStandardMaterial({ color: col, roughness: 0.3 }),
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
          const pad = new THREE.Mesh(
            new THREE.BoxGeometry(0.095, 0.008, 0.095),
            new THREE.MeshStandardMaterial({ color: col, transparent: true, opacity: 0.32 }),
          );
          pad.position.set(ax, 0.004, az);
          threeScene.add(pad);
          const frame = new THREE.Mesh(
            new THREE.RingGeometry(0.046, 0.054, 4),
            new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }),
          );
          frame.rotation.x = -Math.PI / 2;
          frame.rotation.z = Math.PI / 4;
          frame.position.set(ax, 0.009, az);
          threeScene.add(frame);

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

      // 屏幕投影高清 HTML/CSS 铭牌节点（零 React 重渲染，Retina 级文字锐度 + 避让防重叠）
      const labelHost = labelsContainerRef.current;
      const domLabels: Array<{
        entry: LabelAnchorEntry;
        el: HTMLDivElement;
        w: number;
        h: number;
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
          domLabels.push({ entry, el, w: 68, h: 24 });
        }
      }

      let resizeRaf = 0;
      const handleResize = () => {
        const w = Math.max(100, container.clientWidth);
        const h = Math.max(100, container.clientHeight);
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
      let lastTrailLen = -1;
      let lastFramesRef: typeof liveRef.current.frames | null = null;
      let lastTrailTime = -1;

      const startPos = anchorMap.get('start')?.position ?? scene.defaultAnchors.start?.position ?? [0, 0, 0];

      const renderLoop = (nowMs: number) => {
        animId = requestAnimationFrame(renderLoop);
        const cur = liveRef.current;

        // 动态更新规划路线虚线
        const pk = cur.plannedRouteAnchors.join('>');
        if (pk !== lastPreviewKey) {
          lastPreviewKey = pk;
          rebuildPreviewRoute(cur.plannedRouteAnchors);
        }

        // 动态点位到达变绿光环反馈
        const reachedSet = new Set(cur.reachedAnchorIds);
        for (const [aid, refs] of anchorRingRefs.entries()) {
          const isReached = aid !== 'start' && reachedSet.has(aid);
          const col = isReached ? '#16A34A' : refs.baseColor;
          (refs.ring.material as THREE.MeshBasicMaterial).color.set(col);
          (refs.dot.material as THREE.MeshBasicMaterial).color.set(col);
          const sc = isReached ? 1.08 + Math.sin(nowMs * 0.006) * 0.04 : 1;
          refs.ring.scale.set(sc, sc, 1);
        }

        const frame = interpolateFrame(cur.frames, cur.currentTime);
        const activelyMoving = cur.frames.length > 0 && cur.currentTime > 0.02;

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
            const swing = frame && !frame.waitingObstacle ? Math.sin(gp) * 0.36 : 0;
            rig.legs[0].rotation.x = swing;
            rig.legs[3].rotation.x = swing;
            rig.legs[1].rotation.x = -swing;
            rig.legs[2].rotation.x = -swing;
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
            const sd = Math.max(0.2, Math.min(1.5, cur.safetyDistance));
            rig.guardArc.scale.set(1, sd / 0.5, 1);
            rig.guardArc.position.z = 0.35 + sd / 2;
            (rig.guardArc.material as THREE.MeshBasicMaterial).color.set(
              frame?.waitingObstacle ? '#EA5B18' : '#2E7D52',
            );
          }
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

        // 实际轨迹线（同步检测 frames 引用变化，避免同帧数两次运行残留旧轨迹）
        if (cur.frames !== lastFramesRef || cur.currentTime !== lastTrailTime) {
          lastFramesRef = cur.frames;
          lastTrailTime = cur.currentTime;
          const pts: THREE.Vector3[] = [];
          for (let i = 0; i < cur.frames.length; i++) {
            const f = cur.frames[i];
            if (f.t > cur.currentTime + 0.001) break;
            if (isTable && f.armEnd) pts.push(new THREE.Vector3(f.armEnd[0], f.armEnd[1], f.armEnd[2]));
            else pts.push(new THREE.Vector3(f.x, 0.052, f.z));
          }
          lastTrailLen = pts.length;
          trailGeo.setFromPoints(pts);
        }
        void lastTrailLen;

        // 碰撞红圈脉动
        const lastT = cur.frames.length > 0 ? cur.frames[cur.frames.length - 1].t : 0;
        if (cur.collisionPos && cur.currentTime >= Math.max(0, lastT - 0.15)) {
          collisionMarker.visible = true;
          collisionMarker.position.set(cur.collisionPos[0], 0, cur.collisionPos[2]);
          const pulse = 1 + Math.sin(nowMs * 0.01) * 0.14;
          colRing.scale.set(pulse, pulse, 1);
        } else {
          collisionMarker.visible = false;
        }

        // 三种视角（ST-06）：待机时跟随视角自动呈现优雅全景构图，运行时平滑跟踪机器人
        const focusX = isTable ? 0 : frame ? frame.x : startPos[0];
        const focusZ = isTable ? 0.08 : frame ? frame.z : startPos[2];

        if (cur.cameraMode === 'top') {
          camera.position.lerp(
            new THREE.Vector3(
              0,
              cur.scene.cameraPresets.topHeight * (isTable ? 1.28 : 1.38),
              isTable ? -0.02 : -0.2,
            ),
            0.14,
          );
          camera.lookAt(0, 0, isTable ? 0.05 : -0.15);
        } else if (cur.cameraMode === 'follow') {
          if (isTable) {
            const off = cur.scene.cameraPresets.followOffset;
            camera.position.lerp(new THREE.Vector3(off[0] * 1.24, off[1] * 1.24, off[2] * 1.24), 0.12);
            camera.lookAt(0, 0.06, 0.08);
          } else if (!activelyMoving) {
            // 全景英雄构图：充足四边边距，确保小区门岗、非机动车棚与巡检点铭牌完整无遮挡
            const fp = cur.scene.cameraPresets.freePos;
            const ft = cur.scene.cameraPresets.freeTarget;
            camera.position.lerp(new THREE.Vector3(fp[0], fp[1] + 2.1, fp[2] - 2.9), 0.08);
            camera.lookAt(ft[0], ft[1], ft[2] - 0.15);
          } else {
            const targetCam = new THREE.Vector3(focusX * 0.42, 7.2, focusZ * 0.42 - 8.8);
            camera.position.lerp(targetCam, 0.08);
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

        renderer.render(threeScene, camera);

        // 实时屏幕投影 3D 铭牌 + 避让防重叠 + 安全边距裁切
        if (domLabels.length > 0) {
          const vpW = container.clientWidth || 640;
          const vpH = container.clientHeight || 420;
          const projVec = new THREE.Vector3();
          const placed: Array<{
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

          for (const item of domLabels) {
            if (!isTreeVisible(item.entry.object)) {
              item.el.style.display = 'none';
              continue;
            }
            item.entry.object.getWorldPosition(projVec);
            if (item.entry.localOffset) {
              projVec.x += item.entry.localOffset[0];
              projVec.y += item.entry.localOffset[1];
              projVec.z += item.entry.localOffset[2];
            }
            projVec.project(camera);
            if (projVec.z < -1 || projVec.z > 1) {
              item.el.style.display = 'none';
              continue;
            }
            const rawX = (projVec.x * 0.5 + 0.5) * vpW;
            const rawY = (-projVec.y * 0.5 + 0.5) * vpH;
            // 若远超视口外则隐藏，防止无关建筑牌堆在边角
            if (rawX < -36 || rawX > vpW + 36 || rawY < -28 || rawY > vpH + 28) {
              item.el.style.display = 'none';
              continue;
            }

            if (item.el.style.display !== 'inline-flex') {
              item.el.style.display = 'inline-flex';
            }
            const rw = item.el.offsetWidth || item.w;
            const rh = item.el.offsetHeight || item.h;
            item.w = rw;
            item.h = rh;

            const padX = rw / 2 + 8;
            const rightHudW = cur.cameraMode === 'free' ? 316 : 240;
            // 顶部避让左上角场景标签及右上角视角切换栏（含自由视角“复位”按钮）
            const topSafe = (rawX < 180 || rawX > vpW - rightHudW) && !compact ? 50 + rh : 10 + rh;
            const botSafe = vpH - 10;
            const x = Math.max(padX, Math.min(vpW - padX, rawX));
            const y = Math.max(topSafe, Math.min(botSafe, rawY));
            placed.push({ item, x, y, w: rw, h: rh });
          }

          // 按优先级由高到低排布，若出现 2D 重叠则垂直轻轻避让（最多 2 轮）
          placed.sort((a, b) => (b.item.entry.priority ?? 1) - (a.item.entry.priority ?? 1));
          for (let pass = 0; pass < 2; pass++) {
            for (let i = 0; i < placed.length; i++) {
              const a = placed[i];
              for (let j = i + 1; j < placed.length; j++) {
                const b = placed[j];
                const dx = Math.abs(a.x - b.x);
                const dy = Math.abs(a.y - b.y);
                const minW = (a.w + b.w) / 2 + 6;
                const minH = (a.h + b.h) / 2 + 5;
                if (dx < minW && dy < minH) {
                  const push = minH - dy;
                  // 优先将低优先级或原本偏下方的标签轻轻下推/上抬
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

          for (const p of placed) {
            const tx = Math.round(p.x - p.w / 2);
            const ty = Math.round(p.y - p.h);
            p.item.el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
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

      animId = requestAnimationFrame(renderLoop);

      return () => {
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
        // 完整释放 Three.js 几何体、材质与文字精灵纹理，防止反复切单元耗尽 WebGL 上下文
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
            const withMap = m as THREE.Material & { map?: THREE.Texture | null };
            withMap.map?.dispose();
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
    }, [scene.sceneId, modelId, JSON.stringify(taskAnchors)]);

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

        {/* 左上角场景标签（自适应窄屏防重叠） */}
        {showFpsBadge && !compact && (
          <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5">
            <span className="rounded-lg bg-[#16202A]/82 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-md">
              {isNarrow ? scene.name : `${scene.name} · 3D 仿真`}
            </span>
          </div>
        )}

        {/* 左下角 HUD 堆叠容器（防止障碍预警与实时计时重叠） */}
        {!compact && ((routeHasWarning && !isPlaying) || (totalDurationS > 0 && frames.length > 0)) && (
          <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col items-start gap-1.5">
            {routeHasWarning && !isPlaying && (
              <div className="rounded-full border border-[#F4C4AC] bg-[#FFF3EC]/95 px-3 py-1 text-xs font-bold text-[#9A3412] shadow-xs">
                ⚠ 橙色虚线经过障碍物，注意绕行
              </div>
            )}
            {totalDurationS > 0 && frames.length > 0 && (
              <div className="rounded-lg bg-[#16202A]/82 px-2.5 py-1 font-mono text-xs font-bold text-white backdrop-blur-md">
                {currentTime.toFixed(1)}s / {totalDurationS.toFixed(1)}s
              </div>
            )}
          </div>
        )}

        {/* 右上角视角切换（跟随 / 俯视 / 自由 + 自由视角一键复位） */}
        {showCameraControls && (
          <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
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
              className="h-full bg-[#0E3386] transition-[width] duration-75"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
      </div>
    );
  },
);
