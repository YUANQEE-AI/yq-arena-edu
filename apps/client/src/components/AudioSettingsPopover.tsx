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
  getRankedZhVoices,
  loadVoiceManifest,
  speakOffline,
  stopSpeaking,
  waitForSystemVoices,
} from '../utils/tts';
import { playSnapSound, playSuccessChord } from '../utils/sound';
import { RubberSegment } from './RubberSegment';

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
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium ring-1 transition cursor-pointer ${
          open
            ? 'bg-[#FFF3EC] text-[#EA5B18] ring-[#F4C4AC] shadow-xs'
            : allMuted
              ? 'bg-[#EFF3F8] text-[#475569] ring-[#E2E8F0] hover:bg-[#E2E8F0]'
              : 'bg-[#EFF3F8] text-[#0F172A] ring-[#E2E8F0] hover:bg-[#E2E8F0]'
        }`}
        title="切换自然人声音色、语速与交互音效"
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
          aria-label="语音与音效设置"
          className="yq-scale-in absolute right-0 top-full z-50 mt-2.5 w-[368px] rounded-[20px] border border-[#E2E8F0] bg-white p-5 text-[#0F172A] shadow-[0_24px_56px_-16px_rgba(15,23,42,0.24),0_4px_12px_-4px_rgba(15,23,42,0.08)]"
        >
          {/* 标题栏 */}
          <div className="flex items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3.5">
            <div>
              <div className="text-[15px] font-extrabold text-[#0F172A]">语音与音效</div>
              <div className="text-[11px] text-[#64748B]">低龄点读与课堂提示音</div>
            </div>
            <span className="inline-flex items-center rounded-full border border-[#B6DFC7] bg-[#E9F5EE] px-2.5 py-0.5 text-[11px] font-bold text-[#1D5C3B] whitespace-nowrap">
              本地离线
            </span>
          </div>

          <div className="mt-4 space-y-4">
            {/* 人声来源 */}
            <div>
              <div className="mb-2 text-xs font-bold text-[#475569]">点读人声</div>
              <RubberSegment
                aria-label="点读人声模式"
                value={prefs.voiceMode === 'prerecorded' && hasPrerecorded ? 'prerecorded' : 'system'}
                onChange={(v) => setAudioPrefs({ voiceMode: v as 'prerecorded' | 'system' })}
                items={[
                  { value: 'prerecorded', label: '预录自然人声', disabled: !hasPrerecorded },
                  { value: 'system', label: '本机系统语音' },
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

            {/* 音色选择 */}
            {prefs.voiceMode === 'prerecorded' && hasPrerecorded && manifest ? (
              <div>
                <div className="mb-2 text-xs font-bold text-[#475569]">音色</div>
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
                            <div className="truncate text-[13px] font-bold text-[#0F172A]">{v.label}</div>
                            {v.description && (
                              <div className="mt-0.5 truncate text-[11px] text-[#64748B]">{v.description}</div>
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
              <div>
                <div className="mb-2 text-xs font-bold text-[#475569]">本机离线中文语音</div>
                {sysVoices.length > 0 ? (
                  <Select
                    value={prefs.systemVoiceUri}
                    onValueChange={(uri) => {
                      setAudioPrefs({ voiceMode: 'system', systemVoiceUri: uri });
                    }}
                  >
                    <SelectTrigger className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs font-medium text-[#0F172A]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">自动优选：{sysVoices[0].label}</SelectItem>
                      {sysVoices.map((r) => (
                        <SelectItem key={r.voice.voiceURI} value={r.voice.voiceURI}>
                          {r.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#64748B]">
                    未检测到可用的本机离线中文语音，建议切换回「预录自然人声」。
                  </div>
                )}
                <div className="mt-1.5 text-[11px] text-[#94A3B8]">
                  已自动屏蔽机械合成音与云端语音，确保离线自然听感。
                </div>
              </div>
            )}

            {/* 朗读语速 */}
            <div>
              <div className="mb-2 text-xs font-bold text-[#475569]">朗读语速（保音高不变调）</div>
              <RubberSegment
                aria-label="朗读语速"
                value={
                  RATE_OPTIONS.find((opt) => Math.abs(prefs.rate - opt.value) < 0.03)?.value.toString() ?? '1'
                }
                onChange={(v) => setAudioPrefs({ rate: Number(v) })}
                items={RATE_OPTIONS.map((opt) => ({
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

            {/* 开关项 */}
            <div className="space-y-3 border-t border-[#EEF2F6] pt-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-[#0F172A]">自动语音鼓励</div>
                  <div className="mt-0.5 text-[11px] text-[#64748B]">运行完成 / 交作业自动开口</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.autoVoiceEnabled}
                  aria-label="自动语音鼓励"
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
                  <div className="text-[13px] font-bold text-[#0F172A]">温润木质交互音效</div>
                  <div className="mt-0.5 text-[11px] text-[#64748B]">积木轻扣、快门与木琴提示音</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.sfxEnabled}
                  aria-label="温润木质交互音效"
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

            {/* 试听区 */}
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
              {previewing ? '停止试听' : '试听人声'}
            </button>
            <button
              type="button"
              onClick={() => playSuccessChord(true)}
              className="yq-btn-secondary inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#0E3386] hover:bg-[#EAEFFA] cursor-pointer"
              title="试听完成鼓励和弦"
            >
              <Music className="h-3.5 w-3.5 text-[#0E3386]" />
              和弦
            </button>
            <button
              type="button"
              onClick={() => playSnapSound(true)}
              className="yq-btn-secondary inline-flex items-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#0E3386] hover:bg-[#EAEFFA] cursor-pointer"
              title="试听木质积木拼合声"
            >
              积木
            </button>
          </div>
          </div>
        </div>
      )}
    </div>
  );
};
