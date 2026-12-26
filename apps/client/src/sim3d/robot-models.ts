import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { RobotModelId } from '@yq-edu/shared';
import { ARM_GEOMETRY } from '@yq-edu/sim-engine';
import { createCardboardTexture, makeContactShadowMesh } from './scene-textures';
import { Hardware, addArmHardware, addModelPlate, addStereoOptics, hardwareFinish } from './robot-hardware';
import { WHEEL_RADIUS } from './robot-motion';

interface RobotLeg {
  hip: THREE.Group;
  knee: THREE.Group;
  ankle: THREE.Group;
  soleHeight: number;
  shadow: THREE.Mesh;
}

export interface RobotRig {
  root: THREE.Group;
  bodyGroup?: THREE.Group;
  legs?: RobotLeg[];
  heading?: THREE.Mesh;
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

    addArmHardware(armBase, armShoulder, armElbow, armWrist, upperArm, forearm);
    addModelPlate(basePlate, 'YQ  /  SO-101', 0.07, [0, 0.0005, -0.0742], [0, Math.PI, 0]);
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
  const finish = hardwareFinish();

  // ==================== 2. MicroDuck 双足萌趣机器人 ====================
  if (modelId === 'BIPED-MICRODUCK') {
    const yellow = new THREE.MeshPhysicalMaterial({ color: '#FACC15', roughness: 0.25, clearcoat: 0.75 });
    const blue = new THREE.MeshPhysicalMaterial({ color: '#0E3386', roughness: 0.28, metalness: 0.15, clearcoat: 0.65 });
    const orange = new THREE.MeshPhysicalMaterial({ color: '#EA5B18', roughness: 0.32, clearcoat: 0.45 });
    const joint = new THREE.MeshStandardMaterial({ color: '#202F3E', roughness: 0.48, metalness: 0.4 });

    const body = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.2, 0.26, 4, 0.06), yellow);
    body.position.y = 0.22;
    body.castShadow = true;
    bodyGroup.add(body);

    const chest = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.11, 0.032, 3, 0.018), blue);
    chest.position.set(0, 0.22, 0.125);
    bodyGroup.add(chest);

    const head = new THREE.Group();
    head.position.set(0, 0.37, 0.04);
    const skull = new THREE.Mesh(new RoundedBoxGeometry(0.21, 0.145, 0.21, 4, 0.05), yellow);
    skull.castShadow = true;
    const beak = new THREE.Mesh(new RoundedBoxGeometry(0.115, 0.035, 0.085, 3, 0.017), orange);
    beak.position.set(0, -0.024, 0.126);
    const billLine = new THREE.Mesh(new RoundedBoxGeometry(0.101, 0.004, 0.074, 1, 0.002), joint);
    billLine.position.set(0, -0.038, 0.13);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.066, 0.044, 24), joint);
    neck.position.set(0, 0.307, 0.038);
    bodyGroup.add(neck);
    head.add(billLine);
    addStereoOptics(head, [[-0.051, 0.023, 0.104], [0.051, 0.023, 0.104]], 0.021, finish);
    const details = new Hardware();
    const panel = new Hardware();
    for (const side of [-1, 1]) {
      details.hub(side * 0.104, 0.001, -0.01, 0.028, side, 4);
      details.disk('#58260D', 0.0045, 0.001, [side * 0.02, -0.006, 0.14], 'y', 10);
      for (let i = 0; i < 3; i++) {
        details.box('#6C4616', [0.001, 0.004, 0.03], [side * 0.105, -0.012 + i * 0.01, 0.045]);
      }
      panel.disk('#CCD7E2', 0.004, 0.003, [side * 0.059, 0.246, 0.141], 'z', 8);
    }
    for (let i = -3; i <= 3; i++) {
      panel.box('#071B30', [0.008, 0.028 - Math.abs(i) * 0.004, 0.004], [i * 0.014, 0.196, 0.141]);
    }
    details.mount(head, finish);
    panel.mount(bodyGroup, finish);
    addModelPlate(bodyGroup, 'MICRODUCK', 0.096, [0, 0.238, 0.1415], [0, 0, 0]);
    head.add(skull, beak);
    bodyGroup.add(head);

    const wings: THREE.Object3D[] = [];
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.124, 0.266, 0);
      const wing = new THREE.Mesh(new RoundedBoxGeometry(0.044, 0.142, 0.152, 3, 0.021), blue);
      wing.position.set(side * 0.009, -0.045, -0.012);
      wing.castShadow = true;
      pivot.add(wing);
      const hinge = new Hardware();
      hinge.hub(side * 0.03, -0.019, 0, 0.031, side);
      for (let j = 0; j < 3; j++) {
        hinge.box('#57BCD2', [0.002, 0.004, 0.067], [side * 0.032, -0.068 - j * 0.011, -0.012]);
      }
      hinge.mount(pivot, finish);
      bodyGroup.add(pivot);
      wings.push(pivot);
    }

    const legs: RobotLeg[] = [];
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.069, 0.145, 0);
      const knee = new THREE.Group();
      knee.position.y = -0.073;
      const ankle = new THREE.Group();
      ankle.position.y = -0.068;
      for (const [parent, height] of [[hip, 0.073], [knee, 0.068]] as const) {
        const link = new THREE.Mesh(new RoundedBoxGeometry(0.035, height, 0.033, 2, 0.008), blue);
        link.position.y = -height / 2;
        link.castShadow = true;
        parent.add(link);
      }
      const kneeCap = new Hardware();
      kneeCap.disk('#374557', 0.024, 0.043, [0, 0, 0], 'x');
      kneeCap.hub(side * 0.022, 0, 0, 0.019, side, 4);
      kneeCap.mount(knee, finish);
      const foot = new THREE.Mesh(new RoundedBoxGeometry(0.086, 0.03, 0.14, 3, 0.014), orange);
      foot.position.set(0, -0.012, 0.018);
      foot.castShadow = true;
      const sole = new THREE.Mesh(new RoundedBoxGeometry(0.084, 0.009, 0.137, 2, 0.004), joint);
      sole.position.set(0, -0.0295, 0.018);
      ankle.add(foot, sole);
      knee.add(ankle);
      hip.add(knee);
      bodyGroup.add(hip);
      const shadow = makeContactShadowMesh(0.082, 0.116, 0.94, 0.013);
      root.add(shadow);
      legs.push({ hip, knee, ankle, soleHeight: 0.034, shadow });
    }
    return { root, bodyGroup, head, wings, legs, guardArc, photoFlash, heading: arrowMesh };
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
    addStereoOptics(bodyGroup, [[-0.061, 0.235, 0.203], [0.061, 0.235, 0.203]], 0.018, finish);
    const cover = new Hardware();
    for (const side of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        cover.box('#192638', [0.048, 0.003, 0.008], [side * 0.065, 0.36, -0.1 + i * 0.016]);
      }
      for (const end of [-1, 1]) {
        cover.disk('#CAD6D9', 0.007, 0.005, [side * 0.102, 0.36, end * 0.112], 'y', 6);
        cover.disk('#172131', 0.003, 0.002, [side * 0.102, 0.363, end * 0.112], 'y', 6);
      }
      cover.box('#57CDE4', [0.04, 0.009, 0.006], [side * 0.08, 0.273, 0.19]);
      cover.box('#DA4223', [0.052, 0.02, 0.008], [side * 0.092, 0.223, -0.19]);
    }
    cover.mount(bodyGroup, finish);
    addModelPlate(bodyGroup, 'YQ  /  FHL', 0.12, [0, 0.32, 0.1555], [0, 0, 0]);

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
      const sign = Math.sign(xPos);
      const tireBody = new THREE.Mesh(new THREE.CylinderGeometry(0.151, 0.151, 0.066, 48), tire);
      tireBody.rotation.z = Math.PI / 2;
      tireBody.castShadow = true;
      wg.add(tireBody);
      // 两排交错的斜向防滑块随轮毂一起转动，最外缘与运动模型的滚动半径一致。
      const tread = new Hardware();
      for (let i = 0; i < 36; i++) {
        for (const row of [-1, 1]) {
          const a = (i + row * 0.14) * Math.PI / 18;
          tread.box(i % 3 === 0 ? '#30363C' : '#242A31', [0.037, 0.011, 0.018],
            [row * 0.018, 0.154 * Math.cos(a), 0.154 * Math.sin(a)], [a, row * 0.22, 0]);
        }
      }
      tread.mount(wg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.91 }));
      const wheel = new Hardware();
      const x = (value: number) => sign * value;
      wheel.disk('#323B42', 0.14, 0.006, [x(0.033), 0, 0], 'x', 44);
      wheel.disk('#111A22', 0.132, 0.005, [x(0.035), 0, 0], 'x', 44);
      wheel.disk('#83919E', 0.11, 0.006, [x(0.037), 0, 0], 'x', 44);
      wheel.disk('#1D2633', 0.1, 0.004, [x(0.04), 0, 0], 'x', 44);
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        wheel.box('#B5C3C9', [0.012, 0.072, 0.024], [x(0.043), 0.071 * Math.cos(a), 0.071 * Math.sin(a)], [a, 0, 0]);
        wheel.disk('#253849', 0.004, 0.005, [x(0.049), 0.094 * Math.cos(a), 0.094 * Math.sin(a)], 'x', 6);
      }
      wheel.disk('#EB661C', 0.053, 0.014, [x(0.046), 0, 0], 'x', 32);
      wheel.hub(x(0.052), 0, 0, 0.043, sign, 6);
      wheel.mount(wg, finish);
      wg.position.set(xPos, WHEEL_RADIUS, 0);
      return wg;
    };
    const wL = makeWheel(-0.184);
    const wR = makeWheel(0.184);
    root.add(wL, wR);
    for (const wheel of [wL, wR]) {
      const contact = makeContactShadowMesh(0.08, 0.17, 0.98, 0.013);
      contact.position.x = wheel.position.x;
      root.add(contact);
    }

    const cargo = new THREE.Mesh(
      new RoundedBoxGeometry(0.27, 0.18, 0.25, 2, 0.012),
      new THREE.MeshStandardMaterial({ map: createCardboardTexture(), roughness: 0.78 }),
    );
    cargo.position.set(0, 0.46, -0.02);
    cargo.castShadow = true;
    cargo.visible = false;
    bodyGroup.add(cargo);

    return { root, bodyGroup, wheels: [wL, wR], beacon, cargo, guardArc, photoFlash, heading: arrowMesh };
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
  const cyanGlow = new THREE.MeshStandardMaterial({ color: '#20CFE4', emissive: '#0498D4', emissiveIntensity: 0.65 });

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

  const fittings = new Hardware();
  for (let i = 0; i < 9; i++) {
    const z = -0.123 + i * 0.018;
    fittings.box('#101A26', [0.114, 0.003, 0.011], [0, 0.382, z]);
    fittings.box('#627282', [0.114, 0.0035, 0.004], [0, 0.384, z - 0.004], [0.36, 0, 0]);
  }
  for (const side of [-1, 1]) {
    fittings.box('#152334', [0.009, 0.032, 0.218], [side * 0.14, 0.321, 0]);
    for (let i = 0; i < 5; i++) {
      fittings.box('#28DEED', [0.004, 0.012, 0.018], [side * 0.146, 0.32, -0.082 + 0.024 * i]);
    }
    for (const z of [-0.157, 0.099]) {
      fittings.disk('#A5B5C3', 0.007, 0.004, [side * 0.085, 0.383, z], 'y', 10);
      fittings.disk('#111D2D', 0.0035, 0.002, [side * 0.085, 0.385, z], 'y', 6);
    }
    fittings.box('#333F4B', [0.012, 0.006, 0.28], [side * 0.139, 0.281, 0]);
    fittings.box('#FF691E', [0.009, 0.016, 0.068], [side * 0.142, 0.3, 0.058]);
    addModelPlate(bodyGroup, 'YQ  /  GO2', 0.092, [side * 0.1456, 0.322, 0.051], [0, side * Math.PI / 2, 0]);
  }
  fittings.disk('#425263', 0.039, 0.008, [0, 0.404, 0.2], 'y', 36);
  fittings.disk('#0A141A', 0.028, 0.004, [0, 0.41, 0.2], 'y', 36);
  fittings.mount(bodyGroup, finish);
  addModelPlate(bodyGroup, 'YQ  /  GO2', 0.126, [0, 0.3825, 0.08], [-Math.PI / 2, 0, Math.PI]);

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

  addStereoOptics(head, [[-0.05, 0.302, 0.386], [0.05, 0.302, 0.386]], 0.022, finish);
  const nose = new Hardware();
  for (let i = -2; i <= 2; i++) nose.box('#617683', [0.003, 0.017, 0.002], [i * 0.007, 0.302, 0.385]);
  for (const side of [-1, 1]) {
    nose.box('#1C2832', [0.002, 0.006, 0.076], [side * 0.108, 0.299, 0.305]);
    nose.disk('#495A68', 0.011, 0.006, [side * 0.108, 0.299, 0.319], 'x');
  }
  nose.mount(head, finish);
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
  const legs: RobotLeg[] = [];
  for (const z of [0.19, -0.19]) {
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.155, 0.281, z);
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.076, 32), carbonDark);
      drum.rotation.z = Math.PI / 2;
      drum.position.x = -side * 0.013;
      drum.castShadow = true;
      const thigh = new THREE.Mesh(new RoundedBoxGeometry(0.045, 0.158, 0.058, 2, 0.019), pearlWhite);
      thigh.position.set(side * 0.001, -0.079, 0);
      thigh.castShadow = true;
      const thighKit = new Hardware();
      thighKit.hub(side * 0.026, 0, 0, 0.05, side, 6);
      thighKit.box('#3E505F', [0.003, 0.065, 0.014], [side * 0.024, -0.087, 0]);
      thighKit.box('#F05E1B', [0.003, 0.028, 0.008], [side * 0.026, -0.104, 0]);
      thighKit.mount(hip, finish);
      hip.add(drum, thigh);
      const knee = new THREE.Group();
      knee.position.y = -0.158;
      const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.056, 24), orangeAccent);
      motor.rotation.z = Math.PI / 2;
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.011, 0.162, 12), carbonDark);
      shin.position.set(0, -0.081, 0);
      shin.castShadow = true;
      const lower = new Hardware();
      lower.hub(side * 0.029, 0, 0, 0.029, side);
      lower.disk('#677785', 0.018, 0.012, [0, -0.124, 0], 'y');
      lower.cable('#131B25', 0.0045, [[0, -0.016, -0.018], [0, -0.056, -0.025], [0, -0.128, -0.012]]);
      lower.mount(knee, finish);
      knee.add(motor, shin);
      const ankle = new THREE.Group();
      ankle.position.y = -0.162;
      const paw = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 10), rubberPaw);
      paw.scale.set(0.94, 0.7, 1.12);
      paw.castShadow = true;
      ankle.add(paw);
      knee.add(ankle);
      hip.add(knee);
      bodyGroup.add(hip);
      const shadow = makeContactShadowMesh(0.075, 0.079, 0.98, 0.013);
      root.add(shadow);
      legs.push({ hip, knee, ankle, soleHeight: 0.021, shadow });
    }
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

  return { root, bodyGroup, head, legs, cargo: cargoGrp, guardArc, photoFlash, heading: arrowMesh };
}
