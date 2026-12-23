import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { useI18n } from '../i18n';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

const THEME_VARS: Record<'dark' | 'light', Record<string, string>> = {
  dark: {
    '--stepper-frame': 'rgba(38, 35, 46, 0.66)',
    '--stepper-frame-edge': 'rgba(255, 255, 255, 0.08)',
    '--stepper-frame-highlight': 'rgba(255, 255, 255, 0.07)',
    '--stepper-frame-shadow':
      '0 22px 44px -20px rgba(0, 0, 0, 0.8), 0 6px 16px -8px rgba(0, 0, 0, 0.5)',
    '--stepper-tile': 'linear-gradient(180deg, #3a3644 0%, #27242f 100%)',
    '--stepper-tile-edge': 'rgba(255, 255, 255, 0.07)',
    '--stepper-tile-highlight': 'rgba(255, 255, 255, 0.12)',
    '--stepper-tile-shadow': '0 4px 10px -4px rgba(0, 0, 0, 0.7)',
    '--stepper-well': 'rgba(255, 255, 255, 0.07)',
    '--stepper-track': 'rgba(255, 255, 255, 0.1)',
    '--stepper-ink': '#f4f4f5',
    '--stepper-muted': 'rgba(244, 244, 245, 0.55)',
    '--stepper-faint': 'rgba(255, 255, 255, 0.22)',
    '--stepper-ring': 'rgba(244, 244, 245, 0.3)',
    '--stepper-solid': '#f4f4f5',
    '--stepper-solid-ink': '#18181b',
    '--stepper-hover': 'brightness(1.12)',
    '--stepper-hover-fill': 'rgba(255, 255, 255, 0.04)',
    '--stepper-solid-hover': 'brightness(0.9)',
    '--stepper-press': 'brightness(0.85)',
  },
  light: {
    '--stepper-frame': 'rgba(241, 245, 249, 0.86)',
    '--stepper-frame-edge': 'rgba(15, 23, 42, 0.08)',
    '--stepper-frame-highlight': 'rgba(255, 255, 255, 0.96)',
    '--stepper-frame-shadow':
      '0 24px 48px -24px rgba(15, 23, 42, 0.24), 0 6px 18px -10px rgba(15, 23, 42, 0.12)',
    '--stepper-tile': 'linear-gradient(180deg, #ffffff 0%, #f8fafc 100%)',
    '--stepper-tile-edge': 'rgba(15, 23, 42, 0.08)',
    '--stepper-tile-highlight': 'rgba(255, 255, 255, 1)',
    '--stepper-tile-shadow': '0 4px 12px -5px rgba(15, 23, 42, 0.18)',
    '--stepper-well': 'rgba(15, 23, 42, 0.055)',
    '--stepper-track': 'rgba(15, 23, 42, 0.09)',
    '--stepper-ink': '#0F172A',
    '--stepper-muted': 'rgba(15, 23, 42, 0.52)',
    '--stepper-faint': 'rgba(15, 23, 42, 0.18)',
    '--stepper-ring': 'rgba(15, 23, 42, 0.28)',
    '--stepper-solid': '#0F172A',
    '--stepper-solid-ink': '#ffffff',
    '--stepper-hover': 'brightness(0.97)',
    '--stepper-hover-fill': 'rgba(15, 23, 42, 0.035)',
    '--stepper-solid-hover': 'brightness(1.18)',
    '--stepper-press': 'brightness(0.92)',
  },
};

const SPRING_LINEAR =
  'linear(0, 0.0603, 0.2033, 0.3821, 0.5633, 0.7258, 0.8584, 0.9574, 1.0242, 1.0634, 1.0809, 1.0828, 1.0747, 1.0613, 1.046, 1.0313, 1.0186, 1.0085, 1.0012, 0.9965, 0.994, 0.9931, 0.9933, 0.9941, 0.9953, 0.9966, 0.9978, 0.9988, 1)';
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const toCssLen = (v: number | string) => (typeof v === 'number' ? `${v}px` : v);

function contrastTextForHex(hex: string): string {
  let clean = String(hex || '').trim().replace('#', '');
  if (clean.length === 3) clean = clean.replace(/./g, (c) => c + c);
  if (!/^[0-9a-f]{6}$/i.test(clean)) return '#ffffff';
  const [r, g, b] = [0, 2, 4].map((offset) => {
    const ch = parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return ch <= 0.03928 ? ch / 12.92 : Math.pow((ch + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#0F172A' : '#ffffff';
}

function resolveSpringEasing(): string {
  if (typeof CSS !== 'undefined' && CSS.supports?.('transition-timing-function', 'linear(0, 1)')) {
    return SPRING_LINEAR;
  }
  return 'cubic-bezier(0.34, 1.4, 0.64, 1)';
}

const AnimatedCheck: React.FC = () => {
  const ref = useRef<HTMLSpanElement | null>(null);
  useIsoLayoutEffect(() => {
    const path = ref.current?.querySelector('path');
    if (
      !path ||
      typeof path.animate !== 'function' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    path.style.strokeDasharray = '24';
    path.animate([{ strokeDashoffset: 24 }, { strokeDashoffset: 0 }], {
      duration: 360,
      easing: EASE_OUT,
    });
  }, []);
  return (
    <span ref={ref} className="stepper__check">
      <Check size={14} strokeWidth={3} />
    </span>
  );
};

export interface StepProps {
  title?: string;
  description?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}

export const Step: React.FC<StepProps> = ({ children }) => (
  <div className="stepper__step">{children}</div>
);

export interface StepperProps {
  children: React.ReactNode;
  step?: number;
  initialStep?: number;
  onStepChange?: (step: number) => void;
  onFinalStepCompleted?: () => void;
  indicator?: 'numbers' | 'dots' | 'bars';
  orientation?: 'horizontal' | 'vertical';
  transition?: 'slide' | 'fade' | 'none';
  linear?: boolean;
  disableStepIndicators?: boolean;
  renderStepIndicator?: (ctx: {
    step: number;
    currentStep: number;
    onStepClick: (next: number) => void;
  }) => React.ReactNode;
  showFooter?: boolean;
  backButtonText?: string;
  nextButtonText?: string;
  completeButtonText?: string;
  backButtonProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  nextButtonProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  completedContent?: React.ReactNode;
  theme?: 'light' | 'dark';
  accentColor?: string;
  frame?: boolean;
  radius?: number;
  width?: number | string;
  className?: string;
  stepCircleContainerClassName?: string;
  stepContainerClassName?: string;
  contentClassName?: string;
  footerClassName?: string;
  style?: React.CSSProperties;
}

export const Stepper: React.FC<StepperProps> = ({
  children,
  step,
  initialStep = 1,
  onStepChange = () => {},
  onFinalStepCompleted = () => {},
  indicator = 'numbers',
  orientation = 'horizontal',
  transition = 'slide',
  linear = false,
  disableStepIndicators = false,
  renderStepIndicator,
  showFooter = true,
  backButtonText = 'Back',
  nextButtonText = 'Continue',
  completeButtonText = 'Complete',
  backButtonProps = {},
  nextButtonProps = {},
  completedContent,
  theme = 'light',
  accentColor,
  frame = true,
  radius = 24,
  width = 480,
  className = '',
  stepCircleContainerClassName = '',
  stepContainerClassName = '',
  contentClassName = '',
  footerClassName = '',
  style,
}) => {
  const { tx } = useI18n();
  const formatStepAria = (num: number, title?: string) =>
    title
      ? tx(`步骤 ${num}: ${title}`, `Passo ${num}: ${title}`, `Step ${num}: ${title}`)
      : tx(`步骤 ${num}`, `Passo ${num}`, `Step ${num}`);
  const steps = React.Children.toArray(children).filter((child): child is React.ReactElement<StepProps> =>
    React.isValidElement(child),
  );
  const totalSteps = steps.length;
  const isControlled = typeof step === 'number';
  const [internalStep, setInternalStep] = useState(initialStep);
  const currentStep = clamp(Math.round(isControlled ? step : internalStep), 1, totalSteps + 1);
  const isCompleted = currentStep > totalSteps;
  const isVerticalReq = orientation === 'vertical';
  const effectiveIndicator = isVerticalReq ? 'numbers' : indicator;
  const hasTitles = steps.some((s) => Boolean(s.props.title));

  const [narrowVertical, setNarrowVertical] = useState(false);
  const [hideRowTitles, setHideRowTitles] = useState(false);
  const isVertical = isVerticalReq && !narrowVertical;

  const [maxReached, setMaxReached] = useState(currentStep);
  if (currentStep > maxReached) setMaxReached(currentStep);

  const [animState, setAnimState] = useState<{
    step: number;
    previous: number | null;
    direction: 1 | -1;
    id: number;
  }>({ step: currentStep, previous: null, direction: 1, id: 0 });

  if (animState.step !== currentStep) {
    setAnimState({
      step: currentStep,
      previous: animState.step,
      direction: currentStep > animState.step ? 1 : -1,
      id: animState.id + 1,
    });
  }

  const rootRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const gliderRef = useRef<HTMLSpanElement | null>(null);
  const segRefs = useRef<Array<HTMLElement | null>>([]);
  const titleRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const enteringRef = useRef<HTMLDivElement | null>(null);
  const leavingRef = useRef<HTMLDivElement | null>(null);
  const prevHeightRef = useRef(0);
  const measuredTitleWidthsRef = useRef<number[]>([]);
  const hideRowTitlesRef = useRef(false);
  hideRowTitlesRef.current = hideRowTitles;
  const gliderInitializedRef = useRef(false);

  const goTo = (next: number) => {
    const clamped = clamp(next, 1, totalSteps + 1);
    if (clamped === currentStep) return;
    if (!isControlled) setInternalStep(clamped);
    if (clamped > totalSteps) onFinalStepCompleted();
    else onStepChange(clamped);
  };

  const canClickStep = (target: number) =>
    !disableStepIndicators &&
    target !== currentStep &&
    (!linear || target <= Math.min(maxReached, totalSteps));

  useIsoLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const compactVert = isVerticalReq && root.clientWidth < 520;
      setNarrowVertical(compactVert);
      const track = trackRef.current;
      if (!track || !hasTitles || (isVerticalReq && !compactVert)) {
        setHideRowTitles(false);
        return;
      }
      const segs = segRefs.current.slice(0, totalSteps);
      if (!hideRowTitlesRef.current) {
        segs.forEach((seg, idx) => {
          const t = titleRefs.current[idx];
          measuredTitleWidthsRef.current[idx] = t && seg?.contains(t) ? t.scrollWidth + 8 : 0;
        });
      }
      const baseW = segs.reduce((acc, seg) => {
        const badgeW = seg?.firstElementChild?.getBoundingClientRect().width ?? 24;
        return acc + badgeW + 24;
      }, 0);
      const titlesW = measuredTitleWidthsRef.current
        .slice(0, totalSteps)
        .reduce((acc, w) => acc + (w || 0), 0);
      const availableW = track.clientWidth - 8 - 4 * Math.max(0, totalSteps - 1);
      setHideRowTitles(baseW + titlesW > availableW + 0.5);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => ro.disconnect();
  }, [isVerticalReq, hasTitles, frame, totalSteps, effectiveIndicator]);

  useIsoLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    prevHeightRef.current = vp.offsetHeight;
    const ro = new ResizeObserver(() => {
      prevHeightRef.current = vp.offsetHeight;
    });
    ro.observe(vp);
    return () => ro.disconnect();
  }, []);

  useIsoLayoutEffect(() => {
    if (animState.id === 0) return;
    const vp = viewportRef.current;
    const entering = enteringRef.current;
    const leaving = leavingRef.current;
    const animId = animState.id;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mode = transition === 'none' ? 'none' : reduced ? 'fade' : transition;
    const finishLeaving = () =>
      setAnimState((prev) => (prev.id === animId ? { ...prev, previous: null } : prev));

    if (leaving && entering && leaving.contains(document.activeElement)) {
      entering.focus({ preventScroll: true });
    }
    if (!vp || typeof vp.animate !== 'function' || mode === 'none') {
      finishLeaving();
      return;
    }

    for (const node of [vp, entering, leaving]) {
      node?.getAnimations().forEach((a) => a.cancel());
    }

    const oldH = prevHeightRef.current;
    const newH = vp.offsetHeight;
    const spring = resolveSpringEasing();
    if (Math.abs(oldH - newH) > 0.5) {
      vp.animate([{ height: `${oldH}px` }, { height: `${newH}px` }], {
        duration: reduced ? 200 : 560,
        easing: reduced ? EASE_OUT : spring,
      });
    }

    const axis = isVerticalReq ? 'Y' : 'X';
    const dist = mode === 'slide' ? 36 : 0;

    if (entering) {
      if (dist) {
        entering.animate(
          [{ transform: `translate${axis}(${animState.direction * dist}px)` }, { transform: 'none' }],
          { duration: 560, easing: spring },
        );
      }
      entering.animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1 }], {
        duration: 420,
        easing: 'ease-out',
      });
    }

    if (leaving) {
      leaving.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 140,
        easing: 'cubic-bezier(0.2, 0, 0.4, 1)',
        fill: 'forwards',
      });
      const outAnim = leaving.animate(
        [{ transform: 'none' }, { transform: `translate${axis}(${-animState.direction * dist}px)` }],
        {
          duration: 200,
          easing: 'cubic-bezier(0.4, 0, 1, 1)',
          fill: 'forwards',
        },
      );
      outAnim.onfinish = finishLeaving;
    } else {
      finishLeaving();
    }
  }, [animState.id]);

  useIsoLayoutEffect(() => {
    const track = trackRef.current;
    const glider = gliderRef.current;
    if (!track || !glider) return;
    const positionGlider = (animated: boolean) => {
      const seg = segRefs.current[Math.min(currentStep, totalSteps) - 1];
      if (!seg) return;
      const spring = resolveSpringEasing();
      glider.style.transition = animated
        ? `transform 560ms ${spring}, width 560ms ${spring}, height 560ms ${spring}, opacity 200ms ease`
        : 'opacity 200ms ease';
      glider.style.transform = `translate3d(${seg.offsetLeft}px, ${seg.offsetTop}px, 0)`;
      glider.style.width = `${seg.offsetWidth}px`;
      glider.style.height = `${seg.offsetHeight}px`;
      glider.style.opacity = isCompleted ? '0' : '1';
    };

    positionGlider(
      gliderInitializedRef.current &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
    gliderInitializedRef.current = true;
    const ro = new ResizeObserver(() => positionGlider(false));
    ro.observe(track);
    return () => ro.disconnect();
  }, [currentStep, totalSteps, isCompleted, effectiveIndicator, hasTitles, isVerticalReq, narrowVertical, hideRowTitles]);

  const renderStepNode = (stepNum: number) =>
    stepNum > totalSteps ? (completedContent ?? null) : steps[stepNum - 1];

  const accentStyle: Record<string, string> = accentColor
    ? { '--stepper-solid': accentColor, '--stepper-solid-ink': contrastTextForHex(accentColor) }
    : {};

  const renderBadge = (stepEl: React.ReactElement<StepProps>, stepNum: number, status: string) => (
    <span className="stepper__badge" data-status={status}>
      {status === 'complete' ? (
        <AnimatedCheck />
      ) : stepEl.props.icon ? (
        <span className="stepper__glyph">{stepEl.props.icon}</span>
      ) : (
        stepNum
      )}
    </span>
  );

  const renderHeaderIndicator = () => {
    if (effectiveIndicator === 'dots') {
      return (
        <div className="stepper__dots">
          {steps.map((stepEl, idx) => {
            const num = idx + 1;
            const status = isCompleted || num < currentStep ? 'complete' : num === currentStep ? 'active' : 'upcoming';
            return (
              <button
                key={num}
                type="button"
                className="stepper__dot"
                data-status={status}
                aria-label={formatStepAria(num, stepEl.props.title)}
                aria-current={num === currentStep ? 'step' : undefined}
                disabled={!canClickStep(num)}
                onClick={() => goTo(num)}
              >
                <span className="stepper__dot-mark" data-status={status} />
              </button>
            );
          })}
        </div>
      );
    }

    if (effectiveIndicator === 'bars') {
      return (
        <div className="stepper__bars">
          {steps.map((stepEl, idx) => {
            const num = idx + 1;
            const filled = isCompleted || num <= currentStep;
            const status = isCompleted || num < currentStep ? 'complete' : num === currentStep ? 'active' : 'upcoming';
            return (
              <button
                key={num}
                type="button"
                className="stepper__bar"
                data-status={status}
                aria-label={formatStepAria(num, stepEl.props.title)}
                aria-current={num === currentStep ? 'step' : undefined}
                disabled={!canClickStep(num)}
                onClick={() => goTo(num)}
              >
                <span className="stepper__bar-track">
                  <span className="stepper__bar-fill" data-filled={filled ? '' : undefined} />
                </span>
              </button>
            );
          })}
        </div>
      );
    }

    return (
      <div ref={trackRef} className="stepper__track" data-layout={isVertical ? 'rail' : 'row'}>
        <span ref={gliderRef} className="stepper__glider" aria-hidden="true" />
        {steps.map((stepEl, idx) => {
          const num = idx + 1;
          const status = isCompleted || num < currentStep ? 'complete' : num === currentStep ? 'active' : 'upcoming';
          const title = stepEl.props.title;
          const labelNode = title && !(hideRowTitles && !isVertical) && (
            <span className="stepper__text">
              <span
                ref={(el) => {
                  titleRefs.current[idx] = el;
                }}
                className="stepper__title"
                data-status={status}
              >
                {title}
              </span>
              {isVertical && stepEl.props.description && (
                <span className="stepper__description">{stepEl.props.description}</span>
              )}
            </span>
          );

          const bindSeg = (el: HTMLElement | null) => {
            segRefs.current[idx] = el;
          };

          if (renderStepIndicator) {
            return (
              <div key={num} ref={bindSeg} className="stepper__segment" data-status={status}>
                {renderStepIndicator({ step: num, currentStep, onStepClick: (n) => goTo(n) })}
                {labelNode}
              </div>
            );
          }

          return (
            <button
              key={num}
              ref={bindSeg}
              type="button"
              className="stepper__segment"
              data-status={status}
              aria-label={formatStepAria(num, typeof title === 'string' ? title : undefined)}
              aria-current={num === currentStep ? 'step' : undefined}
              disabled={!canClickStep(num)}
              onClick={() => goTo(num)}
            >
              {renderBadge(stepEl, num, status)}
              {labelNode}
            </button>
          );
        })}
      </div>
    );
  };

  const isLastStep = currentStep === totalSteps;
  const nextLabel = isLastStep ? completeButtonText : nextButtonText;
  const { className: backCls = '', onClick: backOnClick, ...restBackProps } = backButtonProps;
  const { className: nextCls = '', onClick: nextOnClick, ...restNextProps } = nextButtonProps;

  return (
    <div
      ref={rootRef}
      className={`stepper stepper--${isVertical ? 'vertical' : 'horizontal'}${frame ? ' stepper--framed' : ''} ${stepCircleContainerClassName} ${className}`
        .replace(/\s+/g, ' ')
        .trim()}
      data-completed={isCompleted ? '' : undefined}
      style={{
        ...(THEME_VARS[theme] ?? THEME_VARS.light),
        '--stepper-radius': `${Math.max(0, radius)}px`,
        '--stepper-spring': SPRING_LINEAR,
        '--stepper-width': toCssLen(width),
        ...accentStyle,
        ...style,
      } as React.CSSProperties}
    >
      <div className={`stepper__header stepper__header--${effectiveIndicator} ${stepContainerClassName}`.trim()}>
        {renderHeaderIndicator()}
      </div>

      <div className="stepper__body">
        <div ref={viewportRef} className={`stepper__viewport ${contentClassName}`.trim()} aria-live="polite">
          {animState.previous !== null && (
            <div
              key={animState.id - 1}
              ref={leavingRef}
              className="stepper__pane stepper__pane--leaving"
              aria-hidden="true"
            >
              {renderStepNode(animState.previous)}
            </div>
          )}
          <div key={animState.id} ref={enteringRef} className="stepper__pane" tabIndex={-1}>
            {renderStepNode(animState.step)}
          </div>
        </div>

        {showFooter && (
          <div
            className="stepper__footer-wrap"
            data-hidden={isCompleted ? '' : undefined}
            aria-hidden={isCompleted ? true : undefined}
          >
            <div className="stepper__footer-clip">
              <div className={`stepper__footer ${footerClassName}`.trim()}>
                <button
                  type="button"
                  {...restBackProps}
                  className={`stepper__button stepper__button--back ${backCls}`.trim()}
                  data-hidden={currentStep <= 1 ? '' : undefined}
                  tabIndex={isCompleted ? -1 : restBackProps.tabIndex}
                  onClick={(ev) => {
                    backOnClick?.(ev);
                    if (!ev.defaultPrevented) goTo(currentStep - 1);
                  }}
                >
                  <ArrowLeft size={16} strokeWidth={2.2} />
                  <span>{backButtonText}</span>
                </button>

                <button
                  type="button"
                  {...restNextProps}
                  className={`stepper__button stepper__button--next ${nextCls}`.trim()}
                  tabIndex={isCompleted ? -1 : restNextProps.tabIndex}
                  onClick={(ev) => {
                    nextOnClick?.(ev);
                    if (!ev.defaultPrevented) goTo(currentStep + 1);
                  }}
                >
                  <span>{nextLabel}</span>
                  {isLastStep ? <Check size={16} strokeWidth={2.4} /> : <ArrowRight size={16} strokeWidth={2.2} />}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {frame && <span className="stepper__rim" aria-hidden="true" />}
    </div>
  );
};
