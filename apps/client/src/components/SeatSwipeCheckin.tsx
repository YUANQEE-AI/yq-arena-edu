import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';

const SPACE_W = 440;
const VIEW_W = 384;
const PAD_X = (SPACE_W - VIEW_W) / 2;
const VIEW_H = 360;
const CARD_W = 236;
const CARD_H = 120;
const REST_POS = { x: 220, y: 104, r: 2 };
const READER_TOP = 214;
const SLOT_DEPTH = 24;
const SLOT_CENTER_Y = READER_TOP + SLOT_DEPTH - CARD_H / 2;
const SWIPE_DISTANCE = 150;
const MAX_SWIPE_SPEED = 1.45;

type ScanState = 'ready' | 'reading' | 'error' | 'success';

const SCAN_COPY: Record<ScanState, { screen: string; caption: string; say: string }> = {
  ready: {
    screen: 'READY',
    caption: '拖进卡口，向右稳稳刷卡入座',
    say: '请刷卡',
  },
  reading: {
    screen: 'READING',
    caption: '拖进卡口，向右稳稳刷卡入座',
    say: '读取中',
  },
  error: {
    screen: 'ERROR',
    caption: '刷得太快啦，慢一点再试一次',
    say: '读取失败，刷得太快了',
  },
  success: {
    screen: 'SUCCESS',
    caption: '验证通过，正在进入教室…',
    say: '验证通过',
  },
};

export interface SeatSwipeCheckinProps {
  seatNo: string;
  planTitle: string;
  unitTitle: string;
  studentNames: string[];
  onVerified: () => void;
}

export const SeatSwipeCheckin: React.FC<SeatSwipeCheckinProps> = ({
  seatNo,
  planTitle,
  unitTitle,
  studentNames,
  onVerified,
}) => {
  const { t, messages } = useI18n();
  const artboardRef = useRef<HTMLDivElement | null>(null);
  const passRef = useRef<HTMLButtonElement | null>(null);
  const meterRef = useRef<HTMLElement | null>(null);
  const onVerifiedRef = useRef(onVerified);

  const [scanState, setScanState] = useState<ScanState>('ready');
  const [isHeld, setIsHeld] = useState(false);
  const [isBehind, setIsBehind] = useState(false);
  const [isGrabbing, setIsGrabbing] = useState(false);

  useEffect(() => {
    onVerifiedRef.current = onVerified;
  }, [onVerified]);

  const physicsRef = useRef({
    scan: 'ready' as ScanState,
    sx: { x: REST_POS.x, v: 0 },
    sy: { x: REST_POS.y, v: 0 },
    sr: { x: REST_POS.r, v: 0 },
    alpha: 1,
    tx: REST_POS.x,
    ty: REST_POS.y,
    tr: REST_POS.r,
    mode: 'free' as 'free' | 'drag' | 'in' | 'fly',
    behind: false,
    grab: { x: 0, y: 0 },
    pv: 0,
    last: null as { x: number; t: number } | null,
    start: 0,
    progress: 0,
    fly: { vx: 0, vy: 0, vr: 0 },
    auto: false,
    autoX: 0,
    timer: null as number | null,
    autoStartTimer: null as number | null,
    verifiedTimer: null as number | null,
  });

  useEffect(() => {
    const p = physicsRef.current;
    if (p.timer) window.clearTimeout(p.timer);
    if (p.autoStartTimer) window.clearTimeout(p.autoStartTimer);
    if (p.verifiedTimer) window.clearTimeout(p.verifiedTimer);
    p.timer = null;
    p.autoStartTimer = null;
    p.verifiedTimer = null;
    p.auto = false;
    p.mode = 'free';
    p.behind = false;
    p.alpha = 1;
    p.sx = { x: REST_POS.x, v: 0 };
    p.sy = { x: REST_POS.y, v: 0 };
    p.sr = { x: REST_POS.r, v: 0 };
    p.tx = REST_POS.x;
    p.ty = REST_POS.y;
    p.tr = REST_POS.r;
    p.pv = 0;
    p.last = null;
    p.progress = 0;
    p.scan = 'ready';
    setScanState('ready');
    setIsBehind(false);
    setIsHeld(false);
    setIsGrabbing(false);
  }, [seatNo, planTitle, unitTitle]);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const p = physicsRef.current;

    const stepSpring = (
      s: { x: number; v: number },
      target: number,
      stiffness: number,
      dampingRatio: number,
      dt: number,
    ) => {
      if (reducedMotion) {
        s.x = target;
        s.v = 0;
        return;
      }
      const c = 2 * Math.sqrt(stiffness) * dampingRatio;
      s.v += (stiffness * (target - s.x) - c * s.v) * dt;
      s.x += s.v * dt;
    };

    const setScan = (next: ScanState) => {
      p.scan = next;
      setScanState(next);
    };

    const renderTransform = () => {
      const el = passRef.current;
      if (el) {
        el.style.transform = `translate(${(p.sx.x - CARD_W / 2).toFixed(2)}px, ${(p.sy.x - CARD_H / 2).toFixed(2)}px) rotate(${p.sr.x.toFixed(2)}deg)`;
        el.style.opacity = p.alpha.toFixed(3);
      }
      if (meterRef.current) {
        meterRef.current.style.transform = `scaleX(${p.scan === 'success' ? 1 : p.progress.toFixed(3)})`;
      }
    };

    const clearErrTimer = () => {
      if (p.timer) {
        window.clearTimeout(p.timer);
        p.timer = null;
      }
    };

    const releasePointer = () => {
      setIsHeld(false);
      setIsGrabbing(false);
      p.last = null;
      if (p.mode === 'drag') p.mode = 'free';
    };

    const triggerSuccess = () => {
      setScan('success');
      p.mode = 'fly';
      p.fly = {
        vx: Math.max(520, p.sx.v, p.pv * 1000),
        vy: -140,
        vr: 34,
      };
      releasePointer();
      clearErrTimer();
      p.verifiedTimer = window.setTimeout(() => {
        onVerifiedRef.current();
      }, reducedMotion ? 280 : 780);
    };

    const moveTo = (pt: { x: number; y: number }) => {
      if (p.mode === 'free' || p.mode === 'fly') return;
      const now = performance.now();
      if (p.last) {
        const dtMs = Math.max(1, now - p.last.t);
        const alpha = 1 - Math.exp(-dtMs / 40);
        p.pv += ((pt.x - p.last.x) / dtMs - p.pv) * alpha;
      }
      p.last = { x: pt.x, t: now };

      const nx = pt.x - p.grab.x;
      const ny = pt.y - p.grab.y;

      if (p.mode === 'drag') {
        p.tx = nx;
        p.ty = ny;
        if (
          Math.abs(nx - 220) < 126 + CARD_W / 2 - 60 &&
          ny + CARD_H / 2 >= READER_TOP - 4 &&
          p.sy.x + CARD_H / 2 < READER_TOP + 6 &&
          !p.behind
        ) {
          p.mode = 'in';
          p.behind = true;
          setIsBehind(true);
          p.tx = nx;
          p.start = nx;
          p.progress = 0;
          setScan('reading');
        }
        return;
      }

      if (ny < SLOT_CENTER_Y - 40) {
        p.mode = 'drag';
        p.tx = nx;
        p.ty = ny;
        p.progress = 0;
        if (p.scan !== 'success') setScan('ready');
        return;
      }

      p.tx = Math.max(60, Math.min(SPACE_W - 40, nx));
      if (p.scan !== 'error') {
        if (p.tx < p.start) p.start = p.tx;
        if (!reducedMotion && p.pv > MAX_SWIPE_SPEED) {
          setScan('error');
          p.progress = 0;
          clearErrTimer();
          p.timer = window.setTimeout(() => {
            if (p.scan === 'error') {
              p.start = p.tx;
              setScan(p.mode === 'in' ? 'reading' : 'ready');
            }
          }, 900);
          return;
        }
        p.progress = Math.max(0, Math.min(1, (p.tx - p.start) / SWIPE_DISTANCE));
        if (p.progress >= 1) triggerSuccess();
      }
    };

    const startGrab = (pt: { x: number; y: number }) => {
      if (p.mode === 'fly') return;
      p.grab = { x: pt.x - p.sx.x, y: pt.y - p.sy.x };
      p.last = { x: pt.x, t: performance.now() };
      p.pv = 0;
      if (p.mode !== 'in') p.mode = 'drag';
      p.tx = p.sx.x;
      p.ty = p.sy.x;
      setIsHeld(true);
      setIsGrabbing(true);
    };

    const toBoardCoords = (ev: PointerEvent) => {
      const board = artboardRef.current;
      if (!board) return { x: REST_POS.x, y: REST_POS.y };
      const rect = board.getBoundingClientRect();
      const sx = rect.width / VIEW_W || 1;
      const sy = rect.height / VIEW_H || 1;
      return {
        x: (ev.clientX - rect.left) / sx + PAD_X,
        y: (ev.clientY - rect.top) / sy,
      };
    };

    const el = passRef.current;
    let downPt: { x: number; y: number } | null = null;
    const triggerAutoSwipe = () => {
      if (p.mode === 'fly' || p.auto) return;
      p.grab = { x: 0, y: 0 };
      p.mode = 'in';
      p.behind = true;
      setIsBehind(true);
      p.tx = 150;
      p.start = 150;
      p.progress = 0;
      p.pv = 0;
      p.last = null;
      setScan('reading');
      if (p.autoStartTimer) window.clearTimeout(p.autoStartTimer);
      p.autoStartTimer = window.setTimeout(() => {
        p.autoX = p.tx;
        p.last = { x: p.autoX, t: performance.now() };
        p.auto = true;
      }, 360);
    };
    const onPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0 || p.mode === 'fly') return;
      const pt = toBoardCoords(ev);
      downPt = pt;
      el?.setPointerCapture(ev.pointerId);
      startGrab(pt);
    };
    const onPointerMove = (ev: PointerEvent) => {
      if (el?.hasPointerCapture(ev.pointerId)) {
        moveTo(toBoardCoords(ev));
      }
    };
    const onPointerEnd = (ev: PointerEvent) => {
      const pt = toBoardCoords(ev);
      const isTap = Boolean(downPt && Math.hypot(pt.x - downPt.x, pt.y - downPt.y) < 6);
      downPt = null;
      releasePointer();
      // 直接轻点通行卡即可自动顺滑刷卡入座，兼顾低龄学生与触控一体机体验
      if (isTap && p.mode === 'free') {
        triggerAutoSwipe();
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      ev.stopPropagation();
      triggerAutoSwipe();
    };

    el?.addEventListener('pointerdown', onPointerDown);
    el?.addEventListener('pointermove', onPointerMove);
    el?.addEventListener('pointerup', onPointerEnd);
    el?.addEventListener('pointercancel', onPointerEnd);
    el?.addEventListener('keydown', onKeyDown);

    let rafId = 0;
    let prevT = 0;
    const tick = (now: number) => {
      const dtMs = Math.min(64, now - (prevT || now));
      prevT = now;

      if (p.auto) {
        if (p.mode !== 'in') {
          p.auto = false;
        } else {
          p.autoX += 0.3 * dtMs;
          moveTo({ x: p.autoX, y: SLOT_CENTER_Y });
          if (p.mode !== 'in') p.auto = false;
        }
      }

      let rem = dtMs / 1000;
      while (rem > 0) {
        const step = Math.min(rem, 1 / 120);
        rem -= step;
        if (p.mode === 'fly') {
          p.alpha = Math.max(0, p.alpha - step / 0.55);
          if (reducedMotion) continue;
          p.fly.vx *= 1 - 1.2 * step;
          p.sx.x += p.fly.vx * step;
          p.sy.x += p.fly.vy * step;
          p.fly.vy -= 60 * step;
          p.sr.x += p.fly.vr * step;
          continue;
        }
        if (p.mode === 'in') {
          stepSpring(p.sx, p.tx, 1400, 1, step);
          stepSpring(p.sy, SLOT_CENTER_Y, 700, 0.55, step);
          stepSpring(p.sr, 0, 600, 0.6, step);
        } else if (p.mode === 'drag') {
          stepSpring(p.sx, p.tx, 900, 0.85, step);
          stepSpring(p.sy, p.ty, 900, 0.85, step);
          stepSpring(p.sr, p.tr, 260, 0.45, step);
        } else {
          stepSpring(p.sx, REST_POS.x, 220, 0.62, step);
          stepSpring(p.sy, REST_POS.y, 220, 0.62, step);
          stepSpring(p.sr, REST_POS.r, 220, 0.5, step);
        }
      }

      if (p.behind && p.mode !== 'in' && p.mode !== 'fly' && p.sy.x + CARD_H / 2 < READER_TOP - 2) {
        p.behind = false;
        setIsBehind(false);
      }

      if (p.mode === 'drag') {
        p.tr = Math.max(-16, Math.min(16, REST_POS.r * 0.5 + p.pv * 14)) * (reducedMotion ? 0 : 1);
      }

      renderTransform();
      rafId = window.requestAnimationFrame(tick);
    };

    renderTransform();
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      clearErrTimer();
      if (p.autoStartTimer) window.clearTimeout(p.autoStartTimer);
      if (p.verifiedTimer) window.clearTimeout(p.verifiedTimer);
      el?.removeEventListener('pointerdown', onPointerDown);
      el?.removeEventListener('pointermove', onPointerMove);
      el?.removeEventListener('pointerup', onPointerEnd);
      el?.removeEventListener('pointercancel', onPointerEnd);
      el?.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const namesText = studentNames.join(' · ');
  const scanCaption =
    scanState === 'error'
      ? t('swipe.errorCaption')
      : scanState === 'success'
        ? t('swipe.successCaption')
        : t('swipe.readyCaption');

  return (
    <div className="flex w-full flex-col items-center">
      <div className={`yq-scan-stage ${isGrabbing ? 'is-grabbing' : ''}`} data-scan={scanState}>
        <div
          ref={artboardRef}
          className="yq-scan-artboard"
          style={{ width: `${VIEW_W}px`, height: `${VIEW_H}px` }}
        >
          <div className="yq-scan-space" style={{ left: `${-PAD_X}px`, width: `${SPACE_W}px` }}>
            <div className="yq-scan-back" style={{ top: `${READER_TOP - 9}px` }} />

            <button
              ref={passRef}
              type="button"
              aria-label={`#${seatNo}, ${namesText}, ${scanCaption}`}
              className={`yq-scan-pass ${isBehind ? 'is-behind' : ''} ${isHeld ? 'is-held' : ''}`}
              style={{ width: `${CARD_W}px`, height: `${CARD_H}px` }}
            >
              <span className="yq-scan-ticket">
                <span className="yq-scan-main">
                  <span className="yq-scan-accent" />
                  <div className="flex items-center justify-between">
                    <span className="text-[8px] font-extrabold tracking-[0.14em] text-[#0E3386]">
                      YQ ARENA
                    </span>
                    <span className="rounded bg-[#FFF3EC] px-1.5 py-0.5 text-[7px] font-bold text-[#EA5B18]">
                      {t('swipe.passBadge')}
                    </span>
                  </div>
                  <div className="mt-1.5 truncate text-[14.5px] font-black leading-tight text-[#0F172A]">
                    {namesText}
                  </div>
                  <div className="mt-0.5 truncate text-[8px] font-semibold text-[#475569]">
                    {planTitle} · {unitTitle}
                  </div>
                  <div className="mt-2 flex items-center gap-3 rounded-md bg-[#F8FAFC] px-2 py-1 ring-1 ring-[#E2E8F0]">
                    <div>
                      <div className="text-[6.5px] font-bold text-[#64748B]">{t('swipe.seat')}</div>
                      <div className="font-mono text-[10px] font-black text-[#0F172A] tabular-nums">
                        {seatNo}
                      </div>
                    </div>
                    <div>
                      <div className="text-[6.5px] font-bold text-[#64748B]">{t('swipe.mode')}</div>
                      <div className="text-[8px] font-extrabold text-[#0E3386]">{messages.brand.modeGuided}</div>
                    </div>
                    <div>
                      <div className="text-[6.5px] font-bold text-[#64748B]">{t('swipe.method')}</div>
                      <div className="text-[8px] font-extrabold text-[#EA5B18]">{t('swipe.tapOrSlide')}</div>
                    </div>
                  </div>
                  <span className="yq-scan-bars" aria-hidden="true" />
                </span>

                <span className="yq-scan-stub">
                  <span className="text-[6.5px] font-extrabold tracking-[0.14em] text-[#0E3386]">
                    SEAT
                  </span>
                  <span className="mt-0.5 font-mono text-[17px] font-black leading-none text-[#0F172A] tabular-nums">
                    {seatNo}
                  </span>
                  <span className="mt-2 text-[6.5px] font-bold text-[#64748B]">{t('swipe.stub')}</span>
                  <span className="mt-auto rounded border border-[#EA5B18]/45 px-1.5 py-0.5 text-[6px] font-extrabold tracking-[0.16em] text-[#EA5B18]">
                    PASS
                  </span>
                </span>
              </span>
            </button>

            <div className="yq-scan-body" style={{ top: `${READER_TOP}px` }}>
              <span className="yq-scan-shell" />
              <span className="yq-scan-vents" style={{ left: '14px' }} />
              <span className="yq-scan-vents" style={{ right: '14px' }} />
              <span className="yq-scan-groove" />
              <span className="yq-scan-panel" style={{ left: '10px' }} />
              <span className="yq-scan-panel" style={{ right: '10px' }} />
              <span className="yq-scan-screen">
                <span className="yq-scan-txt" aria-hidden="true">
                  {SCAN_COPY[scanState].screen}
                </span>
                <span className="yq-scan-meter">
                  <i ref={meterRef} />
                </span>
              </span>
              <span className="yq-scan-led" />
            </div>

            <div className="yq-scan-beam" style={{ top: `${READER_TOP - 14}px` }} />
            <div className="yq-scan-caption" aria-hidden="true">
              {scanCaption}
            </div>
          </div>

          <span className="sr-only" role="status">
            {scanCaption}
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => {
          passRef.current?.focus();
          passRef.current?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
          );
        }}
        className="mt-3 inline-flex h-11 items-center gap-2 rounded-full bg-[#0E3386] px-6 text-sm font-extrabold text-white shadow-sm transition hover:bg-[#EA5B18] active:scale-[0.98] cursor-pointer"
      >
        {t('swipe.oneClick')}
      </button>
    </div>
  );
};
