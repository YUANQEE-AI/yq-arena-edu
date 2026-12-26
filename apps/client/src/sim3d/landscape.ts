import * as THREE from 'three';
import type { SceneDefinition } from '@yq-edu/sim-engine';
import { SPARK_GROUND_SCENE_IDS } from './sim-math';
import { makeContactShadowMesh } from './scene-textures';

const tau = 2 * Math.PI;
type Instance = { position: [number, number, number]; scale: [number, number, number]; tint: THREE.Color; yaw: number; tilt: number };

function instances(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, items: Instance[], shadow = false) {
  if (!items.length) return;
  const batch = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  items.forEach(({ position, scale, tint, yaw, tilt }, i) => {
    dummy.position.set(...position);
    dummy.scale.set(...scale);
    dummy.rotation.set(tilt, yaw, 0, 'YXZ');
    dummy.updateMatrix();
    batch.setMatrixAt(i, dummy.matrix);
    batch.setColorAt(i, tint);
  });
  batch.castShadow = shadow;
  batch.receiveShadow = true;
  parent.add(batch);
}

/** 用透明枝条纹理裁切树冠轮廓，避免逐叶建模。 */
function twigTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.strokeStyle = '#76683E';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(64, 124);
  ctx.quadraticCurveTo(52, 54, 67, 14);
  ctx.stroke();
  for (let i = 0; i < 6; i++) {
    for (const side of [-1, 1]) {
      const y = 111 - i * 16 + side * 4;
      const len = 43 - 2 * i;
      ctx.save();
      ctx.translate(60 + Math.abs(3 - i), y);
      ctx.scale(side, 1);
      ctx.rotate(-0.32 - 0.12 * i);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(8, -12, len - 9, -9, len, 0);
      ctx.bezierCurveTo(len - 12, 10, 11, 12, 0, 0);
      const g = ctx.createLinearGradient(0, -9, 0, 8);
      g.addColorStop(0, '#E6EEBF');
      g.addColorStop(0.55, '#FCFCE2');
      g.addColorStop(0.6, '#ACBE91');
      g.addColorStop(1, '#CEDBB2');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.restore();
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function canopyTexture(random: () => number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#99A799';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3600; i++) {
    const x = random() * 256;
    const y = random() * 256;
    const shade = Math.floor(122 + random() * 128);
    ctx.fillStyle = `rgb(${shade}, ${shade}, ${shade * 0.89})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 2 + random() * 6, 2 + random() * 2, random() * Math.PI, 0, tau);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 2;
  return texture;
}

export function addLandscape(scene: THREE.Scene, def: SceneDefinition, compact: boolean) {
  if (!SPARK_GROUND_SCENE_IDS.has(def.sceneId)) return;
  const park = def.sceneId === 'SCN-PARK-01';
  const homes = def.sceneId === 'SCN-XIAOQU-01';
  let seed = 713;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const branches: Instance[] = [];
  const bushes: Instance[] = [];
  const crowns: Instance[] = [];
  const stems: Instance[] = [];
  const flowers: Instance[] = [];
  const leafColor = (v: number) => new THREE.Color().setHSL(0.245 + rand() * 0.1, 0.21 + rand() * 0.19, v, THREE.SRGBColorSpace);
  function leaves(x: number, y: number, z: number, r: number, count: number) {
    if (compact) return;
    for (let i = 0; i < count; i++) {
      const a = rand() * tau;
      const t = 2 * rand() - 1;
      const rx = Math.sqrt(1 - t * t) * r * (0.77 + 0.3 * rand());
      const size = (0.19 + rand() * 0.26) * Math.min(1, r * 2.5);
      branches.push({
        position: [x + rx * Math.sin(a), y + t * r, z + rx * Math.cos(a)],
        scale: [size, size * 1.25, 1], tint: leafColor(0.34 + rand() * 0.21 + t * 0.1),
        yaw: a + Math.PI + rand() - 0.5, tilt: 0.48 + 1.22 * rand(),
      });
    }
  }
  for (const prop of def.props) {
    if (prop.kind !== 'tree') continue;
    const [x, y, z] = prop.position;
    const [w, h] = prop.size;
    leaves(x, y + h * 0.68, z, w * 0.54, 145);
    leaves(x - 0.24, y + h * 0.56, z + 0.17, w * 0.37, 70);
    leaves(x + 0.23, y + h * 0.57, z - 0.17, w * 0.38, 70);
  }

  const hedge = (x: number, z: number, r: number, flower: boolean) => {
    const h = r * (0.65 + rand() * 0.6);
    bushes.push({
      position: [x, h * 0.64, z], scale: [r * 1.06, h, r], tint: leafColor(0.41 + rand() * 0.12),
      yaw: rand() * tau, tilt: rand() * 0.35,
    });
    leaves(x, h * 0.68, z, r * 1.14, 31);
    if (!flower || compact) return;
    const palette = ['#FAE6B4', '#FFE9EA', '#E99188', '#E5BC61'];
    const tint = new THREE.Color(palette[Math.floor(rand() * palette.length)]);
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4;
      flowers.push({
        position: [x + Math.cos(a) * r * 0.6, h * 1.42 + rand() * 0.05, z + Math.sin(a) * r * 0.59],
        scale: [0.035, 0.024, 0.035], tint, yaw: a, tilt: 0.16,
      });
    }
  };
  for (const side of [-1, 1]) {
    const verge = homes ? 4.2 : park ? 5.65 : 6.38;
    for (let i = 0; i < 23; i++) {
      const z = -3.38 + i * 0.31;
      if (homes && (Math.abs(z - 0.3) < 0.4 || Math.abs(z) > 3.05)) continue;
      if (park && Math.sin(i * 0.61) < -0.55) continue;
      hedge(verge * side + (rand() - 0.5) * 0.29, z, 0.23 + rand() * 0.13, i % 3 === 0);
    }
  }
  if (homes || park) {
    for (let i = 0; i < 28; i++) {
      const x = -4.35 + i * 0.32;
      if (homes && x > 1.61) break;
      hedge(x, 4.89 + rand() * 0.08, 0.27 + rand() * 0.08, i % 5 === 0);
    }
  }
  // 场地外的林带按层错开。近处有枝叶，远处只保留树冠剪影，留出南侧门岗。
  for (let i = 0; i < (compact ? 28 : 64); i++) {
    const a = i * 2.39996;
    const distance = 10.8 + rand() * 5;
    const x = distance * Math.sin(a);
    const z = distance * Math.cos(a);
    if (z < -5.4 && Math.abs(x) < 6.8) continue;
    const h = 1.7 + rand() * 2;
    stems.push({ position: [x, h * 0.38 - 0.03, z], scale: [0.09, h * 0.78, 0.09],
      yaw: a, tilt: 0.04, tint: new THREE.Color('#76634A') });
    for (let j = 0; j < 5; j++) {
      const r = 0.42 + rand() * 0.48;
      crowns.push({
        position: [x + Math.sin(j * 2.4) * 0.58, h - j * 0.185, z + Math.cos(j * 2.4) * 0.58],
        scale: [r, r * 1.23, r], yaw: a, tilt: rand() * 0.45, tint: leafColor(0.41 + rand() * 0.14),
      });
    }
  }
  if (park) {
    for (let i = 0; i < 33; i++) {
      const a = i * tau / 33;
      const x = Math.cos(a) * 1.61;
      const z = 0.2 + Math.sin(a) * 1.21;
      if (z < -0.55 || (x > 0.35 && z > 0.85)) continue;
      hedge(x, z, 0.118 + rand() * 0.082, i % 2 === 0);
    }
  }
  const rough = new THREE.MeshStandardMaterial({ roughness: 0.96 });
  const greenery = new THREE.MeshStandardMaterial({ map: canopyTexture(rand), roughness: 0.93 });
  instances(scene, new THREE.IcosahedronGeometry(1, 1), greenery, bushes, true);
  instances(scene, new THREE.IcosahedronGeometry(1, 0), greenery, crowns);
  instances(scene, new THREE.CylinderGeometry(0.55, 1, 1, 6), rough, stems);
  if (flowers.length) instances(scene, new THREE.IcosahedronGeometry(1, 0), rough, flowers);
  if (branches.length) instances(scene, new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial({
    map: twigTexture(), alphaTest: 0.32, roughness: 0.95, side: THREE.DoubleSide,
  }), branches);
  for (const prop of def.props) {
    if (!['gate', 'building', 'gazebo', 'arch'].includes(prop.kind)) continue;
    const contact = makeContactShadowMesh(prop.size[0] * 0.88, Math.max(1, prop.size[2] * 0.82), 0.88, 0.003);
    contact.position.set(prop.position[0], 0.003, prop.position[2]);
    scene.add(contact);
  }
}
