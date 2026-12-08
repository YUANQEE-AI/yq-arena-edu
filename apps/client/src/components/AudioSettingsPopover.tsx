import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Music, Play, Square, Volume2, VolumeX } from 'lucide-react';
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
  getRankedZhVoices,
  loadVoiceManifest,
  speakOffline,
  stopSpeaking,
  waitForSystemVoices,
} from '../utils/tts';
import { playSnapSound, playSuccessChord } from '../utils/sound';

const PREVIEW_TEXT = '你好呀！我是元企小助手，现在用自然人声为你朗读任务';

const RATE_OPTIONS = [
  { value: 0.88, label: '偏慢', sub: '0.88×' },
  { value: 1.0, label: '正常', sub: '1.0×' },
  { value: 1.12, label: '稍快', sub: '1.12×' },
];

export const AudioSettingsPopover: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<AudioPrefs>(() => getAudioPrefs());
  const [manifest, setManifest] = useState<VoiceManifest | null>(() => getCachedVoiceManifest());
  const [sysVoices, setSysVoices] = useState<RankedSystemVoice[]>(() => getRankedZhVoices(false));
  const [previewing, setPreviewing] = useState(false);
  const previewingRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    previewingRef.current = previewing;
  }, [previewing]);

  useEffect(() => {
    return () => {
      if (previewingRef.current) stopSpeaking();
    };
  }, []);

  useEffect(() => subscribeAudioPrefs(setPrefs), []);

  useEffect(() => {
    void loadVoiceManifest().then((m) => {
      if (m) setManifest(m);
    });
    void waitForSystemVoices(500).then((list) => setSysVoices(list));
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const onChanged = () => setSysVoices(getRankedZhVoices(false));
      window.speechSynthesis.addEventListener?.('voiceschanged', onChanged);
      return () => window.speechSynthesis.removeEventListener?.('voiceschanged', onChanged);
    }
    return undefined;
  }, []);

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

  const allMuted = !prefs.sfxEnabled && !prefs.autoVoiceEnabled;
  const hasPrerecorded = Boolean(manifest && manifest.voices.length > 0);
  const activePrerecorded =
    manifest?.voices.find((v) => v.id === prefs.prerecordedVoiceId) ?? manifest?.voices[0] ?? null;

  const shortVoiceName = (() => {
    if (allMuted) return '已静音';
    if (prefs.voiceMode === 'prerecorded' && activePrerecorded) {
      return `人声 · ${activePrerecorded.label.split('（')[0]}`;
    }
    return '人声 · 系统';
  })();

  const handlePreviewVoice = (override?: {
    forceMode?: 'prerecorded' | 'system';
    voiceId?: string;
    systemVoiceUri?: string;
    rate?: number;
  }) => {
    if (previewing && !override) {
      stopSpeaking();
      setPreviewing(false);
      return;
    }
    speakOffline(PREVIEW_TEXT, {
      ...override,
      onStart: () => setPreviewing(true),
      onEnd: () => setPreviewing(false),
    });
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="语音与音效设置"
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
          open
            ? 'bg-white text-[#1B222A] shadow-xs'
            : allMuted
              ? 'bg-white/10 text-slate-300 hover:bg-white/20'
              : 'bg-white/12 text-white hover:bg-white/22'
        }`}
        title="切换自然人声音色、语速与交互音效"
      >
        {allMuted ? (
          <VolumeX className="h-3.5 w-3.5 text-slate-400" />
        ) : (
          <Volume2 className={`h-3.5 w-3.5 ${previewing ? 'animate-pulse text-[#E65A1C]' : ''}`} />
        )}
        <span className="hidden sm:inline">{shortVoiceName}</span>
        <ChevronDown className={`h-3 w-3 opacity-75 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="语音与音效设置"
          className="yq-scale-in absolute right-0 top-full z-50 mt-2 w-[316px] rounded-2xl border border-[#DCD9CF] bg-white p-4 text-[#1B222A] shadow-xl"
        >
          {/* 标题栏 */}
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#EFECE5]">
            <div>
              <div className="text-sm font-extrabold text-[#1B222A]">语音与音效设置</div>
              <div className="text-[11px] text-[#616E7C]">低龄点读与课堂提示音</div>
            </div>
            <span className="inline-flex items-center rounded-full border border-[#B6DFC7] bg-[#E9F5EE] px-2 py-0.5 text-[10px] font-bold text-[#1D5C3B] whitespace-nowrap">
              本地离线
            </span>
          </div>

          {/* 人声来源 */}
          <div className="mt-3">
            <div className="mb-1.5 text-[11px] font-bold text-[#52606D]">点读人声模式</div>
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#F5F4F0] p-1">
              <button
                type="button"
                disabled={!hasPrerecorded}
                onClick={() => {
                  setAudioPrefs({ voiceMode: 'prerecorded' });
                }}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition cursor-pointer disabled:opacity-45 ${
                  prefs.voiceMode === 'prerecorded' && hasPrerecorded
                    ? 'bg-white text-[#0E3386] shadow-xs'
                    : 'text-[#52606D] hover:text-[#1B222A]'
                }`}
              >
                预录自然人声
              </button>
              <button
                type="button"
                onClick={() => {
                  setAudioPrefs({ voiceMode: 'system' });
                }}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                  prefs.voiceMode === 'system' || !hasPrerecorded
                    ? 'bg-white text-[#0E3386] shadow-xs'
                    : 'text-[#52606D] hover:text-[#1B222A]'
                }`}
              >
                本机系统语音
              </button>
            </div>
          </div>

          {/* 音色选择 */}
          {prefs.voiceMode === 'prerecorded' && hasPrerecorded && manifest ? (
            <div className="mt-3">
              <div className="mb-1.5 text-[11px] font-bold text-[#52606D]">选择离线人声音色</div>
              <div className="space-y-1.5">
                {manifest.voices.map((v) => {
                  const selected = (activePrerecorded?.id ?? '') === v.id;
                  return (
                    <div
                      key={v.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 transition ${
                        selected
                          ? 'border-[#0E3386] bg-[#EAF0FB]/70'
                          : 'border-[#E5E2D9] bg-[#FAF9F6] hover:border-[#C5D6F5]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setAudioPrefs({ voiceMode: 'prerecorded', prerecordedVoiceId: v.id });
                        }}
                        className="flex flex-1 items-center gap-2 text-left cursor-pointer"
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            selected
                              ? 'border-[#0E3386] bg-[#0E3386] text-white'
                              : 'border-[#CBD2D9] bg-white'
                          }`}
                        >
                          {selected && <Check className="h-2.5 w-2.5" />}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-[#1B222A]">{v.label}</div>
                          {v.description && (
                            <div className="truncate text-[10px] text-[#616E7C]">{v.description}</div>
                          )}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAudioPrefs({ voiceMode: 'prerecorded', prerecordedVoiceId: v.id });
                          handlePreviewVoice({ forceMode: 'prerecorded', voiceId: v.id });
                        }}
                        className="shrink-0 rounded-lg border border-[#DCD9CF] bg-white px-2 py-1 text-[11px] font-semibold text-[#0E3386] hover:bg-[#EAF0FB] cursor-pointer"
                        title={`试听${v.label}`}
                      >
                        试听
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="mt-3">
              <div className="mb-1.5 text-[11px] font-bold text-[#52606D]">本机离线中文语音</div>
              {sysVoices.length > 0 ? (
                <select
                  value={prefs.systemVoiceUri}
                  onChange={(e) => {
                    const uri = e.target.value;
                    setAudioPrefs({ voiceMode: 'system', systemVoiceUri: uri });
                  }}
                  className="w-full rounded-xl border border-[#DCD9CF] bg-[#FAF9F6] px-2.5 py-2 text-xs font-medium text-[#1B222A] focus:border-[#0E3386] focus:outline-none"
                >
                  <option value="">自动优选：{sysVoices[0].label}</option>
                  {sysVoices.map((r) => (
                    <option key={r.voice.voiceURI} value={r.voice.voiceURI}>
                      {r.label}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="rounded-xl border border-[#E5E2D9] bg-[#FAF9F6] px-3 py-2 text-[11px] text-[#616E7C]">
                  未检测到可用的本机离线中文语音，建议切换回「预录自然人声」。
                </div>
              )}
              <div className="mt-1 text-[10px] text-[#7B8794]">
                已自动屏蔽机械合成音（如 Eddy / Flo 等）与云端语音，确保离线自然听感。
              </div>
            </div>
          )}

          {/* 朗读语速 */}
          <div className="mt-3">
            <div className="mb-1.5 text-[11px] font-bold text-[#52606D]">朗读语速（保音高不变调）</div>
            <div className="grid grid-cols-3 gap-1.5">
              {RATE_OPTIONS.map((opt) => {
                const active = Math.abs(prefs.rate - opt.value) < 0.03;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setAudioPrefs({ rate: opt.value })}
                    className={`rounded-xl border px-2 py-1.5 text-center transition cursor-pointer ${
                      active
                        ? 'border-[#0E3386] bg-[#EAF0FB] text-[#0E3386]'
                        : 'border-[#E5E2D9] bg-[#FAF9F6] text-[#52606D] hover:border-[#C5D6F5]'
                    }`}
                  >
                    <div className="text-xs font-bold">{opt.label}</div>
                    <div className="text-[10px] opacity-75">{opt.sub}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 开关项 */}
          <div className="mt-3 space-y-2 border-t border-[#EFECE5] pt-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <div>
                <div className="text-xs font-bold text-[#1B222A]">自动语音鼓励</div>
                <div className="text-[10px] text-[#616E7C]">运行完成/交作业自动开口，手动点读始终可用</div>
              </div>
              <input
                type="checkbox"
                checked={prefs.autoVoiceEnabled}
                onChange={(e) => setAudioPrefs({ autoVoiceEnabled: e.target.checked })}
                className="h-4 w-4 accent-[#0E3386] cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <div>
                <div className="text-xs font-bold text-[#1B222A]">温润木质交互音效</div>
                <div className="text-[10px] text-[#616E7C]">积木轻扣、柔和快门与木琴提示和弦</div>
              </div>
              <input
                type="checkbox"
                checked={prefs.sfxEnabled}
                onChange={(e) => setAudioPrefs({ sfxEnabled: e.target.checked })}
                className="h-4 w-4 accent-[#0E3386] cursor-pointer"
              />
            </label>
          </div>

          {/* 试听区 */}
          <div className="mt-3 flex items-center gap-1.5 border-t border-[#EFECE5] pt-3">
            <button
              type="button"
              onClick={() => handlePreviewVoice()}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition cursor-pointer ${
                previewing
                  ? 'bg-[#E65A1C] text-white hover:bg-[#C94B14]'
                  : 'bg-[#0E3386] text-white hover:bg-[#0A2666]'
              }`}
            >
              {previewing ? <Square className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3 fill-current" />}
              {previewing ? '停止试听' : '试听人声'}
            </button>
            <button
              type="button"
              onClick={() => playSuccessChord(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-[#DCD9CF] bg-[#FAF9F6] px-2.5 py-2 text-xs font-semibold text-[#1B222A] hover:border-[#0E3386] hover:bg-[#EAF0FB] cursor-pointer"
              title="试听完成鼓励和弦"
            >
              <Music className="h-3.5 w-3.5 text-[#0E3386]" />
              和弦
            </button>
            <button
              type="button"
              onClick={() => playSnapSound(true)}
              className="inline-flex items-center rounded-xl border border-[#DCD9CF] bg-[#FAF9F6] px-2.5 py-2 text-xs font-semibold text-[#1B222A] hover:border-[#0E3386] hover:bg-[#EAF0FB] cursor-pointer"
              title="试听木质积木拼合声"
            >
              积木
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
