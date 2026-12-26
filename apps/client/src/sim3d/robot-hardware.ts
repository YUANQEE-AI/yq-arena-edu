import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type XYZ = [number, number, number];
const steel = '#B3BEC7';
const socket = '#10171F';
const casing = '#374354';
const tau = 2 * Math.PI;

// 在各转动部件的局部坐标系内合批。螺栓、压圈和格栅共享材质，关节仍可单独旋转。
export class Hardware {
  private parts: THREE.BufferGeometry[] = [];

  private add(geometry: THREE.BufferGeometry, color: string, pos: XYZ, rot: XYZ) {
    const geo = geometry.index ? geometry.toNonIndexed() : geometry;
    geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot)));
    geo.translate(...pos);
    const tint = new THREE.Color(color);
    const colors = new Float32Array(geo.getAttribute('position').count * 3);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts.push(geo);
  }

  box(color: string, size: XYZ, pos: XYZ, rot: XYZ = [0, 0, 0]) {
    this.add(new THREE.BoxGeometry(...size), color, pos, rot);
  }

  disk(color: string, radius: number, depth: number, pos: XYZ, axis: 'x' | 'y' | 'z', segments = 24) {
    this.add(new THREE.CylinderGeometry(radius, radius, depth, segments, 1),
      color, pos, [axis === 'z' ? Math.PI / 2 : 0, 0, axis === 'x' ? Math.PI / 2 : 0]);
  }

  cable(color: string, radius: number, points: XYZ[]) {
    const path = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
    this.add(new THREE.TubeGeometry(path, 16, radius, 6, false), color, [0, 0, 0], [0, 0, 0]);
  }

  // 带嵌入式六角螺钉和轴承压圈的侧盖，基准面为电机外侧面。
  hub(x: number, y: number, z: number, radius: number, side: number, holes = 5) {
    const cap = (col: string, r: number, dx: number, depth: number) =>
      this.disk(col, r * radius, depth * radius, [x + side * radius * dx, y, z], 'x');
    cap(socket, 1, 0, 0.1);
    cap(steel, 0.94, 0.05, 0.06);
    cap(casing, 0.83, 0.09, 0.05);
    cap(socket, 0.49, 0.12, 0.04);
    cap(steel, 0.39, 0.15, 0.04);
    cap('#5A6873', 0.24, 0.18, 0.035);
    for (let i = 0; i < holes; i++) {
      const a = tau * i / holes;
      const cy = y + radius * 0.665 * Math.sin(a);
      const cz = z + radius * 0.665 * Math.cos(a);
      this.disk(steel, radius * 0.1, radius * 0.05, [x + side * radius * 0.125, cy, cz], 'x', 8);
      this.disk(socket, radius * 0.055, radius * 0.02, [x + side * radius * 0.155, cy, cz], 'x', 6);
    }
  }

  mount(parent: THREE.Object3D, material: THREE.MeshStandardMaterial) {
    const geometry = mergeGeometries(this.parts);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    this.parts.length = 0;
    return mesh;
  }
}

export function hardwareFinish() {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.56 });
}

/** 多层镜片、压圈和深色内筒。凸面玻璃反射环境灯。 */
export function addStereoOptics(parent: THREE.Object3D, centers: XYZ[], r: number, finish: THREE.MeshStandardMaterial) {
  const mount = new Hardware();
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#0B3546', roughness: 0.12, metalness: 0.42, clearcoat: 1, clearcoatRoughness: 0.04,
  });
  const lensGeo = new THREE.SphereGeometry(r * 0.67, 20, 12);
  for (const [x, y, z] of centers) {
    mount.disk(socket, r * 1.15, r * 0.35, [x, y, z], 'z');
    mount.disk(steel, r, r * 0.18, [x, y, z + r * 0.22], 'z');
    mount.disk('#0C1721', r * 0.9, r * 0.17, [x, y, z + r * 0.32], 'z');
    mount.disk('#497A96', r * 0.73, r * 0.06, [x, y, z + r * 0.42], 'z');
    const lens = new THREE.Mesh(lensGeo, glass);
    lens.scale.z = 0.48;
    lens.position.set(x, y, z + r * 0.43);
    parent.add(lens);
  }
  mount.mount(parent, finish);
}

export function addModelPlate(parent: THREE.Object3D, text: string, w: number, pos: XYZ, rot: XYZ) {
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#182532';
  ctx.fillRect(0, 0, 512, 96);
  ctx.fillStyle = '#F3F7FA';
  ctx.font = 'bold 56px Arial, sans-serif';
  ctx.fillText(text, 22, 68, 365);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = i === 2 ? '#FF722A' : '#8397A6';
    ctx.fillRect(414 + i * 26, 20, 16, 56);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const label = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 96 / 512),
    new THREE.MeshStandardMaterial({ map, roughness: 0.48, metalness: 0.16 }));
  label.position.set(...pos);
  label.rotation.set(...rot);
  parent.add(label);
}

export function addArmHardware(base: THREE.Group, shoulder: THREE.Group, elbow: THREE.Group, wrist: THREE.Group, arm: number, forearm: number) {
  const finish = hardwareFinish();
  const drive = new Hardware();
  drive.disk(socket, 0.048, 0.003, [0, 0.003, 0], 'y', 40);
  for (let i = 0; i < 24; i++) {
    const angle = tau * i / 24;
    drive.box('#7F99B3', [0.002, 0.006, 0.002], [0.044 * Math.sin(angle), 0.01, 0.044 * Math.cos(angle)], [0, angle, 0]);
  }
  drive.mount(base, finish);
  const lower = new Hardware();
  const upper = new Hardware();
  const fingers = new Hardware();
  for (const side of [-1, 1]) {
    lower.hub(side * 0.034, 0, 0, 0.018, side, 6);
    upper.hub(side * 0.028, 0, 0, 0.018, side, 6);
    fingers.hub(side * 0.019, 0, 0, 0.013, side, 4);
    for (let i = 0; i < 5; i++) {
      lower.disk(socket, 0.003, 0.002, [side * 0.015, 0.05 + i * 0.024, -0.009], 'x', 8);
    }
    upper.box('#50667F', [0.002, forearm * 0.66, 0.006], [side * 0.013, forearm / 2, 0]);
    for (const y of [0.038, forearm - 0.035]) {
      upper.disk(steel, 0.0036, 0.003, [side * 0.014, y, 0], 'x', 8);
    }
  }
  // 电缆在各段分别固接，预留肘部回弯，随关节旋转。
  lower.cable(socket, 0.003, [[-0.024, 0, -0.012], [-0.026, 0.042, -0.026],
    [-0.02, arm - 0.04, -0.024], [-0.025, arm, -0.016]]);
  for (const y of [arm * 0.23, arm * 0.76]) {
    lower.box(casing, [0.043, 0.008, 0.006], [0, y, -0.019]);
  }
  upper.cable(socket, 0.0032, [[0.019, 0, -0.012], [0.023, 0.035, -0.023],
    [0.018, forearm - 0.03, -0.021], [0.016, forearm, -0.008]]);
  upper.cable('#E75B1A', 0.0014, [[0.023, 0, -0.009], [0.0265, 0.035, -0.021],
    [0.021, forearm - 0.03, -0.018], [0.018, forearm, -0.008]]);
  lower.mount(shoulder, finish);
  upper.mount(elbow, finish);
  fingers.mount(wrist, finish);
  addModelPlate(elbow, 'SO-101', 0.065, [0.0143, forearm / 2, 0], [0, Math.PI / 2, -Math.PI / 2]);
}
