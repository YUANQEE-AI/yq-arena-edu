import * as THREE from 'three';
import type { SceneAnchor } from '@yq-edu/shared';
import type { SceneProp } from '@yq-edu/sim-engine';
import {
  createBuildingFacadeTexture,
  createCardboardTexture,
  createSignboardTexture,
  createWorkbenchMatTexture,
  registerWorldLabel,
  type LabelAnchorEntry,
} from './scene-textures';

/**
 * 构建贴合实景的模块化低多边形 3D 场景道具（小区门岗岗亭与道闸、玻璃幕墙楼宇、非机动车棚、树木、灯杆等）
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
    roughness: 0.52,
    metalness: 0.14,
  });

  if (p.kind === 'gate') {
    const g = new THREE.Group();
    const w = p.size[0];
    const h = p.size[1];

    // 双石材门柱 + 深色底座
    const plinthMat = new THREE.MeshStandardMaterial({ color: '#27323F', roughness: 0.7 });
    for (const side of [-1, 1]) {
      const px = (side * w) / 2;
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.34, 0.46), plinthMat);
      plinth.position.set(px, 0.17, 0);
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      g.add(plinth);

      const col = new THREE.Mesh(new THREE.BoxGeometry(0.36, h, 0.36), mat);
      col.position.set(px, h / 2 + 0.12, 0);
      col.castShadow = true;
      col.receiveShadow = true;
      g.add(col);
    }

    // 悬挑雨棚门头
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(w + 1.0, 0.18, 1.05), acc);
    canopy.position.set(0, h + 0.24, 0);
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    g.add(canopy);

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(w + 1.04, 0.07, 1.09),
      new THREE.MeshStandardMaterial({ color: '#EA5B18', roughness: 0.4 }),
    );
    trim.position.set(0, h + 0.16, 0);
    g.add(trim);

    // 门头实体铭牌（大字高对比，双面可读）
    if (p.label) {
      const signTex = createSignboardTexture(p.label, '#0E3386', '#FFFFFF', '#FDBA74');
      const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.36, metalness: 0.1 });
      const signFront = new THREE.Mesh(new THREE.BoxGeometry(Math.min(w + 0.35, 2.55), 0.62, 0.1), signMat);
      signFront.position.set(0, h + 0.62, 0);
      signFront.castShadow = true;
      g.add(signFront);
    }

    // 左侧玻璃保安岗亭
    const booth = new THREE.Group();
    const boothBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 1.45, 0.92),
      new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.55 }),
    );
    boothBody.position.y = 0.725;
    boothBody.castShadow = true;
    boothBody.receiveShadow = true;
    booth.add(boothBody);

    const glassMat = new THREE.MeshStandardMaterial({
      color: '#6CA7D4',
      roughness: 0.15,
      metalness: 0.35,
      transparent: true,
      opacity: 0.78,
    });
    const glassBand = new THREE.Mesh(new THREE.BoxGeometry(0.99, 0.58, 0.96), glassMat);
    glassBand.position.y = 1.02;
    booth.add(glassBand);

    const boothRoof = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.14, 1.15), acc);
    boothRoof.position.y = 1.52;
    boothRoof.castShadow = true;
    booth.add(boothRoof);
    booth.position.set(-w / 2 - 0.72, 0, 0.05);
    g.add(booth);

    // 右侧红白相间道闸机与横杆
    const barrierPed = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.78, 0.24),
      new THREE.MeshStandardMaterial({ color: '#F59E0B', roughness: 0.4 }),
    );
    barrierPed.position.set(w / 2 - 0.32, 0.39, 0.28);
    barrierPed.castShadow = true;
    g.add(barrierPed);

    const armWhite = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.35 });
    const armRed = new THREE.MeshStandardMaterial({ color: '#DC2626', roughness: 0.35 });
    const segLen = (w - 0.9) / 6;
    for (let i = 0; i < 6; i++) {
      const seg = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, 0.075, 0.045),
        i % 2 === 0 ? armRed : armWhite,
      );
      seg.position.set(w / 2 - 0.48 - segLen * (i + 0.5), 0.72, 0.28);
      g.add(seg);
    }

    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);

    if (p.label) {
      registerWorldLabel(threeScene, p.label, [p.position[0], h + 1.38, p.position[2]], labelEntries, {
        bg: '#0E3386',
        fg: '#FFFFFF',
        border: '#FFFFFF',
        accentDot: '#FDBA74',
        priority: 3,
        kind: 'landmark',
      });
    }
    return;
  }

  if (p.kind === 'arch') {
    const g = new THREE.Group();
    const w = p.size[0];
    const h = p.size[1];
    for (const side of [-1, 1]) {
      const base = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.32, 0.42),
        new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.75 }),
      );
      base.position.set((side * w) / 2, 0.16, 0);
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.28, h, 0.28), mat);
      col.position.set((side * w) / 2, h / 2 + 0.1, 0);
      col.castShadow = true;
      g.add(base, col);
    }
    const beam1 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.65, 0.26, 0.42), mat);
    beam1.position.set(0, h + 0.12, 0);
    beam1.castShadow = true;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 1.05, 0.18, 0.74), acc);
    roof.position.set(0, h + 0.38, 0);
    roof.castShadow = true;
    g.add(beam1, roof);

    if (p.label) {
      const signTex = createSignboardTexture(p.label, p.color, '#FFFFFF', '#FDE68A');
      const plaque = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(w, 2.2), 0.44, 0.1),
        new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4 }),
      );
      plaque.position.set(0, h + 0.16, 0);
      g.add(plaque);
    }

    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);

    if (p.label) {
      registerWorldLabel(threeScene, p.label, [p.position[0], h + 1.15, p.position[2]], labelEntries, {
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

  if (p.kind === 'building') {
    const g = new THREE.Group();
    const [bw, bh, bd] = p.size;
    const facadeTex = createBuildingFacadeTexture(
      p.color,
      p.accentColor ?? '#0E3386',
      Math.max(2, Math.round(bh / 0.9)),
      Math.max(3, Math.round(Math.max(bw, bd) / 1.45)),
    );
    const facadeMat = new THREE.MeshStandardMaterial({ map: facadeTex, roughness: 0.62 });
    const sidePlainMat = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.72 });
    const roofMat = new THREE.MeshStandardMaterial({ color: '#94A3B8', roughness: 0.85 });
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

    // 屋顶女儿墙边框与设备箱
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.16, 0.22, bd + 0.16), acc);
    parapet.position.y = bh + 0.08;
    parapet.castShadow = true;
    g.add(parapet);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(bw - 0.18, 0.12, bd - 0.18), roofMat);
    cap.position.y = bh + 0.15;
    g.add(cap);
    const hvac = new THREE.Mesh(new THREE.BoxGeometry(Math.min(bw, bd) * 0.45, 0.36, Math.min(bw, bd) * 0.42), sidePlainMat);
    hvac.position.set(bw * 0.12, bh + 0.36, bd * 0.12);
    g.add(hvac);

    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);

    if (p.label) {
      registerWorldLabel(threeScene, p.label, [p.position[0], bh + 0.75, p.position[2]], labelEntries, {
        bg: '#1E293B',
        fg: '#FFFFFF',
        border: '#E2E8F0',
        priority: 2,
        kind: 'landmark',
      });
    }
    return;
  }

  if (p.kind === 'bikeshed') {
    const g = new THREE.Group();
    const [sw, sh, sd] = p.size;
    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(sw + 0.2, 0.06, sd + 0.2),
      new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.9 }),
    );
    pad.position.y = 0.03;
    pad.receiveShadow = true;
    g.add(pad);

    // 6 根钢立柱
    for (const sx of [-sw / 2 + 0.12, 0, sw / 2 - 0.12]) {
      for (const sz of [-sd / 2 + 0.12, sd / 2 - 0.12]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, sh, 8), mat);
        col.position.set(sx, sh / 2, sz);
        col.castShadow = true;
        g.add(col);
      }
    }

    // 半透明倾斜阳光板雨棚
    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(sw + 0.35, 0.07, sd + 0.45),
      new THREE.MeshStandardMaterial({
        color: '#93C5FD',
        roughness: 0.2,
        metalness: 0.1,
        transparent: true,
        opacity: 0.72,
      }),
    );
    canopy.position.set(0, sh + 0.04, 0);
    canopy.rotation.x = 0.08;
    canopy.castShadow = true;
    g.add(canopy);

    // 棚下简化非机动车（4 辆）
    const bikeColors = ['#0E3386', '#EA5B18', '#16A34A', '#475569'];
    for (let i = 0; i < 4; i++) {
      const bx = -sw / 2 + 0.46 + i * ((sw - 0.92) / 3);
      const wheelMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.85 });
      const frameMat = new THREE.MeshStandardMaterial({ color: bikeColors[i % bikeColors.length], roughness: 0.45 });
      const wGeo = new THREE.TorusGeometry(0.16, 0.025, 6, 12);
      const w1 = new THREE.Mesh(wGeo, wheelMat);
      w1.position.set(bx, 0.22, -0.2);
      w1.rotation.y = Math.PI / 2;
      const w2 = w1.clone();
      w2.position.z = 0.2;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.45), frameMat);
      frame.position.set(bx, 0.38, 0);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.035, 0.035), acc);
      bar.position.set(bx, 0.54, -0.18);
      g.add(w1, w2, frame, bar);
    }

    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);

    if (p.label) {
      registerWorldLabel(threeScene, p.label, [p.position[0], sh + 0.56, p.position[2]], labelEntries, {
        bg: '#FFFFFF',
        fg: '#0F172A',
        border: '#475569',
        priority: 2,
        kind: 'landmark',
      });
    }
    return;
  }

  if (p.kind === 'tree') {
    const g = new THREE.Group();
    const h = p.size[1];
    // 圆形石材树池 + 土壤
    const pit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.5, 0.08, 12),
      new THREE.MeshStandardMaterial({ color: '#B6B1A6', roughness: 0.9 }),
    );
    pit.position.y = 0.04;
    const soil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.38, 0.09, 12),
      new THREE.MeshStandardMaterial({ color: '#5F4934', roughness: 0.95 }),
    );
    soil.position.y = 0.045;
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.14, h * 0.48, 9),
      new THREE.MeshStandardMaterial({ color: '#6E4E34', roughness: 0.9 }),
    );
    trunk.position.y = h * 0.24;
    trunk.castShadow = true;
    g.add(pit, soil, trunk);

    // 错落簇拥的多面体树冠，更贴近阳光绿化乔木质感
    const baseCol = new THREE.Color(p.color);
    const puffs: Array<[number, number, number, number, number]> = [
      [0, h * 0.66, 0, p.size[0] * 0.58, 0],
      [-0.22, h * 0.56, 0.16, p.size[0] * 0.42, -0.05],
      [0.24, h * 0.58, -0.14, p.size[0] * 0.44, 0.04],
      [0.04, h * 0.84, 0.04, p.size[0] * 0.38, 0.08],
    ];
    for (const [ox, oy, oz, rad, lightDelta] of puffs) {
      const puffCol = baseCol.clone().offsetHSL(0, 0.02, lightDelta);
      const puff = new THREE.Mesh(
        new THREE.IcosahedronGeometry(rad, 1),
        new THREE.MeshStandardMaterial({ color: puffCol, roughness: 0.82 }),
      );
      puff.position.set(ox, oy, oz);
      puff.castShadow = true;
      puff.receiveShadow = true;
      g.add(puff);
    }
    g.position.set(p.position[0], p.position[1], p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'lamp') {
    const g = new THREE.Group();
    const h = p.size[1];
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.24, 10), mat);
    base.position.y = 0.12;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.058, h, 8), mat);
    pole.position.y = h / 2;
    pole.castShadow = true;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.04), mat);
    arm.position.set(0.15, h, 0);
    const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 0.09, 10), mat);
    hood.position.set(0.3, h - 0.02, 0);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 10, 10),
      new THREE.MeshStandardMaterial({ color: '#FEF3C7', emissive: '#FDE68A', emissiveIntensity: 0.72 }),
    );
    bulb.position.set(0.3, h - 0.08, 0);
    g.add(base, pole, arm, hood, bulb);
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'flagpole') {
    const g = new THREE.Group();
    const step1 = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.22, 1.15), new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.75 }));
    step1.position.y = 0.11;
    step1.receiveShadow = true;
    const step2 = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.24, 0.86), new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.7 }));
    step2.position.y = 0.34;
    step2.castShadow = true;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.052, p.size[1], 10), mat);
    pole.position.y = p.size[1] / 2;
    const finial = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 10, 10),
      new THREE.MeshStandardMaterial({ color: '#F59E0B', metalness: 0.65, roughness: 0.25 }),
    );
    finial.position.y = p.size[1] + 0.04;
    const flag = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.6, 0.025), acc);
    flag.position.set(0.5, p.size[1] - 0.36, 0);
    flag.castShadow = true;
    g.add(step1, step2, pole, finial, flag);
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'hydrant') {
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.21, 0.23, 0.06, 12),
      new THREE.MeshStandardMaterial({ color: '#F59E0B', roughness: 0.65 }),
    );
    base.position.y = 0.03;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.135, p.size[1] * 0.82, 14), mat);
    body.position.y = p.size[1] * 0.44;
    body.castShadow = true;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.115, 12, 10), mat);
    cap.position.y = p.size[1] * 0.85;
    const nozzleMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', metalness: 0.6, roughness: 0.3 });
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.32, 10), nozzleMat);
    nozzle.rotation.z = Math.PI / 2;
    nozzle.position.y = p.size[1] * 0.56;
    g.add(base, body, cap, nozzle);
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

  if (p.kind === 'bench') {
    const g = new THREE.Group();
    const [bw, bh, bd] = p.size;
    // 如果是绿色中庭花坛（如小区中央花坛），绘制石材围边+灌木+小花
    const isPlanter = p.color.toLowerCase().includes('6e9a') || p.color.toLowerCase().includes('5b9a');
    if (isPlanter) {
      const curb = new THREE.Mesh(
        new THREE.BoxGeometry(bw, bh * 0.65, bd),
        new THREE.MeshStandardMaterial({ color: '#C5C0B5', roughness: 0.85 }),
      );
      curb.position.y = bh * 0.325;
      curb.castShadow = true;
      curb.receiveShadow = true;
      const soil = new THREE.Mesh(
        new THREE.BoxGeometry(bw - 0.14, bh * 0.14, bd - 0.14),
        new THREE.MeshStandardMaterial({ color: '#5A4532', roughness: 0.95 }),
      );
      soil.position.y = bh * 0.64;
      g.add(curb, soil);
      for (const ox of [-bw * 0.25, 0, bw * 0.25]) {
        const bush = new THREE.Mesh(
          new THREE.IcosahedronGeometry(Math.min(bw, bd) * 0.34, 1),
          new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.85 }),
        );
        bush.position.set(ox, bh * 0.86, 0);
        bush.castShadow = true;
        g.add(bush);
      }
      const flowerColors = ['#F97316', '#FACC15', '#F472B6'];
      for (let i = 0; i < 6; i++) {
        const fl = new THREE.Mesh(
          new THREE.SphereGeometry(0.04, 6, 6),
          new THREE.MeshBasicMaterial({ color: flowerColors[i % flowerColors.length] }),
        );
        fl.position.set(-bw * 0.32 + i * (bw * 0.13), bh + 0.08, (i % 2 === 0 ? 1 : -1) * 0.1);
        g.add(fl);
      }
    } else {
      const legMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.5, metalness: 0.35 });
      const seat = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.08, bd), mat);
      seat.position.y = bh * 0.86;
      seat.castShadow = true;
      g.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(bw > bd ? bw : 0.07, 0.26, bw > bd ? 0.07 : bd), mat);
      back.position.set(bw > bd ? 0 : -bd * 0.42, bh + 0.16, bw > bd ? -bd * 0.42 : 0);
      back.castShadow = true;
      g.add(back);
      for (const sx of [-1, 1]) {
        const lx = bw > bd ? sx * (bw / 2 - 0.12) : 0;
        const lz = bw > bd ? 0 : sx * (bd / 2 - 0.12);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(bw > bd ? 0.08 : bd * 0.85, bh * 0.84, bw > bd ? bd * 0.85 : 0.08), legMat);
        leg.position.set(lx, bh * 0.42, lz);
        g.add(leg);
      }
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'signpost') {
    const g = new THREE.Group();
    const footing = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.08, 10), new THREE.MeshStandardMaterial({ color: '#94A3B8' }));
    footing.position.y = 0.04;
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.036, p.size[1], 8),
      new THREE.MeshStandardMaterial({ color: '#64748B', metalness: 0.45, roughness: 0.35 }),
    );
    post.position.y = p.size[1] / 2;
    post.castShadow = true;
    const tex = createSignboardTexture(p.label ?? '提示', p.color, '#FFFFFF', '#FFFFFF');
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(0.76, 0.28, 0.05),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4 }),
    );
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
    const g = new THREE.Group();
    const outer = new THREE.Mesh(new THREE.BoxGeometry(p.size[0], 0.012, p.size[2]), mat);
    outer.position.y = 0.008;
    outer.receiveShadow = true;
    const laneLine = new THREE.Mesh(
      new THREE.BoxGeometry(p.size[0] - 0.35, 0.014, p.size[2] - 0.35),
      new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.72 }),
    );
    laneLine.position.y = 0.009;
    const turf = new THREE.Mesh(
      new THREE.BoxGeometry(p.size[0] - 1.15, 0.018, p.size[2] - 1.15),
      new THREE.MeshStandardMaterial({ color: p.accentColor ?? '#5B9A68', roughness: 0.9 }),
    );
    turf.position.y = 0.012;
    turf.receiveShadow = true;
    g.add(outer, laneLine, turf);
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'shelf') {
    const g = new THREE.Group();
    const [sw, sh, sd] = p.size;
    const cardTex = createCardboardTexture();
    const cardMat = new THREE.MeshStandardMaterial({ map: cardTex, roughness: 0.8 });
    // 四角钢立柱
    for (const sx of [-sw / 2 + 0.04, sw / 2 - 0.04]) {
      for (const sz of [-sd / 2 + 0.04, sd / 2 - 0.04]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, sh, 0.06), mat);
        post.position.set(sx, sh / 2, sz);
        post.castShadow = true;
        g.add(post);
      }
    }
    // 三层橙色横梁与纸箱货品
    const levels = [0.22, sh * 0.52, sh * 0.86];
    const binColors = [p.accentColor ?? '#2563EB', '#D97706', '#059669'];
    levels.forEach((ly, li) => {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.06, sd), acc);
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
          new THREE.BoxGeometry(bw, bh, bd),
          (i + li) % 3 === 0 ? new THREE.MeshStandardMaterial({ color: binColors[(i + li) % binColors.length], roughness: 0.55 }) : cardMat,
        );
        cargo.position.set(alongX ? t * sw : 0, ly + 0.03 + bh / 2, alongX ? 0 : t * sd);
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
    const belt = new THREE.Mesh(
      new THREE.BoxGeometry(cw, ch * 0.36, cd * 0.82),
      new THREE.MeshStandardMaterial({ color: '#1F2937', roughness: 0.85 }),
    );
    belt.position.y = isTable ? ch * 0.5 : ch * 0.86;
    belt.receiveShadow = true;
    const railL = new THREE.Mesh(new THREE.BoxGeometry(cw + 0.01, ch * 0.5, cd * 0.11), acc);
    railL.position.set(0, belt.position.y, cd * 0.45);
    const railR = railL.clone();
    railR.position.z = -cd * 0.45;
    g.add(belt, railL, railR);
    if (!isTable) {
      for (const lx of [-cw * 0.42, 0, cw * 0.42]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, ch * 0.78, cd * 0.86), mat);
        leg.position.set(lx, ch * 0.39, 0);
        g.add(leg);
      }
    }
    g.position.set(p.position[0], isTable ? 0 : 0, p.position[2]);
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
    g.add(wall);
    const baseboard = new THREE.Mesh(
      new THREE.BoxGeometry(ww + 0.02, 0.18, wd + 0.04),
      new THREE.MeshStandardMaterial({ color: '#64748B', roughness: 0.7 }),
    );
    baseboard.position.y = 0.09;
    g.add(baseboard);
    if (p.label) {
      const signTex = createSignboardTexture(p.label, '#0E3386', '#FFFFFF', '#FDBA74');
      const plaque = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(ww * 0.46, 4.2), 0.72, wd + 0.08),
        new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.38 }),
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
    const base = new THREE.Mesh(new THREE.BoxGeometry(sw, sh * 0.52, sd), mat);
    base.position.y = sh * 0.28;
    base.castShadow = true;
    const back = new THREE.Mesh(new THREE.BoxGeometry(sw * 0.28, sh * 0.92, sd), mat);
    back.position.set(-sw * 0.36, sh * 0.56, 0);
    back.castShadow = true;
    g.add(base, back);
    for (const sz of [-sd * 0.46, sd * 0.46]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(sw * 0.95, sh * 0.65, 0.16), mat);
      arm.position.set(0.02, sh * 0.42, sz);
      g.add(arm);
    }
    for (const pz of [-sd * 0.28, sd * 0.28]) {
      const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.34, 0.34), acc);
      pillow.position.set(-sw * 0.14, sh * 0.66, pz);
      pillow.rotation.z = -0.25;
      g.add(pillow);
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'bookshelf') {
    const g = new THREE.Group();
    const [bw, bh, bd] = p.size;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
    frame.position.y = bh / 2;
    frame.castShadow = true;
    g.add(frame);
    const bookColors = ['#0E3386', '#EA5B18', '#16A34A', '#F59E0B', '#DC2626', '#64748B'];
    for (let r = 0; r < 3; r++) {
      const ry = 0.35 + r * (bh * 0.29);
      for (let b = 0; b < 6; b++) {
        const book = new THREE.Mesh(
          new THREE.BoxGeometry(bw * 0.85, 0.28, 0.16),
          new THREE.MeshStandardMaterial({ color: bookColors[(r + b) % bookColors.length], roughness: 0.65 }),
        );
        book.position.set(-0.08, ry, -bd * 0.36 + b * (bd * 0.14));
        g.add(book);
      }
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'table') {
    const g = new THREE.Group();
    const [tw, th, td] = p.size;
    if (isTable) {
      const tex = createWorkbenchMatTexture(p.color.toLowerCase().includes('d7b9'));
      const top = new THREE.Mesh(
        new THREE.BoxGeometry(tw, th, td),
        [acc, acc, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.65 }), acc, acc, acc],
      );
      top.position.y = p.position[1];
      top.receiveShadow = true;
      top.castShadow = true;
      g.add(top);
      g.position.set(p.position[0], 0, p.position[2]);
      threeScene.add(g);
      return;
    }
    // 客厅茶几（薄木台面 + 四条细腿）
    const top = new THREE.Mesh(new THREE.BoxGeometry(tw, 0.08, td), mat);
    top.position.y = th;
    top.castShadow = true;
    top.receiveShadow = true;
    g.add(top);
    for (const lx of [-tw * 0.42, tw * 0.42]) {
      for (const lz of [-td * 0.38, td * 0.38]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.024, th, 8), acc);
        leg.position.set(lx, th / 2, lz);
        leg.castShadow = true;
        g.add(leg);
      }
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'plant') {
    const g = new THREE.Group();
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.17, 0.38, 12), acc);
    pot.position.y = 0.19;
    pot.castShadow = true;
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.04, 10), new THREE.MeshStandardMaterial({ color: '#4B3621' }));
    soil.position.y = 0.38;
    g.add(pot, soil);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 0), mat);
      leaf.scale.set(0.6, 1.5, 0.9);
      leaf.position.set(Math.cos(ang) * 0.15, 0.65 + (i % 2) * 0.16, Math.sin(ang) * 0.15);
      leaf.rotation.set(Math.sin(ang) * 0.35, ang, Math.cos(ang) * 0.35);
      leaf.castShadow = true;
      g.add(leaf);
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'pond') {
    const g = new THREE.Group();
    const [pw, , pd] = p.size;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(pw * 0.56, pw * 0.59, 0.09, 20), acc);
    rim.scale.set(1, 1, pd / pw);
    rim.position.y = 0.045;
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(pw * 0.5, pw * 0.5, 0.07, 20),
      new THREE.MeshStandardMaterial({
        color: '#38BDF8',
        roughness: 0.12,
        metalness: 0.18,
        transparent: true,
        opacity: 0.85,
      }),
    );
    water.scale.set(1, 1, pd / pw);
    water.position.y = 0.06;
    g.add(rim, water);
    // 荷叶装饰
    for (const [lx, lz, lr] of [[-0.45, 0.25, 0.22], [0.38, -0.18, 0.18], [0.1, 0.32, 0.15]]) {
      const pad = new THREE.Mesh(new THREE.CircleGeometry(lr, 14), new THREE.MeshStandardMaterial({ color: '#16A34A', roughness: 0.6 }));
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(lx, 0.1, lz);
      g.add(pad);
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'gazebo') {
    const g = new THREE.Group();
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(p.size[0] * 0.72, p.size[0] * 0.78, 0.18, 8), new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.85 }));
    dais.position.y = 0.09;
    dais.receiveShadow = true;
    const roof1 = new THREE.Mesh(new THREE.ConeGeometry(p.size[0] * 0.84, 0.68, 8), mat);
    roof1.position.y = 2.02;
    roof1.castShadow = true;
    const roof2 = new THREE.Mesh(new THREE.ConeGeometry(p.size[0] * 0.42, 0.46, 8), mat);
    roof2.position.y = 2.48;
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), new THREE.MeshStandardMaterial({ color: '#F59E0B', metalness: 0.6, roughness: 0.25 }));
    finial.position.y = 2.74;
    g.add(dais, roof1, roof2, finial);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.072, 1.65, 8), acc);
      col.position.set(Math.cos(ang) * 0.88, 0.96, Math.sin(ang) * 0.88);
      col.castShadow = true;
      g.add(col);
    }
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'dock') {
    const g = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.BoxGeometry(p.size[0], 0.04, p.size[2]), mat);
    plate.position.y = 0.02;
    const tower = new THREE.Mesh(new THREE.BoxGeometry(p.size[0] * 0.45, 0.26, 0.09), new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.4 }));
    tower.position.set(0, 0.14, -p.size[2] * 0.42);
    const led = new THREE.Mesh(new THREE.BoxGeometry(p.size[0] * 0.3, 0.03, 0.03), new THREE.MeshBasicMaterial({ color: '#22C55E' }));
    led.position.set(0, 0.22, -p.size[2] * 0.36);
    g.add(plate, tower, led);
    g.position.set(p.position[0], 0, p.position[2]);
    threeScene.add(g);
    return;
  }

  if (p.kind === 'rug' || p.kind === 'stripe') {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(p.size[0], 0.008, p.size[2]), mat);
    mesh.position.set(p.position[0], p.kind === 'rug' ? 0.006 : 0.005, p.position[2]);
    mesh.receiveShadow = true;
    threeScene.add(mesh);
    if (p.kind === 'rug' && p.accentColor) {
      const inner = new THREE.Mesh(
        new THREE.BoxGeometry(p.size[0] * 0.88, 0.01, p.size[2] * 0.84),
        new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.96 }),
      );
      inner.position.set(p.position[0], 0.007, p.position[2]);
      threeScene.add(inner);
    }
    return;
  }

  const mesh = new THREE.Mesh(new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]), mat);
  mesh.position.set(p.position[0], p.position[1], p.position[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  threeScene.add(mesh);
}

/**
 * 构建贴合语义的障碍物（快递箱托盘、反光雪糕筒、修剪枝堆、茶几警示框等）
 */
export function buildRealisticObstacle(
  a: SceneAnchor & { position: [number, number, number] },
  labelEntries: LabelAnchorEntry[],
): THREE.Group {
  const grp = new THREE.Group();
  const [ax, , az] = a.position;
  const sz = a.size ?? [0.75, 0.54, 0.65];

  if (a.label.includes('雪糕筒')) {
    const rubber = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.05, 0.46),
      new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.88 }),
    );
    rubber.position.y = -sz[1] / 2 + 0.025;
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.18, sz[1], 14),
      new THREE.MeshStandardMaterial({ color: '#EA5B18', roughness: 0.42 }),
    );
    cone.castShadow = true;
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.12, 0.1, 14),
      new THREE.MeshStandardMaterial({ color: '#F8FAFC', emissive: '#FFFFFF', emissiveIntensity: 0.18 }),
    );
    band.position.y = 0.02;
    grp.add(rubber, cone, band);
  } else if (a.label.includes('茶几')) {
    // 客厅场景中已有真实茶几道具，避免 Z-fighting 改用柔和半透明琥珀警示边框
    const warn = new THREE.Mesh(
      new THREE.BoxGeometry(sz[0] + 0.08, 0.04, sz[2] + 0.08),
      new THREE.MeshBasicMaterial({ color: '#EA5B18', transparent: true, opacity: 0.35 }),
    );
    warn.position.y = -sz[1] / 2 + 0.025;
    grp.add(warn);
  } else if (a.label.includes('枝堆')) {
    const logMat = new THREE.MeshStandardMaterial({ color: '#6F4E37', roughness: 0.92 });
    for (let i = 0; i < 4; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, sz[0] * 0.92, 8), logMat);
      log.rotation.z = Math.PI / 2;
      log.position.set(0, -sz[1] / 2 + 0.12 + Math.floor(i / 2) * 0.14, (i % 2 === 0 ? -1 : 1) * 0.14);
      log.castShadow = true;
      grp.add(log);
    }
  } else {
    // 木托盘底座 + 真实牛皮纸快递货箱纹理 + 橙色安全警示条
    const pallet = new THREE.Mesh(
      new THREE.BoxGeometry(sz[0] + 0.06, 0.08, sz[2] + 0.06),
      new THREE.MeshStandardMaterial({ color: '#8C6239', roughness: 0.9 }),
    );
    pallet.position.y = -sz[1] / 2 + 0.04;
    pallet.receiveShadow = true;
    const cardMat = new THREE.MeshStandardMaterial({ map: createCardboardTexture(), roughness: 0.78 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(sz[0], sz[1] - 0.06, sz[2]), cardMat);
    box.position.y = 0.04;
    box.castShadow = true;
    box.receiveShadow = true;
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(sz[0] + 0.025, 0.065, sz[2] + 0.025),
      new THREE.MeshStandardMaterial({ color: '#EA5B18', roughness: 0.45 }),
    );
    band.position.y = sz[1] * 0.18;
    grp.add(pallet, box, band);
  }

  // 细引导竖杆连接物体与浮空铭牌
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.42, 6),
    new THREE.MeshBasicMaterial({ color: '#EA5B18', transparent: true, opacity: 0.55 }),
  );
  stem.position.y = sz[1] / 2 + 0.21;
  grp.add(stem);

  registerWorldLabel(grp, a.label, [0, sz[1] / 2 + 0.52, 0], labelEntries, {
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
 * 为地面语义点位添加拟真微件（压力仪表柱、立式指示牌与细竖向引针）
 */
export function addAnchorDetailMesh(
  threeScene: THREE.Scene,
  a: SceneAnchor & { position: [number, number, number] },
  col: string,
  isTable: boolean,
): void {
  if (isTable) return;
  const [ax, , az] = a.position;

  if (a.type === 'meter') {
    const g = new THREE.Group();
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.032, 0.52, 8),
      new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.45, roughness: 0.4 }),
    );
    post.position.y = 0.26;
    const dialRim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 0.04, 16),
      new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.5 }),
    );
    dialRim.rotation.x = Math.PI / 2;
    dialRim.position.y = 0.54;
    const face = new THREE.Mesh(
      new THREE.CircleGeometry(0.115, 16),
      new THREE.MeshBasicMaterial({ color: '#FFFFFF', side: THREE.DoubleSide }),
    );
    face.position.set(0, 0.54, 0.022);
    const needle = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.085, 0.01), new THREE.MeshBasicMaterial({ color: '#16A34A' }));
    needle.position.set(0.02, 0.56, 0.028);
    needle.rotation.z = -0.5;
    g.add(post, dialRim, face, needle);
    g.position.set(ax, 0, az);
    threeScene.add(g);
    return;
  }

  // 细引导针连接地面定位环与浮空铭牌，强化空间对应关系
  const pin = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.52, 6),
    new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.45 }),
  );
  pin.position.set(ax, 0.26, az);
  threeScene.add(pin);
}
