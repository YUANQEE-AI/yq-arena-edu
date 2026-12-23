import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe } from 'lucide-react';
import { SUPPORTED_LOCALES, type Locale } from '@yq-edu/shared';
import { useI18n } from '../i18n';

export interface LanguageSwitcherProps {
  /**
   * - 'compact': button for dense headers (AppTopBar / StudentWorkspaceHeader)
   * - 'pill': frosted pill button for LandingPage / StudentConnectionPage
   * - 'segmented': inline 4-button segmented selector for Settings panels
   */
  variant?: 'compact' | 'pill' | 'segmented';
  /** Dropdown horizontal alignment */
  align?: 'left' | 'right';
  /** Open upward (useful inside bottom-anchored sidebar footer) */
  dropUp?: boolean;
  className?: string;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({
  variant = 'compact',
  align = 'right',
  dropUp = false,
  className = '',
}) => {
  const { locale, setLocale, localeMeta, t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (variant === 'segmented') {
    return (
      <div
        role="group"
        aria-label={t('common.switchLang')}
        className={`inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-1 ${className}`}
      >
        {SUPPORTED_LOCALES.map((item) => {
          const active = item.code === locale;
          return (
            <button
              key={item.code}
              type="button"
              lang={item.htmlLang}
              aria-pressed={active}
              onClick={() => setLocale(item.code)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                active
                  ? 'bg-[#0E3386] text-white shadow-xs'
                  : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
              }`}
            >
              {item.nativeLabel}
            </button>
          );
        })}
      </div>
    );
  }

  const triggerCls =
    variant === 'pill'
      ? 'inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/70 px-3 py-1.5 text-xs font-bold text-[#334155] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),inset_0_0_0_1px_rgba(15,23,42,0.1)] backdrop-blur-md transition hover:bg-white hover:text-[#0E3386] cursor-pointer'
      : 'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#EFF3F8] px-2.5 py-1 text-xs font-semibold text-[#334155] ring-1 ring-[#E2E8F0] transition hover:bg-[#E2E8F0] hover:text-[#0E3386] cursor-pointer';

  const handleSelect = (code: Locale) => {
    setLocale(code);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('common.switchLang')}
        title={t('common.switchLang')}
        className={triggerCls}
        data-testid="language-switcher"
      >
        <Globe aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[#0E3386]" />
        <span lang={localeMeta.htmlLang} className="hidden sm:inline">
          {localeMeta.nativeLabel}
        </span>
        <span lang={localeMeta.htmlLang} className="sm:hidden">
          {localeMeta.shortLabel}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`h-3 w-3 shrink-0 opacity-70 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={t('common.switchLang')}
          className={`yq-scale-in absolute z-50 min-w-[156px] rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-[0_18px_40px_-14px_rgba(15,23,42,0.22),0_4px_12px_-4px_rgba(15,23,42,0.08)] ${
            align === 'left' ? 'left-0' : 'right-0'
          } ${dropUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'}`}
        >
          {SUPPORTED_LOCALES.map((item) => {
            const active = item.code === locale;
            return (
              <button
                key={item.code}
                type="button"
                role="option"
                aria-selected={active}
                lang={item.htmlLang}
                onClick={() => handleSelect(item.code)}
                className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-[#EAEFFA] text-[#0E3386]'
                    : 'text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span className="inline-flex w-5 justify-center rounded bg-[#F1F5F9] px-1 py-0.5 text-[10px] font-bold text-[#475569]">
                    {item.shortLabel}
                  </span>
                  <span>{item.nativeLabel}</span>
                </span>
                {active && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[#0E3386]" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
