import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface RubberSegmentItem {
  value: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface RubberSegmentProps {
  items: RubberSegmentItem[];
  value: string;
  onChange: (value: string) => void;
  'aria-label'?: string;
  size?: 'sm' | 'md';
  radius?: number;
  inset?: number;
  equalSlots?: boolean;
  draggable?: boolean;
  disabled?: boolean;
  trackColor?: string;
  thumbColor?: string;
  textColor?: string;
  activeTextColor?: string;
  className?: string;
  style?: React.CSSProperties;
}

const SIZE_MAP = {
  sm: { height: 32, font: 12, pad: 11, min: 34 },
  md: { height: 36, font: 13, pad: 14, min: 40 },
} as const;

interface SlotRect {
  left: number;
  right: number;
}

export const RubberSegment: React.FC<RubberSegmentProps> = ({
  items,
  value,
  onChange,
  'aria-label': ariaLabel,
  size = 'md',
  radius = 999,
  inset = 3,
  equalSlots = false,
  draggable = true,
  disabled = false,
  trackColor = '#EFF3F8',
  thumbColor = '#0F172A',
  textColor = '#334155',
  activeTextColor = '#FFFFFF',
  className,
  style,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const slotsRef = useRef<SlotRect[]>([]);
  const innerWidthRef = useRef(0);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    origLeft: number;
    origWidth: number;
    dragging: boolean;
    slotIdx: number;
  } | null>(null);

  const activeIdx = Math.max(
    0,
    items.findIndex((it) => it.value === value),
  );
  const thumbRadius = radius >= 999 ? 999 : Math.max(4, radius - inset);

  const [clipPath, setClipPath] = useState<string>('inset(0 100% 0 0 round 999px)');
  const [dragging, setDragging] = useState(false);
  const [held, setHeld] = useState(false);

  const buildClip = useCallback(
    (left: number, right: number, totalW: number) => {
      if (totalW <= 0) return `inset(0 100% 0 0 round ${thumbRadius}px)`;
      const l = Math.max(0, Math.min(totalW, left));
      const r = Math.max(0, Math.min(totalW - l, totalW - right));
      return `inset(0 ${r.toFixed(1)}px 0 ${l.toFixed(1)}px round ${thumbRadius}px)`;
    },
    [thumbRadius],
  );

  const measureAndSync = useCallback(
    (targetIdx: number) => {
      const root = rootRef.current;
      if (!root) return;
      const rootRect = root.getBoundingClientRect();
      const innerLeft = rootRect.left + inset;
      const innerW = Math.max(0, rootRect.width - inset * 2);
      innerWidthRef.current = innerW;

      const rects: SlotRect[] = items.map((_, i) => {
        const el = btnRefs.current[i];
        if (!el) return { left: 0, right: 0 };
        const br = el.getBoundingClientRect();
        return {
          left: br.left - innerLeft,
          right: br.right - innerLeft,
        };
      });
      slotsRef.current = rects;

      const slot = rects[targetIdx];
      if (slot && innerW > 0) {
        setClipPath(buildClip(slot.left, slot.right, innerW));
      }
    },
    [items, inset, buildClip],
  );

  useLayoutEffect(() => {
    measureAndSync(activeIdx);
  }, [activeIdx, measureAndSync]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (!dragRef.current?.dragging) measureAndSync(activeIdx);
    });
    ro.observe(root);
    return () => ro.disconnect();
  }, [activeIdx, measureAndSync]);

  const selectIndex = useCallback(
    (idx: number) => {
      const target = items[idx];
      if (!target || target.disabled || disabled) return;
      if (target.value !== value) onChange(target.value);
      const slot = slotsRef.current[idx];
      if (slot && innerWidthRef.current > 0) {
        setClipPath(buildClip(slot.left, slot.right, innerWidthRef.current));
      }
    },
    [items, value, disabled, onChange, buildClip],
  );

  const handlePointerDown = (ev: React.PointerEvent<HTMLButtonElement>, idx: number) => {
    if (disabled || items[idx]?.disabled) return;
    if (ev.button !== 0) return;
    measureAndSync(activeIdx);
    const activeSlot = slotsRef.current[activeIdx];
    const onActiveThumb = draggable && idx === activeIdx && Boolean(activeSlot);
    if (onActiveThumb && rootRef.current) {
      try {
        rootRef.current.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      setHeld(true);
      dragRef.current = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        origLeft: activeSlot.left,
        origWidth: activeSlot.right - activeSlot.left,
        dragging: false,
        slotIdx: idx,
      };
    } else {
      selectIndex(idx);
    }
  };

  const handlePointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== ev.pointerId) return;
    const dx = ev.clientX - d.startX;
    if (!d.dragging && Math.abs(dx) > 4) {
      d.dragging = true;
      setDragging(true);
    }
    if (!d.dragging) return;
    const totalW = innerWidthRef.current;
    const nextLeft = Math.max(0, Math.min(totalW - d.origWidth, d.origLeft + dx));
    setClipPath(buildClip(nextLeft, nextLeft + d.origWidth, totalW));
  };

  const finishDrag = (ev: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== ev.pointerId) return;
    dragRef.current = null;
    setHeld(false);
    setDragging(false);
    try {
      if (rootRef.current?.hasPointerCapture(ev.pointerId)) {
        rootRef.current.releasePointerCapture(ev.pointerId);
      }
    } catch {
      // ignore
    }
    if (cancelled || !d.dragging) {
      measureAndSync(activeIdx);
      return;
    }
    const totalW = innerWidthRef.current;
    const dx = ev.clientX - d.startX;
    const center = Math.max(0, Math.min(totalW, d.origLeft + dx + d.origWidth / 2));
    let bestIdx = activeIdx;
    let bestDist = Infinity;
    slotsRef.current.forEach((s, i) => {
      if (items[i]?.disabled) return;
      const mid = (s.left + s.right) / 2;
      const dist = Math.abs(mid - center);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    });
    selectIndex(bestIdx);
  };

  const handleKeyDown = (ev: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const maxIdx = items.length - 1;
    let next: number | null = null;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') next = Math.min(maxIdx, activeIdx + 1);
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') next = Math.max(0, activeIdx - 1);
    else if (ev.key === 'Home') next = 0;
    else if (ev.key === 'End') next = maxIdx;
    if (next !== null) {
      ev.preventDefault();
      if (!items[next]?.disabled) {
        selectIndex(next);
        btnRefs.current[next]?.focus();
      }
    }
  };

  const sz = SIZE_MAP[size] ?? SIZE_MAP.md;

  return (
    <div
      ref={rootRef}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      data-equal={equalSlots ? '' : undefined}
      data-draggable={draggable && !disabled ? '' : undefined}
      data-held={held ? '' : undefined}
      data-dragging={dragging ? '' : undefined}
      className={`rubber-segment${className ? ` ${className}` : ''}`}
      style={
        {
          '--rs-track': trackColor,
          '--rs-thumb': thumbColor,
          '--rs-ink': textColor,
          '--rs-ink-active': activeTextColor,
          '--rs-radius': `${radius}px`,
          '--rs-inset': `${inset}px`,
          '--rs-thumb-radius': `${thumbRadius}px`,
          '--rs-h': `${sz.height}px`,
          '--rs-font': `${sz.font}px`,
          '--rs-pad': `${sz.pad}px`,
          '--rs-min': `${sz.min}px`,
          ...style,
        } as React.CSSProperties
      }
      onPointerMove={handlePointerMove}
      onPointerUp={(ev) => finishDrag(ev, false)}
      onPointerCancel={(ev) => finishDrag(ev, true)}
    >
      {items.map((item, idx) => (
        <button
          key={item.value}
          ref={(el) => {
            btnRefs.current[idx] = el;
          }}
          type="button"
          role="radio"
          aria-checked={idx === activeIdx}
          tabIndex={idx === activeIdx ? 0 : -1}
          disabled={disabled || item.disabled}
          className="rubber-segment__item"
          onPointerDown={(ev) => handlePointerDown(ev, idx)}
          onKeyDown={handleKeyDown}
          onClick={(ev) => {
            if (ev.detail === 0) selectIndex(idx);
          }}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
      <div className="rubber-segment__thumb" aria-hidden="true" style={{ clipPath }}>
        {items.map((item) => (
          <span key={item.value} className="rubber-segment__item rubber-segment__copy">
            {item.icon}
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
};
