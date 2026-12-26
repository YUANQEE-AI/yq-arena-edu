import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { SceneAnchor } from '@yq-edu/shared';
import type { SceneDefinition, SceneProp } from '@yq-edu/sim-engine';
import { addBookcase, addLivingWindow, addPondGarden, addRoofEquipment } from './scene-details';
import {
  createBarkTexture,
  createBuildingFacadePbrSet,
  createCardboardTexture,
  createFoliageTexture,
  createSignboardTexture,
  createSurfaceBump,
  createTrackTexture,
  createWorkbenchMatPbrSet,
  makeContactShadowMesh,
  registerWorldLabel,
  type LabelAnchorEntry,
} from './scene-textures';

/**
 * 构建高逼真度模块化 3D 场景道具：
 * - 建筑（1/2号楼、教学楼、科创中心）：PBR 玻璃反射外立面 + 3D 立体阳台与玻璃护栏 + 屋顶设备间与冷却风扇
 * - 门岗：石材立柱 + 暖木格栅悬挑雨棚 + 环视玻璃保安岗亭（含室内桌椅屏幕剪影）+ 道闸 + 车牌识别立柱 + 防撞柱
 * - 树木：真实树皮纹理主干与分枝 + 斑驳叶簇内胆（外层叠加 Spark.js 体积高斯溅射叶冠）
 * - 非机动车棚：弧形拱顶钢架 + 透光阳光板 + 充电桩灯带 + 4 辆细节电动单车
 * - 障碍物：欧标木托盘 + 倒角瓦楞快递纸箱 / 双反光条雪糕筒
 */
export function addRealisticProp(
  threeScene: THREE.Scene,
  p: SceneProp,
  isTable: boolean,
  labelEntries: LabelAnchorEntry[],
): void {
  const mat = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.72, metalness: 0.05 });
  const acc = new THREE.MeshStandardMaterial({
    color: p.accentColor ?? '#64748B',
    roughness: 0.45,
    metalness: 0.25,
  });

  // ==================== 1. 小区门岗 ====================
  if (p.kind === 'gate') {
    const g = new THREE.Group();
    const w = p.size[0];
    const h = p.size[1];

    const plinthMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.65, metalness: 0.2 });
    const stoneMat = new THREE.MeshPhysicalMaterial({ color: '#475569', roughness: 0.62, metalness: 0.12 });
    const woodSoffit = new THREE.MeshStandardMaterial({ color: '#9C6B3F', roughness: 0.78 });
    const steelBrushed = new THREE.MeshStandardMaterial({ color: '#CBD5E1', metalness: 0.78, roughness: 0.28 });

    // 双石材倒角门柱 + 嵌入式暖光灯带
    for (const side of [-1, 1]) {
      const px = (side * w) / 2;
      const plinth = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.34, 0.5, 2, 0.03), plinthMat);
      plinth.position.set(px, 0.17, 0);
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      g.add(plinth);

      const col = new THREE.Mesh(new RoundedBoxGeometry(0.38, h, 0.38, 2, 0.02), stoneMat);
      col.position.set(px, h / 2 + 0.14, 0);
      col.castShadow = true;
      col.receiveShadow = true;
      g.add(col);

      const led = new THREE.Mesh(
        new THREE.BoxGeometry(0.035, h * 0.72, 0.035),
        new THREE.MeshBasicMaterial({ color: '#FEF3C7' }),
      );
      led.position.set(px, h / 2 + 0.14, -0.185);
      g.add(led);
    }

    // 悬挑钢结构雨棚 + 底部暖木格栅天花 + 哑光暖铜橙腰线
    const gateRoofMat = new THREE.MeshPhysicalMaterial({
      color: p.accentColor === '#0E3386' ? '#243B55' : (p.accentColor ?? '#243B55'),
      roughness: 0.36,
      metalness: 0.28,
      clearcoat: 0.45,
    });
    const canopy = new THREE.Mesh(new RoundedBoxGeometry(w + 1.12, 0.22, 1.18, 3, 0.03), gateRoofMat);
    canopy.position.set(0, h + 0.26, 0);
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    g.add(canopy);

    const soffit = new THREE.Mesh(new THREE.BoxGeometry(w + 0.9, 0.04, 1.0), woodSoffit);
    soffit.position.set(0, h + 0.15, 0);
    g.add(soffit);

    for (const sx of [-0.9, 0, 0.9]) {
      const spot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.055, 0.02, 12),
        new THREE.MeshBasicMaterial({ color: '#FFFBEB' }),
      );
      spot.position.set(sx, h + 0.128, 0);
      g.add(spot);
    }

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(w + 1.15, 0.075, 1.22),
      new THREE.MeshPhysicalMaterial({ color: '#D4622B', roughness: 0.36, metalness: 0.22, clearcoat: 0.45 }),
    );
    trim.position.set(0, h + 0.165, 0);
    g.add(trim);

    // 高清发光门头实体铭牌
    if (p.label) {
      const signTex = createSignboardTexture(p.label, '#1B314B', '#FFFFFF', '#FDBA74');
      const signMat = new THREE.MeshPhysicalMaterial({
        map: signTex,
        roughness: 0.28,
        metalness: 0.12,
        clearcoat: 0.65,
      });
      const signFront = new THREE.Mesh(new THREE.BoxGeometry(Math.min(w + 0.38, 2.6), 0.64, 0.12),
        [gateRoofMat, gateRoofMat, gateRoofMat, gateRoofMat, signMat, signMat]);
      signFront.position.set(0, h + 0.64, 0);
      signFront.castShadow = true;
      g.add(signFront);
    }

    // 现代环视玻璃保安岗亭（含室内工作台/显示器剪影与空调外机）
    const booth = new THREE.Group();
    const boothPad = new THREE.Mesh(new RoundedBoxGeometry(1.12, 0.08, 1.08, 2, 0.02), plinthMat);
    boothPad.position.y = 0.04;
    const boothBase = new THREE.Mesh(new RoundedBoxGeometry(0.98, 0.72, 0.94, 2, 0.03), new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.45, metalness: 0.2 }));
    boothBase.position.y = 0.44;
    boothBase.castShadow = true;
    booth.add(boothPad, boothBase);

    // 室内深色桌台 + 监控屏
    const desk = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.06, 0.32), woodSoffit);
    desk.position.set(0, 0.84, -0.18);
    const mon = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, 0.03), new THREE.MeshStandardMaterial({ color: '#0F172A', emissive: '#1D4ED8', emissiveIntensity: 0.35 }));
    mon.position.set(0.06, 0.97, -0.2);
    booth.add(desk, mon);

    // 环绕高透反光玻璃窗
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#7BB6E0',
      roughness: 0.08,
      metalness: 0.18,
      // 使用环境反光和透明度，避免为单块岗亭玻璃再绘制一次完整场景。
      clearcoat: 0.8,
      depthWrite: false,
      transparent: true,
      opacity: 0.46,
    });
    const glassBox = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.62, 0.9), glassMat);
    glassBox.position.y = 1.1;
    booth.add(glassBox);

    // 四角金属窗框立柱
    for (const cx of [-0.47, 0.47]) {
      for (const cz of [-0.45, 0.45]) {
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.68, 0.055), plinthMat);
        mullion.position.set(cx, 1.12, cz);
        booth.add(mullion);
      }
    }

    const boothRoof = new THREE.Mesh(new RoundedBoxGeometry(1.24, 0.15, 1.2, 3, 0.03), gateRoofMat);
    boothRoof.position.y = 1.5;
    boothRoof.castShadow = true;
    const acBox = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.22, 0.14, 2, 0.015), new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.55 }));
    acBox.position.set(-0.56, 0.62, 0);
    booth.add(boothRoof, acBox);
    booth.position.set(-w / 2 - 0.78, 0, 0.05);
    g.add(booth);

    // 右侧智能道闸机 + 红白反光杆 + 车牌识别一体立柱 + 不锈钢防撞柱
    const barrierPed = new THREE.Mesh(
      new RoundedBoxGeometry(0.26, 0.82, 0.26, 3, 0.03),
      new THREE.MeshPhysicalMaterial({ color: '#F59E0B', roughness: 0.28, clearcoat: 0.6 }),
    );
    barrierPed.position.set(w / 2 - 0.34, 0.41, 0.28);
    barrierPed.castShadow = true;
    g.add(barrierPed);

    const armWhite = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.3 });
    const armRed = new THREE.MeshStandardMaterial({ color: '#DC2626', roughness: 0.3 });
    const segLen = (w - 0.92) / 6;
    for (let i = 0; i < 6; i++) {
      const seg = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, 0.08, 0.046),
        i % 2 === 0 ? armRed : armWhite,
      );
      seg.position.set(w / 2 - 0.48 - segLen * (i + 0.5), 0.74, 0.28);
      g.add(seg);
    }

    // 车牌识别 LED 立柱
    const lprPed = new THREE.Mesh(new RoundedBoxGeometry(0.22, 1.15, 0.18, 2, 0.02), plinthMat);
    lprPed.position.set(w / 2 + 0.42, 0.575, -0.32);
    lprPed.castShadow = true;
    const lprScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.24),
      new THREE.MeshBasicMaterial({ color: '#38BDF8' }),
    );
    lprScreen.position.set(w / 2 + 0.42, 0.78, -0.412);
    lprScreen.rotation.y = Math.PI;
    const lprCam = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.12, 12), steelBrushed);
    lprCam.rotation.x = Math.PI / 2;
    lprCam.position.set(w / 2 + 0.42, 1.14, -0.38);
    g.add(lprPed, lprScreen, lprCam);

    // 不锈钢防撞柱
    for (const bx of [-w / 2 + 0.38, w / 2 - 0.02]) {
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.56, 12), steelBrushed);
      bollard.position.set(bx, 0.28, -0.44);
      bollard.castShadow = true;
      const bBand = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.06, 12), new THREE.MeshBasicMaterial({ color: '#FACC15' }));
      bBand.position.set(bx, 0.46, -0.44);
      g.add(bollard, bBand);
    }

    g.add(makeContactShadowMesh(w * 0.9, 1.1, 0.48, 0.012));
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);

    if (p.label) {
      registerWorldLabel(threeScene, p.label, [p.position[0], h + 0.55, p.position[2] - 0.62], labelEntries, {
        bg: '#1E3A5F',
        fg: '#FFFFFF',
        border: '#FFFFFF',
        accentDot: '#FDBA74',
        priority: 3,
        kind: 'landmark',
      });
    }
    return;
  }

  // ==================== 2. 牌坊 / 拱门 ====================
  if (p.kind === 'arch') {
    const g = new THREE.Group();
    const w = p.size[0];
    const h = p.size[1];
    const baseMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.7 });
    for (const side of [-1, 1]) {
      const base = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.34, 0.46, 2, 0.03), baseMat);
      base.position.set((side * w) / 2, 0.17, 0);
      const col = new THREE.Mesh(new RoundedBoxGeometry(0.3, h, 0.3, 2, 0.025), mat);
      col.position.set((side * w) / 2, h / 2 + 0.12, 0);
      col.castShadow = true;
      g.add(base, col);
    }
    const beam1 = new THREE.Mesh(new RoundedBoxGeometry(w + 0.7, 0.28, 0.44, 2, 0.025), mat);
    beam1.position.set(0, h + 0.12, 0);
    beam1.castShadow = true;
    const roof = new THREE.Mesh(new RoundedBoxGeometry(w + 1.12, 0.2, 0.8, 3, 0.04), acc);
    roof.position.set(0, h + 0.4, 0);
    roof.castShadow = true;
    g.add(beam1, roof);

    if (p.label) {
      const signTex = createSignboardTexture(p.label, p.color, '#FFFFFF', '#FDE68A');
      const plaque = new THREE.Mesh(
        new RoundedBoxGeometry(Math.min(w, 2.3), 0.48, 0.12, 2, 0.02),
        new THREE.MeshPhysicalMaterial({ map: signTex, roughness: 0.3, clearcoat: 0.5 }),
      );
      plaque.position.set(0, h + 0.16, -0.24);
      g.add(plaque);
    }
    g.add(makeContactShadowMesh(w * 0.75, 0.85, 0.44, 0.012));
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);

    if (p.label) {
      registerWorldLabel(threeScene, p.label, [p.position[0], h + 1.18, p.position[2]], labelEntries, {
        bg: '#0E3386',
        fg: '#FFFFFF',
        border: '#FFFFFF',
        accentDot: '#FDE68A',
        priority: 3,
        kind: 'landmark',
      });
    }
    return;
  }

  // ==================== 3. 高逼真玻璃幕墙建筑（带 3D 阳台、女儿墙与空调机箱） ====================
  if (p.kind === 'building') {
    const g = new THREE.Group();
    const [bw, bh, bd] = p.size;
    const floors = Math.max(2, Math.round(bh / 0.92));
    const cols = Math.max(3, Math.round(Math.max(bw, bd) / 1.48));
    const facadePbr = createBuildingFacadePbrSet(p.color, p.accentColor ?? '#0E3386', floors, cols);
    const facadeMat = new THREE.MeshStandardMaterial({
      map: facadePbr.map,
      bumpMap: facadePbr.bumpMap,
      bumpScale: 0.04,
      roughnessMap: facadePbr.roughnessMap,
      roughness: 0.95,
      metalness: 0.12,
    });
    const roofMat = new THREE.MeshStandardMaterial({ color: '#8A94A0', roughness: 0.88 });
    const concreteMat = new THREE.MeshStandardMaterial({ color: '#E2E0DB', roughness: 0.78 });
    const glassBalconyMat = new THREE.MeshPhysicalMaterial({
      color: '#93C5FD',
      roughness: 0.08,
      metalness: 0.15,
      transparent: true,
      opacity: 0.45,
      clearcoat: 1,
    });

    const body = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), [
      facadeMat,
      facadeMat,
      roofMat,
      roofMat,
      facadeMat,
      facadeMat,
    ]);
    body.position.y = bh / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    // 立体水平楼层挑檐腰线
    for (let fl = 1; fl <= floors; fl++) {
      const ly = bh * 0.21 + ((bh * 0.79) / floors) * fl;
      if (ly > bh - 0.12) continue;
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.1, 0.055, bd + 0.1), concreteMat);
      cornice.position.y = ly;
      g.add(cornice);
    }

    // 朝向中庭一侧增加 3D 悬挑玻璃阳台
    const facingSideX = p.position[0] < -3 ? 1 : p.position[0] > 3 ? -1 : 0;
    if (facingSideX !== 0 && bd >= 4) {
      const balCount = Math.min(3, Math.floor(bd / 2.4));
      for (let fl = 1; fl < floors; fl++) {
        const by = bh * 0.22 + ((bh * 0.78) / floors) * fl - 0.25;
        for (let i = 0; i < balCount; i++) {
          const bz = (i - (balCount - 1) / 2) * (bd / (balCount + 0.4));
          const slab = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.07, 1.15, 2, 0.015), concreteMat);
          slab.position.set(facingSideX * (bw / 2 + 0.14), by, bz);
          slab.castShadow = true;
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.28, 1.12), glassBalconyMat);
          rail.position.set(facingSideX * (bw / 2 + 0.28), by + 0.17, bz);
          const hand = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.03, 1.15), acc);
          hand.position.set(facingSideX * (bw / 2 + 0.28), by + 0.31, bz);
          g.add(slab, rail, hand);
        }
      }
    }

    // 四周中空屋顶女儿墙压顶 + 楼梯间屋顶房 + 带风扇格栅空调冷却机组
    const wallT = 0.18;
    const pH = 0.26;
    const pN = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.18, pH, wallT), acc);
    pN.position.set(0, bh + pH / 2, bd / 2);
    const pS = pN.clone(); pS.position.z = -bd / 2;
    const pE = new THREE.Mesh(new THREE.BoxGeometry(wallT, pH, bd + 0.18), acc);
    pE.position.set(bw / 2, bh + pH / 2, 0);
    const pW = pE.clone(); pW.position.x = -bw / 2;
    g.add(pN, pS, pE, pW);

    const penthouse = new THREE.Mesh(new RoundedBoxGeometry(bw * 0.55, 0.58, bd * 0.22, 2, 0.03), concreteMat);
    penthouse.position.set(0, bh + 0.29, -bd * 0.2);
    penthouse.castShadow = true;
    const hvac = new THREE.Mesh(new RoundedBoxGeometry(bw * 0.42, 0.34, bd * 0.18, 2, 0.02), new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.45, metalness: 0.4 }));
    hvac.position.set(0, bh + 0.17, bd * 0.2);
    const fanGrille = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 14), new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.7 }));
    fanGrille.position.set(0, bh + 0.35, bd * 0.2);
    g.add(penthouse, hvac, fanGrille);
    addRoofEquipment(g, bw, bh, bd);

    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);

    if (p.label) {
      registerWorldLabel(threeScene, p.label, [p.position[0], bh + 0.9, p.position[2]], labelEntries, {
        bg: '#1E293B',
        fg: '#FFFFFF',
        border: '#E2E8F0',
        priority: 2,
        kind: 'landmark',
      });
    }
    return;
  }

  // ==================== 4. 弧形阳光板非机动车棚 + 电动单车 ====================
  if (p.kind === 'bikeshed') {
    const g = new THREE.Group();
    const [sw, sh, sd] = p.size;
    const steelMat = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.38, metalness: 0.6 });
    const pad = new THREE.Mesh(
      new RoundedBoxGeometry(sw + 0.28, 0.07, sd + 0.28, 2, 0.02),
      new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.88 }),
    );
    pad.position.y = 0.035;
    pad.receiveShadow = true;
    g.add(pad);

    // 6 根钢立柱 + 弧形拱梁桁架
    for (const sx of [-sw / 2 + 0.14, 0, sw / 2 - 0.14]) {
      for (const sz of [-sd / 2 + 0.14, sd / 2 - 0.14]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, sh, 10), steelMat);
        col.position.set(sx, sh / 2, sz);
        col.castShadow = true;
        g.add(col);
      }
      const archCurve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(sx, sh, -sd / 2 - 0.12),
        new THREE.Vector3(sx, sh + 0.36, 0),
        new THREE.Vector3(sx, sh, sd / 2 + 0.12),
      );
      g.add(new THREE.Mesh(new THREE.TubeGeometry(archCurve, 14, 0.032, 8, false), steelMat));
    }

    // 半透明弧面阳光板棚顶
    const canopyGeo = new THREE.PlaneGeometry(sw + 0.32, sd + 0.24, 1, 16);
    canopyGeo.rotateX(-Math.PI / 2);
    const sheet = canopyGeo.getAttribute('position');
    for (let i = 0; i < sheet.count; i++) {
      const v = sheet.getZ(i) / (sd / 2 + 0.12);
      sheet.setY(i, 0.18 * (1 - v * v));
    }
    canopyGeo.computeVertexNormals();
    const canopyMat = new THREE.MeshPhysicalMaterial({
      color: '#93C5FD',
      roughness: 0.12,
      metalness: 0.08,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
      clearcoat: 0.9,
    });
    const canopy = new THREE.Mesh(canopyGeo, canopyMat);
    canopy.position.set(0, sh + 0.025, 0);
    canopy.castShadow = true;
    g.add(canopy);

    // 后排智能充电条（带绿色指示 LED）
    const charger = new THREE.Mesh(new RoundedBoxGeometry(sw - 0.35, 0.12, 0.08, 2, 0.015), new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.5 }));
    charger.position.set(0, 0.85, sd / 2 - 0.08);
    g.add(charger);
    for (let i = 0; i < 4; i++) {
      const bx = -sw / 2 + 0.46 + i * ((sw - 0.92) / 3);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.024, 6, 6), new THREE.MeshBasicMaterial({ color: i === 2 ? '#F59E0B' : '#22C55E' }));
      led.position.set(bx, 0.86, sd / 2 - 0.13);
      g.add(led);

      // 精细电动单车（轮胎 + 斜梁车架 + 坐垫 + 车把 + 车筐 + 大灯）
      const bg = new THREE.Group();
      const bikeCol = ['#0E3386', '#EA5B18', '#16A34A', '#334155'][i % 4];
      const fMat = new THREE.MeshPhysicalMaterial({ color: bikeCol, roughness: 0.3, clearcoat: 0.7 });
      const wMat = new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.9 });
      const wGeo = new THREE.TorusGeometry(0.165, 0.03, 8, 16);
      const wF = new THREE.Mesh(wGeo, wMat);
      wF.position.set(0, 0.2, -0.22);
      wF.rotation.y = Math.PI / 2;
      const wR = wF.clone();
      wR.position.z = 0.22;
      const body = new THREE.Mesh(new RoundedBoxGeometry(0.09, 0.18, 0.44, 2, 0.03), fMat);
      body.position.set(0, 0.36, 0.02);
      const seat = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.055, 0.16, 2, 0.02), wMat);
      seat.position.set(0, 0.51, 0.12);
      const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.38, 8), fMat);
      fork.position.set(0, 0.4, -0.18);
      fork.rotation.x = 0.2;
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.32, 8), steelMat);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, 0.59, -0.14);
      const basket = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.14), steelMat);
      basket.position.set(0, 0.48, -0.27);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), new THREE.MeshBasicMaterial({ color: '#FEF3C7' }));
      lamp.position.set(0, 0.52, -0.22);
      bg.add(wF, wR, body, seat, fork, bar, basket, lamp);
      bg.position.set(bx, 0, 0);
      g.add(bg);
    }

    g.add(makeContactShadowMesh(sw * 0.65, sd * 0.72, 0.42, 0.012));
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);

    if (p.label) {
      registerWorldLabel(threeScene, p.label, [p.position[0], sh + 0.62, p.position[2]], labelEntries, {
        bg: '#FFFFFF',
        fg: '#0F172A',
        border: '#475569',
        priority: 2,
        kind: 'landmark',
      });
    }
    return;
  }

  // ==================== 5. 有机多枝乔木（树皮纹理 + 分枝 + 斑驳叶片内胆，外层叠加 Spark 3DGS） ====================
  if (p.kind === 'tree') {
    const g = new THREE.Group();
    const h = p.size[1];
    const barkPbr = createBarkTexture();
    const folPbr = createFoliageTexture();
    const barkMat = new THREE.MeshStandardMaterial({
      map: barkPbr.map,
      bumpMap: barkPbr.bumpMap,
      bumpScale: 0.04,
      roughness: 0.94,
    });
    const pit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.48, 0.52, 0.09, 12),
      new THREE.MeshStandardMaterial({ color: '#BCB7AC', roughness: 0.9 }),
    );
    pit.position.y = 0.045;
    pit.receiveShadow = true;
    const soil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.4, 0.1, 12),
      new THREE.MeshStandardMaterial({ color: '#5A422E', roughness: 0.96 }),
    );
    soil.position.y = 0.05;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.145, h * 0.52, 10), barkMat);
    trunk.position.y = h * 0.26;
    trunk.castShadow = true;
    g.add(pit, soil, trunk);

    // 3 根自然斜分枝
    for (const [ang, len] of [[0.4, 0.48], [2.4, 0.44], [4.4, 0.46]] as const) {
      const br = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.055, len, 7), barkMat);
      br.position.set(Math.cos(ang) * 0.14, h * 0.52, Math.sin(ang) * 0.14);
      br.rotation.z = -Math.cos(ang) * 0.58;
      br.rotation.x = Math.sin(ang) * 0.58;
      br.castShadow = true;
      g.add(br);
    }

    // 实体叶簇内胆（与 Spark.js 外围体积高斯溅射无缝融合并产生真实投射阴影）
    const baseCol = new THREE.Color(p.color);
    const puffs: Array<[number, number, number, number, number]> = [
      [0, h * 0.68, 0, p.size[0] * 0.42, 0],
      [-0.22, h * 0.58, 0.16, p.size[0] * 0.28, -0.05],
      [0.22, h * 0.6, -0.15, p.size[0] * 0.3, 0.04],
      [0.04, h * 0.84, 0.04, p.size[0] * 0.26, 0.08],
    ];
    for (const [ox, oy, oz, rad, lightDelta] of puffs) {
      const puffMat = new THREE.MeshStandardMaterial({
        map: folPbr.map,
        bumpMap: folPbr.bumpMap,
        bumpScale: 0.05,
        color: baseCol.clone().offsetHSL(0, 0.02, lightDelta),
        roughness: 0.88,
      });
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(rad, 1), puffMat);
      puff.position.set(ox, oy, oz);
      puff.castShadow = true;
      puff.receiveShadow = true;
      g.add(puff);
    }
    g.add(makeContactShadowMesh(p.size[0] * 0.95, p.size[0] * 0.95, 0.45, 0.012));
    g.position.set(p.position[0], p.position[1], p.position[2]);
    threeScene.add(g);
    return;
  }

  // ==================== 6. 鹅颈 LED 庭院路灯（TubeGeometry 弯臂 + 地面光斑） ====================
  if (p.kind === 'lamp') {
    const g = new THREE.Group();
    const h = p.size[1];
    const poleMat = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.4, metalness: 0.62 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 0.26, 8), poleMat);
    base.position.y = 0.13;
    base.castShadow = true;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.056, h - 0.18, 10), poleMat);
    pole.position.y = (h - 0.18) / 2;
    pole.castShadow = true;
    const neck = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, h - 0.2, 0),
      new THREE.Vector3(0.06, h + 0.08, 0),
      new THREE.Vector3(0.32, h + 0.08, 0),
    ]);
    g.add(base, pole, new THREE.Mesh(new THREE.TubeGeometry(neck, 12, 0.022, 8, false), poleMat));
    const head = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.065, 0.14, 2, 0.018), poleMat);
    head.position.set(0.34, h + 0.06, 0);
    const lens = new THREE.Mesh(
      new THREE.PlaneGeometry(0.18, 0.09),
      new THREE.MeshBasicMaterial({ color: '#FEF3C7', side: THREE.DoubleSide }),
    );
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0.34, h + 0.025, 0);
    g.add(head, lens);
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  // ==================== 7. 升旗台与国旗 ====================
  if (p.kind === 'flagpole') {
    const g = new THREE.Group();
    const step1 = new THREE.Mesh(new RoundedBoxGeometry(1.22, 0.22, 1.22, 2, 0.025), new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.72 }));
    step1.position.y = 0.11;
    step1.receiveShadow = true;
    const step2 = new THREE.Mesh(new RoundedBoxGeometry(0.88, 0.24, 0.88, 2, 0.025), new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.65 }));
    step2.position.y = 0.34;
    step2.castShadow = true;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.052, p.size[1], 12), new THREE.MeshStandardMaterial({ color: '#E2E8F0', metalness: 0.85, roughness: 0.2 }));
    pole.position.y = p.size[1] / 2;
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 12), new THREE.MeshStandardMaterial({ color: '#F59E0B', metalness: 0.85, roughness: 0.18 }));
    finial.position.y = p.size[1] + 0.04;
    const flag = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.6, 0.02), acc);
    flag.position.set(0.5, p.size[1] - 0.36, 0);
    flag.castShadow = true;
    g.add(step1, step2, pole, finial, flag);
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  // ==================== 8. 消防栓 + 黄黑防撞护栏 ====================
  if (p.kind === 'hydrant') {
    const g = new THREE.Group();
    const metalRed = new THREE.MeshPhysicalMaterial({ color: '#C9402C', roughness: 0.32, metalness: 0.35, clearcoat: 0.55 });
    const brass = new THREE.MeshStandardMaterial({ color: '#D97706', metalness: 0.82, roughness: 0.28 });
    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.07, 8), new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.6, roughness: 0.45 }));
    flange.position.y = 0.035;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.135, p.size[1] * 0.82, 16), metalRed);
    barrel.position.y = p.size[1] * 0.44;
    barrel.castShadow = true;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), metalRed);
    cap.position.y = p.size[1] * 0.85;
    const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.06, 5), brass);
    nut.position.y = p.size[1] * 0.99;
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.34, 12), brass);
    nozzle.rotation.z = Math.PI / 2;
    nozzle.position.y = p.size[1] * 0.56;
    const guardCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.3, 0, 0.28),
      new THREE.Vector3(-0.3, 0.38, 0.28),
      new THREE.Vector3(0.3, 0.38, 0.28),
      new THREE.Vector3(0.3, 0, 0.28),
    ]);
    g.add(flange, barrel, cap, nut, nozzle, new THREE.Mesh(new THREE.TubeGeometry(guardCurve, 14, 0.025, 8, false), new THREE.MeshStandardMaterial({ color: '#F59E0B', roughness: 0.4 })));
    g.add(makeContactShadowMesh(0.36, 0.36, 0.42, 0.012));
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    if (p.label) {
      registerWorldLabel(threeScene, p.label, [p.position[0], p.size[1] + 0.55, p.position[2]], labelEntries, {
        bg: '#FEF2F2',
        fg: '#991B1B',
        border: '#DC2626',
        accentDot: '#DC2626',
        priority: 1,
        kind: 'point',
      });
    }
    return;
  }

  // ==================== 9. 花坛（石材压顶 + 灌木 + 鲜花）或木条公园长椅 ====================
  if (p.kind === 'bench') {
    const g = new THREE.Group();
    const [bw, bh, bd] = p.size;
    const isPlanter = p.color.toLowerCase().includes('6e9a') || p.color.toLowerCase().includes('5b9a');
    if (isPlanter) {
      const curb = new THREE.Mesh(
        new RoundedBoxGeometry(bw, bh * 0.68, bd, 2, 0.03),
        new THREE.MeshStandardMaterial({ color: '#C9C4B8', roughness: 0.85 }),
      );
      curb.position.y = bh * 0.34;
      curb.castShadow = true;
      curb.receiveShadow = true;
      const coping = new THREE.Mesh(
        new RoundedBoxGeometry(bw + 0.08, 0.06, bd + 0.08, 2, 0.02),
        new THREE.MeshStandardMaterial({ color: '#DDD8CE', roughness: 0.72 }),
      );
      coping.position.y = bh * 0.68;
      const soil = new THREE.Mesh(
        new THREE.BoxGeometry(bw - 0.14, 0.05, bd - 0.14),
        new THREE.MeshStandardMaterial({ color: '#533E2B', roughness: 0.96 }),
      );
      soil.position.y = bh * 0.71;
      const folPbr = createFoliageTexture();
      g.add(curb, coping, soil);
      for (const ox of [-bw * 0.25, 0, bw * 0.25]) {
        const bush = new THREE.Mesh(
          new THREE.IcosahedronGeometry(Math.min(bw, bd) * 0.26, 1),
          new THREE.MeshStandardMaterial({
            map: folPbr.map,
            bumpMap: folPbr.bumpMap,
            bumpScale: 0.04,
            color: p.color,
            roughness: 0.88,
          }),
        );
        bush.position.set(ox, bh * 0.86, 0);
        bush.castShadow = true;
        g.add(bush);
      }
      g.add(makeContactShadowMesh(bw * 0.68, bd * 0.75, 0.45, 0.012));
    } else {
      const castIron = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.48, metalness: 0.65 });
      // 用局部横向坐标搭建长椅，再朝步道旋转。纵向长椅的座深取短边。
      const length = Math.max(bw, bd);
      const depth = Math.min(bw, bd);
      g.rotation.y = bw > bd ? (p.position[2] > 0 ? Math.PI : 0) : Math.sign(p.position[0]) * Math.PI / 2;
      const slatGeo = new RoundedBoxGeometry(length, 0.04, depth * 0.2, 1, 0.009);
      for (const i of [-1.5, -0.5, 0.5, 1.5]) {
        const slat = new THREE.Mesh(slatGeo, mat);
        slat.position.set(0, bh - 0.02, i * depth * 0.245);
        slat.castShadow = true;
        g.add(slat);
      }
      for (const dy of [0.13, 0.26]) {
        const back = new THREE.Mesh(slatGeo, mat);
        back.rotation.x = Math.PI / 2 - 0.09;
        back.position.set(0, bh + dy, -depth * 0.39 - dy * 0.09);
        back.castShadow = true;
        g.add(back);
      }
      for (const sx of [-1, 1]) {
        const x = sx * (length / 2 - 0.14);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, bh - 0.04, depth * 0.8), castIron);
        leg.position.set(x, (bh - 0.04) / 2, 0);
        const support = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.38, 0.045), castIron);
        support.position.set(x, bh + 0.1, -depth * 0.36);
        g.add(leg, support);
      }
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'signpost') {
    const g = new THREE.Group();
    const footing = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.08, 10), new THREE.MeshStandardMaterial({ color: '#94A3B8', roughness: 0.8 }));
    footing.position.y = 0.04;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, p.size[1], 10), new THREE.MeshStandardMaterial({ color: '#64748B', metalness: 0.65, roughness: 0.28 }));
    post.position.y = p.size[1] / 2;
    post.castShadow = true;
    const tex = createSignboardTexture(p.label ?? '提示', p.color, '#FFFFFF', '#FFFFFF');
    const board = new THREE.Mesh(new RoundedBoxGeometry(0.82, 0.3, 0.055, 2, 0.012), new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.32, clearcoat: 0.5 }));
    board.position.y = p.size[1] - 0.06;
    board.castShadow = true;
    g.add(footing, post, board);
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    if (p.label) {
      registerWorldLabel(threeScene, p.label, [p.position[0], p.size[1] + 0.48, p.position[2]], labelEntries, {
        bg: p.color,
        fg: '#FFFFFF',
        border: '#FFFFFF',
        priority: 1,
        kind: 'point',
      });
    }
    return;
  }

  if (p.kind === 'track') {
    const granules = createSurfaceBump();
    granules.repeat.set(16, 8);
    const track = new THREE.Mesh(
      new THREE.PlaneGeometry(p.size[0], p.size[2]),
      new THREE.MeshStandardMaterial({
        map: createTrackTexture(p.color, p.accentColor ?? '#5B9A68'), alphaTest: 0.5, roughness: 0.94,
        bumpMap: granules, bumpScale: 0.0008,
      }),
    );
    track.rotation.x = -Math.PI / 2;
    track.position.set(...p.position);
    track.receiveShadow = true;
    threeScene.add(track);
    return;
  }

  if (p.kind === 'shelf') {
    const g = new THREE.Group();
    const [sw, sh, sd] = p.size;
    const cardTex = createCardboardTexture();
    const cardMat = new THREE.MeshStandardMaterial({ map: cardTex, roughness: 0.78 });
    const guardYellow = new THREE.MeshStandardMaterial({ color: '#EAB308', roughness: 0.4 });
    for (const sx of [-sw / 2 + 0.04, sw / 2 - 0.04]) {
      for (const sz of [-sd / 2 + 0.04, sd / 2 - 0.04]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, sh, 0.06), mat);
        post.position.set(sx, sh / 2, sz);
        post.castShadow = true;
        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.24, 0.09), guardYellow);
        guard.position.set(sx, 0.12, sz);
        g.add(post, guard);
      }
    }
    const levels = [0.22, sh * 0.52, sh * 0.86];
    const binColors = [p.accentColor ?? '#2563EB', '#D97706', '#059669'];
    levels.forEach((ly, li) => {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.065, sd), acc);
      deck.position.y = ly;
      deck.castShadow = true;
      deck.receiveShadow = true;
      g.add(deck);
      const count = Math.max(2, Math.round(Math.max(sw, sd) / 0.85));
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0 : -0.38 + (i / (count - 1)) * 0.76;
        const alongX = sw > sd;
        const bw = alongX ? 0.48 : sw * 0.76;
        const bd = alongX ? sd * 0.76 : 0.55;
        const bh = 0.28 + ((i + li) % 2) * 0.1;
        const cargo = new THREE.Mesh(
          new RoundedBoxGeometry(bw, bh, bd, 2, 0.015),
          (i + li) % 3 === 0 ? new THREE.MeshPhysicalMaterial({ color: binColors[(i + li) % binColors.length], roughness: 0.4, clearcoat: 0.4 }) : cardMat,
        );
        cargo.position.set(alongX ? t * sw : 0, ly + 0.035 + bh / 2, alongX ? 0 : t * sd);
        cargo.castShadow = true;
        g.add(cargo);
      }
    });
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'conveyor') {
    const g = new THREE.Group();
    const [cw, ch, cd] = p.size;
    const belt = new THREE.Mesh(new THREE.BoxGeometry(cw, ch * 0.36, cd * 0.82), new THREE.MeshStandardMaterial({ color: '#1F2937', roughness: 0.85 }));
    belt.position.y = isTable ? ch * 0.5 : ch * 0.86;
    belt.receiveShadow = true;
    const railMat = new THREE.MeshStandardMaterial({ color: '#94A3B8', metalness: 0.75, roughness: 0.28 });
    const railL = new THREE.Mesh(new RoundedBoxGeometry(cw + 0.01, ch * 0.52, cd * 0.11, 2, 0.008), railMat);
    railL.position.set(0, belt.position.y, cd * 0.45);
    const railR = railL.clone();
    railR.position.z = -cd * 0.45;
    g.add(belt, railL, railR);
    // 传送带辊筒批量绘制，缩小版嵌入台面，不抬高抓取平面。
    const count = isTable ? 26 : 32;
    const pitch = cw / count;
    const radius = Math.min(pitch * 0.44, ch * 0.38);
    const rollers = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(radius, radius, cd * 0.76, 12), railMat, count,
    );
    const transform = new THREE.Matrix4().makeRotationX(Math.PI / 2);
    for (let i = 0; i < count; i++) {
      transform.setPosition(-cw / 2 + (i + 0.5) * pitch, belt.position.y + ch * 0.18, 0);
      rollers.setMatrixAt(i, transform);
    }
    rollers.receiveShadow = true;
    g.add(rollers);
    if (!isTable) {
      const capMat = new THREE.MeshStandardMaterial({ color: '#FFB32D', roughness: 0.44 });
      for (const side of [-1, 1]) {
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.065, ch * 0.52, cd), capMat);
        cap.position.set(side * (cw / 2 + 0.03), belt.position.y, 0);
        g.add(cap);
      }
      for (const lx of [-cw * 0.42, 0, cw * 0.42]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, ch * 0.78, cd * 0.86), mat);
        leg.position.set(lx, ch * 0.39, 0);
        g.add(leg);
      }
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'wall') {
    const g = new THREE.Group();
    const [ww, wh, wd] = p.size;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, wh, wd), mat);
    wall.position.y = wh / 2;
    wall.receiveShadow = true;
    wall.castShadow = true;
    const baseboard = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.02, 0.18, wd + 0.04), new THREE.MeshStandardMaterial({ color: '#64748B', roughness: 0.7 }));
    baseboard.position.y = 0.09;
    g.add(wall, baseboard);
    if (!p.label && ww > 6 && wh >= 2.6) addLivingWindow(g, wd);
    if (p.label) {
      const signTex = createSignboardTexture(p.label, '#0E3386', '#FFFFFF', '#FDBA74');
      const plaque = new THREE.Mesh(
        new RoundedBoxGeometry(Math.min(ww * 0.46, 4.2), 0.76, wd + 0.1, 2, 0.025),
        new THREE.MeshPhysicalMaterial({ map: signTex, roughness: 0.3, clearcoat: 0.6 }),
      );
      plaque.position.set(0, wh * 0.68, 0);
      g.add(plaque);
      registerWorldLabel(threeScene, p.label, [p.position[0], wh + 0.72, p.position[2]], labelEntries, {
        bg: '#0E3386',
        fg: '#FFFFFF',
        border: '#FFFFFF',
        priority: 3,
        kind: 'landmark',
      });
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'sofa') {
    const g = new THREE.Group();
    const [sw, sh, sd] = p.size;
    const base = new THREE.Mesh(new RoundedBoxGeometry(sw, sh * 0.46, sd, 3, 0.06), mat);
    base.position.y = sh * 0.28;
    base.castShadow = true;
    const back = new THREE.Mesh(new RoundedBoxGeometry(sw * 0.28, sh * 0.88, sd, 3, 0.07), mat);
    back.position.set(-sw * 0.35, sh * 0.56, 0);
    back.castShadow = true;
    g.add(base, back);
    for (let i = -1; i <= 1; i++) {
      const cushion = new THREE.Mesh(new RoundedBoxGeometry(sw * 0.68, 0.14, sd * 0.29, 3, 0.045), mat);
      cushion.position.set(0.08, sh * 0.52, i * sd * 0.31);
      cushion.castShadow = true;
      g.add(cushion);
    }
    for (const sz of [-sd * 0.46, sd * 0.46]) {
      const arm = new THREE.Mesh(new RoundedBoxGeometry(sw * 0.94, sh * 0.62, 0.17, 3, 0.045), mat);
      arm.position.set(0.02, sh * 0.42, sz);
      g.add(arm);
    }
    for (const pz of [-sd * 0.28, sd * 0.28]) {
      const pillow = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.32, 0.32, 3, 0.05), acc);
      pillow.position.set(-sw * 0.14, sh * 0.68, pz);
      pillow.rotation.z = -0.25;
      g.add(pillow);
    }
    g.add(makeContactShadowMesh(sw * 0.68, sd * 0.58, 0.42, 0.012));
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'bookshelf') {
    const g = new THREE.Group();
    addBookcase(g, p.size, p.color);
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'table') {
    const g = new THREE.Group();
    const [tw, th, td] = p.size;
    if (isTable) {
      const pbr = createWorkbenchMatPbrSet(p.color.toLowerCase().includes('d7b9'), tw);
      const sideMat = new THREE.MeshStandardMaterial({ color: p.accentColor ?? '#475569', roughness: 0.45, metalness: 0.4 });
      const topMat = new THREE.MeshStandardMaterial({
        map: pbr.map,
        bumpMap: pbr.bumpMap,
        bumpScale: 0.008,
        roughnessMap: pbr.roughnessMap,
        roughness: 0.9,
      });
      const top = new THREE.Mesh(new THREE.BoxGeometry(tw, th, td), [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
      top.position.y = p.position[1];
      top.receiveShadow = true;
      top.castShadow = true;
      g.add(top);
      g.position.set(p.position[0], 0, p.position[2]);
      threeScene.add(g);
      return;
    }
    const top = new THREE.Mesh(new RoundedBoxGeometry(tw, 0.08, td, 3, 0.02), mat);
    top.position.y = th;
    top.castShadow = true;
    top.receiveShadow = true;
    g.add(top);
    for (const lx of [-tw * 0.42, tw * 0.42]) {
      for (const lz of [-td * 0.38, td * 0.38]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.022, th, 10), acc);
        leg.position.set(lx, th / 2, lz);
        leg.castShadow = true;
        g.add(leg);
      }
    }
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.09, 12), new THREE.MeshPhysicalMaterial({ color: '#F8FAFC', roughness: 0.16, clearcoat: 1 }));
    cup.position.set(tw * 0.24, th + 0.085, td * 0.12);
    g.add(cup);
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'plant') {
    const g = new THREE.Group();
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.17, 0.39, 14), new THREE.MeshStandardMaterial({ color: p.accentColor ?? '#B8724B', roughness: 0.72 }));
    pot.position.y = 0.195;
    pot.castShadow = true;
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.04, 12), new THREE.MeshStandardMaterial({ color: '#4B3621', roughness: 0.96 }));
    soil.position.y = 0.39;
    g.add(pot, soil);
    const folPbr = createFoliageTexture();
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const leaf = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.18, 1),
        new THREE.MeshStandardMaterial({ map: folPbr.map, color: p.color, roughness: 0.8 }),
      );
      leaf.scale.set(0.55, 1.45, 0.85);
      leaf.position.set(Math.cos(ang) * 0.14, 0.66 + (i % 2) * 0.15, Math.sin(ang) * 0.14);
      leaf.rotation.set(Math.sin(ang) * 0.35, ang, Math.cos(ang) * 0.35);
      leaf.castShadow = true;
      g.add(leaf);
    }
    g.add(makeContactShadowMesh(0.32, 0.32, 0.4, 0.012));
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'pond') {
    const g = new THREE.Group();
    const [pw, , pd] = p.size;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(pw * 0.56, pw * 0.6, 0.1, 24), new THREE.MeshStandardMaterial({ color: '#9CA3AF', roughness: 0.82 }));
    rim.scale.set(1, 1, pd / pw);
    rim.position.y = 0.05;
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(pw * 0.5, pw * 0.5, 0.08, 24),
      new THREE.MeshPhysicalMaterial({
        color: '#178F9C',
        roughness: 0.26,
        metalness: 0.12,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.84,
      }),
    );
    water.scale.set(1, 1, pd / pw);
    water.position.y = 0.065;
    g.add(rim, water);
    addPondGarden(g, pw, pd);
    for (const [lx, lz, lr] of [[-0.45, 0.25, 0.22], [0.38, -0.18, 0.18], [0.1, 0.32, 0.15]]) {
      const pad = new THREE.Mesh(new THREE.CircleGeometry(lr, 16), new THREE.MeshStandardMaterial({ color: '#16A34A', roughness: 0.58 }));
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(lx, 0.11, lz);
      g.add(pad);
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'gazebo') {
    const g = new THREE.Group();
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(p.size[0] * 0.72, p.size[0] * 0.8, 0.2, 8), new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.84 }));
    dais.position.y = 0.1;
    dais.receiveShadow = true;
    const roof1 = new THREE.Mesh(new THREE.ConeGeometry(p.size[0] * 0.86, 0.68, 8), mat);
    roof1.position.y = 2.04;
    roof1.castShadow = true;
    const roof2 = new THREE.Mesh(new THREE.ConeGeometry(p.size[0] * 0.44, 0.46, 8), mat);
    roof2.position.y = 2.52;
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 12), new THREE.MeshStandardMaterial({ color: '#F59E0B', metalness: 0.85, roughness: 0.2 }));
    finial.position.y = 2.78;
    g.add(dais, roof1, roof2, finial);
    const ridge = new THREE.MeshStandardMaterial({ color: '#703F2D', roughness: 0.62 });
    for (const [top, height, radius] of [[2.38, 0.68, p.size[0] * 0.86], [2.75, 0.46, p.size[0] * 0.44]]) {
      const slant = Math.hypot(radius, height);
      const ribs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.021, 0.036, slant, 7), ridge, 8);
      const axis = new THREE.Vector3(0, 1, 0);
      const transform = new THREE.Object3D();
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        const x = Math.sin(a) * radius;
        const z = Math.cos(a) * radius;
        transform.position.set(x / 2, top - height / 2, z / 2);
        transform.quaternion.setFromUnitVectors(axis, new THREE.Vector3(-x, height, -z).normalize());
        transform.updateMatrix();
        ribs.setMatrixAt(i, transform.matrix);
      }
      const eave = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius + 0.022, 0.065, 8), ridge);
      eave.position.y = top - height;
      g.add(ribs, eave);
    }
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 1.68, 10), acc);
      col.position.set(Math.cos(ang) * 0.88, 0.98, Math.sin(ang) * 0.88);
      col.castShadow = true;
      g.add(col);
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'dock') {
    const g = new THREE.Group();
    const plate = new THREE.Mesh(new RoundedBoxGeometry(p.size[0], 0.008, p.size[2], 1, 0.003), mat);
    plate.position.y = 0.004;
    plate.receiveShadow = true;
    const tower = new THREE.Mesh(new RoundedBoxGeometry(p.size[0] * 0.46, 0.28, 0.1, 2, 0.018), new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.35 }));
    tower.position.set(0, 0.15, -p.size[2] * 0.42);
    const led = new THREE.Mesh(new THREE.BoxGeometry(p.size[0] * 0.3, 0.032, 0.025), new THREE.MeshBasicMaterial({ color: '#22C55E' }));
    led.position.set(0, 0.22, -p.size[2] * 0.36);
    g.add(plate, tower, led);
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'stripe') {
    // 保留底层地面的铺砖、草坪与分区纹理，用四角标线代替遮挡整块地面的实心板。
    const [w, , d] = p.size;
    const leg = Math.min(w, d) * 0.16;
    const line = new THREE.BoxGeometry(leg, 0.002, 0.045);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const x = p.position[0] + sx * w / 2;
        const z = p.position[2] + sz * d / 2;
        const horizontal = new THREE.Mesh(line, mat);
        const vertical = new THREE.Mesh(line, mat);
        horizontal.position.set(x - sx * leg / 2, 0.006, z);
        vertical.position.set(x, 0.006, z - sz * (leg + 0.045) / 2);
        vertical.rotation.y = Math.PI / 2;
        threeScene.add(horizontal, vertical);
      }
    }
    return;
  }

  if (p.kind === 'rug') {
    const [w, , d] = p.size;
    for (const [inset, height, material] of [[0, 0.006, acc], [0.035, 0.008, mat], [0.1, 0.009, acc], [0.12, 0.01, mat]] as const) {
      const layer = new THREE.Mesh(new THREE.BoxGeometry(w - 2 * inset, height, d - 2 * inset), material);
      layer.position.set(p.position[0], height / 2, p.position[2]);
      layer.receiveShadow = true;
      threeScene.add(layer);
    }
    return;
  }

  const mesh = new THREE.Mesh(new RoundedBoxGeometry(p.size[0], p.size[1], p.size[2], 2, 0.02), mat);
  mesh.position.set(p.position[0], p.position[1], p.position[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  threeScene.add(mesh);
}

/**
 * 构建贴合语义的立体障碍物（欧标木托盘 + 双快递箱 / 双反光条雪糕筒 / 原木枝堆）
 */
export function buildRealisticObstacle(
  a: SceneAnchor & { position: [number, number, number] },
  labelEntries: LabelAnchorEntry[],
): THREE.Group {
  const grp = new THREE.Group();
  const [ax, , az] = a.position;
  const sz = a.size ?? [0.75, 0.54, 0.65];

  if (a.label.includes('雪糕筒')) {
    const rubber = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.055, 8), new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.9 }));
    rubber.position.y = -sz[1] / 2 + 0.028;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.18, sz[1], 18), new THREE.MeshPhysicalMaterial({ color: '#EA5B18', roughness: 0.36, clearcoat: 0.35 }));
    cone.castShadow = true;
    const band1 = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.115, 0.085, 18), new THREE.MeshStandardMaterial({ color: '#F8FAFC', emissive: '#E2E8F0', emissiveIntensity: 0.24, roughness: 0.22 }));
    band1.position.y = 0.04;
    const band2 = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.15, 0.06, 18), new THREE.MeshStandardMaterial({ color: '#F8FAFC', emissive: '#E2E8F0', emissiveIntensity: 0.24, roughness: 0.22 }));
    band2.position.y = -0.1;
    grp.add(rubber, cone, band1, band2);
  } else if (a.label.includes('推车')) {
    // 临时推车和货物共用移动障碍物的局部坐标，车轮和把手随轨迹同步移动。
    const [w, h, d] = sz;
    const steel = new THREE.MeshStandardMaterial({ color: '#64748B', roughness: 0.34, metalness: 0.62 });
    const tyre = new THREE.MeshStandardMaterial({ color: '#263040', roughness: 0.86 });
    const deck = new THREE.Mesh(new RoundedBoxGeometry(w, 0.055, d, 2, 0.015), steel);
    deck.position.y = -h / 2 + 0.135;
    const crate = new THREE.Mesh(new RoundedBoxGeometry(w * 0.72, h * 0.53, d * 0.86, 2, 0.012),
      new THREE.MeshStandardMaterial({ map: createCardboardTexture(), roughness: 0.8 }));
    crate.position.set(w * 0.04, deck.position.y + 0.0275 + h * 0.265, 0);
    crate.castShadow = true;
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, d * 0.77, 10), steel);
    handle.rotation.x = Math.PI / 2;
    handle.position.set(-w * 0.45, h / 2, 0);
    grp.add(deck, crate, handle);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, Math.max(0.01, h - 0.13), 8), steel);
      post.position.set(-w * 0.45, 0.065, side * d * 0.36);
      grp.add(post);
      for (const end of [-1, 1]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.042, 12), tyre);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(end * w * 0.36, -h / 2 + 0.058, side * d * 0.4);
        grp.add(wheel);
      }
    }
  } else if (a.label.includes('茶几')) {
    const warn = new THREE.Mesh(new THREE.BoxGeometry(sz[0] + 0.08, 0.04, sz[2] + 0.08), new THREE.MeshBasicMaterial({ color: '#EA5B18', transparent: true, opacity: 0.32 }));
    warn.position.y = -sz[1] / 2 + 0.025;
    grp.add(warn);
  } else if (a.label.includes('枝堆')) {
    const barkPbr = createBarkTexture();
    const logMat = new THREE.MeshStandardMaterial({ map: barkPbr.map, bumpMap: barkPbr.bumpMap, bumpScale: 0.04, roughness: 0.94 });
    for (let i = 0; i < 5; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.084, sz[0] * 0.94, 10), logMat);
      log.rotation.z = Math.PI / 2;
      log.position.set(0, -sz[1] / 2 + 0.1 + Math.floor(i / 2) * 0.13, ((i % 2) - 0.5) * 0.22);
      log.castShadow = true;
      grp.add(log);
    }
  } else {
    // 欧标镂空木托盘 + 两层倒角牛皮纸快递纸箱 + 橙色捆扎带
    const woodMat = new THREE.MeshStandardMaterial({ color: '#9C7146', roughness: 0.88 });
    const py = -sz[1] / 2;
    for (const bz of [-sz[2] * 0.36, 0, sz[2] * 0.36]) {
      const runner = new THREE.Mesh(new THREE.BoxGeometry(sz[0] + 0.08, 0.05, 0.08), woodMat);
      runner.position.set(0, py + 0.025, bz);
      runner.castShadow = true;
      grp.add(runner);
    }
    for (let i = 0; i < 4; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(sz[0] + 0.08, 0.024, (sz[2] + 0.06) / 5.2), woodMat);
      slat.position.set(0, py + 0.062, -sz[2] * 0.38 + i * (sz[2] * 0.253));
      slat.receiveShadow = true;
      grp.add(slat);
    }

    const cardMat = new THREE.MeshStandardMaterial({ map: createCardboardTexture(), roughness: 0.78 });
    const boxMain = new THREE.Mesh(new RoundedBoxGeometry(sz[0], sz[1] - 0.08, sz[2], 2, 0.015), cardMat);
    boxMain.position.y = 0.036;
    boxMain.castShadow = true;
    boxMain.receiveShadow = true;
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(sz[0] + 0.022, 0.055, sz[2] + 0.022),
      new THREE.MeshPhysicalMaterial({ color: '#EA5B18', roughness: 0.36, clearcoat: 0.4 }),
    );
    strap.position.y = sz[1] * 0.16;
    // 顶部叠放小包裹强化层次感
    const miniBox = new THREE.Mesh(new RoundedBoxGeometry(sz[0] * 0.48, 0.18, sz[2] * 0.56, 2, 0.012), cardMat);
    miniBox.position.set(-sz[0] * 0.18, sz[1] / 2 + 0.075, -sz[2] * 0.1);
    miniBox.rotation.y = 0.16;
    miniBox.castShadow = true;
    grp.add(boxMain, strap, miniBox);
  }

  grp.add(makeContactShadowMesh(sz[0] * 0.72, sz[2] * 0.75, 0.45, -sz[1] / 2 + 0.012));

  // 细引导竖杆连接物体与浮空铭牌
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.44, 6),
    new THREE.MeshBasicMaterial({ color: '#EA5B18', transparent: true, opacity: 0.55 }),
  );
  stem.position.y = sz[1] / 2 + 0.22;
  grp.add(stem);

  registerWorldLabel(grp, a.label, [0, sz[1] / 2 + 0.54, 0], labelEntries, {
    bg: '#FFF3EC',
    fg: '#9A3412',
    border: '#EA5B18',
    accentDot: '#EA5B18',
    priority: 2,
    kind: 'obstacle',
  });

  grp.position.set(ax, sz[1] / 2, az);
  return grp;
}

/**
 * 室外场景外围院墙、铁艺栅栏与绿篱边界（严格位于 walkableBounds 外，增强实景景深且不影响碰撞仿真）
 */
export function addSceneEnvironmentDetails(threeScene: THREE.Scene, scene: SceneDefinition): void {
  if (scene.mode !== 'ground') return;
  if (scene.sceneId === 'SCN-XIAOQU-01') {
    const g = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#CBC5B8', roughness: 0.85 });
    const ironMat = new THREE.MeshStandardMaterial({ color: '#27323F', metalness: 0.65, roughness: 0.4 });
    // 北侧矮石墙 + 铁艺栅栏（z ≈ +5.25）
    const northWall = new THREE.Mesh(new RoundedBoxGeometry(9.8, 0.45, 0.24, 2, 0.02), stoneMat);
    northWall.position.set(0, 0.225, 5.25);
    northWall.receiveShadow = true;
    g.add(northWall);
    const railTop = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.05, 0.06), ironMat);
    railTop.position.set(0, 0.96, 5.25);
    g.add(railTop);
    for (let x = -4.6; x <= 4.6; x += 0.42) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.54, 6), ironMat);
      bar.position.set(x, 0.72, 5.25);
      g.add(bar);
    }
    // 南侧门岗右翼社区围墙
    const southWing = new THREE.Mesh(new RoundedBoxGeometry(5.6, 0.52, 0.24, 2, 0.02), stoneMat);
    southWing.position.set(2.3, 0.26, -4.6);
    southWing.receiveShadow = true;
    g.add(southWing);
    const sRail = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.05, 0.06), ironMat);
    sRail.position.set(2.3, 1.0, -4.6);
    g.add(sRail);
    for (let x = -0.35; x <= 4.85; x += 0.42) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.5, 6), ironMat);
      bar.position.set(x, 0.76, -4.6);
      g.add(bar);
    }
    threeScene.add(g);
  } else if (scene.sceneId === 'SCN-CAMPUS-01') {
    const curb = new THREE.Mesh(new RoundedBoxGeometry(10.8, 0.28, 0.22, 2, 0.02), new THREE.MeshStandardMaterial({ color: '#D1D5DB', roughness: 0.8 }));
    curb.position.set(0, 0.14, 5.15);
    threeScene.add(curb);
  }
}

/**
 * 为地面语义点位添加拟真微件（压力仪表柱、竖向引针）
 */
export function addAnchorDetailMesh(
  threeScene: THREE.Scene,
  a: SceneAnchor & { position: [number, number, number] },
  col: string,
  isTable: boolean,
  guides: THREE.Group,
): void {
  if (isTable) return;
  const [ax, , az] = a.position;

  if (a.type === 'object') {
    const finish = new THREE.MeshStandardMaterial({ color: col, roughness: 0.34, side: THREE.DoubleSide });
    const object = new THREE.Group();
    if (a.id === 'obj_cup') {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.09, 0.25, 22, 1, true), finish);
      cup.position.y = 0.125;
      cup.castShadow = true;
      const inner = new THREE.Mesh(new THREE.CircleGeometry(0.104, 22),
        new THREE.MeshStandardMaterial({ color: '#153D75', roughness: 0.25 }));
      inner.rotation.x = -Math.PI / 2;
      inner.position.y = 0.15;
      const lip = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.009, 6, 22), finish);
      lip.rotation.x = Math.PI / 2;
      lip.position.y = 0.25;
      const handle = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.014, 6, 14, Math.PI), finish);
      handle.rotation.z = -Math.PI / 2;
      handle.position.set(0.099, 0.127, 0);
      object.add(cup, lip, inner, handle);
    } else {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 16), finish);
      ball.position.y = 0.16;
      ball.castShadow = true;
      object.add(ball);
    }
    object.position.set(ax, 0, az);
    threeScene.add(object);
    return;
  }

  if (a.type === 'meter') {
    const g = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.034, 0.52, 10), new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.65, roughness: 0.3 }));
    post.position.y = 0.26;
    const dialRim = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.045, 18), new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.65, roughness: 0.3 }));
    dialRim.rotation.x = Math.PI / 2;
    dialRim.position.y = 0.54;
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.118, 18), new THREE.MeshBasicMaterial({ color: '#FFFFFF', side: THREE.DoubleSide }));
    face.position.set(0, 0.54, 0.024);
    const needle = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.088, 0.01), new THREE.MeshBasicMaterial({ color: '#16A34A' }));
    needle.position.set(0.02, 0.56, 0.03);
    needle.rotation.z = -0.5;
    g.add(post, dialRim, face, needle);
    g.position.set(ax, 0, az);
    threeScene.add(g);
    return;
  }

  const pin = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.5, 6),
    new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.45 }),
  );
  pin.position.set(ax, 0.25, az);
  guides.add(pin);
}
