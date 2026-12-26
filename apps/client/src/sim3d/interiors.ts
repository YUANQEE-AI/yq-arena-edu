import * as THREE from 'three';
import type { SceneDefinition } from '@yq-edu/sim-engine';
import { makeContactShadowMesh } from './scene-textures';

// 只朝场景内部显示的墙面。俯视和跟随时可从背面看入，低机位不会露出地板的边界。
function wallTexture(industrial: boolean, desktop: boolean) {
  const canvas = document.createElement('canvas');
  const w = canvas.width = 1024;
  const h = canvas.height = 384;
  const ctx = canvas.getContext('2d')!;
  const paint = ctx.createLinearGradient(0, 0, 0, h);
  paint.addColorStop(0, industrial ? '#566576' : '#B7AA94');
  paint.addColorStop(0.2, industrial ? '#C4D0DB' : '#E8E2D8');
  paint.addColorStop(0.88, industrial ? '#909DAC' : '#C9B9A6');
  paint.addColorStop(1, '#645E5C');
  ctx.fillStyle = paint;
  ctx.fillRect(0, 0, w, h);
  if (desktop) {
    ctx.fillStyle = industrial ? '#9EACB8' : '#E6D9C3';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = industrial ? '#536679' : '#BDAB91';
    ctx.fillRect(0, h - 30, w, 30);
    ctx.fillStyle = industrial ? '#C1CBD4' : '#EEE5D5';
    ctx.fillRect(30, 65, 964, 258);
    ctx.fillStyle = industrial ? '#718399' : '#C8B497';
    for (let y = 78; y < 318; y += 14) {
      for (let x = 44; x < 990; x += 14) {
        ctx.beginPath();
        ctx.arc(x, y, 1.9, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.fillStyle = industrial ? '#ECA135' : '#BB8761';
    ctx.fillRect(0, 344, w, 5);
  } else if (industrial) {
    for (let x = 0; x < w; x += 16) {
      ctx.fillStyle = 'rgba(41,60,76,.18)';
      ctx.fillRect(x, 0, 3, h);
      ctx.fillStyle = 'rgba(241,246,252,.2)';
      ctx.fillRect(x + 3, 0, 2, h);
    }
    ctx.fillStyle = '#344D61';
    ctx.fillRect(0, 252, w, h);
    ctx.fillStyle = '#F4A226';
    ctx.fillRect(0, 253, w, 11);
    for (let i = 0; i < 4; i++) {
      const x = i * 256;
      ctx.fillStyle = '#394956';
      ctx.fillRect(x, 0, 19, h);
      ctx.fillStyle = '#586E80';
      ctx.fillRect(x, 0, 10, h);
      ctx.fillStyle = '#30485A';
      ctx.fillRect(x + 37, 40, 200, 68);
      for (let j = 0; j < 4; j++) {
        ctx.fillStyle = '#C5E2F2';
        ctx.fillRect(x + 42 + j * 48, 44, 45, 59);
      }
      if (i % 2 === 0) {
        ctx.fillStyle = '#253843';
        ctx.fillRect(x + 48, 151, 170, 234);
        ctx.fillStyle = '#6E8496';
        for (let j = 0; j < 19; j++) ctx.fillRect(x + 56, 161 + j * 12, 154, 10);
      }
    }
  } else {
    ctx.fillStyle = '#E7DDCC';
    ctx.fillRect(0, h - 16, w, 16);
    ctx.fillStyle = '#9A704E';
    ctx.fillRect(124, 78, 156, h);
    ctx.fillStyle = '#B98C68';
    ctx.fillRect(132, 86, 140, h);
    ctx.fillStyle = '#685B50';
    ctx.fillRect(232, 230, 31, 6);
    for (const x of [536, 704]) {
      ctx.fillStyle = '#876846';
      ctx.fillRect(x, 70, 138, 160);
      ctx.fillStyle = '#F8F5EA';
      ctx.fillRect(x + 5, 75, 128, 150);
      ctx.fillStyle = x === 536 ? '#9AAC98' : '#C78660';
      ctx.beginPath();
      ctx.arc(x + 67, 143, 46, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = '#344F59';
      ctx.fillRect(x + 25, 161, 88, 30);
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export function addInterior(scene: THREE.Scene, def: SceneDefinition) {
  const table = def.mode === 'tabletop';
  const warehouse = def.sceneId.startsWith('SCN-WAREHOUSE');
  if (!warehouse && !def.sceneId.startsWith('SCN-LIVING')) return;
  const [width, depth] = def.floorSize;
  const h = table ? 0.97 : warehouse ? 3.2 : 2.8;
  const material = new THREE.MeshStandardMaterial({ map: wallTexture(warehouse, table), roughness: 0.85 });
  const panel = (w: number, x: number, z: number, yaw: number) => {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    wall.rotation.y = yaw;
    wall.position.set(x, h / 2 - (table ? 0.08 : 0), z);
    scene.add(wall);
  };
  panel(width, 0, -depth / 2, 0);
  panel(depth, width / 2, 0, -Math.PI / 2);
  if (warehouse || table) panel(depth, -width / 2, 0, Math.PI / 2);
  if (table) panel(width, 0, depth / 2, Math.PI);
  else panel(width, 0, warehouse ? 5.01 : 4.36, Math.PI);

  for (const p of def.props) {
    if (!['shelf', 'table', 'bookshelf', 'conveyor', 'dock'].includes(p.kind)) continue;
    const [w, , d] = p.size;
    const shadow = makeContactShadowMesh(w * 0.84, d * 0.85, 0.87);
    shadow.position.set(p.position[0], table && p.kind === 'table' ? -0.079 : table ? 0.0004 : 0.012, p.position[2]);
    scene.add(shadow);
  }
}
