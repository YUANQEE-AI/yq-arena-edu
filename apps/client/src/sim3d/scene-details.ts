import * as THREE from 'three';

// 一批静态零件共享几何、材质和一次绘制。尺寸、位置均为父物体的局部米制坐标。
type Part = [color: string, x: number, y: number, z: number, w: number, h: number, d: number, yaw?: number];

function addParts(parent: THREE.Object3D, parts: Part[], geometry: THREE.BufferGeometry = new THREE.BoxGeometry()) {
  const batch = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ roughness: 0.72 }), parts.length);
  const transform = new THREE.Object3D();
  const color = new THREE.Color();
  parts.forEach(([hex, x, y, z, w, h, d, yaw = 0], i) => {
    transform.position.set(x, y, z);
    transform.scale.set(w, h, d);
    transform.rotation.y = yaw;
    transform.updateMatrix();
    batch.setMatrixAt(i, transform.matrix);
    batch.setColorAt(i, color.set(hex));
  });
  batch.castShadow = true;
  batch.receiveShadow = true;
  parent.add(batch);
}

export function addLivingWindow(wall: THREE.Group, wallDepth: number) {
  const frame = new THREE.Group();
  frame.position.set(0, 1.54, -wallDepth / 2);
  const view = document.createElement('canvas');
  view.width = 640;
  view.height = 192;
  const ctx = view.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, 192);
  sky.addColorStop(0, '#8CC8E6');
  sky.addColorStop(0.65, '#DAE4D9');
  sky.addColorStop(1, '#F8EEDB');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 640, 192);
  for (let i = 0; i < 17; i++) {
    const y = 25 + Math.abs(Math.sin(i * 375)) * 78;
    ctx.fillStyle = i % 3 ? '#ABBFC4' : '#C5CCC9';
    ctx.fillRect(i * 43, y, 40, 192);
    ctx.fillStyle = '#7C99A6';
    for (let j = 0; j < 8; j++) ctx.fillRect(i * 43 + 5, y + 8 + 11 * j, 30, 5);
  }
  for (let i = 0; i < 145; i++) {
    ctx.fillStyle = ['#7B996A', '#91B578', '#597E5E', '#78A47C'][i % 4];
    ctx.beginPath();
    ctx.arc(i * 4.5, 151 + Math.cos(i * 0.087) * 22 + Math.sin(i * 13) * 15, 26, 0, Math.PI * 2);
    ctx.fill();
  }
  const map = new THREE.CanvasTexture(view);
  map.colorSpace = THREE.SRGBColorSpace;
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.68),
    new THREE.MeshBasicMaterial({ map, toneMapped: false }));
  glass.rotation.y = Math.PI;
  glass.position.z = -0.01;
  frame.add(glass);
  const parts: Part[] = [
    ['#B7885A', 0, -0.92, -0.13, 6.1, 0.1, 0.31],
    ['#725B46', 0, 1.02, -0.2, 6.85, 0.055, 0.065],
  ];
  for (const y of [-0.84, 0.38, 0.84]) parts.push(['#FFF9EA', 0, y, -0.07, 5.7, 0.07, 0.1]);
  for (let i = -2; i <= 2; i++) parts.push(['#FFF9EA', 1.4 * i, 0, -0.07, 0.075, 1.7, 0.1]);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      parts.push([i % 2 ? '#50818A' : '#779FA0', side * (2.46 + 0.14 * i), -0.14, -0.22,
        0.17, 2.25, 0.12, side * (i % 2 ? 0.5 : -0.5)]);
    }
  }
  addParts(frame, parts);
  wall.add(frame);
}

export function addBookcase(group: THREE.Group, [w, h, d]: number[], wood: string) {
  const parts: Part[] = [['#64432F', w / 2 - 0.025, h / 2, 0, 0.05, h - 0.18, d - 0.12]];
  for (const side of [-1, 1]) parts.push([wood, 0, h / 2, side * (d / 2 - 0.03), w, h - 0.18, 0.06]);
  const spines = ['#266777', '#CC7654', '#EAC272', '#738D6E', '#6A5355', '#354F70'];
  const pitch = (d - 0.24) / 15;
  for (let row = 0; row <= 3; row++) {
    const y = 0.045 + row * (h - 0.09) / 3;
    const outer = row === 0 || row === 3;
    parts.push([wood, outer ? 0 : -0.025, y, 0, outer ? w : w - 0.05, 0.09, outer ? d : d - 0.12]);
    if (row === 3) break;
    for (let i = 0; i < 15; i++) {
      const height = h * (0.16 + ((row * 7 + i * 3) % 5) * 0.021);
      const z = (i - 7) * pitch;
      parts.push([spines[(i + 2 * row) % spines.length], 0, y + 0.045 + height / 2, z, w * 0.84, height, pitch * 0.91]);
      parts.push(['#F4E5C0', -w * 0.42, y + height - 0.04, z, 0.008, 0.028, pitch * 0.77]);
    }
  }
  addParts(group, parts);
}

export function addPondGarden(group: THREE.Group, width: number, depth: number) {
  const stones: Part[] = [];
  const reeds: Part[] = [];
  const petals: Part[] = [];
  for (let i = 0; i < 26; i++) {
    const a = Math.PI * 2 * i / 26;
    const x = Math.cos(a) * width * 0.536;
    const z = Math.sin(a) * depth * 0.536;
    stones.push([['#969F94', '#B5AB95', '#8A948D'][i % 3], x, 0.086, z,
      0.12, 0.08 + 0.024 * (i % 3), 0.165, -a]);
    if (i % 9 > 2) continue;
    for (let j = 0; j < 4; j++) {
      const h = 0.16 + 0.06 * ((j + i) % 4);
      reeds.push([j % 2 ? '#678D42' : '#9AAE49', x * 0.85 + j * 0.034, 0.1 + h / 2,
        z * 0.86 + Math.sin(j * 3) * 0.12, 0.019, h, 0.02]);
    }
  }
  for (const [x, z] of [[-0.45, 0.25], [0.38, -0.18]]) {
    for (let i = 0; i < 7; i++) {
      const a = 2 * Math.PI * i / 7;
      petals.push(['#FFAEBC', x + 0.066 * Math.cos(a), 0.15, z + 0.066 * Math.sin(a), 0.07, 0.036, 0.039, -a]);
    }
    petals.push(['#FFCC51', x, 0.172, z, 0.045, 0.043, 0.045]);
  }
  addParts(group, stones, new THREE.IcosahedronGeometry(1, 0));
  addParts(group, petals, new THREE.SphereGeometry(1, 8, 5));
  addParts(group, reeds, new THREE.ConeGeometry(1, 1, 5));
}

export function addRoofEquipment(group: THREE.Group, w: number, h: number, d: number) {
  const parts: Part[] = [];
  // 屋顶长边排列成组光伏板，短边留给设备和检修通道。
  const alongX = w > d;
  const n = Math.floor(Math.max(w, d) * 0.29);
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const pos = side * (Math.max(w, d) / 2 - 0.48 - i * 0.7);
      const x = alongX ? pos : 0;
      const z = alongX ? 0 : pos;
      const yaw = alongX ? 0 : Math.PI / 2;
      parts.push(['#BECAD3', x, h + 0.14, z, 0.68, 0.14, 1.08, yaw]);
      for (const a of [-0.15, 0.15]) {
        for (const b of [-0.24, 0.24]) {
          parts.push(['#365778', x + (alongX ? a : b), h + 0.22, z + (alongX ? b : a),
            0.28, 0.025, 0.46, yaw]);
        }
      }
    }
  }
  if (parts.length) addParts(group, parts);
}
