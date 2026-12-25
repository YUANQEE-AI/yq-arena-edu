import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Music, Play, Square, Volume2, VolumeX } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  type AudioPrefs,
  getAudioPrefs,
  setAudioPrefs,
  subscribeAudioPrefs,
} from '../utils/audio-prefs';
import {
  type RankedSystemVoice,
  type VoiceManifest,
  getCachedVoiceManifest,
  getRankedSystemVoices,
  loadVoiceManifest,
  speakOffline,
  stopSpeaking,
  waitForSystemVoices,
} from '../utils/tts';
import { playSnapSound, playSuccessChord } from '../utils/sound';
import { RubberSegment } from './RubberSegment';
import { useI18n } from '../i18n';

export const AudioSettingsPopover: React.FC = () => {
  const { locale, t, tDyn } = useI18n();
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<AudioPrefs>(() => getAudioPrefs());
  const [manifest, setManifest] = useState<VoiceManifest | null>(() => getCachedVoiceManifest());
  const [sysVoices, setSysVoices] = useState<RankedSystemVoice[]>(() => getRankedSystemVoices(locale, false));
  const [previewing, setPreviewing] = useState(false);
  const [voiceUnavailable, setVoiceUnavailable] = useState(false);
  const mountedRef = useRef(true);
  const activeRequestRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (activeRequestRef.current) {
        activeRequestRef.current = false;
        stopSpeaking();
      }
    };
  }, []);

  useEffect(() => subscribeAudioPrefs(setPrefs), []);

  useEffect(() => {
    let cancelled = false;
    setVoiceUnavailable(false);
    setSysVoices(getRankedSystemVoices(locale, false));
    void loadVoiceManifest().then((m) => {
      if (!cancelled && m) setManifest(m);
    });
    void waitForSystemVoices(500, locale).then((list) => {
      if (!cancelled) setSysVoices(list);
    });
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const onChanged = () => {
        if (!cancelled) setSysVoices(getRankedSystemVoices(locale, false));
      };
      window.speechSynthesis.addEventListener?.('voiceschanged', onChanged);
      return () => {
        cancelled = true;
        window.speechSynthesis.removeEventListener?.('voiceschanged', onChanged);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [locale]);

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

  const isChineseLocale = locale === 'zh-CN' || locale === 'zh-TW';
  const allMuted = !prefs.sfxEnabled && !prefs.autoVoiceEnabled;
  const hasPrerecorded = isChineseLocale && Boolean(manifest && manifest.voices.length > 0);
  const activePrerecorded =
    manifest?.voices.find((v) => v.id === prefs.prerecordedVoiceId) ?? manifest?.voices[0] ?? null;
  const effectiveSysVoiceUri = sysVoices.some((r) => r.voice.voiceURI === prefs.systemVoiceUri)
    ? prefs.systemVoiceUri
    : '';

  const rateOptions = [
    { value: 0.88, label: t('audio.rateSlow'), sub: '0.88×' },
    { value: 1.0, label: t('audio.rateNormal'), sub: '1.0×' },
    { value: 1.12, label: t('audio.rateFast'), sub: '1.12×' },
  ];

  const shortVoiceName = (() => {
    if (allMuted) return t('audio.muted');
    if (prefs.voiceMode === 'prerecorded' && hasPrerecorded && activePrerecorded) {
      return t('audio.voicePrefix', { name: tDyn(activePrerecorded.label.split('（')[0]) });
    }
    return t('audio.voiceSystem');
  })();

  const handlePreviewVoice = (override?: {
    forceMode?: 'prerecorded' | 'system';
    voiceId?: string;
    systemVoiceUri?: string;
    rate?: number;
  }) => {
    if ((previewing || activeRequestRef.current) && !override) {
      activeRequestRef.current = false;
      stopSpeaking();
      setPreviewing(false);
      return;
    }
    setVoiceUnavailable(false);
    activeRequestRef.current = true;
    speakOffline(t('audio.previewText'), {
      ...override,
      locale,
      onStart: () => {
        if (!mountedRef.current) {
          activeRequestRef.current = false;
          stopSpeaking();
          return;
        }
        setVoiceUnavailable(false);
        setPreviewing(true);
      },
      onEnd: () => {
        activeRequestRef.current = false;
        if (!mountedRef.current) return;
        setPreviewing(false);
      },
      onUnavailable: () => {
        activeRequestRef.current = false;
        if (!mountedRef.current) return;
        setPreviewing(false);
        setVoiceUnavailable(true);
      },
    });
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('audio.settingsAria')}
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium ring-1 transition cursor-pointer ${
          open
            ? 'bg-[#FFF3EC] text-[#EA5B18] ring-[#F4C4AC] shadow-xs'
            : allMuted
              ? 'bg-[#EFF3F8] text-[#475569] ring-[#E2E8F0] hover:bg-[#E2E8F0]'
              : 'bg-[#EFF3F8] text-[#0F172A] ring-[#E2E8F0] hover:bg-[#E2E8F0]'
        }`}
        title={t('audio.settingsAria')}
      >
        {allMuted ? (
          <VolumeX className="h-3.5 w-3.5 text-slate-400" />
        ) : (
          <Volume2 className={`h-3.5 w-3.5 ${previewing ? 'animate-pulse text-[#EA5B18]' : ''}`} />
        )}
        <span className="hidden sm:inline">{shortVoiceName}</span>
        <ChevronDown className={`h-3 w-3 opacity-75 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('audio.settingsAria')}
          className="yq-scale-in absolute right-0 top-full z-50 mt-2.5 w-[368px] rounded-[20px] border border-[#E2E8F0] bg-white p-5 text-[#0F172A] shadow-[0_24px_56px_-16px_rgba(15,23,42,0.24),0_4px_12px_-4px_rgba(15,23,42,0.08)]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3.5">
            <div>
              <div className="text-[15px] font-extrabold text-[#0F172A]">{t('audio.title')}</div>
              <div className="text-[11px] text-[#64748B]">{t('audio.subtitle')}</div>
            </div>
            <span className="inline-flex items-center rounded-full border border-[#B6DFC7] bg-[#E9F5EE] px-2.5 py-0.5 text-[11px] font-bold text-[#1D5C3B] whitespace-nowrap">
              {t('audio.offlineBadge')}
            </span>
          </div>

          <div className="mt-4 space-y-4">
            {isChineseLocale && (
              <div>
                <div className="mb-2 text-xs font-bold text-[#475569]">{t('audio.voiceSource')}</div>
                <RubberSegment
                  aria-label={t('audio.voiceSource')}
                  value={prefs.voiceMode === 'prerecorded' && hasPrerecorded ? 'prerecorded' : 'system'}
                  onChange={(v) => setAudioPrefs({ voiceMode: v as 'prerecorded' | 'system' })}
                  items={[
                    { value: 'prerecorded', label: t('audio.prerecorded'), disabled: !hasPrerecorded },
                    { value: 'system', label: t('audio.systemVoice') },
                  ]}
                  size="md"
                  radius={12}
                  inset={3}
                  equalSlots
                  trackColor="#F1F5F9"
                  thumbColor="#0E3386"
                  textColor="#475569"
                  activeTextColor="#FFFFFF"
                  className="w-full"
                />
              </div>
            )}

            {prefs.voiceMode === 'prerecorded' && hasPrerecorded && manifest ? (
              <div>
                <div className="mb-2 text-xs font-bold text-[#475569]">{t('audio.voicePack')}</div>
                <div className="space-y-2">
                  {manifest.voices.map((v) => {
                    const selected = (activePrerecorded?.id ?? '') === v.id;
                    return (
                      <div
                        key={v.id}
                        className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition ${
                          selected
                            ? 'border-[#0E3386] bg-[#F3F6FD]'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#CBD5E1]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setAudioPrefs({ voiceMode: 'prerecorded', prerecordedVoiceId: v.id });
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                              selected
                                ? 'border-[#0E3386] bg-[#0E3386] text-white'
                                : 'border-[#CBD5E1] bg-white'
                            }`}
                          >
                            {selected && <Check className="h-2.5 w-2.5" />}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-bold text-[#0F172A]">{tDyn(v.label)}</div>
                            {v.description && (
                              <div className="mt-0.5 truncate text-[11px] text-[#64748B]">{tDyn(v.description)}</div>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAudioPrefs({ voiceMode: 'prerecorded', prerecordedVoiceId: v.id });
                            handlePreviewVoice({ forceMode: 'prerecorded', voiceId: v.id });
                          }}
                          className="yq-btn-secondary yq-btn-sm shrink-0 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-[#0E3386] hover:bg-[#EAEFFA] cursor-pointer"
                          title={t('audio.audition')}
                        >
                          {t('audio.audition')}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div>
                <div className="mb-2 text-xs font-bold text-[#475569]">{t('audio.localVoicesTitle')}</div>
                {sysVoices.length > 0 ? (
                  <Select
                    value={effectiveSysVoiceUri}
                    onValueChange={(uri) => {
                      setAudioPrefs({ voiceMode: 'system', systemVoiceUri: uri });
                    }}
                  >
                    <SelectTrigger className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs font-medium text-[#0F172A]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">{t('audio.autoBest', { name: sysVoices[0].label })}</SelectItem>
                      {sysVoices.map((r) => (
                        <SelectItem key={r.voice.voiceURI} value={r.voice.voiceURI}>
                          {r.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#64748B]">
                    {t('audio.noSystemVoice')}
                  </div>
                )}
                <div className="mt-1.5 text-[11px] text-[#94A3B8]">
                  {t('audio.filterNote')}
                </div>
              </div>
            )}

            <div>
              <div className="mb-2 text-xs font-bold text-[#475569]">{t('audio.rateLabel')}</div>
              <RubberSegment
                aria-label={t('audio.rateLabel')}
                value={
                  rateOptions.find((opt) => Math.abs(prefs.rate - opt.value) < 0.03)?.value.toString() ?? '1'
                }
                onChange={(v) => setAudioPrefs({ rate: Number(v) })}
                items={rateOptions.map((opt) => ({
                  value: opt.value.toString(),
                  label: `${opt.label} ${opt.sub}`,
                }))}
                size="md"
                radius={12}
                inset={3}
                equalSlots
                trackColor="#F1F5F9"
                thumbColor="#0E3386"
                textColor="#475569"
                activeTextColor="#FFFFFF"
                className="w-full"
              />
            </div>

            <div className="space-y-3 border-t border-[#EEF2F6] pt-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-[#0F172A]">{t('audio.autoVoiceTitle')}</div>
                  <div className="mt-0.5 text-[11px] text-[#64748B]">{t('audio.autoVoiceSub')}</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.autoVoiceEnabled}
                  aria-label={t('audio.autoVoiceTitle')}
                  onClick={() => setAudioPrefs({ autoVoiceEnabled: !prefs.autoVoiceEnabled })}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    prefs.autoVoiceEnabled ? 'bg-[#0E3386]' : 'bg-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                      prefs.autoVoiceEnabled ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-[#0F172A]">{t('audio.sfxTitle')}</div>
                  <div className="mt-0.5 text-[11px] text-[#64748B]">{t('audio.sfxSub')}</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.sfxEnabled}
                  aria-label={t('audio.sfxTitle')}
                  onClick={() => setAudioPrefs({ sfxEnabled: !prefs.sfxEnabled })}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    prefs.sfxEnabled ? 'bg-[#0E3386]' : 'bg-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                      prefs.sfxEnabled ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            </div>

            {voiceUnavailable && (
              <div
                role="status"
                className="rounded-xl border border-[#F4C4AC] bg-[#FFF3EC] px-3 py-2 text-[11px] font-semibold text-[#9A3412]"
              >
                {t('audio.noSystemVoice')}
              </div>
            )}

            <div className="yq-btn-group flex items-center gap-1.5 border-t border-[#EEF2F6] pt-3.5">
              <button
                type="button"
                onClick={() => handlePreviewVoice()}
                className={`yq-btn-primary flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition cursor-pointer ${
                  previewing
                    ? 'bg-[#EA5B18] text-white hover:bg-[#C94B14]'
                    : 'bg-[#0E3386] text-white hover:bg-[#0A2666]'
                }`}
              >
                {previewing ? <Square className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3 fill-current" />}
                {previewing ? t('audio.stopTest') : t('audio.testVoice')}
              </button>
              <button
                type="button"
                onClick={() => playSuccessChord(true)}
                className="yq-btn-secondary inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#0E3386] hover:bg-[#EAEFFA] cursor-pointer"
                title={t('audio.chord')}
              >
                <Music className="h-3.5 w-3.5 text-[#0E3386]" />
                {t('audio.chord')}
              </button>
              <button
                type="button"
                onClick={() => playSnapSound(true)}
                className="yq-btn-secondary inline-flex items-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#0E3386] hover:bg-[#EAEFFA] cursor-pointer"
                title={t('audio.snap')}
              >
                {t('audio.snap')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
