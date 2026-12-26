import React, { useEffect, useRef, useState } from 'react';
import { Square, Volume2, Wifi, WifiOff, ArrowLeft } from 'lucide-react';
import { isDesktopClient } from '../api/client';
import { speakOffline, stopSpeaking } from '../utils/tts';
import { useI18n } from '../i18n';
import { LanguageSwitcher } from './LanguageSwitcher';

const LOGO_URL = `${import.meta.env.BASE_URL}logo.png`;

export const AppTopBar: React.FC<{
  roleLabel: string;
  subtitle?: string;
  connected?: boolean;
  connectedLabel?: string;
  disconnectedLabel?: string;
  showLanguageSwitcher?: boolean;
  onGoHome?: () => void;
  rightSlot?: React.ReactNode;
}> = ({
  roleLabel,
  subtitle,
  connected = true,
  connectedLabel,
  disconnectedLabel,
  showLanguageSwitcher = true,
  onGoHome,
  rightSlot,
}) => {
  const desktopMode = isDesktopClient();
  const { t, messages } = useI18n();
  const connText = connectedLabel ?? t('chrome.lanConnected');
  const discText = disconnectedLabel ?? t('chrome.offlineCache');
  const connShort = connectedLabel ? connectedLabel.slice(0, 6) : t('chrome.lanConnectedShort');
  const discShort = disconnectedLabel ? disconnectedLabel.slice(0, 6) : t('chrome.offlineCacheShort');

  return (
    <header
      className={`no-print relative z-20 flex shrink-0 items-center justify-between gap-3 border-b border-[#E2E8F0] text-[#0F172A] ${
        desktopMode
          ? 'h-11 bg-[#F8FAFC] px-4'
          : 'h-14 bg-white/82 px-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] backdrop-blur-xl sm:px-5'
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
        {onGoHome && (
          <button
            type="button"
            onClick={onGoHome}
            className="yq-focus-ring flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#475569] transition-colors duration-150 hover:bg-[#FFF3EC] hover:text-[#EA5B18] cursor-pointer"
            title={t('chrome.backHome')}
            aria-label={t('chrome.backHome')}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        <div className="flex min-w-0 items-center gap-2.5">
          {!desktopMode && (
            <img src={LOGO_URL} alt={messages.brand.name} width={1892} height={546} decoding="async" className="h-7 w-auto shrink-0 object-contain" />
          )}
          <span
            title={`${messages.brand.name} · ${roleLabel}`}
            className={`min-w-0 truncate lg:shrink-0 font-bold tracking-tight text-[#0F172A] ${
              desktopMode ? 'text-[13.5px]' : 'text-[14.5px]'
            }`}
          >
            {!desktopMode && <span className="hidden xl:inline">{messages.brand.shortName} · </span>}
            {roleLabel}
          </span>
          {subtitle && (
            <span
              title={subtitle}
              className="hidden min-w-0 truncate border-l border-[#E2E8F0] pl-2.5 text-xs text-[#475569] md:inline-block"
            >
              {subtitle}
            </span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
        {rightSlot}
        {showLanguageSwitcher && <LanguageSwitcher variant="compact" />}
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${
            connected
              ? 'bg-[#E9F5EE] text-[#1D5C3B] ring-[#B6DFC7]'
              : 'bg-[#FFF3EC] text-[#9A3412] ring-[#F4C4AC]'
          }`}
        >
          {connected ? <Wifi className="h-3.5 w-3.5 shrink-0" /> : <WifiOff className="h-3.5 w-3.5 shrink-0" />}
          <span className="hidden lg:inline">{connected ? connText : discText}</span>
          <span className="lg:hidden">{connected ? connShort : discShort}</span>
        </span>
      </div>
    </header>
  );
};

export const SpeakButton: React.FC<{
  text: string;
  label?: string;
  audioUrl?: string | null;
  size?: 'sm' | 'md';
  className?: string;
}> = ({ text, label, audioUrl, size = 'md', className = '' }) => {
  const { t, tx, messages } = useI18n();
  const [speaking, setSpeaking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const mountedRef = useRef(true);
  const activeRequestRef = useRef(false);
  const unavailableTimerRef = useRef<number | null>(null);
  const resolvedLabel = label ?? messages.student.readAloud;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (activeRequestRef.current) {
        activeRequestRef.current = false;
        stopSpeaking();
      }
      if (unavailableTimerRef.current !== null) window.clearTimeout(unavailableTimerRef.current);
    };
  }, []);

  const unavailableLabel = tx(
    '本机无离线语音包',
    'Sem voz offline',
    'No offline voice',
    '本機無離線語音包',
  );

  return (
    <button
      type="button"
      onClick={() => {
        if (speaking || activeRequestRef.current) {
          activeRequestRef.current = false;
          stopSpeaking();
          setSpeaking(false);
          return;
        }
        setUnavailable(false);
        activeRequestRef.current = true;
        speakOffline(text, {
          audioUrl,
          onStart: () => {
            if (!mountedRef.current) {
              activeRequestRef.current = false;
              stopSpeaking();
              return;
            }
            setUnavailable(false);
            setSpeaking(true);
          },
          onEnd: () => {
            activeRequestRef.current = false;
            if (!mountedRef.current) return;
            setSpeaking(false);
          },
          onUnavailable: () => {
            activeRequestRef.current = false;
            if (!mountedRef.current) return;
            setSpeaking(false);
            setUnavailable(true);
            if (unavailableTimerRef.current !== null) window.clearTimeout(unavailableTimerRef.current);
            unavailableTimerRef.current = window.setTimeout(() => {
              if (mountedRef.current) setUnavailable(false);
            }, 3500);
          },
        });
      }}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition cursor-pointer ${
        speaking
          ? 'border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
          : unavailable
            ? 'border-[#F4C4AC] bg-[#FFF3EC] text-[#9A3412]'
            : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#0E3386] hover:bg-[#EAEFFA]/60'
      } ${size === 'sm' ? 'min-h-[38px] px-3 text-sm' : 'min-h-[48px] px-4 text-base'} ${className}`}
      aria-label={speaking ? t('chrome.stopSpeak') : `${resolvedLabel}: ${text}`}
      title={speaking ? t('chrome.clickStopSpeak') : unavailable ? unavailableLabel : t('chrome.clickStartSpeak')}
    >
      {speaking ? (
        <Square className="h-3.5 w-3.5 fill-current text-[#EA5B18]" />
      ) : (
        <Volume2 className={`h-4 w-4 ${unavailable ? 'text-[#EA5B18]' : 'text-[#0E3386]'}`} />
      )}
      <span>{speaking ? t('chrome.readingNow') : unavailable ? unavailableLabel : resolvedLabel}</span>
    </button>
  );
};

/** 状态标签（表 4-2 / WCAG：不只用颜色区分，永远配文字与圆点/图标） */
export const StatusPill: React.FC<{
  tone: 'neutral' | 'blue' | 'green' | 'orange' | 'red' | 'dark';
  children: React.ReactNode;
  className?: string;
}> = ({ tone, children, className = '' }) => {
  const styles: Record<string, string> = {
    neutral: 'bg-[#EFF3F8] text-[#334155] border-[#E2E8F0]',
    blue: 'bg-[#EAEFFA] text-[#0E3386] border-[#C5D6F5]',
    green: 'bg-[#E9F5EE] text-[#1D5C3B] border-[#B6DFC7]',
    orange: 'bg-[#FFF3EC] text-[#9A3412] border-[#F4C4AC]',
    red: 'bg-[#FEECEB] text-[#B91C1C] border-[#F5BDBD]',
    dark: 'bg-[#0F172A] text-white border-[#0F172A]',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${styles[tone]} ${className}`}
    >
      {children}
    </span>
  );
};
