import * as THREE from 'three';

export interface LabelAnchorEntry {
  text: string;
  object: THREE.Object3D;
  localOffset?: [number, number, number];
  bg: string;
  fg: string;
  border: string;
  accentDot?: string;
  priority?: number;
  kind?: 'landmark' | 'point' | 'obstacle' | 'alert';
}

export interface LabelAnchorOptions {
  bg?: string;
  fg?: string;
  border?: string;
  accentDot?: string;
  priority?: number;
  kind?: 'landmark' | 'point' | 'obstacle' | 'alert';
  localOffset?: [number, number, number];
}

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface BumpTexturePair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

const FONT_STACK = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';

function configureColorTexture(tex: THREE.CanvasTexture, anisotropy = 4): THREE.CanvasTexture {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function configureLinearTexture(tex: THREE.CanvasTexture, anisotropy = 4): THREE.CanvasTexture {
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 噪声叠加在已绘制的板缝和标识之上，避免近看时大块地面只有纯色。
function grain(ctx: CanvasRenderingContext2D, rand: () => number, strength: number) {
  const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  const pixels = image.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const delta = (rand() - 0.5) * strength;
    pixels[i] += delta;
    pixels[i + 1] += delta;
    pixels[i + 2] += delta;
  }
  ctx.putImageData(image, 0, 0);
}

export function createSurfaceBump() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  grain(ctx, seededRand(4412), 55);
  const map = configureLinearTexture(new THREE.CanvasTexture(canvas), 4);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

/** 场外草地采用与场内一致的颜色、纹理密度和随机种子规则。 */
export function createVergeTexture(sceneId: string) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(391);
  ctx.fillStyle = sceneId === 'SCN-PARK-01' ? '#719A59' : '#729961';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2450; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(85,134,68,.28)' : 'rgba(166,208,136,.24)';
    ctx.fillRect(rand() * 256, rand() * 256, 1 + rand() * 3, 2 + rand() * 4);
  }
  grain(ctx, rand, 34);
  const map = configureColorTexture(new THREE.CanvasTexture(canvas), 4);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(20, 20);
  return map;
}

let cachedContactShadow: THREE.CanvasTexture | null = null;
/**
 * 128×128 平滑高斯径向接触阴影贴图（模拟环境光遮蔽 AO，强化接地真实感）
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  if (cachedContactShadow) {
    return cachedContactShadow.clone();
  }
  const S = 128;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(S / 2, S / 2, S * 0.06, S / 2, S / 2, S * 0.48);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.46)');
  grad.addColorStop(0.5, 'rgba(15, 23, 42, 0.22)');
  grad.addColorStop(0.82, 'rgba(15, 23, 42, 0.06)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedContactShadow = tex;
  return tex.clone();
}

/**
 * 创建平滑径向接触阴影圆盘（复用纹理、avoid z-fighting）
 */
export function makeContactShadowMesh(
  radiusX: number,
  radiusZ = radiusX,
  opacity = 0.72,
  y = 0.01,
): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({
    map: createContactShadowTexture(),
    transparent: true,
    opacity,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radiusX * 2, radiusZ * 2), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  mesh.renderOrder = 1;
  return mesh;
}

/**
 * 程序化天空渐变贴图（室外晴空蓝白渐变 / 室内与桌面柔光棚拍背景）
 */
export function createSkyGradientTexture(sceneId: string, mode: 'ground' | 'tabletop'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);

  if (mode === 'tabletop') {
    grad.addColorStop(0, '#D4DFEC');
    grad.addColorStop(0.52, '#E9EFF5');
    grad.addColorStop(1, '#F6F8FB');
  } else if (sceneId === 'SCN-WAREHOUSE-01') {
    grad.addColorStop(0, '#C7D1DD');
    grad.addColorStop(0.5, '#E2E7EE');
    grad.addColorStop(1, '#F0F3F6');
  } else if (sceneId === 'SCN-LIVING-01') {
    grad.addColorStop(0, '#E3D9CB');
    grad.addColorStop(0.55, '#F3EDE3');
    grad.addColorStop(1, '#FAF7F1');
  } else if (sceneId === 'SCN-PARK-01') {
    grad.addColorStop(0, '#62A9E8');
    grad.addColorStop(0.42, '#B6DDF8');
    grad.addColorStop(0.78, '#E4F2FA');
    grad.addColorStop(1, '#F0F6EE');
  } else {
    grad.addColorStop(0, '#72B2EC');
    grad.addColorStop(0.38, '#B8DCF7');
    grad.addColorStop(0.74, '#E3EFF9');
    grad.addColorStop(1, '#F2F5F8');
  }

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  return configureColorTexture(tex, 1);
}

/**
 * 1024×1024 同步 PBR 地面贴图组（map + bumpMap + roughnessMap）
 */
export function createGroundPbrSet(
  sceneId: string,
  mode: 'ground' | 'tabletop',
  floorColor: string,
): PbrTextureSet {
  const S = 1024;
  const colC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  colC.width = bumpC.width = roughC.width = S;
  colC.height = bumpC.height = roughC.height = S;

  const ctx = colC.getContext('2d')!;
  const bCtx = bumpC.getContext('2d')!;
  const rCtx = roughC.getContext('2d')!;
  const rand = seededRand(sceneId.length * 919 + 42);

  // 默认凹凸中性灰 / 偏哑光粗糙度
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#D6D6D6';
  rCtx.fillRect(0, 0, S, S);

  const wx = (x: number, w = 14) => ((x + w / 2) / w) * S;
  const wz = (z: number, h = 13) => ((z + h / 2) / h) * S;

  if (mode === 'tabletop') {
    ctx.fillStyle = floorColor;
    ctx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#CCCCCC';
    rCtx.fillRect(0, 0, S, S);
    for (let i = 0; i < 2000; i++) {
      const rx = rand() * S;
      const ry = rand() * S;
      const rw = 4 + rand() * 8;
      const rh = 2 + rand() * 4;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.025)';
      ctx.fillRect(rx, ry, rw, rh);
      bCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
      bCtx.fillRect(rx, ry, rw, rh);
    }
    return {
      map: configureColorTexture(new THREE.CanvasTexture(colC), 8),
      bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
      roughnessMap: configureLinearTexture(new THREE.CanvasTexture(roughC), 4),
    };
  }

  if (sceneId === 'SCN-XIAOQU-01') {
    // 多色调暖灰铺装砖面 + 灰缝凹凸 + 微反光石材粗糙度
    ctx.fillStyle = '#BBB4A7';
    ctx.fillRect(0, 0, S, S);
    bCtx.fillStyle = '#383838';
    bCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#ECECEC';
    rCtx.fillRect(0, 0, S, S);

    const tileW = 34;
    const tileH = 24;
    for (let y = 0; y < S; y += tileH) {
      const offset = (Math.floor(y / tileH) % 2) * (tileW / 2);
      for (let x = -tileW; x < S + tileW; x += tileW) {
        const shade = (rand() - 0.5) * 16;
        const warm = (rand() - 0.5) * 6;
        ctx.fillStyle = `rgb(${216 + shade + warm}, ${210 + shade}, ${198 + shade - warm * 0.4})`;
        ctx.fillRect(x + offset + 1.5, y + 1.5, tileW - 3, tileH - 3);
        const bv = Math.round(145 + (rand() - 0.5) * 28);
        bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
        bCtx.fillRect(x + offset + 2, y + 2, tileW - 4, tileH - 4);
        const rv = Math.round(196 + (rand() - 0.5) * 26);
        rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rCtx.fillRect(x + offset + 1.5, y + 1.5, tileW - 3, tileH - 3);
      }
    }

    // 南侧小区门岗柏油车道 + 骨料粗糙度 + 雨水井盖/篦子 + 斑马线
    const roadTop = wz(-6.5, 13);
    const roadBot = wz(-3.75, 13);
    ctx.fillStyle = '#3D434A';
    ctx.fillRect(0, roadTop, S, roadBot - roadTop);
    bCtx.fillStyle = '#606060';
    bCtx.fillRect(0, roadTop, S, roadBot - roadTop);
    rCtx.fillStyle = '#DEDEDE';
    rCtx.fillRect(0, roadTop, S, roadBot - roadTop);

    for (let i = 0; i < 3600; i++) {
      const rx = rand() * S;
      const ry = roadTop + rand() * (roadBot - roadTop);
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.12)';
      ctx.fillRect(rx, ry, 2, 2);
      bCtx.fillStyle = rand() > 0.5 ? '#969696' : '#3C3C3C';
      bCtx.fillRect(rx, ry, 2, 2);
    }

    // 路缘石斜边 + 黄色禁停边线 + 虚线车道中线
    ctx.fillStyle = '#CBC5B8';
    ctx.fillRect(0, roadBot - 7, S, 11);
    bCtx.fillStyle = '#D8D8D8';
    bCtx.fillRect(0, roadBot - 7, S, 11);
    ctx.fillStyle = '#EAB308';
    ctx.fillRect(0, roadBot - 15, S, 4);
    ctx.fillStyle = 'rgba(248,250,252,0.52)';
    for (let x = 20; x < S; x += 68) {
      if (x > wx(-3.9, 14) && x < wx(-1.2, 14)) continue;
      ctx.fillRect(x, roadTop + (roadBot - roadTop) * 0.42, 34, 4);
    }

    // 道路铸铁排水篦子与圆形检查井盖
    const grateX = wx(1.6, 14);
    ctx.fillStyle = '#24292E';
    ctx.fillRect(grateX, roadBot - 36, 24, 16);
    ctx.fillStyle = '#64748B';
    for (let gx = grateX + 2; gx < grateX + 22; gx += 4) {
      ctx.fillRect(gx, roadBot - 34, 2, 12);
    }
    const mhX = wx(3.6, 14);
    const mhY = roadTop + (roadBot - roadTop) * 0.46;
    ctx.fillStyle = '#2F363D';
    ctx.beginPath();
    ctx.arc(mhX, mhY, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#525C66';
    ctx.lineWidth = 2;
    ctx.stroke();
    rCtx.fillStyle = '#828282';
    rCtx.beginPath();
    rCtx.arc(mhX, mhY, 15, 0, Math.PI * 2);
    rCtx.fill();

    // 门岗前清晰斑马线
    const zStart = wx(-3.7, 14);
    const zEnd = wx(-1.5, 14);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
    rCtx.fillStyle = '#C0C0C0';
    for (let x = zStart; x < zEnd; x += 22) {
      ctx.fillRect(x, roadTop + 40, 12, roadBot - roadTop - 64);
      rCtx.fillRect(x, roadTop + 40, 12, roadBot - roadTop - 64);
    }

    // 环绕式浅暖灰石板人行步道框
    const pLeft = wx(-3.3, 14);
    const pRight = wx(3.35, 14);
    const pTop = wz(-3.35, 13);
    const pBot = wz(3.65, 13);
    ctx.fillStyle = '#E8E3D9';
    ctx.beginPath();
    ctx.roundRect(pLeft, pTop, pRight - pLeft, pBot - pTop, 36);
    ctx.fill();
    ctx.strokeStyle = '#BDB5A8';
    ctx.lineWidth = 5;
    ctx.stroke();
    bCtx.fillStyle = '#9E9E9E';
    bCtx.beginPath();
    bCtx.roundRect(pLeft, pTop, pRight - pLeft, pBot - pTop, 36);
    bCtx.fill();
    rCtx.fillStyle = '#B8B8B8';
    rCtx.beginPath();
    rCtx.roundRect(pLeft, pTop, pRight - pLeft, pBot - pTop, 36);
    rCtx.fill();

    // 细密人行道透水砖缝
    ctx.strokeStyle = 'rgba(110, 102, 92, 0.22)';
    bCtx.strokeStyle = '#505050';
    ctx.lineWidth = 1.4;
    bCtx.lineWidth = 2;
    for (let x = pLeft + 26; x < pRight; x += 26) {
      ctx.beginPath(); ctx.moveTo(x, pTop + 4); ctx.lineTo(x, pBot - 4); ctx.stroke();
      bCtx.beginPath(); bCtx.moveTo(x, pTop + 4); bCtx.lineTo(x, pBot - 4); bCtx.stroke();
    }
    for (let y = pTop + 26; y < pBot; y += 26) {
      ctx.beginPath(); ctx.moveTo(pLeft + 4, y); ctx.lineTo(pRight - 4, y); ctx.stroke();
      bCtx.beginPath(); bCtx.moveTo(pLeft + 4, y); bCtx.lineTo(pRight - 4, y); bCtx.stroke();
    }

    // 四块中庭绿化草坪岛 + 两侧楼前绿篱带
    const drawLawn = (x0: number, z0: number, x1: number, z1: number, r = 20) => {
      const lx = wx(x0, 14);
      const lz = wz(z0, 13);
      const lw = wx(x1, 14) - lx;
      const lh = wz(z1, 13) - lz;
      ctx.fillStyle = '#C9C3B5';
      ctx.beginPath();
      ctx.roundRect(lx - 7, lz - 7, lw + 14, lh + 14, r + 4);
      ctx.fill();
      bCtx.fillStyle = '#E0E0E0';
      bCtx.beginPath();
      bCtx.roundRect(lx - 7, lz - 7, lw + 14, lh + 14, r + 4);
      bCtx.fill();

      ctx.fillStyle = '#6FA25D';
      ctx.beginPath();
      ctx.roundRect(lx, lz, lw, lh, r);
      ctx.fill();
      bCtx.fillStyle = '#707070';
      bCtx.beginPath();
      bCtx.roundRect(lx, lz, lw, lh, r);
      bCtx.fill();
      rCtx.fillStyle = '#F5F5F5';
      rCtx.beginPath();
      rCtx.roundRect(lx, lz, lw, lh, r);
      rCtx.fill();
      for (let i = 0; i < 650; i++) {
        const gx = lx + 4 + rand() * (lw - 8);
        const gy = lz + 4 + rand() * (lh - 8);
        ctx.fillStyle = rand() > 0.45 ? 'rgba(65, 112, 48, 0.28)' : 'rgba(155, 200, 115, 0.25)';
        ctx.fillRect(gx, gy, 4 + rand() * 5, 3);
        bCtx.fillStyle = rand() > 0.5 ? '#A2A2A2' : '#4E4E4E';
        bCtx.fillRect(gx, gy, 3, 3);
      }
    };
    drawLawn(-1.95, -2.1, -0.78, -0.7, 20);
    drawLawn(0.88, -2.1, 2.05, -0.7, 20);
    drawLawn(-1.95, 0.85, -0.78, 2.1, 20);
    drawLawn(0.88, 0.85, 2.05, 2.1, 20);
    drawLawn(-4.75, -3.5, -3.55, 3.6, 12);
    drawLawn(3.65, -3.5, 4.75, 3.6, 12);

    // 门前浅色石材带的伸缩缝与楼下卵石收边。
    for (const x of [-4.77, -3.49, 3.58, 4.78]) {
      ctx.fillStyle = 'rgba(83,74,64,.32)';
      for (let i = 0; i < 28; i++) ctx.fillRect(wx(x) - 6, wz(-3.5 + i / 4), 12, 1.8);
    }
    // 中央拼花石材圆盘
    const cx = wx(0.05, 14);
    const cz = wz(0.15, 13);
    ctx.strokeStyle = 'rgba(14, 51, 134, 0.16)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cz, 54, 0, Math.PI * 2);
    ctx.stroke();
    grain(ctx, rand, 25);

    return {
      map: configureColorTexture(new THREE.CanvasTexture(colC), 8),
      bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
      roughnessMap: configureLinearTexture(new THREE.CanvasTexture(roughC), 4),
    };
  }

  if (sceneId === 'SCN-CAMPUS-01') {
    ctx.fillStyle = '#CFD5D1';
    ctx.fillRect(0, 0, S, S);
    bCtx.fillStyle = '#404040';
    bCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#C8C8C8';
    rCtx.fillRect(0, 0, S, S);
    const step = 42;
    for (let y = 0; y < S; y += step) {
      for (let x = 0; x < S; x += step) {
        const d = (rand() - 0.5) * 10;
        ctx.fillStyle = `rgb(${224 + d}, ${228 + d}, ${225 + d})`;
        ctx.fillRect(x + 1.5, y + 1.5, step - 3, step - 3);
        const bv = Math.round(140 + (rand() - 0.5) * 20);
        bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
        bCtx.fillRect(x + 2, y + 2, step - 4, step - 4);
      }
    }
    const cx = wx(0.2, 14);
    ctx.fillStyle = '#EEF1ED';
    ctx.fillRect(cx - 58, 0, 116, S);
    rCtx.fillStyle = '#8C8C8C';
    rCtx.fillRect(cx - 58, 0, 116, S);
    ctx.fillStyle = '#6FA265';
    ctx.fillRect(0, 0, 86, S);
    ctx.fillRect(S - 86, 0, 86, S);
    rCtx.fillStyle = '#F2F2F2';
    rCtx.fillRect(0, 0, 86, S);
    rCtx.fillRect(S - 86, 0, 86, S);
    grain(ctx, rand, 19);
    return {
      map: configureColorTexture(new THREE.CanvasTexture(colC), 8),
      bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
      roughnessMap: configureLinearTexture(new THREE.CanvasTexture(roughC), 4),
    };
  }

  if (sceneId === 'SCN-WAREHOUSE-01') {
    // 缎面密封工业环氧地坪（略带反射光泽以呼应 RoomEnvironment IBL）
    ctx.fillStyle = '#C3CAD2';
    ctx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#666666';
    rCtx.fillRect(0, 0, S, S);
    for (let i = 0; i < 2400; i++) {
      const rx = rand() * S;
      const ry = rand() * S;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.045)';
      ctx.fillRect(rx, ry, 6 + rand() * 14, 6 + rand() * 14);
      rCtx.fillStyle = rand() > 0.5 ? '#585858' : '#787878';
      rCtx.fillRect(rx, ry, 10, 10);
    }
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.25)';
    bCtx.strokeStyle = '#383838';
    ctx.lineWidth = 2;
    bCtx.lineWidth = 3;
    for (let k = 0; k < S; k += 128) {
      ctx.beginPath(); ctx.moveTo(k, 0); ctx.lineTo(k, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k); ctx.lineTo(S, k); ctx.stroke();
      bCtx.beginPath(); bCtx.moveTo(k, 0); bCtx.lineTo(k, S); bCtx.stroke();
      bCtx.beginPath(); bCtx.moveTo(0, k); bCtx.lineTo(S, k); bCtx.stroke();
    }
    ctx.strokeStyle = '#EAB308';
    ctx.lineWidth = 10;
    ctx.strokeRect(wx(-3.55, 13), wz(-3.4, 12), wx(3.55, 13) - wx(-3.55, 13), wz(3.4, 12) - wz(-3.4, 12));
    ctx.fillStyle = 'rgba(37, 99, 235, 0.16)';
    ctx.fillRect(wx(-3.2, 13), wz(1.25, 12), 145, 130);
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.65)';
    ctx.lineWidth = 4;
    ctx.strokeRect(wx(-3.2, 13), wz(1.25, 12), 145, 130);
    ctx.fillStyle = 'rgba(234, 91, 24, 0.15)';
    ctx.fillRect(wx(1.8, 13), wz(1.25, 12), 145, 130);
    ctx.strokeStyle = 'rgba(234, 91, 24, 0.65)';
    ctx.strokeRect(wx(1.8, 13), wz(1.25, 12), 145, 130);
    for (const side of [-1, 1]) {
      const x = wx(side * 3.72, 13);
      ctx.fillStyle = '#404B58';
      ctx.fillRect(x - 7, wz(-2.3, 12), 14, wz(2.3, 12) - wz(-2.3, 12));
      ctx.fillStyle = '#E8B43B';
      for (let i = 0; i < 17; i++) {
        const y = wz(-2.29, 12) + i * 23;
        ctx.beginPath();
        ctx.moveTo(x - 7, y);
        ctx.lineTo(x + 7, y + 8);
        ctx.lineTo(x + 7, y + 19);
        ctx.lineTo(x - 7, y + 11);
        ctx.fill();
      }
    }
    grain(ctx, rand, 17);
    return {
      map: configureColorTexture(new THREE.CanvasTexture(colC), 8),
      bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
      roughnessMap: configureLinearTexture(new THREE.CanvasTexture(roughC), 4),
    };
  }

  if (sceneId === 'SCN-LIVING-01') {
    // 缎光清漆橡木地板（木纹凹凸 + 拼接缝）
    ctx.fillStyle = '#B8966C';
    ctx.fillRect(0, 0, S, S);
    bCtx.fillStyle = '#303030';
    bCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#767676';
    rCtx.fillRect(0, 0, S, S);
    const plankH = 44;
    const plankW = 220;
    for (let y = 0; y < S; y += plankH) {
      const off = (Math.floor(y / plankH) % 3) * 74;
      for (let x = -plankW; x < S + plankW; x += plankW) {
        const s = (rand() - 0.5) * 18;
        ctx.fillStyle = `rgb(${214 + s}, ${188 + s}, ${152 + s})`;
        ctx.fillRect(x + off + 1.2, y + 1.2, plankW - 2.4, plankH - 2.4);
        bCtx.fillStyle = '#929292';
        bCtx.fillRect(x + off + 1.5, y + 1.5, plankW - 3, plankH - 3);
        ctx.strokeStyle = 'rgba(110, 74, 38, 0.16)';
        bCtx.strokeStyle = '#6A6A6A';
        ctx.lineWidth = 1;
        for (let g = 0; g < 4; g++) {
          const gy = y + 6 + rand() * (plankH - 12);
          ctx.beginPath(); ctx.moveTo(x + off + 4, gy); ctx.lineTo(x + off + plankW - 4, gy); ctx.stroke();
          bCtx.beginPath(); bCtx.moveTo(x + off + 4, gy); bCtx.lineTo(x + off + plankW - 4, gy); bCtx.stroke();
        }
      }
    }
    return {
      map: configureColorTexture(new THREE.CanvasTexture(colC), 8),
      bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
      roughnessMap: configureLinearTexture(new THREE.CanvasTexture(roughC), 4),
    };
  }

  if (sceneId === 'SCN-PARK-01') {
    ctx.fillStyle = '#719A59';
    ctx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#F2F2F2';
    rCtx.fillRect(0, 0, S, S);
    for (let i = 0; i < 39000; i++) {
      const gx = rand() * S;
      const gy = rand() * S;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(85, 134, 68, 0.28)' : 'rgba(166, 208, 136, 0.24)';
      ctx.fillRect(gx, gy, 1 + rand() * 3, 2 + rand() * 4);
      bCtx.fillStyle = rand() > 0.5 ? '#A8A8A8' : '#585858';
      bCtx.fillRect(gx, gy, 3, 3);
    }
    const px = wx(0, 15);
    const pz = wz(0.1, 14);
    ctx.strokeStyle = '#A49B80';
    ctx.lineWidth = 105;
    ctx.beginPath();
    ctx.roundRect(px - 220, pz - 205, 440, 410, 120);
    ctx.stroke();
    ctx.strokeStyle = '#DDCEB2';
    ctx.lineWidth = 96;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(121,103,79,.5)';
    ctx.setLineDash([1.8, 21]);
    ctx.stroke();
    ctx.setLineDash([]);
    rCtx.strokeStyle = '#CCCCCC';
    rCtx.lineWidth = 96;
    rCtx.beginPath();
    rCtx.roundRect(px - 220, pz - 205, 440, 410, 120);
    rCtx.stroke();
    ctx.strokeStyle = '#BDAD91';
    ctx.lineWidth = 2;
    ctx.stroke();
    // 石板步道收平草地高度纹理。
    bCtx.strokeStyle = '#939393';
    bCtx.lineWidth = 99;
    bCtx.beginPath();
    bCtx.roundRect(px - 220, pz - 205, 440, 410, 120);
    bCtx.stroke();
    grain(ctx, rand, 34);
    return {
      map: configureColorTexture(new THREE.CanvasTexture(colC), 8),
      bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
      roughnessMap: configureLinearTexture(new THREE.CanvasTexture(roughC), 4),
    };
  }

  ctx.fillStyle = '#CFC5B8';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#404040';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#C4C4C4';
  rCtx.fillRect(0, 0, S, S);
  const sz = 48;
  for (let y = 0; y < S; y += sz) {
    for (let x = 0; x < S; x += sz) {
      const d = (rand() - 0.5) * 12;
      ctx.fillStyle = `rgb(${230 + d}, ${221 + d}, ${208 + d})`;
      ctx.fillRect(x + 1.5, y + 1.5, sz - 3, sz - 3);
      bCtx.fillStyle = '#9E9E9E';
      bCtx.fillRect(x + 2, y + 2, sz - 4, sz - 4);
    }
  }
  ctx.strokeStyle = 'rgba(14, 51, 134, 0.16)';
  ctx.lineWidth = 6;
  ctx.strokeRect(wx(-3.1, 14), wz(-3.1, 13), wx(3.1, 14) - wx(-3.1, 14), wz(3.1, 13) - wz(-3.1, 13));
  return {
    map: configureColorTexture(new THREE.CanvasTexture(colC), 8),
    bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
    roughnessMap: configureLinearTexture(new THREE.CanvasTexture(roughC), 4),
  };
}

/** 同一张透明贴图承载三条环形跑道与球场，避免多层地面遮挡点位。 */
export function createTrackTexture(track: string, grass: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const w = canvas.width = 1056;
  const h = canvas.height = 480;
  const ctx = canvas.getContext('2d')!;
  const oval = (inset: number) => {
    ctx.beginPath();
    ctx.roundRect(inset, inset, w - 2 * inset, h - 2 * inset, h / 2 - inset);
  };
  ctx.translate(w, h);
  ctx.rotate(Math.PI);
  ctx.fillStyle = track;
  oval(0);
  ctx.fill();
  ctx.save();
  oval(78);
  ctx.clip();
  ctx.fillStyle = grass;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(18,70,48,.14)';
  for (let x = 0; x < w; x += 96) ctx.fillRect(x, 0, 48, h);
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,253,232,.88)';
  ctx.lineWidth = 3;
  for (const inset of [3, 28, 52, 77]) {
    oval(inset);
    ctx.stroke();
  }
  ctx.fillStyle = '#FFFAE8';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillRect(740, 402, 4, 76);
  for (let i = 0; i < 3; i++) {
    ctx.fillText(String(i + 1), 716, 422 + 24 * i);
    ctx.fillRect(275 + i * 38, 3 + 24 * i, 4, 26);
  }
  ctx.strokeStyle = 'rgba(255,255,247,.68)';
  ctx.strokeRect(251, 108, 554, 264);
  ctx.strokeRect(251, 170, 86, 140);
  ctx.strokeRect(719, 170, 86, 140);
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 48, 0, Math.PI * 2);
  ctx.moveTo(w / 2, 108);
  ctx.lineTo(w / 2, 372);
  ctx.stroke();
  grain(ctx, seededRand(893), 29);
  return configureColorTexture(new THREE.CanvasTexture(canvas), 8);
}

/** 桌面刻度根据模型真实宽度换算。沿默认相机一侧读取，避免标尺倒置。 */
export function createWorkbenchMatPbrSet(isWood: boolean, widthM: number): PbrTextureSet {
  const W = 1024;
  const H = 800;
  const colC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  colC.width = bumpC.width = roughC.width = W;
  colC.height = bumpC.height = roughC.height = H;
  const ctx = colC.getContext('2d')!;
  const bCtx = bumpC.getContext('2d')!;
  const rCtx = roughC.getContext('2d')!;
  const rand = seededRand(isWood ? 7 : 31);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);

  if (isWood) {
    ctx.fillStyle = '#D7BA92';
    ctx.fillRect(0, 0, W, H);
    rCtx.fillStyle = '#7C7C7C';
    rCtx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 5) {
      const v = Math.sin(y * 0.08) * 7 + (rand() - 0.5) * 6;
      ctx.fillStyle = `rgb(${214 + v}, ${184 + v}, ${144 + v})`;
      ctx.fillRect(0, y, W, 5);
      const bv = Math.round(128 + v * 2);
      bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bCtx.fillRect(0, y, W, 5);
    }
    ctx.strokeStyle = 'rgba(110, 72, 36, 0.22)';
    ctx.lineWidth = 8;
    ctx.strokeRect(18, 18, W - 36, H - 36);
  } else {
    ctx.fillStyle = '#DCE4EE';
    ctx.fillRect(0, 0, W, H);
    rCtx.fillStyle = '#BCBCBC';
    rCtx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(14, 51, 134, 0.14)';
    ctx.lineWidth = 1;
    for (let x = 32; x < W - 32; x += 24) {
      ctx.beginPath(); ctx.moveTo(x, 32); ctx.lineTo(x, H - 32); ctx.stroke();
    }
    for (let y = 32; y < H - 32; y += 24) {
      ctx.beginPath(); ctx.moveTo(32, y); ctx.lineTo(W - 32, y); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(14, 51, 134, 0.34)';
    ctx.lineWidth = 2;
    for (let x = 32; x < W - 32; x += 120) {
      ctx.beginPath(); ctx.moveTo(x, 32); ctx.lineTo(x, H - 32); ctx.stroke();
    }
    ctx.strokeStyle = '#0E3386';
    ctx.lineWidth = 4;
    ctx.strokeRect(32, 32, W - 64, H - 64);
  }

  ctx.translate(W, H);
  ctx.rotate(Math.PI);
  ctx.fillStyle = isWood ? '#865E3E' : '#446287';
  ctx.font = `bold 14px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  const halfCm = Math.floor(widthM * 50) - 5;
  for (let cm = -halfCm; cm <= halfCm; cm++) {
    const x = W / 2 + (cm * W) / (100 * widthM);
    const major = cm % 10 === 0;
    ctx.fillRect(x, H - 30, major ? 2 : 1, major ? 16 : cm % 5 === 0 ? 11 : 6);
    if (major) ctx.fillText(String(cm), x, H - 38);
  }
  ctx.font = `800 18px ${FONT_STACK}`;
  ctx.fillText('SO-101    /    R 350 mm', W / 2, 60);
  for (const x of [54, W - 54]) {
    for (const y of [54, H - 64]) {
      ctx.fillRect(x - 10, y - 1, 20, 2);
      ctx.fillRect(x - 1, y - 10, 2, 20);
    }
  }

  grain(ctx, rand, isWood ? 18 : 12);
  return {
    map: configureColorTexture(new THREE.CanvasTexture(colC), 8),
    bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
    roughnessMap: configureLinearTexture(new THREE.CanvasTexture(roughC), 4),
  };
}

/**
 * 建筑外立面 PBR 贴图组：哑光石材墙面 + 镜面反光玻璃窗（ roughnessMap 驱动 RoomEnvironment 真实反射）
 */
export function createBuildingFacadePbrSet(
  baseColor: string,
  accentColor: string,
  floors = 4,
  cols = 5,
): PbrTextureSet {
  const W = 512;
  const H = 384;
  const colC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  colC.width = bumpC.width = roughC.width = W;
  colC.height = bumpC.height = roughC.height = H;
  const ctx = colC.getContext('2d')!;
  const bCtx = bumpC.getContext('2d')!;
  const rCtx = roughC.getContext('2d')!;
  const rand = seededRand(baseColor.length * 37 + floors * 13 + cols);

  // 哑光真石漆墙体
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, W, H);
  bCtx.fillStyle = '#A8A8A8';
  bCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = '#DCDCDC';
  rCtx.fillRect(0, 0, W, H);

  for (let i = 0; i < 1800; i++) {
    const px = rand() * W;
    const py = rand() * H;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)';
    ctx.fillRect(px, py, 3, 2);
    bCtx.fillStyle = rand() > 0.5 ? '#B8B8B8' : '#949494';
    bCtx.fillRect(px, py, 2, 2);
  }

  // 底层石材基座
  const baseH = H * 0.21;
  ctx.fillStyle = '#8F969E';
  ctx.fillRect(0, H - baseH, W, baseH);
  rCtx.fillStyle = '#B8B8B8';
  rCtx.fillRect(0, H - baseH, W, baseH);
  for (let y = H - baseH; y < H; y += 20) {
    ctx.strokeStyle = 'rgba(30,41,59,0.18)';
    bCtx.strokeStyle = '#606060';
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    bCtx.beginPath(); bCtx.moveTo(0, y); bCtx.lineTo(W, y); bCtx.stroke();
  }
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, H - baseH - 7, W, 7);
  ctx.fillRect(0, 0, W, 16);

  // 楼层线与内凹高反光玻璃窗
  const topPad = 28;
  const usableH = H - baseH - topPad - 14;
  const rowH = usableH / Math.max(1, floors);
  const colW = (W - 44) / Math.max(1, cols);

  for (let r = 0; r < floors; r++) {
    const wy = topPad + r * rowH;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.1)';
    bCtx.fillStyle = '#585858';
    ctx.fillRect(0, wy + rowH - 8, W, 4);
    bCtx.fillRect(0, wy + rowH - 8, W, 4);

    for (let c = 0; c < cols; c++) {
      const wx = 22 + c * colW + colW * 0.13;
      const ww = colW * 0.74;
      const wh = rowH * 0.58;
      // 铝合金深色窗框
      ctx.fillStyle = '#334155';
      ctx.fillRect(wx - 3, wy + 1, ww + 6, wh + 6);
      bCtx.fillStyle = '#404040';
      bCtx.fillRect(wx - 3, wy + 1, ww + 6, wh + 6);
      // 玻璃区域（极低粗糙度 = 真实天空反射）
      const g = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      g.addColorStop(0, '#5A8BB5');
      g.addColorStop(0.45, '#A9CCE8');
      g.addColorStop(1, '#3B5C7B');
      ctx.fillStyle = g;
      ctx.fillRect(wx, wy + 4, ww, wh);
      bCtx.fillStyle = '#202020';
      bCtx.fillRect(wx, wy + 4, ww, wh);
      rCtx.fillStyle = '#121212';
      rCtx.fillRect(wx, wy + 4, ww, wh);

      // 室内窗帘/纵深暗影
      if (rand() > 0.35) {
        ctx.fillStyle = 'rgba(255, 248, 230, 0.24)';
        ctx.fillRect(wx + 2, wy + 4, ww * 0.22, wh);
        ctx.fillRect(wx + ww * 0.78, wy + 4, ww * 0.2, wh);
      }
      // 斜向天空反光带
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.moveTo(wx + 2, wy + 4);
      ctx.lineTo(wx + ww * 0.45, wy + 4);
      ctx.lineTo(wx + ww * 0.16, wy + wh + 4);
      ctx.lineTo(wx + 2, wy + wh + 4);
      ctx.closePath();
      ctx.fill();
      // 窗棂中梃
      ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
      rCtx.fillStyle = '#9A9A9A';
      ctx.fillRect(wx + ww / 2 - 1.2, wy + 4, 2.4, wh);
      rCtx.fillRect(wx + ww / 2 - 1.2, wy + 4, 2.4, wh);
    }
  }

  // 底层大厅入口玻璃门
  const doorW = 86;
  const doorH = baseH - 18;
  const dx = (W - doorW) / 2;
  const dy = H - doorH;
  ctx.fillStyle = '#24303C';
  ctx.fillRect(dx - 6, dy - 6, doorW + 12, doorH + 6);
  ctx.fillStyle = '#73A4CA';
  ctx.fillRect(dx, dy, doorW, doorH);
  rCtx.fillStyle = '#121212';
  rCtx.fillRect(dx, dy, doorW, doorH);
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillRect(dx + doorW / 2 - 2, dy, 4, doorH);

  return {
    map: configureColorTexture(new THREE.CanvasTexture(colC), 8),
    bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
    roughnessMap: configureLinearTexture(new THREE.CanvasTexture(roughC), 4),
  };
}

let cachedBark: BumpTexturePair | null = null;
/**
 * 树木树皮纵纹贴图 + 凹凸贴图
 */
export function createBarkTexture(): BumpTexturePair {
  if (cachedBark) {
    return { map: cachedBark.map.clone(), bumpMap: cachedBark.bumpMap.clone() };
  }
  const S = 256;
  const colC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  colC.width = bumpC.width = S;
  colC.height = bumpC.height = S;
  const ctx = colC.getContext('2d')!;
  const bCtx = bumpC.getContext('2d')!;
  const rand = seededRand(505);

  ctx.fillStyle = '#6B4D35';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);

  for (let i = 0; i < 160; i++) {
    const x = rand() * S;
    const w = 2 + rand() * 5;
    ctx.fillStyle = rand() > 0.45 ? 'rgba(62, 42, 26, 0.55)' : 'rgba(138, 102, 72, 0.35)';
    ctx.fillRect(x, 0, w, S);
    bCtx.fillStyle = rand() > 0.5 ? '#3E3E3E' : '#BCBCBC';
    bCtx.fillRect(x, 0, w, S);
  }
  cachedBark = {
    map: configureColorTexture(new THREE.CanvasTexture(colC), 4),
    bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
  };
  return { map: cachedBark.map.clone(), bumpMap: cachedBark.bumpMap.clone() };
}

let cachedFoliage: BumpTexturePair | null = null;
/**
 * 有机叶片簇斑驳贴图 + 微凹凸贴图
 */
export function createFoliageTexture(): BumpTexturePair {
  if (cachedFoliage) {
    return { map: cachedFoliage.map.clone(), bumpMap: cachedFoliage.bumpMap.clone() };
  }
  const S = 256;
  const colC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  colC.width = bumpC.width = S;
  colC.height = bumpC.height = S;
  const ctx = colC.getContext('2d')!;
  const bCtx = bumpC.getContext('2d')!;
  const rand = seededRand(777);

  // 材质自身已有树种的颜色，贴图仅提供明暗和少量黄绿色偏差。
  ctx.fillStyle = '#D3E1C2';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#606060';
  bCtx.fillRect(0, 0, S, S);

  for (let i = 0; i < 420; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 6 + rand() * 14;
    const light = rand();
    ctx.fillStyle =
      light > 0.65
        ? 'rgba(251, 255, 207, 0.78)'
        : light > 0.3
          ? 'rgba(181, 213, 170, 0.62)'
          : 'rgba(88, 134, 109, 0.52)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    bCtx.fillStyle = light > 0.5 ? '#B8B8B8' : '#3C3C3C';
    bCtx.beginPath();
    bCtx.arc(x, y, r, 0, Math.PI * 2);
    bCtx.fill();
  }
  cachedFoliage = {
    map: configureColorTexture(new THREE.CanvasTexture(colC), 4),
    bumpMap: configureLinearTexture(new THREE.CanvasTexture(bumpC), 4),
  };
  return { map: cachedFoliage.map.clone(), bumpMap: cachedFoliage.bumpMap.clone() };
}

/**
 * 1024×256 高清建筑实体铭牌/门头牌匾纹理
 */
export function createSignboardTexture(
  text: string,
  bg: string,
  fg = '#FFFFFF',
  accent = '#FDBA74',
): THREE.CanvasTexture {
  const W = 1024;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,0.78)';
  ctx.lineWidth = 10;
  ctx.strokeRect(18, 18, W - 36, H - 36);
  ctx.fillStyle = accent;
  ctx.fillRect(42, 48, 22, H - 96);

  let fontSize = 118;
  ctx.font = `900 ${fontSize}px ${FONT_STACK}`;
  while (ctx.measureText(text).width > W - 168 && fontSize > 56) {
    fontSize -= 6;
    ctx.font = `900 ${fontSize}px ${FONT_STACK}`;
  }
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, W / 2 + 16, H / 2 + 4);

  return configureColorTexture(new THREE.CanvasTexture(canvas), 8);
}

/**
 * 快递纸箱/瓦楞货箱高真纹理（牛皮纸纹 + 中缝胶带 + 条码面单 + 易碎向上图标）
 */
export function createCardboardTexture(): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(103);

  ctx.fillStyle = '#C99C6B';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 1200; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(92,58,24,0.1)';
    ctx.fillRect(rand() * S, rand() * S, 16 + rand() * 30, 3);
  }
  // 瓦楞压痕边线
  ctx.strokeStyle = 'rgba(92, 58, 24, 0.25)';
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, S - 24, S - 24);
  // 半透明棕色封箱胶带
  ctx.fillStyle = 'rgba(232, 206, 158, 0.78)';
  ctx.fillRect(S / 2 - 32, 0, 64, S);
  // 清晰白色快递面单 + 条码
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(46, 78, 154, 114);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.strokeRect(46, 78, 154, 114);
  ctx.fillStyle = '#EA5B18';
  ctx.fillRect(58, 92, 56, 18);
  ctx.fillStyle = '#1E293B';
  for (let x = 60; x < 186; x += 9) {
    ctx.fillRect(x, 146, x % 18 === 0 ? 5 : 2.5, 32);
  }
  // 黑色“向上/小心轻放”标识
  ctx.fillStyle = '#3B2818';
  ctx.fillRect(360, 380, 100, 10);
  ctx.beginPath();
  ctx.moveTo(385, 330); ctx.lineTo(370, 354); ctx.lineTo(400, 354); ctx.closePath();
  ctx.fill();
  ctx.fillRect(380, 354, 10, 22);
  ctx.beginPath();
  ctx.moveTo(435, 330); ctx.lineTo(420, 354); ctx.lineTo(450, 354); ctx.closePath();
  ctx.fill();
  ctx.fillRect(430, 354, 10, 22);

  return configureColorTexture(new THREE.CanvasTexture(canvas), 8);
}

/**
 * 创建挂载到 3D 场景中的锚点引用，配合 SimViewport3D 屏幕投影 HTML/CSS 铭牌渲染，
 * 保证所有物理对象文字在任意屏幕分辨率、任意缩放视角下均保持 100% 锐利可读。
 */
export function registerWorldLabel(
  parent: THREE.Object3D,
  text: string,
  position: [number, number, number],
  list: LabelAnchorEntry[],
  opts: LabelAnchorOptions = {},
): THREE.Object3D {
  const marker = new THREE.Object3D();
  marker.position.set(position[0], position[1], position[2]);
  parent.add(marker);
  list.push({
    text,
    object: marker,
    localOffset: opts.localOffset,
    bg: opts.bg ?? '#FFFFFF',
    fg: opts.fg ?? '#0F172A',
    border: opts.border ?? '#0E3386',
    accentDot: opts.accentDot,
    priority: opts.priority ?? 1,
    kind: opts.kind ?? 'point',
  });
  return marker;
}
