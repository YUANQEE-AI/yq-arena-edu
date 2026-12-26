import React, { useState } from 'react';
import { AlertTriangle, Volume2 } from 'lucide-react';
import ipWaveImg from '../assets/ip-wave.webp';
import { useI18n } from '../i18n';

export const SafetyMascotBanner: React.FC<{
  safetyText: string;
  isReading: boolean;
  onSpeak: () => void;
  className?: string;
}> = ({ safetyText, isReading, onSpeak, className = 'mt-3' }) => {
  const { t, tx, tDyn } = useI18n();
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const localizedSafety = tDyn(safetyText);

  return (
    <button
      type="button"
      onClick={onSpeak}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setPressed(false);
      }}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      className={`group relative flex w-full cursor-pointer items-center text-left focus:outline-none ${className}`}
      aria-label={t('safety.aria', { text: localizedSafety })}
    >
      <div
        className={`relative flex h-[50px] w-full items-center justify-between gap-1.5 rounded-full border pl-3.5 pr-[82px] transition-all duration-200 ${
          isReading
            ? 'border-[#EA5B18]/50 bg-gradient-to-r from-[#FFF3EB] to-[#FFE7D6] ring-2 ring-[#EA5B18]/25 shadow-xs'
            : 'border-[#FDBA74]/65 bg-gradient-to-r from-[#FFF8F3] to-[#FFEDE2] group-hover:border-[#EA5B18]/45 group-hover:from-[#FFF3EB] group-hover:to-[#FFE7D6] group-focus-visible:ring-2 group-focus-visible:ring-[#EA5B18]/35'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#EA5B18]/12 px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide text-[#C2410C]">
            <AlertTriangle className="h-3 w-3 shrink-0 text-[#EA5B18]" />
            {t('safety.badge')}
          </span>
          <span className="truncate text-[13px] font-bold tracking-tight text-[#334155]" title={localizedSafety}>
            {localizedSafety}
          </span>
        </div>
        <Volume2
          className={`h-4 w-4 shrink-0 transition-colors ${
            isReading ? 'animate-pulse text-[#EA5B18]' : 'text-[#EA5B18]/50 group-hover:text-[#EA5B18]'
          }`}
        />
      </div>
      <div className="pointer-events-none absolute right-1.5 bottom-0 flex h-[86px] w-[74px] items-end justify-center">
        <div
          className={`relative z-10 flex h-full w-full items-end justify-center transition-transform duration-200 ease-out ${
            pressed
              ? 'translate-y-[1px] scale-95'
              : isReading
                ? 'yq-mascot-reading'
                : hovered
                  ? '-translate-y-1 scale-105'
                  : 'yq-mascot-float'
          }`}
        >
          <img
            src={ipWaveImg}
            alt={tx('YuanQee 安全小助手', 'Assistente de Segurança YuanQee', 'YuanQee Safety Assistant')}
            width={364}
            height={420}
            decoding="async"
            draggable={false}
            className="h-[80px] w-auto max-w-none select-none object-contain drop-shadow-[0_4px_8px_rgba(15,23,42,0.18)]"
          />
        </div>
      </div>
    </button>
  );
};
