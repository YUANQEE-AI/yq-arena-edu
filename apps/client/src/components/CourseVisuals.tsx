import React, { Suspense, useEffect, useState } from 'react';
import { Image as ImageIcon, Map as MapIcon } from 'lucide-react';
import type { SceneAnchor } from '@yq-edu/shared';
import { useI18n } from '../i18n';

const SceneIllustration = React.lazy(() =>
  import('./SceneIllustration').then((m) => ({ default: m.SceneIllustration })),
);

// Scene × Robot covers (13) — static WebP ES imports so Vite bundles offline for Web & Tauri Desktop
import sceneXiaoquQuad from '../assets/courses/scene-xiaoqu-quad.webp';
import sceneXiaoquWheel from '../assets/courses/scene-xiaoqu-wheel.webp';
import sceneCampusQuad from '../assets/courses/scene-campus-quad.webp';
import sceneCampusBiped from '../assets/courses/scene-campus-biped.webp';
import sceneCampusWheel from '../assets/courses/scene-campus-wheel.webp';
import sceneCampusCustom from '../assets/courses/scene-campus-custom.webp';
import sceneParkQuad from '../assets/courses/scene-park-quad.webp';
import sceneLivingQuad from '../assets/courses/scene-living-quad.webp';
import sceneLivingBiped from '../assets/courses/scene-living-biped.webp';
import sceneLivingArm from '../assets/courses/scene-living-arm.webp';
import sceneWarehouseQuad from '../assets/courses/scene-warehouse-quad.webp';
import sceneWarehouseWheel from '../assets/courses/scene-warehouse-wheel.webp';
import sceneWarehouseArm from '../assets/courses/scene-warehouse-arm.webp';

// 4-Step Loop Storyboard (4)
import loopSeeImg from '../assets/courses/loop-see.webp';
import loopThinkImg from '../assets/courses/loop-think.webp';
import loopActImg from '../assets/courses/loop-act.webp';
import loopFeedbackImg from '../assets/courses/loop-feedback.webp';

// Core Concept / Real-World Diagrams (4)
import conceptLidarSafeImg from '../assets/courses/concept-lidar-safe.webp';
import conceptArmHeightImg from '../assets/courses/concept-arm-height.webp';
import conceptTransportLoopImg from '../assets/courses/concept-transport-loop.webp';
import conceptEthicsFriendlyImg from '../assets/courses/concept-ethics-friendly.webp';

const EXACT_COVER_MAP: Record<string, string> = {
  'SCN-XIAOQU-01::QUAD-GO2': sceneXiaoquQuad,
  'SCN-XIAOQU-01::WHEEL-FHL': sceneXiaoquWheel,
  'SCN-CAMPUS-01::QUAD-GO2': sceneCampusQuad,
  'SCN-CAMPUS-01::BIPED-MICRODUCK': sceneCampusBiped,
  'SCN-CAMPUS-01::WHEEL-FHL': sceneCampusWheel,
  'SCN-PARK-01::QUAD-GO2': sceneParkQuad,
  'SCN-LIVING-01::QUAD-GO2': sceneLivingQuad,
  'SCN-LIVING-01::BIPED-MICRODUCK': sceneLivingBiped,
  'SCN-LIVING-ARM-01::ARM-SO101': sceneLivingArm,
  'SCN-WAREHOUSE-01::QUAD-GO2': sceneWarehouseQuad,
  'SCN-WAREHOUSE-01::WHEEL-FHL': sceneWarehouseWheel,
  'SCN-WAREHOUSE-ARM-01::ARM-SO101': sceneWarehouseArm,
};

export const LOOP_STEP_ART: Record<'see' | 'think' | 'act' | 'feedback', string> = {
  see: loopSeeImg,
  think: loopThinkImg,
  act: loopActImg,
  feedback: loopFeedbackImg,
};

export const CONCEPT_ART = {
  lidarSafe: conceptLidarSafeImg,
  armHeight: conceptArmHeightImg,
  transportLoop: conceptTransportLoopImg,
  ethicsFriendly: conceptEthicsFriendlyImg,
} as const;

/**
 * Resolve the 3D storybook cover art for any (sceneId, modelId) pair across
 * all 48 curriculum units + SCN-CAMPUS-CUSTOM-01, with smart scene-family fallback.
 */
export function getCourseCoverArt(sceneId: string, modelId?: string): string {
  if (sceneId === 'SCN-CAMPUS-CUSTOM-01') {
    return sceneCampusCustom;
  }
  if (modelId) {
    const exact = EXACT_COVER_MAP[`${sceneId}::${modelId}`];
    if (exact) return exact;
  }

  const upperScene = (sceneId || '').toUpperCase();
  const upperModel = (modelId || '').toUpperCase();

  if (upperScene.includes('LIVING-ARM') || (upperScene.includes('LIVING') && upperModel === 'ARM-SO101')) {
    return sceneLivingArm;
  }
  if (upperScene.includes('WAREHOUSE-ARM') || (upperScene.includes('WAREHOUSE') && upperModel === 'ARM-SO101')) {
    return sceneWarehouseArm;
  }
  if (upperScene.includes('XIAOQU')) {
    return upperModel === 'WHEEL-FHL' ? sceneXiaoquWheel : sceneXiaoquQuad;
  }
  if (upperScene.includes('CAMPUS')) {
    if (upperModel === 'BIPED-MICRODUCK') return sceneCampusBiped;
    if (upperModel === 'WHEEL-FHL') return sceneCampusWheel;
    return sceneCampusQuad;
  }
  if (upperScene.includes('PARK')) {
    return sceneParkQuad;
  }
  if (upperScene.includes('LIVING')) {
    return upperModel === 'BIPED-MICRODUCK' ? sceneLivingBiped : sceneLivingQuad;
  }
  if (upperScene.includes('WAREHOUSE')) {
    return upperModel === 'WHEEL-FHL' ? sceneWarehouseWheel : sceneWarehouseQuad;
  }
  return sceneCampusQuad;
}

type ConceptKey = 'arm' | 'transport' | 'ethics' | 'lidar';

const CONCEPT_BY_KEY: Record<ConceptKey, string> = {
  arm: conceptArmHeightImg,
  transport: conceptTransportLoopImg,
  ethics: conceptEthicsFriendlyImg,
  lidar: conceptLidarSafeImg,
};

function matchConceptTitle(title?: string): ConceptKey | null {
  if (!title) return null;
  if (/机械臂|关节|自由度|工作空间|高度|容差|分拣|颜色|rgb|arm|height|sort|tolerance|color/i.test(title)) {
    return 'arm';
  }
  if (/循环|调度|搬运|运送|路径|航点|顺序|条件分支|if.*else|协议|迭代|transport|cargo|loop|route|path|schedule|sequence/i.test(title)) {
    return 'transport';
  }
  if (/伦理|友好|陪伴|互动|礼让|权衡|帕累托|多目标|具身智能|构型|ethics|greet|friendly|kind|safety.*ethic|trade.?off/i.test(title)) {
    return 'ethics';
  }
  if (/激光|测距|障碍|制动|刹|护栏|速度|安全距离|信号|编码|lidar|obstacle|patrol|distance|brake|sensor/i.test(title)) {
    return 'lidar';
  }
  return null;
}

function buildUnitConceptDeck(opts: {
  modelId?: string;
  goalType?: string;
  moduleId?: string;
  sceneId?: string;
}): string[] {
  const { modelId, goalType, moduleId, sceneId } = opts;
  const sceneCover = sceneId ? getCourseCoverArt(sceneId, modelId) : null;

  let ordered: string[];
  if (modelId === 'ARM-SO101' || goalType === 'sort_objects') {
    ordered =
      moduleId === 'ethics'
        ? [conceptArmHeightImg, conceptEthicsFriendlyImg, conceptTransportLoopImg, sceneCover ?? conceptLidarSafeImg]
        : [conceptArmHeightImg, conceptTransportLoopImg, conceptEthicsFriendlyImg, sceneCover ?? conceptLidarSafeImg];
  } else if (goalType === 'transport_cargo') {
    ordered = [conceptTransportLoopImg, conceptLidarSafeImg, conceptEthicsFriendlyImg, sceneCover ?? conceptArmHeightImg];
  } else if (goalType === 'interact_and_greet' || modelId === 'BIPED-MICRODUCK' || moduleId === 'ethics') {
    ordered = [conceptEthicsFriendlyImg, conceptLidarSafeImg, conceptTransportLoopImg, sceneCover ?? conceptArmHeightImg];
  } else if (moduleId === 'embodiment') {
    ordered = [conceptEthicsFriendlyImg, conceptLidarSafeImg, conceptTransportLoopImg, sceneCover ?? conceptArmHeightImg];
  } else {
    ordered = [conceptLidarSafeImg, conceptEthicsFriendlyImg, conceptTransportLoopImg, sceneCover ?? conceptArmHeightImg];
  }

  return Array.from(new Set(ordered));
}

/**
 * Pick the most visually relevant concept artwork for a lesson or concept card.
 * Guarantees distinct illustrations across conceptIndex 0, 1, 2 so sibling cards
 * in the same unit never display duplicate pictures.
 */
export function getConceptArt(opts: {
  modelId?: string;
  goalType?: string;
  moduleId?: string;
  conceptTitle?: string;
  conceptIndex?: number;
  sceneId?: string;
}): string {
  const deck = buildUnitConceptDeck(opts);
  const titleKey = matchConceptTitle(opts.conceptTitle);
  const titleImg = titleKey ? CONCEPT_BY_KEY[titleKey] : null;
  const idx = opts.conceptIndex;

  if (idx === undefined) {
    return titleImg ?? deck[0];
  }

  if (idx === 0) {
    if (titleKey === 'arm' && opts.modelId === 'ARM-SO101') return conceptArmHeightImg;
    return deck[0];
  }

  // Ensure conceptIndex 1, 2, ... never collide with deck[0] or earlier slots
  const reserved = new Set<string>(deck.slice(0, Math.min(idx, deck.length - 1)));
  if (titleImg && !reserved.has(titleImg)) {
    // Also avoid colliding with deck[1] when idx === 2
    if (idx === 1 || titleImg !== deck[1]) {
      return titleImg;
    }
  }

  return deck[idx % deck.length];
}

export interface CourseHeroVisualProps {
  sceneId: string;
  modelId?: string;
  anchors?: SceneAnchor[];
  goalAnchors?: string[];
  locked?: boolean;
  className?: string;
  aspectClass?: string;
  showModeToggle?: boolean;
  defaultMode?: 'art' | 'map';
  badgeText?: string;
  dark?: boolean;
  priority?: boolean;
}

export const CourseHeroVisual: React.FC<CourseHeroVisualProps> = ({
  sceneId,
  modelId,
  anchors,
  goalAnchors,
  locked = false,
  className = '',
  aspectClass = 'aspect-[16/9]',
  showModeToggle = true,
  defaultMode = 'art',
  badgeText,
  dark = false,
  priority = false,
}) => {
  const { tx, tScene } = useI18n();
  const [mode, setMode] = useState<'art' | 'map'>(defaultMode);

  useEffect(() => {
    setMode(defaultMode);
  }, [defaultMode, sceneId, modelId]);

  const coverArt = getCourseCoverArt(sceneId, modelId);
  const sceneLabel = tScene(sceneId, sceneId);

  return (
    <div
      className={`relative w-full overflow-hidden ${aspectClass} ${
        dark ? 'bg-[#0F172A]' : 'bg-[#F1F5FA]'
      } ${className}`}
    >
      {mode === 'art' ? (
        <img
          src={coverArt}
          alt={sceneLabel}
          width={896}
          height={504}
          loading={priority ? undefined : 'lazy'}
          fetchPriority={priority ? 'high' : undefined}
          decoding="async"
          className={`h-full w-full object-cover transition duration-300 ${
            locked ? 'grayscale opacity-75' : ''
          }`}
        />
      ) : (
        <div className={`h-full w-full ${showModeToggle ? 'pt-9' : ''}`}>
          <Suspense fallback={<div className="h-full w-full animate-pulse bg-[#E2E8F0]/50" />}>
            <SceneIllustration
              sceneId={sceneId}
              modelId={modelId ?? 'QUAD-GO2'}
              anchors={anchors}
              goalAnchors={goalAnchors}
              locked={locked}
            />
          </Suspense>
        </div>
      )}

      {/* Optional badge pill in bottom-left when showing 3D art */}
      {mode === 'art' && badgeText && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/55 via-slate-950/15 to-transparent px-3 pt-6 pb-2.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold shadow-xs backdrop-blur-sm ${
              dark
                ? 'bg-[#0F172A]/80 text-white ring-1 ring-white/20'
                : 'bg-white/92 text-[#0F172A] ring-1 ring-black/10'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#EA5B18]" />
            {badgeText}
          </span>
        </div>
      )}

      {/* Floating art / map mode toggle */}
      {showModeToggle && (
        <div
          className={`no-print absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-0.5 rounded-full p-0.5 backdrop-blur-md shadow-sm ${
            dark
              ? 'border border-white/20 bg-[#0F172A]/80'
              : 'border border-white/80 bg-white/90 ring-1 ring-slate-900/10'
          }`}
          role="group"
          aria-label={tx('切换画面视图', 'Alternar vista visual', 'Switch visual view', '切換畫面檢視')}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMode('art');
            }}
            aria-pressed={mode === 'art'}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold transition cursor-pointer ${
              mode === 'art'
                ? dark
                  ? 'bg-white text-[#0F172A] shadow-2xs'
                  : 'bg-[#0E3386] text-white shadow-2xs'
                : dark
                  ? 'text-slate-200 hover:text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <ImageIcon className="h-3 w-3" />
            {tx('绘本图', 'Ilustração', 'Story Art', '繪本圖')}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMode('map');
            }}
            aria-pressed={mode === 'map'}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold transition cursor-pointer ${
              mode === 'map'
                ? dark
                  ? 'bg-white text-[#0F172A] shadow-2xs'
                  : 'bg-[#0E3386] text-white shadow-2xs'
                : dark
                  ? 'text-slate-200 hover:text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <MapIcon className="h-3 w-3" />
            {tx('路线图', 'Mapa', 'Route Map', '路線圖')}
          </button>
        </div>
      )}
    </div>
  );
};
