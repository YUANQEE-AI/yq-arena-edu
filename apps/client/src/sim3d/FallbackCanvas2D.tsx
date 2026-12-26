import React, { useEffect, useMemo, useRef } from 'react';
import type { SceneAnchor, TrajectoryFrame } from '@yq-edu/shared';
import { ARM_HOME_POS, resolveSceneLayout, type SceneDefinition } from '@yq-edu/sim-engine';
import { COLOR_HEX, interpolateFrame } from './sim-math';
import { useI18n } from '../i18n';

export function FallbackCanvas2D({
  scene,
  taskAnchors,
  frames,
  currentTime,
  collisionPos,
}: {
  scene: SceneDefinition;
  taskAnchors: SceneAnchor[];
  frames: TrajectoryFrame[];
  currentTime: number;
  collisionPos?: [number, number, number] | null;
}) {
  const { locale, tAnchor } = useI18n();
  const ref = useRef<HTMLCanvasElement | null>(null);
  const layout = useMemo(() => resolveSceneLayout(scene, taskAnchors), [scene, taskAnchors]);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const w = c.width;
    const h = c.height;
    ctx.fillStyle = scene.floorColor;
    ctx.fillRect(0, 0, w, h);

    const isTable = scene.mode === 'tabletop';
    const scale = isTable ? Math.min(w, h) * 1.05 : Math.min(w, h) / 11.5;
    // 与 3D 俯视相机保持一致，屏幕上方为 +Z，右方为 -X。
    const toX = (x: number) => w / 2 - x * scale;
    const toY = (z: number) => h / 2 - z * scale;

    ctx.strokeStyle = scene.gridColor;
    ctx.lineWidth = 1;
    const step = isTable ? 0.1 : 1;
    for (let g = -6; g <= 6; g += step) {
      ctx.beginPath(); ctx.moveTo(toX(g), 0); ctx.lineTo(toX(g), h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, toY(g)); ctx.lineTo(w, toY(g)); ctx.stroke();
    }

    const cur = interpolateFrame(frames, currentTime);
    for (const col of layout.colliders) {
      const pos = cur?.obstacleOffsets?.[col.id] ?? col.position;
      ctx.fillStyle = col.color ?? '#8B7355';
      const rw = col.size[0] * scale;
      const rh = col.size[2] * scale;
      ctx.fillRect(toX(pos[0]) - rw / 2, toY(pos[2]) - rh / 2, rw, rh);
    }

    if (frames.length > 1) {
      ctx.strokeStyle = '#0E3386';
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i < frames.length; i++) {
        const f = frames[i];
        if (f.t > currentTime) break;
        const fx = isTable && f.armEnd ? f.armEnd[0] : f.x;
        const fz = isTable && f.armEnd ? f.armEnd[2] : f.z;
        if (i === 0) ctx.moveTo(toX(fx), toY(fz));
        else ctx.lineTo(toX(fx), toY(fz));
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    for (const a of layout.activeAnchors.values()) {
      const pos = a.type === 'obstacle' ? cur?.obstacleOffsets?.[a.id] : cur?.objectPositions?.[a.id];
      const px = toX((pos ?? a.position)[0]);
      const py = toY((pos ?? a.position)[2]);
      if (a.type !== 'obstacle') {
        ctx.fillStyle = a.type === 'start' ? '#0E3386' : a.color ? (COLOR_HEX[a.color] ?? '#2E7D52') : '#FFFFFF';
        ctx.strokeStyle = '#0E3386';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(px, py, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      const localizedLabel = tAnchor(a.label);
      ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
      const tw = ctx.measureText(localizedLabel).width + 14;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      ctx.roundRect(px - tw / 2, py - 30, tw, 20, 10);
      ctx.fill();
      ctx.strokeStyle = a.type === 'obstacle' ? '#EA5B18' : '#0E3386';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'center';
      ctx.fillText(localizedLabel, px, py - 15.5);
    }

    const start = isTable ? ARM_HOME_POS : layout.anchors.get('start')?.position;
    const rx = cur ? (isTable && cur.armEnd ? cur.armEnd[0] : cur.x) : (start?.[0] ?? 0);
    const rz = cur ? (isTable && cur.armEnd ? cur.armEnd[2] : cur.z) : (start?.[2] ?? 0);
    ctx.fillStyle = '#252C34';
    ctx.beginPath();
    ctx.arc(toX(rx), toY(rz), 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText('R', toX(rx), toY(rz) + 3);

    if (collisionPos && currentTime >= (frames.at(-1)?.t ?? 0) - 0.15) {
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(toX(collisionPos[0]), toY(collisionPos[2]), 20, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [scene, layout, frames, currentTime, collisionPos, locale, tAnchor]);

  return <canvas ref={ref} width={640} height={420} className="w-full h-full object-contain" />;
}
