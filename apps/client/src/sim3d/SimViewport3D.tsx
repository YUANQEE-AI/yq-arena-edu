import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import type { RobotModelId, SceneAnchor, TrajectoryFrame } from '@yq-edu/shared';
import type { SceneDefinition } from '@yq-edu/sim-engine';
import { Eye, Compass, Move3D } from 'lucide-react';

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

function makeTextSprite(text: string, bg = '#FFFFFF', fg = '#1B222A', border = '#0E3386', scale = 1): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const fontSize = 30;
  ctx.font = `700 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + 34;
  const h = 50;
  canvas.width = w;
  canvas.height = h;
  ctx.font = `700 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;

  const r = 14;
  ctx.fillStyle = bg;
  ctx.strokeStyle = border;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(3, 3, w - 6, h - 6, r);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set((w / 100) * scale, (h / 100) * scale, 1);
  sprite.renderOrder = 10;
  return sprite;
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

  if (modelId === 'ARM-SO101') {
    const matDark = new THREE.MeshStandardMaterial({ color: '#252C34', roughness: 0.45, metalness: 0.35 });
    const matBlue = new THREE.MeshStandardMaterial({ color: '#0E3386', roughness: 0.35, metalness: 0.25 });
    const matSilver = new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.3, metalness: 0.55 });
    const matOrange = new THREE.MeshStandardMaterial({ color: '#E65A1C', roughness: 0.4 });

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
    new THREE.MeshBasicMaterial({ color: '#E65A1C', side: THREE.DoubleSide, transparent: true, opacity: 0.78 }),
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
    const orange = new THREE.MeshStandardMaterial({ color: '#E65A1C', roughness: 0.4 });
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
    const orange = new THREE.MeshStandardMaterial({ color: '#E65A1C', roughness: 0.35, metalness: 0.2 });
    const slate = new THREE.MeshStandardMaterial({ color: '#252C34', roughness: 0.4, metalness: 0.3 });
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
    const wL = new THREE.Mesh(wheelGeo, tire);
    wL.position.set(-0.20, 0.16, 0);
    wL.castShadow = true;
    const wR = new THREE.Mesh(wheelGeo, tire);
    wR.position.set(0.20, 0.16, 0);
    wR.castShadow = true;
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
  const dark = new THREE.MeshStandardMaterial({ color: '#252C34', roughness: 0.45, metalness: 0.3 });
  const orange = new THREE.MeshStandardMaterial({ color: '#E65A1C', roughness: 0.35 });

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
    new THREE.MeshStandardMaterial({ color: '#38BDF8', emissive: '#0EA5E9', emissiveIntensity: 0.7 }),
  );
  eyeBar.position.set(0, 0.31, 0.385);
  head.add(face, eyeBar);
  bodyGroup.add(head);

  const legGeo = new THREE.BoxGeometry(0.055, 0.27, 0.065);
  legGeo.translate(0, -0.125, 0);
  const legCoords: Array<[number, number, number]> = [
    [-0.14, 0.26, 0.20],
    [0.14, 0.26, 0.20],
    [-0.14, 0.26, -0.20],
    [0.14, 0.26, -0.20],
  ];
  const legs = legCoords.map(([lx, ly, lz]) => {
    const leg = new THREE.Mesh(legGeo, dark);
    leg.position.set(lx, ly, lz);
    leg.castShadow = true;
    const knee = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.04, 0.075), orange);
    knee.position.set(0, -0.12, 0);
    leg.add(knee);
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
    new THREE.MeshStandardMaterial({ color: '#E65A1C' }),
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
      ctx.fillStyle = '#1B222A';
      ctx.font = 'bold 12px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(a.label, px, py - 16);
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
    const [internalMode, setInternalMode] = useState<CameraMode>('follow');
    const [webglFailed, setWebglFailed] = useState(false);
    const [fps, setFps] = useState(60);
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
      lastX: 0,
      lastY: 0,
      theta: scene.mode === 'tabletop' ? 0.72 : 0.0,
      phi: scene.mode === 'tabletop' ? 0.84 : 0.86,
      radius: scene.mode === 'tabletop' ? 0.72 : 11.2,
    });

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
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const threeScene = new THREE.Scene();
      threeScene.background = new THREE.Color(scene.skyColor);
      threeScene.fog = new THREE.Fog(
        scene.fogColor,
        scene.mode === 'tabletop' ? 2.8 : 17,
        scene.mode === 'tabletop' ? 6 : 38,
      );
      const camera = new THREE.PerspectiveCamera(44, 16 / 10, 0.02, 80);
      threeApiRef.current = { renderer, threeScene, camera };
      const isTable = scene.mode === 'tabletop';

      // 首帧直接定位于对应初始视角，避免入场镜头大幅拉升或边缘标签裁切
      if (liveRef.current.cameraMode === 'top') {
        camera.position.set(0, scene.cameraPresets.topHeight * (isTable ? 1.24 : 1.16), isTable ? -0.02 : -0.15);
        camera.lookAt(0, 0, isTable ? 0.05 : 0.2);
      } else if (isTable) {
        const off = scene.cameraPresets.followOffset;
        camera.position.set(off[0] * 1.22, off[1] * 1.22, off[2] * 1.22);
        camera.lookAt(0, 0.06, 0.08);
      } else {
        camera.position.set(
          scene.cameraPresets.freePos[0],
          scene.cameraPresets.freePos[1] + 0.9,
          scene.cameraPresets.freePos[2] - 1.3,
        );
        camera.lookAt(scene.cameraPresets.freeTarget[0], scene.cameraPresets.freeTarget[1], scene.cameraPresets.freeTarget[2]);
      }

      orbitRef.current.radius = isTable ? 0.72 : 11.2;
      orbitRef.current.theta = isTable ? 0.72 : 0.0;
      orbitRef.current.phi = isTable ? 0.84 : 0.86;

      // 柔和自然双光源
      const hemi = new THREE.HemisphereLight('#FFFFFF', '#D6D3C8', 0.98);
      threeScene.add(hemi);
      const dir = new THREE.DirectionalLight('#FFFBF2', 1.12);
      dir.position.set(isTable ? 1.2 : 8, isTable ? 2.2 : 14, isTable ? -1.0 : -6);
      dir.castShadow = true;
      dir.shadow.mapSize.set(1024, 1024);
      const dBound = isTable ? 0.9 : 8.5;
      dir.shadow.camera.left = -dBound;
      dir.shadow.camera.right = dBound;
      dir.shadow.camera.top = dBound;
      dir.shadow.camera.bottom = -dBound;
      threeScene.add(dir);

      // 地面与网格
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(scene.floorSize[0], scene.floorSize[1]),
        new THREE.MeshStandardMaterial({ color: scene.floorColor, roughness: 0.92 }),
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
      grid.position.y = isTable ? 0.001 : 0.003;
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = 0.42;
      threeScene.add(grid);

      // 场景低多边形 3D 道具
      for (const p of scene.props) {
        const mat = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.78 });
        const acc = new THREE.MeshStandardMaterial({ color: p.accentColor ?? '#64748B', roughness: 0.65 });
        if (p.kind === 'tree') {
          const g = new THREE.Group();
          const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, p.size[1] * 0.42, 8), new THREE.MeshStandardMaterial({ color: '#785A3C' }));
          trunk.position.y = p.size[1] * 0.21;
          trunk.castShadow = true;
          const crown1 = new THREE.Mesh(new THREE.ConeGeometry(p.size[0] * 0.78, p.size[1] * 0.48, 8), mat);
          crown1.position.y = p.size[1] * 0.56;
          crown1.castShadow = true;
          const crown2 = new THREE.Mesh(new THREE.ConeGeometry(p.size[0] * 0.56, p.size[1] * 0.4, 8), mat);
          crown2.position.y = p.size[1] * 0.82;
          g.add(trunk, crown1, crown2);
          g.position.set(p.position[0], p.position[1], p.position[2]);
          threeScene.add(g);
        } else if (p.kind === 'lamp') {
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, p.size[1], 8), mat);
          pole.position.set(p.position[0], p.size[1] / 2, p.position[2]);
          const bulb = new THREE.Mesh(
            new THREE.SphereGeometry(0.14, 10, 10),
            new THREE.MeshStandardMaterial({ color: '#FEF08A', emissive: '#FDE047', emissiveIntensity: 0.5 }),
          );
          bulb.position.set(p.position[0], p.size[1] + 0.06, p.position[2]);
          threeScene.add(pole, bulb);
        } else if (p.kind === 'flagpole') {
          const base = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.45, 0.9), new THREE.MeshStandardMaterial({ color: '#C7C3B8' }));
          base.position.set(p.position[0], 0.225, p.position[2]);
          base.castShadow = true;
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, p.size[1], 10), mat);
          pole.position.set(p.position[0], p.size[1] / 2, p.position[2]);
          const flag = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.58, 0.03), acc);
          flag.position.set(p.position[0] + 0.5, p.size[1] - 0.36, p.position[2]);
          threeScene.add(base, pole, flag);
        } else if (p.kind === 'shelf') {
          const rack = new THREE.Mesh(new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]), mat);
          rack.position.set(p.position[0], p.position[1], p.position[2]);
          rack.castShadow = true;
          rack.receiveShadow = true;
          threeScene.add(rack);
          for (let k = -1; k <= 1; k++) {
            const box = new THREE.Mesh(new THREE.BoxGeometry(p.size[0] * 0.72, 0.34, 0.48), acc);
            box.position.set(p.position[0], p.position[1] + 0.35, p.position[2] + k * (p.size[2] * 0.28));
            threeScene.add(box);
          }
        } else if (p.kind === 'hydrant') {
          const hyd = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, p.size[1], 12), mat);
          hyd.position.set(p.position[0], p.position[1], p.position[2]);
          hyd.castShadow = true;
          const cap = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 10), mat);
          cap.position.set(p.position[0], p.size[1], p.position[2]);
          threeScene.add(hyd, cap);
        } else if (p.kind === 'gazebo') {
          const roof = new THREE.Mesh(new THREE.ConeGeometry(p.size[0] * 0.75, 0.85, 8), mat);
          roof.position.set(p.position[0], 2.0, p.position[2]);
          roof.castShadow = true;
          threeScene.add(roof);
          for (const [ox, oz] of [[-0.65, -0.65], [0.65, -0.65], [-0.65, 0.65], [0.65, 0.65]]) {
            const col = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.65, 8), acc);
            col.position.set(p.position[0] + ox, 0.825, p.position[2] + oz);
            threeScene.add(col);
          }
        } else if (p.kind === 'gate' || p.kind === 'arch') {
          const pL = new THREE.Mesh(new THREE.BoxGeometry(0.28, p.size[1], 0.28), mat);
          pL.position.set(p.position[0] - p.size[0] / 2, p.size[1] / 2, p.position[2]);
          const pR = pL.clone();
          pR.position.x = p.position[0] + p.size[0] / 2;
          const beam = new THREE.Mesh(new THREE.BoxGeometry(p.size[0] + 0.4, 0.42, 0.35), acc);
          beam.position.set(p.position[0], p.size[1], p.position[2]);
          threeScene.add(pL, pR, beam);
          if (p.label) {
            const sp = makeTextSprite(p.label, '#0E3386', '#FFFFFF', '#FFFFFF', 0.48);
            sp.position.set(p.position[0], p.size[1] + 0.5, p.position[2]);
            threeScene.add(sp);
          }
        } else if (p.kind === 'plant') {
          const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.36, 10), acc);
          pot.position.set(p.position[0], 0.18, p.position[2]);
          const leaf = new THREE.Mesh(new THREE.DodecahedronGeometry(0.36, 0), mat);
          leaf.position.set(p.position[0], 0.68, p.position[2]);
          leaf.castShadow = true;
          threeScene.add(pot, leaf);
        } else {
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]), mat);
          mesh.position.set(p.position[0], p.position[1], p.position[2]);
          if (p.kind !== 'stripe' && p.kind !== 'rug' && p.kind !== 'track' && p.kind !== 'pond') {
            mesh.castShadow = true;
          }
          mesh.receiveShadow = true;
          threeScene.add(mesh);
          if (p.kind === 'building' && p.label) {
            const sp = makeTextSprite(p.label, '#252C34', '#FFFFFF', '#94A3B8', 0.55);
            sp.position.set(p.position[0], p.size[1] + 0.55, p.position[2]);
            threeScene.add(sp);
          }
        }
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
          const grp = new THREE.Group();
          const sz = a.size ?? [0.75, 0.54, 0.65];
          if (!a.moving) obstacleBoxes.push({ pos: [ax, ay, az], size: sz });
          const box = new THREE.Mesh(
            new THREE.BoxGeometry(sz[0], sz[1], sz[2]),
            new THREE.MeshStandardMaterial({ color: a.color ?? '#C28B55', roughness: 0.72 }),
          );
          box.castShadow = true;
          box.receiveShadow = true;
          grp.add(box);
          const band = new THREE.Mesh(
            new THREE.BoxGeometry(sz[0] + 0.02, 0.08, sz[2] + 0.02),
            new THREE.MeshStandardMaterial({ color: '#E65A1C' }),
          );
          band.position.y = sz[1] * 0.25;
          grp.add(band);
          const lbl = makeTextSprite(a.label, '#FDF0E9', '#C2450E', '#E65A1C', 0.4);
          lbl.position.y = sz[1] / 2 + 0.45;
          grp.add(lbl);
          grp.position.set(ax, sz[1] / 2, az);
          threeScene.add(grp);
          movingObstacleMeshes.set(a.id, grp);
        } else if (a.type === 'object' && isTable) {
          const col = a.color ? (COLOR_HEX[a.color] ?? '#2563EB') : '#2563EB';
          const cube = new THREE.Mesh(
            new THREE.BoxGeometry(0.042, 0.04, 0.042),
            new THREE.MeshStandardMaterial({ color: col, roughness: 0.35 }),
          );
          cube.position.set(ax, ay, az);
          cube.castShadow = true;
          threeScene.add(cube);
          dynamicObjectMeshes.set(a.id, cube);

          const lbl = makeTextSprite(a.label, '#FFFFFF', '#1B222A', col, 0.068);
          lbl.position.set(ax, 0.075, az);
          threeScene.add(lbl);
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

          const lbl = makeTextSprite(a.label, '#FFFFFF', '#1B222A', col, 0.068);
          lbl.position.set(ax, 0.06, az);
          threeScene.add(lbl);
        } else {
          const colorMap: Record<string, string> = {
            start: '#0E3386',
            checkpoint: '#2D66A8',
            load: '#1F7A7A',
            unload: '#E65A1C',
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

          if (!isTable || a.id !== 'start') {
            const lbl = makeTextSprite(
              a.label,
              a.type === 'start' ? '#0E3386' : '#FFFFFF',
              a.type === 'start' ? '#FFFFFF' : '#1B222A',
              col,
              isTable ? 0.065 : 0.43,
            );
            lbl.position.set(ax, isTable ? 0.07 : 0.72, az);
            threeScene.add(lbl);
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
            color: crosses ? '#E65A1C' : '#2D66A8',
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
      const colLbl = makeTextSprite('碰撞位置', '#FEECEB', '#B91C1C', '#DC2626', isTable ? 0.07 : 0.46);
      colLbl.position.y = isTable ? 0.1 : 0.95;
      collisionMarker.add(colRing, colLbl);
      collisionMarker.visible = false;
      threeScene.add(collisionMarker);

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
      const onDown = (e: PointerEvent) => {
        if (liveRef.current.cameraMode !== 'free') return;
        orbitRef.current.dragging = true;
        orbitRef.current.lastX = e.clientX;
        orbitRef.current.lastY = e.clientY;
        dom.setPointerCapture(e.pointerId);
      };
      const onMove = (e: PointerEvent) => {
        if (!orbitRef.current.dragging) return;
        const dx = e.clientX - orbitRef.current.lastX;
        const dy = e.clientY - orbitRef.current.lastY;
        orbitRef.current.lastX = e.clientX;
        orbitRef.current.lastY = e.clientY;
        orbitRef.current.theta -= dx * 0.008;
        orbitRef.current.phi = Math.max(0.22, Math.min(1.42, orbitRef.current.phi - dy * 0.006));
      };
      const onUp = () => {
        orbitRef.current.dragging = false;
      };
      const onWheel = (e: WheelEvent) => {
        if (liveRef.current.cameraMode !== 'free') return;
        e.preventDefault();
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
              frame?.waitingObstacle ? '#E65A1C' : '#2E7D52',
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
              cur.scene.cameraPresets.topHeight * (isTable ? 1.24 : 1.16),
              isTable ? -0.02 : -0.15,
            ),
            0.14,
          );
          camera.lookAt(0, 0, isTable ? 0.05 : 0.2);
        } else if (cur.cameraMode === 'follow') {
          if (isTable) {
            const off = cur.scene.cameraPresets.followOffset;
            camera.position.lerp(new THREE.Vector3(off[0] * 1.22, off[1] * 1.22, off[2] * 1.22), 0.12);
            camera.lookAt(0, 0.06, 0.08);
          } else if (!activelyMoving) {
            // 全景英雄构图：预留边距，确保巡检点、门岗/障碍标签与机器人完整可见
            const fp = cur.scene.cameraPresets.freePos;
            const ft = cur.scene.cameraPresets.freeTarget;
            camera.position.lerp(new THREE.Vector3(fp[0], fp[1] + 0.9, fp[2] - 1.3), 0.08);
            camera.lookAt(ft[0], ft[1], ft[2]);
          } else {
            const targetCam = new THREE.Vector3(focusX * 0.48, 6.2, focusZ * 0.48 - 7.2);
            camera.position.lerp(targetCam, 0.08);
            camera.lookAt(focusX * 0.65, 0.25, focusZ * 0.65);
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

        frameCount++;
        if (nowMs - lastFpsTick >= 1000) {
          const measured = Math.round((frameCount * 1000) / (nowMs - lastFpsTick));
          setFps(measured);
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
        threeApiRef.current = null;
      };
    }, [scene.sceneId, modelId, JSON.stringify(taskAnchors)]);

    void plannedKey;
    const progressPct = totalDurationS > 0 ? Math.min(100, (currentTime / totalDurationS) * 100) : 0;

    return (
      <div className="relative h-full w-full overflow-hidden rounded-xl border border-[#DCD9CF] bg-[#EAE8E1] select-none">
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

        {/* 左上角场景标签与 FPS（自适应窄屏防重叠） */}
        {showFpsBadge && !compact && (
          <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5">
            <span className="rounded-lg bg-[#252C34]/85 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-sm">
              {isNarrow ? scene.name : `${scene.name} · 50Hz 确定性仿真`}
            </span>
            {!isNarrow && (
              <span className="rounded-lg border border-[#DCD9CF] bg-white/92 px-2 py-1 text-xs font-semibold text-[#1D5C3B]">
                {fps} FPS
              </span>
            )}
          </div>
        )}

        {/* 左下角 HUD 堆叠容器（防止障碍预警与实时计时重叠） */}
        {!compact && ((routeHasWarning && !isPlaying) || (totalDurationS > 0 && frames.length > 0)) && (
          <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col items-start gap-1.5">
            {routeHasWarning && !isPlaying && (
              <div className="rounded-full border border-[#F4C4AC] bg-[#FDF0E9]/95 px-3 py-1 text-xs font-bold text-[#B83E0A] shadow-xs">
                ⚠ 橙色虚线经过障碍物，注意绕行
              </div>
            )}
            {totalDurationS > 0 && frames.length > 0 && (
              <div className="rounded-lg bg-[#252C34]/85 px-2.5 py-1 font-mono text-xs font-bold text-white backdrop-blur-sm">
                {currentTime.toFixed(1)}s / {totalDurationS.toFixed(1)}s
              </div>
            )}
          </div>
        )}

        {/* 右上角视角切换（跟随 / 俯视 / 自由） */}
        {showCameraControls && (
          <div className="absolute top-2.5 right-2.5 flex items-center gap-1 rounded-full border border-[#DCD9CF] bg-white/92 p-0.5 shadow-sm backdrop-blur-sm">
            {(
              [
                { id: 'follow', label: '跟随', Icon: Eye },
                { id: 'top', label: '俯视', Icon: Compass },
                { id: 'free', label: '自由', Icon: Move3D },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = cameraMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMode(id)}
                  className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                    active ? 'bg-[#252C34] text-white shadow-xs' : 'text-[#334155] hover:bg-[#EFECE5]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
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
          <div className="pointer-events-none absolute right-2.5 bottom-3 rounded-lg border border-[#DCD9CF] bg-white/88 px-2.5 py-1 text-[11px] font-medium text-[#52606D]">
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
