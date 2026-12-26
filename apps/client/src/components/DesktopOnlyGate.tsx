import React from 'react';
import { Monitor, Smartphone } from 'lucide-react';
import type { DesktopGuardReason } from '../utils/device-guard';
import { useI18n } from '../i18n';

interface DesktopOnlyGateProps {
  reason: Exclude<DesktopGuardReason, null>;
}

export const DesktopOnlyGate: React.FC<DesktopOnlyGateProps> = ({ reason }) => {
  const { t, messages } = useI18n();
  const isMobile = reason === 'mobile_device';

  return (
    <div
      className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#F8FAFC] px-5 py-8 text-[#0F172A]"
      role="alert"
      aria-live="polite"
    >
      {/* 柔和暖橙背景氛围 */}
      <div
        className="pointer-events-none absolute -top-24 left-1/2 h-[340px] w-[340px] -translate-x-1/2 rounded-full opacity-55 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(234,91,24,0.18) 0%, rgba(234,91,24,0.04) 55%, transparent 78%)',
        }}
      />

      <main className="relative z-10 w-full max-w-[440px] rounded-[24px] border border-[#E2E8F0] bg-white px-6 py-9 text-center shadow-[0_18px_40px_-16px_rgba(20,20,20,0.14),0_6px_14px_-6px_rgba(20,20,20,0.06)]">
        {/* 品牌标志 */}
        <div className="mb-6 flex justify-center">
          <img
            src={`${import.meta.env.BASE_URL}logo.png`}
            alt={messages.brand.name}
            width={1892}
            height={546}
            decoding="async"
            className="h-9 w-auto object-contain"
          />
        </div>

        {/* 桌面端图标徽章 */}
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-[#EA5B18]/20 bg-[#FFF3EC] text-[#EA5B18] shadow-[0_4px_14px_-4px_rgba(234,91,24,0.22)]">
          <div className="relative">
            <Monitor className="h-8 w-8 stroke-[2]" />
            <span className="absolute -right-2.5 -bottom-2 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-[#0F172A] text-white">
              <Smartphone className="h-3 w-3" />
              <span className="absolute h-[1.5px] w-4 -rotate-45 rounded-full bg-[#EA5B18]" />
            </span>
          </div>
        </div>

        <div className="mb-2 inline-flex items-center rounded-full bg-[#FFF3EC] px-3 py-1 text-xs font-bold text-[#9A3412]">
          {isMobile ? t('gate.mobileBadge') : t('gate.narrowBadge')}
        </div>

        <h1 className="mt-1 text-[22px] font-black tracking-tight text-[#0F172A]">
          {isMobile ? t('gate.mobileTitle') : t('gate.narrowTitle')}
        </h1>

        <p className="mt-3 text-[14px] leading-relaxed text-[#475569]">
          {isMobile ? t('gate.mobileBody') : t('gate.narrowBody')}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-xs font-semibold text-[#475569]">
          <span className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1">{t('gate.tagSim')}</span>
          <span className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1">{t('gate.tagBlocks')}</span>
          <span className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1">{t('gate.tagReplay')}</span>
        </div>
      </main>
    </div>
  );
};
