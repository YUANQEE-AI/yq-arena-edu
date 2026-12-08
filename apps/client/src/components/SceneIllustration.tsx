import React from 'react';
import type { SceneAnchor } from '@yq-edu/shared';
import { getSceneDefinition } from '@yq-edu/curriculum';

const BG_BY_SCENE: Record<string, { bg: string; accent: string; badge: string }> = {
  'SCN-XIAOQU-01': { bg: '#EAE8DF', accent: '#4B8258', badge: '小区巡检' },
  'SCN-CAMPUS-01': { bg: '#E3ECE7', accent: '#C96A52', badge: '校园巡检' },
  'SCN-WAREHOUSE-01': { bg: '#E3E7EC', accent: '#374B5E', badge: '仓储运送' },
  'SCN-WAREHOUSE-ARM-01': { bg: '#ECEAE3', accent: '#0E3386', badge: '机械臂分拣' },
  'SCN-LIVING-01': { bg: '#F2E7D6', accent: '#8C6239', badge: '家庭客厅' },
  'SCN-LIVING-ARM-01': { bg: '#F5ECDF', accent: '#8C6239', badge: '桌面整理' },
  'SCN-PARK-01': { bg: '#D8E7D2', accent: '#2F6F44', badge: '公园巡检' },
  'SCN-CAMPUS-CUSTOM-01': { bg: '#EFE7DC', accent: '#0E3386', badge: '本校专属场景' },
};

const COLOR_MAP: Record<string, string> = {
  red: '#DC2626',
  blue: '#2563EB',
  green: '#16A34A',
  yellow: '#D97706',
};

/**
 * 为全部 48 个单元动态生成高清晰度矢量任务卡插图（无灰色占位框）
 */
export const SceneIllustration: React.FC<{
  sceneId: string;
  modelId: string;
  anchors?: SceneAnchor[];
  goalAnchors?: string[];
  className?: string;
  locked?: boolean;
}> = ({ sceneId, modelId, anchors, goalAnchors, className = '', locked = false }) => {
  const scene = getSceneDefinition(sceneId);
  const theme = BG_BY_SCENE[sceneId] ?? BG_BY_SCENE['SCN-XIAOQU-01'];
  const isTable = scene.mode === 'tabletop';
  const W = 320;
  const H = 190;

  const list = (anchors && anchors.length > 0 ? anchors : Object.values(scene.defaultAnchors).slice(0, 5)).map((a) => ({
    ...scene.defaultAnchors[a.id],
    ...a,
    position: a.position ?? scene.defaultAnchors[a.id]?.position ?? [0, 0, 0],
  }));

  const sx = (x: number) => (isTable ? W / 2 + x * 310 : W / 2 + x * 29);
  const sy = (z: number) => (isTable ? H / 2 + 28 - z * 270 : H / 2 + 6 - z * 19);
  const clipId = React.useId();

  const routeIds = goalAnchors && goalAnchors.length > 0 ? ['start', ...goalAnchors] : [];
  const routePts = routeIds
    .map((id) => list.find((a) => a.id === id) ?? scene.defaultAnchors[id])
    .filter((x): x is SceneAnchor & { position: [number, number, number] } => Boolean(x?.position))
    .map((a) => `${sx(a.position[0]).toFixed(1)},${sy(a.position[2]).toFixed(1)}`)
    .join(' ');

  const botLabel =
    modelId === 'ARM-SO101'
      ? 'SO-101 机械臂'
      : modelId === 'BIPED-MICRODUCK'
        ? 'MicroDuck'
        : modelId === 'WHEEL-FHL'
          ? '风火轮'
          : 'Go2 机器狗';

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={`w-full h-full rounded-lg border border-[#DCD9CF] ${locked ? 'grayscale opacity-70' : ''} ${className}`}
      role="img"
      aria-label={`${theme.badge}任务示意图`}
    >
      <rect width={W} height={H} fill={theme.bg} />
      {/* 细腻底格 */}
      <g stroke="#000000" strokeOpacity="0.06" strokeWidth="1">
        {[40, 80, 120, 160, 200, 240, 280].map((x) => (
          <line key={`vx${x}`} x1={x} y1="0" x2={x} y2={H} />
        ))}
        {[38, 76, 114, 152].map((y) => (
          <line key={`hy${y}`} x1="0" y1={y} x2={W} y2={y} />
        ))}
      </g>

      {/* 场景特征装饰 */}
      {isTable ? (
        <>
          <defs>
            <clipPath id={clipId}>
              <rect x="34" y="16" width="252" height="158" rx="12" />
            </clipPath>
          </defs>
          <rect x="34" y="16" width="252" height="158" rx="12" fill="#FFFFFF" fillOpacity="0.55" stroke="#B8B2A6" strokeWidth="1.5" />
          <g clipPath={`url(#${clipId})`}>
            <circle cx={sx(0)} cy={sy(0)} r={96} fill="#0E3386" fillOpacity="0.04" stroke="#0E3386" strokeOpacity="0.32" strokeWidth="1.8" strokeDasharray="6 4" />
          </g>
          <circle cx={sx(0)} cy={sy(0)} r={12} fill="#252C34" />
          <circle cx={sx(0)} cy={sy(0)} r={5.5} fill="#E65A1C" />
        </>
      ) : (
        <>
          {sceneId === 'SCN-PARK-01' && (
            <ellipse cx={sx(0)} cy={sy(0.2)} rx="38" ry="22" fill="#6BAED6" fillOpacity="0.65" stroke="#3182BD" strokeWidth="1.5" />
          )}
          {sceneId === 'SCN-CAMPUS-01' && (
            <rect x="46" y="102" width="228" height="58" rx="28" fill="#C96A52" fillOpacity="0.26" stroke="#C96A52" strokeOpacity="0.5" />
          )}
          {sceneId === 'SCN-LIVING-01' && (
            <rect x="116" y="68" width="88" height="54" rx="8" fill="#9C734B" fillOpacity="0.25" stroke="#9C734B" />
          )}
          {sceneId === 'SCN-WAREHOUSE-01' && (
            <>
              <rect x="18" y="34" width="16" height="120" rx="3" fill="#475569" fillOpacity="0.65" />
              <rect x="286" y="34" width="16" height="120" rx="3" fill="#475569" fillOpacity="0.65" />
            </>
          )}
          {sceneId === 'SCN-XIAOQU-01' && (
            <rect x="74" y="34" width="172" height="120" rx="10" fill="#FFFFFF" fillOpacity="0.35" stroke="#C2BEB2" />
          )}
        </>
      )}

      {/* 推荐路线虚线 */}
      {routePts && (
        <polyline
          points={routePts}
          fill="none"
          stroke="#0E3386"
          strokeWidth="2.4"
          strokeDasharray="6 4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {/* 语义点位 */}
      {list.map((a) => {
        const px = Math.max(24, Math.min(W - 24, sx(a.position[0])));
        const py = Math.max(24, Math.min(H - 18, sy(a.position[2])));
        if (a.type === 'obstacle') {
          return (
            <g key={a.id}>
              <rect x={px - 14} y={py - 11} width="28" height="22" rx="4" fill="#C28B55" stroke="#8C5A2B" strokeWidth="1.5" />
              <line x1={px - 14} y1={py} x2={px + 14} y2={py} stroke="#E65A1C" strokeWidth="2.5" />
              <text x={px} y={py + 21} fontSize="10" fontWeight="700" fill="#9A3412" textAnchor="middle">
                {a.label}
              </text>
            </g>
          );
        }
        const dotColor =
          a.type === 'start'
            ? '#0E3386'
            : a.color
              ? (COLOR_MAP[a.color] ?? '#2E7D52')
              : a.type === 'unload'
                ? '#E65A1C'
                : '#FFFFFF';
        return (
          <g key={a.id}>
            <circle cx={px} cy={py} r={a.type === 'start' ? 8 : 7} fill={dotColor} stroke="#0E3386" strokeWidth="2" />
            <text
              x={px}
              y={py - 11}
              fontSize="10"
              fontWeight="700"
              fill="#1B222A"
              textAnchor="middle"
            >
              {a.label.length > 6 ? a.label.slice(0, 6) : a.label}
            </text>
          </g>
        );
      })}

      {/* 角落机型与场景角标（置于底部右下角，避免遮挡上方点位文字） */}
      <rect x={W - 88} y={H - 26} width="80" height="20" rx="6" fill="#252C34" fillOpacity="0.86" />
      <text x={W - 48} y={H - 13} fontSize="10" fontWeight="600" fill="#FFFFFF" textAnchor="middle">
        {botLabel}
      </text>
    </svg>
  );
};
