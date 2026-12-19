import React from 'react';
import { Monitor, Smartphone } from 'lucide-react';
import type { DesktopGuardReason } from '../utils/device-guard';

interface DesktopOnlyGateProps {
  reason: Exclude<DesktopGuardReason, null>;
}

export const DesktopOnlyGate: React.FC<DesktopOnlyGateProps> = ({ reason }) => {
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
            alt="YQ Arena OS 具身智能教育实训平台"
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
          {isMobile ? '仅支持电脑桌面浏览器访问' : '当前浏览器窗口宽度不足'}
        </div>

        <h1 className="mt-1 text-[22px] font-black tracking-tight text-[#0F172A]">
          {isMobile ? '请使用电脑桌面浏览器打开' : '请放大桌面浏览器窗口'}
        </h1>

        <p className="mt-3 text-[14px] leading-relaxed text-[#475569]">
          {isMobile
            ? 'YQ Arena OS 具身智能教育实训平台包含三维机器人仿真与图形化积木编程，暂不支持在手机端打开。请使用电脑桌面浏览器访问本页面。'
            : '为了完整呈现三维机器人仿真与图形化积木工作区，请将桌面浏览器窗口拉宽至 768px 以上，或在电脑端全屏打开。'}
        </p>

        {/* 核心场景提示标签 */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-xs font-semibold text-[#475569]">
          <span className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1">三维机器人仿真</span>
          <span className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1">图形化积木编排</span>
          <span className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1">多视口轨迹对比</span>
        </div>
      </main>
    </div>
  );
};
