import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { RobotModelId } from '@yq-edu/shared';
import { ARM_GEOMETRY } from '@yq-edu/sim-engine';
import { createCardboardTexture, makeContactShadowMesh } from './scene-textures';

export interface RobotRig {
  root: THREE.Group;
  bodyGroup?: THREE.Group;
  legs?: THREE.Object3D[];
  lowerLegs?: THREE.Group[];
  wheels?: THREE.Object3D[];
  wings?: THREE.Object3D[];
  head?: THREE.Group;
  cargo?: THREE.Object3D;
  beacon?: THREE.Mesh;
  guardArc?: THREE.Mesh;
  photoFlash?: THREE.Mesh;
  armBase?: THREE.Group;
  armShoulder?: THREE.Group;
  armElbow?: THREE.Group;
  armWrist?: THREE.Group;
  jaws?: THREE.Group[];
}

/**
 * 工业级精致 3D 机器人建模（RoundedBoxGeometry 倒角壳体、MeshPhysicalMaterial 清漆/阳极铝/碳纤维/光学玻璃材质、
 * 关节执行器、双段拟真机械腿与平滑接触阴影 AO）
 */
export function buildRobotRig(modelId: RobotModelId): RobotRig {
  const root = new THREE.Group();

  // 底部平滑高斯接触阴影 AO
  if (modelId !== 'ARM-SO101') {
    const sh = makeContactShadowMesh(
      modelId === 'QUAD-GO2' ? 0.38 : 0.28,
      modelId === 'QUAD-GO2' ? 0.46 : 0.28,
      0.66,
      0.011,
    );
    root.add(sh);
  }

  // ==================== 1. SO-101 桌面 6 轴机械臂 ====================
  if (modelId === 'ARM-SO101') {
    const { radius, baseHeight, upperArm, forearm, wristDrop } = ARM_GEOMETRY;
    const matAnodizedDark = new THREE.MeshPhysicalMaterial({
      color: '#1E293B',
      roughness: 0.36,
      metalness: 0.58,
      clearcoat: 0.25,
    });
    const matBrushedAlu = new THREE.MeshPhysicalMaterial({
      color: '#CBD5E1',
      roughness: 0.26,
      metalness: 0.78,
    });
    const matBlueShell = new THREE.MeshPhysicalMaterial({
      color: '#0E3386',
      roughness: 0.24,
      metalness: 0.22,
      clearcoat: 0.78,
      clearcoatRoughness: 0.16,
    });
    const matOrangeAnodized = new THREE.MeshPhysicalMaterial({
      color: '#EA5B18',
      roughness: 0.3,
      metalness: 0.45,
      clearcoat: 0.4,
    });
    const matCable = new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.85, metalness: 0.08 });
    const matRubber = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.92 });

    // 接触阴影
    root.add(makeContactShadowMesh(0.11, 0.11, 0.58, 0.001));

    // CNC 倒角方形底座法兰 + 4 颗内六角银色螺栓
    const basePlate = new THREE.Mesh(new RoundedBoxGeometry(0.148, 0.018, 0.148, 3, 0.005), matAnodizedDark);
    basePlate.position.y = 0.009;
    basePlate.castShadow = true;
    basePlate.receiveShadow = true;
    root.add(basePlate);

    const boltGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.006, 6);
    for (const [bx, bz] of [[-0.056, -0.056], [0.056, -0.056], [-0.056, 0.056], [0.056, 0.056]]) {
      const bolt = new THREE.Mesh(boltGeo, matBrushedAlu);
      bolt.position.set(bx, 0.02, bz);
      root.add(bolt);
    }

    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.062, 0.026, 28), matAnodizedDark);
    pedestal.position.y = 0.03;
    pedestal.castShadow = true;
    root.add(pedestal);

    // 0.35m 精密工作半径光环（表 C-3）
    const workRing = new THREE.Mesh(
      new THREE.RingGeometry(radius - 0.003, radius + 0.003, 96),
      new THREE.MeshBasicMaterial({ color: '#0E3386', side: THREE.DoubleSide, transparent: true, opacity: 0.45 }),
    );
    workRing.rotation.x = -Math.PI / 2;
    workRing.position.y = 0.003;
    root.add(workRing);

    const armBase = new THREE.Group();
    armBase.position.y = 0.043;
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.016, 24), matBlueShell);
    turret.position.y = 0.008;
    turret.castShadow = true;
    const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.008, 20), matBrushedAlu);
    horn.position.y = 0.016;
    armBase.add(turret, horn);
    // U 形双耳肩支架
    for (const sx of [-0.024, 0.024]) {
      const ear = new THREE.Mesh(new RoundedBoxGeometry(0.01, 0.052, 0.038, 2, 0.003), matAnodizedDark);
      ear.position.set(sx, 0.033, 0);
      ear.castShadow = true;
      armBase.add(ear);
    }
    root.add(armBase);

    const armShoulder = new THREE.Group();
    armShoulder.position.y = baseHeight - armBase.position.y;
    const servoDrum1 = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.064, 20), matOrangeAnodized);
    servoDrum1.rotation.z = Math.PI / 2;
    servoDrum1.castShadow = true;
    armShoulder.add(servoDrum1);
    const cap1L = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.068, 16), matBrushedAlu);
    cap1L.rotation.z = Math.PI / 2;
    armShoulder.add(cap1L);

    // 加强筋铝型材大臂
    const link1 = new THREE.Mesh(new RoundedBoxGeometry(0.03, upperArm, 0.034, 3, 0.006), matBrushedAlu);
    link1.position.y = upperArm / 2;
    link1.castShadow = true;
    const rib1 = new THREE.Mesh(new RoundedBoxGeometry(0.033, 0.14, 0.012, 2, 0.003), matAnodizedDark);
    rib1.position.y = 0.1;
    // 弯曲黑色编织信号线束
    const cableCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.018, 0.01, -0.022),
      new THREE.Vector3(0.028, 0.095, -0.034),
      new THREE.Vector3(0.02, 0.185, -0.02),
    ]);
    const cable1 = new THREE.Mesh(new THREE.TubeGeometry(cableCurve, 14, 0.0042, 8, false), matCable);
    armShoulder.add(link1, rib1, cable1);
    armBase.add(armShoulder);

    const armElbow = new THREE.Group();
    armElbow.position.y = upperArm;
    const servoDrum2 = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.056, 20), matOrangeAnodized);
    servoDrum2.rotation.z = Math.PI / 2;
    armElbow.add(servoDrum2);
    const link2 = new THREE.Mesh(new RoundedBoxGeometry(0.026, forearm, 0.028, 3, 0.006), matBlueShell);
    link2.position.y = forearm / 2;
    link2.castShadow = true;
    armElbow.add(link2);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.018, 16), matBrushedAlu);
    cuff.position.y = 0.178;
    armElbow.add(cuff);
    armShoulder.add(armElbow);

    const armWrist = new THREE.Group();
    armWrist.position.y = forearm;
    const joint3 = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.038, 16), matAnodizedDark);
    joint3.rotation.z = Math.PI / 2;
    armWrist.add(joint3);
    // 平行导轨夹爪机身 + 橡胶防滑垫
    const palm = new THREE.Mesh(new RoundedBoxGeometry(0.074, 0.018, 0.03, 2, 0.004), matAnodizedDark);
    palm.position.y = 0.02;
    palm.castShadow = true;
    const rail = new THREE.Mesh(new RoundedBoxGeometry(0.076, 0.006, 0.012, 2, 0.002), matBrushedAlu);
    rail.position.y = 0.032;
    armWrist.add(palm, rail);
    // 两侧橡胶垫的内表面接触 44 mm 方块，工具中心和引擎的腕部下移量保持一致。
    const jaws = [-1, 1].map((side) => {
      const finger = new THREE.Group();
      finger.position.set(side * 0.031, wristDrop, 0);
      const jaw = new THREE.Mesh(new RoundedBoxGeometry(0.008, 0.04, 0.018, 2, 0.002), matOrangeAnodized);
      jaw.position.set(side * 0.008, 0.002, 0);
      jaw.castShadow = true;
      const pad = new THREE.Mesh(new RoundedBoxGeometry(0.004, 0.022, 0.016, 1, 0.001), matRubber);
      pad.position.set(side * 0.002, 0.011, 0);
      finger.add(jaw, pad);
      armWrist.add(finger);
      return finger;
    });
    armElbow.add(armWrist);

    return { root, armBase, armShoulder, armElbow, armWrist, jaws };
  }

  // 底部朝向指示箭头（直观指示车头朝向）
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(0, 0.58);
  arrowShape.lineTo(-0.13, 0.39);
  arrowShape.lineTo(0.13, 0.39);
  arrowShape.closePath();
  const arrowMesh = new THREE.Mesh(
    new THREE.ShapeGeometry(arrowShape),
    new THREE.MeshBasicMaterial({ color: '#EA5B18', side: THREE.DoubleSide, transparent: true, opacity: 0.72 }),
  );
  arrowMesh.rotation.x = Math.PI / 2;
  arrowMesh.position.y = 0.022;
  root.add(arrowMesh);

  // 安全距离前方探测扇区
  const guardArc = new THREE.Mesh(
    new THREE.PlaneGeometry(0.58, 0.5),
    new THREE.MeshBasicMaterial({
      color: '#16A34A',
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
    }),
  );
  guardArc.rotation.x = -Math.PI / 2;
  guardArc.position.set(0, 0.019, 0.6);
  guardArc.visible = false;
  root.add(guardArc);

  // 拍照瞬间闪光球
  const photoFlash = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 14, 14),
    new THREE.MeshBasicMaterial({ color: '#E0F2FE', transparent: true, opacity: 0.68 }),
  );
  photoFlash.position.set(0, 0.36, 0.52);
  photoFlash.visible = false;
  root.add(photoFlash);

  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // ==================== 2. MicroDuck 双足萌趣机器人 ====================
  if (modelId === 'BIPED-MICRODUCK') {
    const yellow = new THREE.MeshPhysicalMaterial({ color: '#FACC15', roughness: 0.25, clearcoat: 0.75 });
    const blue = new THREE.MeshPhysicalMaterial({ color: '#0E3386', roughness: 0.28, metalness: 0.15, clearcoat: 0.65 });
    const orange = new THREE.MeshPhysicalMaterial({ color: '#EA5B18', roughness: 0.32, clearcoat: 0.45 });
    const glassDark = new THREE.MeshPhysicalMaterial({ color: '#0F172A', roughness: 0.08, metalness: 0.4, clearcoat: 1 });

    const body = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.2, 0.26, 4, 0.06), yellow);
    body.position.y = 0.22;
    body.castShadow = true;
    bodyGroup.add(body);

    const chest = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.11, 0.032, 3, 0.012), blue);
    chest.position.set(0, 0.22, 0.125);
    bodyGroup.add(chest);

    const head = new THREE.Group();
    head.position.set(0, 0.37, 0.04);
    const skull = new THREE.Mesh(new RoundedBoxGeometry(0.21, 0.145, 0.21, 4, 0.05), yellow);
    skull.castShadow = true;
    const beak = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.042, 0.09, 3, 0.016), orange);
    beak.position.set(0, -0.022, 0.125);
    const eyeRingMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', metalness: 0.7, roughness: 0.25 });
    for (const sx of [-0.055, 0.055]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.004, 8, 16), eyeRingMat);
      ring.position.set(sx, 0.022, 0.104);
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.019, 12, 12), glassDark);
      lens.position.set(sx, 0.022, 0.098);
      head.add(ring, lens);
    }
    head.add(skull, beak);
    bodyGroup.add(head);

    const wings: THREE.Object3D[] = [];
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new RoundedBoxGeometry(0.04, 0.14, 0.16, 3, 0.016), blue);
      wing.position.set(side * 0.14, 0.23, 0);
      wing.castShadow = true;
      bodyGroup.add(wing);
      wings.push(wing);
    }

    const legs: THREE.Object3D[] = [];
    for (const side of [-1, 1]) {
      const legGrp = new THREE.Group();
      legGrp.position.set(side * 0.075, 0.13, 0);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.1, 10), blue);
      strut.position.y = -0.05;
      const foot = new THREE.Mesh(new RoundedBoxGeometry(0.088, 0.032, 0.135, 3, 0.012), orange);
      foot.position.set(0, -0.11, 0.02);
      foot.castShadow = true;
      legGrp.add(strut, foot);
      root.add(legGrp);
      legs.push(legGrp);
    }

    return { root, bodyGroup, head, wings, legs, guardArc, photoFlash };
  }

  // ==================== 3. 风火轮双轮差速机器人 ====================
  if (modelId === 'WHEEL-FHL') {
    const orange = new THREE.MeshPhysicalMaterial({ color: '#EA5B18', roughness: 0.22, metalness: 0.18, clearcoat: 0.85, clearcoatRoughness: 0.14 });
    const slate = new THREE.MeshPhysicalMaterial({ color: '#1E293B', roughness: 0.42, metalness: 0.35, clearcoat: 0.2 });
    const brushed = new THREE.MeshStandardMaterial({ color: '#CBD5E1', metalness: 0.78, roughness: 0.25 });
    const tire = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.88 });
    const visorGlass = new THREE.MeshPhysicalMaterial({ color: '#0B1628', roughness: 0.08, metalness: 0.45, clearcoat: 1 });

    const chassis = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.16, 0.38, 3, 0.03), slate);
    chassis.position.y = 0.21;
    chassis.castShadow = true;
    bodyGroup.add(chassis);

    const shell = new THREE.Mesh(new RoundedBoxGeometry(0.28, 0.08, 0.31, 4, 0.028), orange);
    shell.position.y = 0.32;
    shell.castShadow = true;
    bodyGroup.add(shell);

    // 前置管状防撞杠
    const bumperCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.16, 0.16, 0.16),
      new THREE.Vector3(-0.13, 0.16, 0.23),
      new THREE.Vector3(0.13, 0.16, 0.23),
      new THREE.Vector3(0.16, 0.16, 0.16),
    ]);
    bodyGroup.add(new THREE.Mesh(new THREE.TubeGeometry(bumperCurve, 18, 0.014, 8, false), brushed));

    // 前置双目光学面罩
    const visor = new THREE.Mesh(new RoundedBoxGeometry(0.22, 0.056, 0.028, 2, 0.01), visorGlass);
    visor.position.set(0, 0.235, 0.188);
    bodyGroup.add(visor);
    for (const sx of [-0.06, 0.06]) {
      const eye = new THREE.Mesh(
        new THREE.CircleGeometry(0.016, 12),
        new THREE.MeshBasicMaterial({ color: '#38BDF8' }),
      );
      eye.position.set(sx, 0.235, 0.204);
      bodyGroup.add(eye);
    }

    // 顶部警示灯穹顶 + 金属底座
    const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.054, 0.02, 16), slate);
    beaconBase.position.set(0, 0.37, 0.06);
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.042, 0.05, 16),
      new THREE.MeshStandardMaterial({ color: '#F59E0B', emissive: '#F59E0B', emissiveIntensity: 0.45, roughness: 0.18, transparent: true, opacity: 0.88 }),
    );
    beacon.position.set(0, 0.4, 0.06);
    bodyGroup.add(beaconBase, beacon);

    // 拟真橡胶越野轮（轮毂 5 辐金属星盘 + 轮胎纹理凸块）
    const makeWheel = (xPos: number) => {
      const wg = new THREE.Group();
      const tread = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.072, 24), tire);
      tread.rotation.z = Math.PI / 2;
      tread.castShadow = true;
      wg.add(tread);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.076, 18), brushed);
      rim.rotation.z = Math.PI / 2;
      wg.add(rim);
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2;
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.018, 0.08), slate);
        spoke.rotation.x = ang;
        wg.add(spoke);
      }
      wg.position.set(xPos, 0.16, 0);
      return wg;
    };
    const wL = makeWheel(-0.2);
    const wR = makeWheel(0.2);
    root.add(wL, wR);

    const cargo = new THREE.Mesh(
      new RoundedBoxGeometry(0.27, 0.18, 0.25, 2, 0.012),
      new THREE.MeshStandardMaterial({ map: createCardboardTexture(), roughness: 0.78 }),
    );
    cargo.position.set(0, 0.46, -0.02);
    cargo.castShadow = true;
    cargo.visible = false;
    bodyGroup.add(cargo);

    return { root, bodyGroup, wheels: [wL, wR], beacon, cargo, guardArc, photoFlash };
  }

  // ==================== 4. QUAD-GO2 宇树四足机器狗（旗舰工业建模） ====================
  const pearlWhite = new THREE.MeshPhysicalMaterial({
    color: '#F1F5F9',
    roughness: 0.22,
    metalness: 0.16,
    clearcoat: 0.88,
    clearcoatRoughness: 0.14,
  });
  const carbonDark = new THREE.MeshPhysicalMaterial({
    color: '#1E252D',
    roughness: 0.46,
    metalness: 0.34,
    clearcoat: 0.18,
  });
  const navySaddle = new THREE.MeshPhysicalMaterial({
    color: '#0E3386',
    roughness: 0.28,
    metalness: 0.24,
    clearcoat: 0.65,
  });
  const brushedAlu = new THREE.MeshStandardMaterial({
    color: '#CBD5E1',
    metalness: 0.82,
    roughness: 0.24,
  });
  const orangeAccent = new THREE.MeshPhysicalMaterial({
    color: '#EA5B18',
    roughness: 0.28,
    metalness: 0.38,
    clearcoat: 0.5,
  });
  const rubberPaw = new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.94 });
  const opticsGlass = new THREE.MeshPhysicalMaterial({
    color: '#0A1220',
    roughness: 0.06,
    metalness: 0.48,
    clearcoat: 1.0,
  });
  const cyanGlow = new THREE.MeshBasicMaterial({ color: '#38BDF8' });

  // 倒角珍珠白主躯干上壳
  const torsoTop = new THREE.Mesh(new RoundedBoxGeometry(0.28, 0.115, 0.54, 4, 0.036), pearlWhite);
  torsoTop.position.y = 0.305;
  torsoTop.castShadow = true;
  torsoTop.receiveShadow = true;
  bodyGroup.add(torsoTop);

  // 哑光深色碳纤维底盘腹甲
  const belly = new THREE.Mesh(new RoundedBoxGeometry(0.23, 0.06, 0.46, 3, 0.02), carbonDark);
  belly.position.y = 0.245;
  belly.castShadow = true;
  bodyGroup.add(belly);

  // 顶部海蓝机能鞍座 + 散热格栅 + 后部铝合金提手
  const saddle = new THREE.Mesh(new RoundedBoxGeometry(0.22, 0.034, 0.36, 3, 0.012), navySaddle);
  saddle.position.set(0, 0.365, -0.03);
  saddle.castShadow = true;
  bodyGroup.add(saddle);

  for (let i = 0; i < 4; i++) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.006, 0.014), carbonDark);
    vent.position.set(0, 0.383, -0.1 + i * 0.035);
    bodyGroup.add(vent);
  }

  // 侧边青蓝色电量状态灯条
  for (const side of [-1, 1]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.014, 0.22), cyanGlow);
    strip.position.set(side * 0.141, 0.305, -0.02);
    bodyGroup.add(strip);
  }

  // 后置铝合金U型提手
  const handleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.075, 0.36, -0.21),
    new THREE.Vector3(-0.075, 0.415, -0.245),
    new THREE.Vector3(0.075, 0.415, -0.245),
    new THREE.Vector3(0.075, 0.36, -0.21),
  ]);
  bodyGroup.add(new THREE.Mesh(new THREE.TubeGeometry(handleCurve, 14, 0.009, 8, false), brushedAlu));

  // 顶部激光雷达塔 + 发光蓝环
  const lidarTower = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.05, 0.042, 22), carbonDark);
  lidarTower.position.set(0, 0.382, 0.2);
  lidarTower.castShadow = true;
  const lidarRing = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.0065, 8, 22), cyanGlow);
  lidarRing.rotation.x = Math.PI / 2;
  lidarRing.position.set(0, 0.398, 0.2);
  bodyGroup.add(lidarTower, lidarRing);

  // 头部传感器模组（双目光学镜头 + 前照 LED 灯条 + 下巴 4D 半球形激光雷达）
  const head = new THREE.Group();
  const faceShell = new THREE.Mesh(new RoundedBoxGeometry(0.215, 0.115, 0.145, 4, 0.032), pearlWhite);
  faceShell.position.set(0, 0.295, 0.305);
  faceShell.castShadow = true;
  const visorMask = new THREE.Mesh(new RoundedBoxGeometry(0.185, 0.072, 0.024, 3, 0.01), opticsGlass);
  visorMask.position.set(0, 0.302, 0.372);
  head.add(faceShell, visorMask);

  // 双目金属环相机镜头
  for (const sx of [-0.048, 0.048]) {
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0035, 8, 16), brushedAlu);
    bezel.position.set(sx, 0.302, 0.385);
    const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.013, 14), cyanGlow);
    pupil.position.set(sx, 0.302, 0.384);
    head.add(bezel, pupil);
  }
  // 暖白前照灯
  const hlMat = new THREE.MeshStandardMaterial({ color: '#FFFBEB', emissive: '#FEF3C7', emissiveIntensity: 0.95 });
  const hlBar = new THREE.Mesh(new RoundedBoxGeometry(0.09, 0.012, 0.012, 2, 0.004), hlMat);
  hlBar.position.set(0, 0.264, 0.378);
  // 下巴 4D 激光雷达熏黑玻璃半球（Unitree Go2 标志性特征）
  const chinLidar = new THREE.Mesh(new THREE.SphereGeometry(0.036, 16, 12), opticsGlass);
  chinLidar.position.set(0, 0.238, 0.34);
  chinLidar.rotation.x = 0.5;
  head.add(hlBar, chinLidar);
  bodyGroup.add(head);

  // 4 条双段拟真铰接机械腿（髋外展鼓 + 倒角大腿壳 + 橙色膝执行器 + 前倾小腿杆 + 橡胶半球脚掌）
  const legDefs: Array<[number, number, number, number]> = [
    [-0.148, 0.275, 0.195, -1],
    [0.148, 0.275, 0.195, 1],
    [-0.148, 0.275, -0.195, -1],
    [0.148, 0.275, -0.195, 1],
  ];
  const legs: THREE.Object3D[] = [];
  const lowerLegs: THREE.Group[] = [];

  for (const [lx, ly, lz, side] of legDefs) {
    // 固定髋部侧展电机鼓
    const hipDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.068, 20), carbonDark);
    hipDrum.rotation.z = Math.PI / 2;
    hipDrum.position.set(lx * 0.88, ly, lz);
    hipDrum.castShadow = true;
    const hipFlange = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.074, 16), brushedAlu);
    hipFlange.rotation.z = Math.PI / 2;
    hipFlange.position.set(lx * 0.88, ly, lz);
    root.add(hipDrum, hipFlange);

    // 髋俯仰关节组（legs）
    const hipPivot = new THREE.Group();
    hipPivot.position.set(lx, ly, lz);
    // 倒角珍珠白上大腿护壳（略微后倾营造 ">" 机械犬姿态）
    const thigh = new THREE.Mesh(new RoundedBoxGeometry(0.044, 0.145, 0.058, 3, 0.012), pearlWhite);
    thigh.position.set(side * 0.012, -0.062, -0.022);
    thigh.rotation.x = 0.34;
    thigh.castShadow = true;
    hipPivot.add(thigh);

    // 膝关节执行器组（lowerLegs）
    const kneePivot = new THREE.Group();
    kneePivot.position.set(side * 0.012, -0.125, -0.048);
    const kneeDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.048, 16), orangeAccent);
    kneeDrum.rotation.z = Math.PI / 2;
    kneePivot.add(kneeDrum);

    // 前倾黑色碳纤维小腿杆
    const shin = new THREE.Mesh(new RoundedBoxGeometry(0.026, 0.15, 0.032, 2, 0.008), carbonDark);
    shin.position.set(0, -0.068, 0.026);
    shin.rotation.x = -0.36;
    shin.castShadow = true;
    kneePivot.add(shin);

    // 球形黑色橡胶防滑脚垫
    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.029, 12, 10), rubberPaw);
    paw.scale.set(0.95, 0.72, 1.1);
    paw.position.set(0, -0.142, 0.052);
    kneePivot.add(paw);

    hipPivot.add(kneePivot);
    root.add(hipPivot);
    legs.push(hipPivot);
    lowerLegs.push(kneePivot);
  }

  // 背部货箱（携带状态可见）
  const cargoGrp = new THREE.Group();
  const rack = new THREE.Mesh(new RoundedBoxGeometry(0.28, 0.02, 0.3, 2, 0.006), brushedAlu);
  rack.position.set(0, 0.39, -0.03);
  const parcel = new THREE.Mesh(
    new RoundedBoxGeometry(0.27, 0.17, 0.28, 2, 0.01),
    new THREE.MeshStandardMaterial({ map: createCardboardTexture(), roughness: 0.78 }),
  );
  parcel.position.set(0, 0.485, -0.03);
  parcel.castShadow = true;
  const strap = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.028), orangeAccent);
  strap.position.set(0, 0.485, -0.03);
  cargoGrp.add(rack, parcel, strap);
  cargoGrp.visible = false;
  bodyGroup.add(cargoGrp);

  return { root, bodyGroup, head, legs, lowerLegs, cargo: cargoGrp, guardArc, photoFlash };
}
