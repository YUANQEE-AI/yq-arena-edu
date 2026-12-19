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

const FONT_STACK = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';

function configureColorTexture(tex: THREE.CanvasTexture, anisotropy = 4): THREE.CanvasTexture {
  tex.colorSpace = THREE.SRGBColorSpace;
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
    grad.addColorStop(0, '#DCE4EE');
    grad.addColorStop(0.55, '#EEF2F6');
    grad.addColorStop(1, '#F7F9FB');
  } else if (sceneId === 'SCN-WAREHOUSE-01') {
    grad.addColorStop(0, '#CFD7E1');
    grad.addColorStop(0.52, '#E5E9EE');
    grad.addColorStop(1, '#F1F3F6');
  } else if (sceneId === 'SCN-LIVING-01') {
    grad.addColorStop(0, '#E8E0D4');
    grad.addColorStop(0.55, '#F5F0E8');
    grad.addColorStop(1, '#FCF9F4');
  } else if (sceneId === 'SCN-PARK-01') {
    grad.addColorStop(0, '#7ABAEF');
    grad.addColorStop(0.45, '#C8E6F9');
    grad.addColorStop(0.82, '#ECF5FA');
    grad.addColorStop(1, '#F3F7F2');
  } else {
    // 室外小区 / 校园 / 专属中庭晴空
    grad.addColorStop(0, '#8FC4F0');
    grad.addColorStop(0.42, '#C7E2F7');
    grad.addColorStop(0.76, '#E8F2FA');
    grad.addColorStop(1, '#F4F7FA');
  }

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  return configureColorTexture(tex, 1);
}

/**
 * 1024×1024 程序化真实地面贴图（根据场景渲染地砖、柏油路、斑马线、草坪、环氧地坪或木地板）
 */
export function createGroundTexture(
  sceneId: string,
  mode: 'ground' | 'tabletop',
  floorColor: string,
): THREE.CanvasTexture {
  const S = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(sceneId.length * 919 + 42);

  // 辅助坐标映射：默认地面 floorSize = [14, 13] 或对应场景尺度
  const wx = (x: number, w = 14) => ((x + w / 2) / w) * S;
  const wz = (z: number, h = 13) => ((z + h / 2) / h) * S;

  if (mode === 'tabletop') {
    ctx.fillStyle = floorColor;
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 1800; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.025)';
      ctx.fillRect(rand() * S, rand() * S, 4 + rand() * 8, 2 + rand() * 4);
    }
    return configureColorTexture(new THREE.CanvasTexture(canvas));
  }

  if (sceneId === 'SCN-XIAOQU-01') {
    // 暖灰铺装基底
    ctx.fillStyle = '#DED9CF';
    ctx.fillRect(0, 0, S, S);

    // 铺装地砖接缝与微弱色差
    const tileW = 36;
    const tileH = 26;
    for (let y = 0; y < S; y += tileH) {
      const offset = (Math.floor(y / tileH) % 2) * (tileW / 2);
      for (let x = -tileW; x < S + tileW; x += tileW) {
        const shade = (rand() - 0.5) * 10;
        ctx.fillStyle = `rgb(${220 + shade}, ${214 + shade}, ${203 + shade})`;
        ctx.fillRect(x + offset + 1, y + 1, tileW - 2, tileH - 2);
      }
    }

    // 南侧小区门岗柏油车道与斑马线（z ≈ -4.6）
    const roadTop = wz(-6.5, 13);
    const roadBot = wz(-3.75, 13);
    ctx.fillStyle = '#4A5159';
    ctx.fillRect(0, roadTop, S, roadBot - roadTop);
    // 沥青颗粒感
    for (let i = 0; i < 2400; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(rand() * S, roadTop + rand() * (roadBot - roadTop), 2, 2);
    }
    // 车道黄边线与路缘石
    ctx.fillStyle = '#C9C4B8';
    ctx.fillRect(0, roadBot - 6, S, 10);
    ctx.fillStyle = '#EAB308';
    ctx.fillRect(0, roadBot - 14, S, 4);
    // 门岗前斑马线（居中对准门岗 x=-2.6）
    const zStart = wx(-3.7, 14);
    const zEnd = wx(-1.5, 14);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.88)';
    for (let x = zStart; x < zEnd; x += 22) {
      ctx.fillRect(x, roadTop + 42, 11, roadBot - roadTop - 68);
    }

    // 环绕式浅暖灰人行步道框
    const pLeft = wx(-3.3, 14);
    const pRight = wx(3.35, 14);
    const pTop = wz(-3.35, 13);
    const pBot = wz(3.65, 13);
    ctx.fillStyle = '#EAE5DC';
    ctx.beginPath();
    ctx.roundRect(pLeft, pTop, pRight - pLeft, pBot - pTop, 36);
    ctx.fill();
    ctx.strokeStyle = '#C3BCB0';
    ctx.lineWidth = 4;
    ctx.stroke();

    // 步道砖纹
    ctx.strokeStyle = 'rgba(130, 122, 110, 0.16)';
    ctx.lineWidth = 1.5;
    for (let x = pLeft; x < pRight; x += 28) {
      ctx.beginPath(); ctx.moveTo(x, pTop); ctx.lineTo(x, pBot); ctx.stroke();
    }
    for (let y = pTop; y < pBot; y += 28) {
      ctx.beginPath(); ctx.moveTo(pLeft, y); ctx.lineTo(pRight, y); ctx.stroke();
    }

    // 中庭绿化草坪岛（四块柔和绿化区 + 十字石板路留白）
    const drawLawn = (x0: number, z0: number, x1: number, z1: number, r = 22) => {
      const lx = wx(x0, 14);
      const lz = wz(z0, 13);
      const lw = wx(x1, 14) - lx;
      const lh = wz(z1, 13) - lz;
      ctx.fillStyle = '#C5C0B2';
      ctx.beginPath();
      ctx.roundRect(lx - 6, lz - 6, lw + 12, lh + 12, r + 4);
      ctx.fill();
      ctx.fillStyle = '#7FB06B';
      ctx.beginPath();
      ctx.roundRect(lx, lz, lw, lh, r);
      ctx.fill();
      for (let i = 0; i < 420; i++) {
        ctx.fillStyle = rand() > 0.45 ? 'rgba(90, 140, 68, 0.25)' : 'rgba(170, 210, 130, 0.22)';
        ctx.fillRect(lx + 6 + rand() * (lw - 12), lz + 6 + rand() * (lh - 12), 4 + rand() * 5, 3);
      }
    };
    drawLawn(-1.95, -2.1, -0.78, -0.7, 20);
    drawLawn(0.88, -2.1, 2.05, -0.7, 20);
    drawLawn(-1.95, 0.85, -0.78, 2.1, 20);
    drawLawn(0.88, 0.85, 2.05, 2.1, 20);

    // 两侧楼前绿篱带
    drawLawn(-4.75, -3.5, -3.55, 3.6, 12);
    drawLawn(3.65, -3.5, 4.75, 3.6, 12);

    // 中央十字小广场圆盘
    const cx = wx(0.05, 14);
    const cz = wz(0.15, 13);
    ctx.strokeStyle = 'rgba(14, 51, 134, 0.14)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cz, 52, 0, Math.PI * 2);
    ctx.stroke();

    return configureColorTexture(new THREE.CanvasTexture(canvas));
  }

  if (sceneId === 'SCN-CAMPUS-01') {
    ctx.fillStyle = '#E0E5E2';
    ctx.fillRect(0, 0, S, S);
    const step = 42;
    for (let y = 0; y < S; y += step) {
      for (let x = 0; x < S; x += step) {
        const d = (rand() - 0.5) * 9;
        ctx.fillStyle = `rgb(${224 + d}, ${228 + d}, ${225 + d})`;
        ctx.fillRect(x + 1.5, y + 1.5, step - 3, step - 3);
      }
    }
    // 广场主轴浅色大理石带
    const cx = wx(0.2, 14);
    ctx.fillStyle = '#ECEFEB';
    ctx.fillRect(cx - 58, 0, 116, S);
    // 四周校园绿化草带
    ctx.fillStyle = '#75A86E';
    ctx.fillRect(0, 0, 86, S);
    ctx.fillRect(S - 86, 0, 86, S);
    return configureColorTexture(new THREE.CanvasTexture(canvas));
  }

  if (sceneId === 'SCN-WAREHOUSE-01') {
    // 工业浅灰环氧地坪
    ctx.fillStyle = '#C9CFD6';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 2000; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)';
      ctx.fillRect(rand() * S, rand() * S, 6 + rand() * 14, 6 + rand() * 14);
    }
    // 混凝土伸缩缝
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.22)';
    ctx.lineWidth = 2;
    for (let k = 0; k < S; k += 128) {
      ctx.beginPath(); ctx.moveTo(k, 0); ctx.lineTo(k, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k); ctx.lineTo(S, k); ctx.stroke();
    }
    // 主通道黄色安全标线
    ctx.strokeStyle = '#EAB308';
    ctx.lineWidth = 10;
    ctx.strokeRect(wx(-3.55, 13), wz(-3.4, 12), wx(3.55, 13) - wx(-3.55, 13), wz(3.4, 12) - wz(-3.4, 12));
    // 装货 / 卸货功能区色块
    ctx.fillStyle = 'rgba(37, 99, 235, 0.16)';
    ctx.fillRect(wx(-3.2, 13), wz(1.25, 12), 145, 130);
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.65)';
    ctx.lineWidth = 4;
    ctx.strokeRect(wx(-3.2, 13), wz(1.25, 12), 145, 130);

    ctx.fillStyle = 'rgba(234, 91, 24, 0.15)';
    ctx.fillRect(wx(1.8, 13), wz(1.25, 12), 145, 130);
    ctx.strokeStyle = 'rgba(234, 91, 24, 0.65)';
    ctx.strokeRect(wx(1.8, 13), wz(1.25, 12), 145, 130);
    return configureColorTexture(new THREE.CanvasTexture(canvas));
  }

  if (sceneId === 'SCN-LIVING-01') {
    // 温润橡木实木拼接地板
    ctx.fillStyle = '#DFC8A6';
    ctx.fillRect(0, 0, S, S);
    const plankH = 44;
    const plankW = 220;
    for (let y = 0; y < S; y += plankH) {
      const off = (Math.floor(y / plankH) % 3) * 74;
      for (let x = -plankW; x < S + plankW; x += plankW) {
        const s = (rand() - 0.5) * 16;
        ctx.fillStyle = `rgb(${219 + s}, ${195 + s}, ${160 + s})`;
        ctx.fillRect(x + off + 1, y + 1, plankW - 2, plankH - 2);
        // 木纹丝
        ctx.strokeStyle = 'rgba(130, 92, 50, 0.12)';
        ctx.lineWidth = 1;
        for (let g = 0; g < 3; g++) {
          const gy = y + 8 + rand() * (plankH - 16);
          ctx.beginPath(); ctx.moveTo(x + off + 4, gy); ctx.lineTo(x + off + plankW - 4, gy); ctx.stroke();
        }
      }
    }
    return configureColorTexture(new THREE.CanvasTexture(canvas));
  }

  if (sceneId === 'SCN-PARK-01') {
    // 公园自然草地
    ctx.fillStyle = '#89B87A';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 3600; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(110, 158, 92, 0.24)' : 'rgba(178, 214, 150, 0.22)';
      ctx.fillRect(rand() * S, rand() * S, 6 + rand() * 8, 4 + rand() * 5);
    }
    // 环湖石板步道
    const px = wx(0, 15);
    const pz = wz(0.1, 14);
    ctx.strokeStyle = '#E6DEC8';
    ctx.lineWidth = 96;
    ctx.beginPath();
    ctx.roundRect(px - 220, pz - 205, 440, 410, 120);
    ctx.stroke();
    ctx.strokeStyle = '#C8BFA6';
    ctx.lineWidth = 4;
    ctx.stroke();
    return configureColorTexture(new THREE.CanvasTexture(canvas));
  }

  // 本校专属中庭及默认：米暖石材铺装广场
  ctx.fillStyle = '#E5DCD0';
  ctx.fillRect(0, 0, S, S);
  const sz = 48;
  for (let y = 0; y < S; y += sz) {
    for (let x = 0; x < S; x += sz) {
      const d = (rand() - 0.5) * 10;
      ctx.fillStyle = `rgb(${231 + d}, ${222 + d}, ${209 + d})`;
      ctx.fillRect(x + 1.5, y + 1.5, sz - 3, sz - 3);
    }
  }
  ctx.strokeStyle = 'rgba(14, 51, 134, 0.14)';
  ctx.lineWidth = 6;
  ctx.strokeRect(wx(-3.1, 14), wz(-3.1, 13), wx(3.1, 14) - wx(-3.1, 14), wz(3.1, 13) - wz(-3.1, 13));
  return configureColorTexture(new THREE.CanvasTexture(canvas));
}

/**
 * 桌面机械臂精密标定工作垫（毫米网格 + 0.35m 工作半径标尺）或温润木纹书桌
 */
export function createWorkbenchMatTexture(isWood: boolean): THREE.CanvasTexture {
  const W = 1024;
  const H = 800;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(isWood ? 7 : 31);

  if (isWood) {
    ctx.fillStyle = '#D9BE98';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 6) {
      const v = Math.sin(y * 0.08) * 6 + (rand() - 0.5) * 6;
      ctx.fillStyle = `rgb(${216 + v}, ${187 + v}, ${148 + v})`;
      ctx.fillRect(0, y, W, 6);
    }
    ctx.strokeStyle = 'rgba(120, 80, 40, 0.18)';
    ctx.lineWidth = 8;
    ctx.strokeRect(18, 18, W - 36, H - 36);
  } else {
    // 实验室防静电浅青灰切割标定垫
    ctx.fillStyle = '#DFE6EE';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(14, 51, 134, 0.12)';
    ctx.lineWidth = 1;
    for (let x = 32; x < W - 32; x += 24) {
      ctx.beginPath(); ctx.moveTo(x, 32); ctx.lineTo(x, H - 32); ctx.stroke();
    }
    for (let y = 32; y < H - 32; y += 24) {
      ctx.beginPath(); ctx.moveTo(32, y); ctx.lineTo(W - 32, y); ctx.stroke();
    }
    ctx.strokeStyle = '#0E3386';
    ctx.lineWidth = 4;
    ctx.strokeRect(32, 32, W - 64, H - 64);

    // 标尺刻度标记
    ctx.fillStyle = 'rgba(14, 51, 134, 0.45)';
    ctx.font = `700 18px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.fillText('SO-101 精密标定工位 · R = 0.35 m', W / 2, H - 46);
  }

  return configureColorTexture(new THREE.CanvasTexture(canvas));
}

/**
 * 建筑外立面纹理（带反光玻璃窗、窗框、层间线条、底层裙房门厅）
 */
export function createBuildingFacadeTexture(
  baseColor: string,
  accentColor: string,
  floors = 4,
  cols = 5,
): THREE.CanvasTexture {
  const W = 512;
  const H = 384;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, W, H);

  // 底层石材基座
  const baseH = H * 0.2;
  ctx.fillStyle = '#9EA4AA';
  ctx.fillRect(0, H - baseH, W, baseH);
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, H - baseH - 6, W, 6);

  // 顶部女儿墙饰带
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, 0, W, 16);

  // 楼层线条与反光窗户
  const topPad = 30;
  const usableH = H - baseH - topPad - 14;
  const rowH = usableH / Math.max(1, floors);
  const colW = (W - 48) / Math.max(1, cols);

  for (let r = 0; r < floors; r++) {
    const wy = topPad + r * rowH;
    // 层间线条
    ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
    ctx.fillRect(0, wy + rowH - 8, W, 4);

    for (let c = 0; c < cols; c++) {
      const wx = 24 + c * colW + colW * 0.14;
      const ww = colW * 0.72;
      const wh = rowH * 0.56;
      // 窗框
      ctx.fillStyle = '#475569';
      ctx.fillRect(wx - 2, wy + 2, ww + 4, wh + 4);
      // 天空反光玻璃渐变
      const g = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      g.addColorStop(0, '#7AA8CF');
      g.addColorStop(0.55, '#BBD7EE');
      g.addColorStop(1, '#5F84A8');
      ctx.fillStyle = g;
      ctx.fillRect(wx, wy + 4, ww, wh);
      // 斜向高光
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.moveTo(wx + 2, wy + 4);
      ctx.lineTo(wx + ww * 0.48, wy + 4);
      ctx.lineTo(wx + ww * 0.18, wy + wh + 4);
      ctx.lineTo(wx + 2, wy + wh + 4);
      ctx.closePath();
      ctx.fill();
      // 窗棂中梃
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillRect(wx + ww / 2 - 1, wy + 4, 2, wh);
    }
  }

  // 底层大厅入口玻璃门
  const doorW = 84;
  const doorH = baseH - 18;
  const dx = (W - doorW) / 2;
  const dy = H - doorH;
  ctx.fillStyle = '#334155';
  ctx.fillRect(dx - 6, dy - 6, doorW + 12, doorH + 6);
  ctx.fillStyle = '#89B2D3';
  ctx.fillRect(dx, dy, doorW, doorH);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillRect(dx + doorW / 2 - 2, dy, 4, doorH);

  return configureColorTexture(new THREE.CanvasTexture(canvas));
}

/**
 * 1024×256 高清建筑实体铭牌/门头牌匾纹理（如“小区门岗”、“非机动车棚”、“元企智能仓”、“小心台阶”）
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
  // 金属质感内边框
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 10;
  ctx.strokeRect(18, 18, W - 36, H - 36);
  // 左侧品牌色条
  ctx.fillStyle = accent;
  ctx.fillRect(42, 48, 22, H - 96);

  // 自动缩放字号确保长短文本均饱满锐利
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
 * 快递纸箱/瓦楞货箱真实纹理（牛皮纸纹 + 中缝胶带 + 面单标签）
 */
export function createCardboardTexture(): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(103);

  ctx.fillStyle = '#C89B6B';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(92,58,24,0.09)';
    ctx.fillRect(rand() * S, rand() * S, 10 + rand() * 20, 2);
  }
  // 胶带封口
  ctx.fillStyle = 'rgba(235, 210, 168, 0.72)';
  ctx.fillRect(S / 2 - 18, 0, 36, S);
  // 白色快递面单与条码
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(26, 44, 72, 54);
  ctx.fillStyle = '#1E293B';
  for (let x = 34; x < 90; x += 6) {
    ctx.fillRect(x, 76, x % 12 === 0 ? 3 : 1.5, 14);
  }
  ctx.fillStyle = '#EA5B18';
  ctx.fillRect(34, 52, 26, 10);

  return configureColorTexture(new THREE.CanvasTexture(canvas));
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
