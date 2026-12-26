import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import type { SceneDefinition } from '@yq-edu/sim-engine';

export interface SparkSceneLayer {
  active: boolean;
  splatCount: number;
  dispose: () => void;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Spark.js 3D Gaussian Splatting 增强渲染层（与 Three.js PBR 混合渲染）：
 * - 使用 SparkRenderer + SplatMesh 在树木冠层、灌木绿篱、花坛花卉、路灯暖光光晕、池塘水波反光与远景绿化处
 *   生成柔和的体积高斯溅射云（Volumetric 3DGS），消除低多边形植物/光效的生硬棱角；
 * - 若后续传入实景扫描的 .spz / .ply / .splat / .sog URL，可直接叠加真实 3DGS 实景底座。
 * - Spark 不可用时保留 Three.js 道具。无 WebGL2 时由视窗切换到 2D 画布。
 */
export function createSparkSceneLayer(
  renderer: THREE.WebGLRenderer,
  threeScene: THREE.Scene,
  scene: SceneDefinition,
  opts?: { splatUrl?: string; compact?: boolean; onDirty?: () => void },
): SparkSceneLayer {
  if (!renderer.capabilities.isWebGL2) {
    return { active: false, splatCount: 0, dispose: () => {} };
  }

  let spark: SparkRenderer | null = null;
  const meshes = new Set<SplatMesh>();
  let disposed = false;
  const release = (mesh: SplatMesh) => {
    if (!meshes.delete(mesh)) return;
    threeScene.remove(mesh);
    try { mesh.dispose(); } catch { /* WebGL context lost */ }
  };
  const attach = (mesh: SplatMesh) => {
    meshes.add(mesh);
    // 外部文件的解析错误发生在构造函数返回后。单个文件失败时保留程序化植被。
    void mesh.initialized.then(() => {
      if (disposed) {
        release(mesh);
        return;
      }
      threeScene.add(mesh);
      opts?.onDirty?.();
    }).catch((err) => {
      release(mesh);
      if (!disposed) console.warn('[SparkLayer] splat initialization failed:', err);
    });
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const mesh of meshes) {
      if (mesh.isInitialized) release(mesh);
    }
    if (spark) {
      threeScene.remove(spark);
      try { spark.dispose(); } catch { /* WebGL context lost */ }
    }
  };
  let splatCount = 0;
  const compact = Boolean(opts?.compact);

  try {
    spark = new SparkRenderer({ renderer, onDirty: opts?.onDirty });
    spark.minPixelRadius = 0.85;
    spark.maxStdDev = 1.85;
    threeScene.add(spark);

    const rand = seededRand(scene.sceneId.length * 1337 + 2026);
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const center = new THREE.Vector3();
    const scales = new THREE.Vector3();
    const color = new THREE.Color();

    const proceduralMesh = new SplatMesh({
      constructSplats: (splats) => {
        const pushLeafCluster = (
          cx: number,
          cy: number,
          cz: number,
          rx: number,
          ry: number,
          rz: number,
          baseHex: string,
          count: number,
          leafSize: number,
        ) => {
          const base = new THREE.Color(baseHex);
          for (let i = 0; i < count; i++) {
            // 球壳偏外分布让树冠拥有蓬松毛茸茸的叶缘轮廓
            const u = rand() * Math.PI * 2;
            const v = Math.acos(2 * rand() - 1);
            const shell = 0.48 + Math.pow(rand(), 0.65) * 0.52;
            const lx = Math.sin(v) * Math.cos(u) * rx * shell;
            const ly = Math.cos(v) * ry * shell;
            const lz = Math.sin(v) * Math.sin(u) * rz * shell;

            center.set(cx + lx, cy + ly, cz + lz);
            euler.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
            quat.setFromEuler(euler);

            const s = leafSize * (0.68 + rand() * 0.55);
            scales.set(s * (0.9 + rand() * 0.35), s * (0.55 + rand() * 0.35), s * (0.9 + rand() * 0.35));

            // 顶部受暖阳光照射偏黄绿，内部暗部偏深冷墨绿，形成逼真体积光照层次
            const sunBias = (ly / Math.max(0.05, ry)) * 0.14 + (rand() - 0.5) * 0.08;
            color.copy(base).offsetHSL(sunBias > 0 ? -0.025 : 0.015, (rand() - 0.5) * 0.06, sunBias);
            color.convertLinearToSRGB();
            const opacity = 0.42 + rand() * 0.23;
            splats.pushSplat(center, scales, quat, opacity, color);
            splatCount++;
          }
        };

        for (const p of scene.props) {
          if (p.kind === 'tree') {
            const h = p.size[1];
            const w = p.size[0];
            const perTree = compact ? 110 : 260;
            pushLeafCluster(p.position[0], p.position[1] + h * 0.66, p.position[2], w * 0.56, h * 0.28, w * 0.56, p.color, perTree, 0.038);
            pushLeafCluster(p.position[0] - 0.24, p.position[1] + h * 0.54, p.position[2] + 0.18, w * 0.36, h * 0.2, w * 0.36, p.color, Math.round(perTree * 0.45), 0.029);
            pushLeafCluster(p.position[0] + 0.24, p.position[1] + h * 0.57, p.position[2] - 0.18, w * 0.36, h * 0.2, w * 0.36, p.color, Math.round(perTree * 0.45), 0.029);
          } else if (p.kind === 'bench' && (p.color.toLowerCase().includes('6e9a') || p.color.toLowerCase().includes('5b9a'))) {
            // 绿化花坛体积灌木与柔和花朵光点（严格收敛于花坛石材压顶之内）
            const [bw, bh, bd] = p.size;
            pushLeafCluster(p.position[0], bh * 0.86, p.position[2], bw * 0.42, 0.16, bd * 0.36, p.color, compact ? 70 : 210, 0.042);
            const flowerPalette = ['#FB923C', '#FACC15', '#F472B6', '#F8FAFC'];
            const fCount = compact ? 16 : 42;
            for (let i = 0; i < fCount; i++) {
              center.set(
                p.position[0] + (rand() - 0.5) * bw * 0.68,
                bh + 0.04 + rand() * 0.09,
                p.position[2] + (rand() - 0.5) * bd * 0.5,
              );
              quat.identity();
              scales.set(0.026, 0.022, 0.026);
              color.set(flowerPalette[i % flowerPalette.length]).convertLinearToSRGB();
              splats.pushSplat(center, scales, quat, 0.94, color);
              splatCount++;
            }
          } else if (p.kind === 'plant') {
            pushLeafCluster(p.position[0], 0.72, p.position[2], 0.34, 0.32, 0.34, p.color, compact ? 45 : 120, 0.044);
          } else if (p.kind === 'lamp') {
            // 柔和暖色体积光晕（模拟灯具空气散射 Glow）
            const glowCount = compact ? 4 : 10;
            for (let i = 0; i < glowCount; i++) {
              center.set(p.position[0] + 0.34, p.size[1] + 0.015, p.position[2]);
              quat.identity();
              const r = 0.08 + (i / glowCount) * 0.18;
              scales.set(r, r * 0.85, r);
              color.set('#FEF3C7');
              splats.pushSplat(center, scales, quat, 0.055, color);
              splatCount++;
            }
          } else if (p.kind === 'pond') {
            // 生态池塘岸边芦苇绿意与柔和反光斑
            const [pw, , pd] = p.size;
            const sparkN = compact ? 18 : 48;
            for (let i = 0; i < sparkN; i++) {
              const ang = rand() * Math.PI * 2;
              const rx = (0.2 + rand() * 0.3) * pw;
              const rz = (0.2 + rand() * 0.3) * pd;
              center.set(p.position[0] + Math.cos(ang) * rx, 0.11, p.position[2] + Math.sin(ang) * rz);
              quat.identity();
              scales.set(0.035 + rand() * 0.065, 0.009, 0.013 + rand() * 0.027);
              color.set(rand() > 0.4 ? '#E0F2FE' : '#7DD3FC');
              splats.pushSplat(center, scales, quat, 0.24, color);
              splatCount++;
            }
          }
        }

      },
    });
    attach(proceduralMesh);
    const sceneSplatUrl = opts?.splatUrl ?? (scene as SceneDefinition & { splatUrl?: string }).splatUrl;
    if (sceneSplatUrl) attach(new SplatMesh({ url: sceneSplatUrl }));

    return { active: true, splatCount, dispose };
  } catch (err) {
    console.warn('[SparkLayer] gracefully falling back to pure Three.js PBR:', err);
    dispose();
    return { active: false, splatCount: 0, dispose: () => {} };
  }
}
