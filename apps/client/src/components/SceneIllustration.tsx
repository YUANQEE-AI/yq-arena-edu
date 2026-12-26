import React from 'react';
import type { SceneAnchor } from '@yq-edu/shared';
import { getSceneDefinition } from '@yq-edu/curriculum/scenes';
import { useI18n } from '../i18n';

const BG_BY_SCENE: Record<string, { bg: string; panel: string; grid: string; badge: string }> = {
  'SCN-XIAOQU-01': { bg: '#F1F5FA', panel: '#FFFFFF', grid: '#DCE5F2', badge: '小区巡检' },
  'SCN-CAMPUS-01': { bg: '#EFF5F4', panel: '#FFFFFF', grid: '#D8E7E4', badge: '校园巡检' },
  'SCN-WAREHOUSE-01': { bg: '#EEF2F7', panel: '#FFFFFF', grid: '#D9E1EC', badge: '仓储运送' },
  'SCN-WAREHOUSE-ARM-01': { bg: '#F2F4F8', panel: '#FFFFFF', grid: '#DDE3ED', badge: '机械臂分拣' },
  'SCN-LIVING-01': { bg: '#F4F5F8', panel: '#FFFFFF', grid: '#DFE3EC', badge: '家庭客厅' },
  'SCN-LIVING-ARM-01': { bg: '#F4F5F8', panel: '#FFFFFF', grid: '#DFE3EC', badge: '桌面整理' },
  'SCN-PARK-01': { bg: '#EEF5F0', panel: '#FFFFFF', grid: '#D6E8DC', badge: '公园巡检' },
  'SCN-CAMPUS-CUSTOM-01': { bg: '#F1F4F9', panel: '#FFFFFF', grid: '#DCE3EE', badge: '本校专属场景' },
};

const COLOR_MAP: Record<string, string> = {
  red: '#DC2626',
  blue: '#2563EB',
  green: '#16A34A',
  yellow: '#D97706',
};

/**
 * 为全部 48 个单元动态生成高清晰度矢量任务卡插图（含路径动效与自适应防重叠点位标签）
 */
export const SceneIllustration: React.FC<{
  sceneId: string;
  modelId: string;
  anchors?: SceneAnchor[];
  goalAnchors?: string[];
  className?: string;
  locked?: boolean;
}> = ({ sceneId, modelId, anchors, goalAnchors, className = '', locked = false }) => {
  const { tScene, tAnchor, tRobot } = useI18n();
  const scene = getSceneDefinition(sceneId);
  const theme = BG_BY_SCENE[sceneId] ?? BG_BY_SCENE['SCN-XIAOQU-01'];
  const sceneLabel = tScene(sceneId, theme.badge);
  const isTable = scene.mode === 'tabletop';
  const W = 340;
  const H = 216;

  const list = (anchors && anchors.length > 0 ? anchors : Object.values(scene.defaultAnchors).slice(0, 5)).map((a) => ({
    ...scene.defaultAnchors[a.id],
    ...a,
    position: a.position ?? scene.defaultAnchors[a.id]?.position ?? [0, 0, 0],
  }));

  const sx = (x: number) => (isTable ? W / 2 + x * 310 : W / 2 + x * 29);
  const sy = (z: number) => (isTable ? H / 2 + 26 - z * 270 : H / 2 - 2 - z * 19);
  const clipId = React.useId();
  const routePathId = React.useId();

  const routeIds = goalAnchors && goalAnchors.length > 0 ? ['start', ...goalAnchors] : [];
  const routePts = routeIds
    .map((id) => list.find((a) => a.id === id) ?? scene.defaultAnchors[id])
    .filter((x): x is SceneAnchor & { position: [number, number, number] } => Boolean(x?.position))
    .map((a) => ({
      x: Math.max(36, Math.min(W - 36, sx(a.position[0]))),
      y: Math.max(36, Math.min(H - 36, sy(a.position[2]))),
    }));

  const routeD =
    routePts.length > 1
      ? routePts.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ')
      : '';

  const nonObstacles = list.filter((a) => a.type !== 'obstacle');
  const centerY =
    nonObstacles.length > 0
      ? nonObstacles.reduce((acc, a) => acc + sy(a.position[2]), 0) / nonObstacles.length
      : H / 2;

  const botLabel = tRobot(modelId).shortName;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={`h-full w-full ${locked ? 'grayscale opacity-70' : ''} ${className}`}
      role="img"
      aria-label={sceneLabel}
    >
      <rect width={W} height={H} fill={theme.bg} />
      {/* 细腻冷灰底格 */}
      <g stroke={theme.grid} strokeWidth="1">
        {[42, 84, 126, 168, 210, 252, 294].map((x) => (
          <line key={`vx${x}`} x1={x} y1="0" x2={x} y2={H} />
        ))}
        {[36, 72, 108, 144, 180].map((y) => (
          <line key={`hy${y}`} x1="0" y1={y} x2={W} y2={y} />
        ))}
      </g>

      {/* 场景特征装饰 */}
      {isTable ? (
        <>
          <defs>
            <clipPath id={clipId}>
              <rect x="34" y="16" width="272" height="176" rx="14" />
            </clipPath>
          </defs>
          <rect x="34" y="16" width="272" height="176" rx="14" fill={theme.panel} fillOpacity="0.86" stroke="#CBD5E1" strokeWidth="1.5" />
          <g clipPath={`url(#${clipId})`}>
            <circle cx={sx(0)} cy={sy(0)} r={96} fill="#0E3386" fillOpacity="0.035" stroke="#0E3386" strokeOpacity="0.24" strokeWidth="1.6" strokeDasharray="5 5" />
          </g>
          <circle cx={sx(0)} cy={sy(0)} r={11} fill="#0F172A" />
          <circle cx={sx(0)} cy={sy(0)} r={4.5} fill="#EA5B18" />
        </>
      ) : (
        <>
          {sceneId === 'SCN-PARK-01' && (
            <ellipse cx={sx(0)} cy={sy(0.2)} rx="38" ry="22" fill="#93C5FD" fillOpacity="0.45" stroke="#3B82F6" strokeOpacity="0.45" strokeWidth="1.5" />
          )}
          {sceneId === 'SCN-CAMPUS-01' && (
            <rect x="46" y="114" width="248" height="58" rx="28" fill="#CBD5E1" fillOpacity="0.32" stroke="#94A3B8" strokeOpacity="0.45" />
          )}
          {sceneId === 'SCN-LIVING-01' && (
            <rect x="122" y="74" width="96" height="56" rx="10" fill="#E2E8F0" fillOpacity="0.55" stroke="#94A3B8" strokeOpacity="0.5" />
          )}
          {sceneId === 'SCN-WAREHOUSE-01' && (
            <>
              <rect x="20" y="38" width="14" height="128" rx="4" fill="#64748B" fillOpacity="0.45" />
              <rect x="306" y="38" width="14" height="128" rx="4" fill="#64748B" fillOpacity="0.45" />
            </>
          )}
          {sceneId === 'SCN-XIAOQU-01' && (
            <rect x="76" y="36" width="188" height="132" rx="14" fill={theme.panel} fillOpacity="0.72" stroke="#CBD5E1" strokeWidth="1.2" />
          )}
        </>
      )}

      {/* 推荐路线虚线 + 沿路线移动的动态引导光点 */}
      {routeD && (
        <g>
          <path
            id={routePathId}
            d={routeD}
            fill="none"
            stroke="#0E3386"
            strokeWidth="2.2"
            strokeOpacity="0.72"
            strokeDasharray="6 5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {!locked && (
            <g>
              <circle r="8" fill="#EA5B18" fillOpacity="0.24">
                <animateMotion dur="6.5s" repeatCount="indefinite" rotate="auto">
                  <mpath href={`#${routePathId}`} />
                </animateMotion>
              </circle>
              <circle r="4" fill="#EA5B18" stroke="#FFFFFF" strokeWidth="1.6">
                <animateMotion dur="6.5s" repeatCount="indefinite" rotate="auto">
                  <mpath href={`#${routePathId}`} />
                </animateMotion>
              </circle>
            </g>
          )}
        </g>
      )}

      {/* 语义点位与高对比胶囊标签 */}
      {list.map((a) => {
        const px = Math.max(36, Math.min(W - 36, sx(a.position[0])));
        const py = Math.max(36, Math.min(H - 36, sy(a.position[2])));
        const localized = tAnchor(a.label);
        const isAscii = /^[\x20-\x7E]+$/.test(localized);
        const maxLen = isAscii ? 14 : 8;
        const shortLabel = localized.length > maxLen ? `${localized.slice(0, maxLen - 1)}…` : localized;
        const charPx = isAscii ? 6.6 : 11.8;

        if (a.type === 'obstacle') {
          const pillW = Math.max(48, shortLabel.length * charPx + 16);
          return (
            <g key={a.id}>
              <rect x={px - 15} y={py - 11} width="30" height="22" rx="5" fill="#FDE68A" fillOpacity="0.72" stroke="#D97706" strokeWidth="1.5" />
              <line x1={px - 14} y1={py} x2={px + 14} y2={py} stroke="#EA5B18" strokeWidth="2.2" />
              <rect x={px - pillW / 2} y={py + 14} width={pillW} height="19" rx="9.5" fill="#FFF7ED" fillOpacity="0.96" stroke="#EA5B18" strokeWidth="1.1" />
              <text x={px} y={py + 27.2} fontSize="10.5" fontWeight="800" fill="#9A3412" textAnchor="middle">
                {shortLabel}
              </text>
            </g>
          );
        }

        const isStart = a.type === 'start';
        const dotColor = isStart
          ? '#0E3386'
          : a.color
            ? (COLOR_MAP[a.color] ?? '#2E7D52')
            : a.type === 'unload'
              ? '#EA5B18'
              : '#FFFFFF';

        const labelY = py <= centerY ? Math.max(18, py - 23) : Math.min(H - 19, py + 23);
        const pillW = Math.max(44, shortLabel.length * charPx + 16);
        const labelX = Math.max(pillW / 2 + 6, Math.min(W - pillW / 2 - 6, px));

        return (
          <g key={a.id}>
            {isStart && !locked && (
              <circle cx={px} cy={py} r="11" fill="#0E3386" fillOpacity="0.14">
                <animate attributeName="r" values="9;14;9" dur="2.6s" repeatCount="indefinite" />
                <animate attributeName="fill-opacity" values="0.22;0.04;0.22" dur="2.6s" repeatCount="indefinite" />
              </circle>
            )}
            <circle cx={px} cy={py} r={isStart ? 7.5 : 7} fill={dotColor} stroke="#0E3386" strokeWidth="2" />
            <rect
              x={labelX - pillW / 2}
              y={labelY - 9.5}
              width={pillW}
              height="19"
              rx="9.5"
              fill="#FFFFFF"
              fillOpacity="0.96"
              stroke={isStart ? '#0E3386' : '#94A3B8'}
              strokeOpacity={isStart ? 0.55 : 0.9}
              strokeWidth="1.1"
            />
            <text
              x={labelX}
              y={labelY + 3.6}
              fontSize="11"
              fontWeight="800"
              fill={isStart ? '#0E3386' : '#0F172A'}
              textAnchor="middle"
            >
              {shortLabel}
            </text>
          </g>
        );
      })}

      {/* 左下角机型角标（避免与右下角“推荐路径”角标重叠） */}
      <rect x="10" y={H - 26} width="94" height="18" rx="9" fill="#0F172A" fillOpacity="0.82" />
      <text x="57" y={H - 13.8} fontSize="9.5" fontWeight="700" fill="#FFFFFF" textAnchor="middle">
        {botLabel}
      </text>
    </svg>
  );
};
