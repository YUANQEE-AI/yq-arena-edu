/**
 * 统一音频与人声偏好设置（零 PII，仅存设备本地 localStorage）
 * 兼容旧版 yq_sound_muted 键。
 */

export type VoiceMode = 'prerecorded' | 'system';

export interface AudioPrefs {
  /** 交互提示音效（木质积木轻响、快门声、完成/提醒和弦） */
  sfxEnabled: boolean;
  /** 自动人声播报（运行结束、提交成功、出错提示）；手动点击「点读」按钮始终朗读 */
  autoVoiceEnabled: boolean;
  /** 语音来源：优先预录自然人声，或使用本机系统离线语音 */
  voiceMode: VoiceMode;
  /** 预录人声音色 ID（对应 /audio/tts/manifest.json 中的 voices[].id） */
  prerecordedVoiceId: string;
  /** 系统离线语音 URI（空字符串表示自动挑选最自然的本地中文人声） */
  systemVoiceUri: string;
  /** 朗读语速（0.88 偏慢 / 1.0 正常 / 1.12 稍快） */
  rate: number;
}

const PREFS_KEY = 'yq_audio_prefs_v1';
const LEGACY_MUTE_KEY = 'yq_sound_muted';

export const DEFAULT_AUDIO_PREFS: AudioPrefs = {
  sfxEnabled: true,
  autoVoiceEnabled: true,
  voiceMode: 'prerecorded',
  prerecordedVoiceId: 'xiaoxiao',
  systemVoiceUri: '',
  rate: 1.0,
};

type Listener = (prefs: AudioPrefs) => void;
const listeners = new Set<Listener>();

function clampRate(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return 1.0;
  return Math.min(1.25, Math.max(0.75, Math.round(n * 100) / 100));
}

export function getAudioPrefs(): AudioPrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_AUDIO_PREFS };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
      return {
        sfxEnabled: typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : DEFAULT_AUDIO_PREFS.sfxEnabled,
        autoVoiceEnabled:
          typeof parsed.autoVoiceEnabled === 'boolean'
            ? parsed.autoVoiceEnabled
            : DEFAULT_AUDIO_PREFS.autoVoiceEnabled,
        voiceMode: parsed.voiceMode === 'system' ? 'system' : 'prerecorded',
        prerecordedVoiceId:
          typeof parsed.prerecordedVoiceId === 'string' && parsed.prerecordedVoiceId
            ? parsed.prerecordedVoiceId
            : DEFAULT_AUDIO_PREFS.prerecordedVoiceId,
        systemVoiceUri: typeof parsed.systemVoiceUri === 'string' ? parsed.systemVoiceUri : '',
        rate: clampRate(parsed.rate ?? DEFAULT_AUDIO_PREFS.rate),
      };
    }
    const legacyMuted = localStorage.getItem(LEGACY_MUTE_KEY) === '1';
    if (legacyMuted) {
      return { ...DEFAULT_AUDIO_PREFS, sfxEnabled: false, autoVoiceEnabled: false };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_AUDIO_PREFS };
}

export function setAudioPrefs(patch: Partial<AudioPrefs>): AudioPrefs {
  const next: AudioPrefs = {
    ...getAudioPrefs(),
    ...patch,
  };
  next.rate = clampRate(next.rate);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      if (!next.sfxEnabled && !next.autoVoiceEnabled) {
        localStorage.setItem(LEGACY_MUTE_KEY, '1');
      } else {
        localStorage.removeItem(LEGACY_MUTE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }
  for (const fn of listeners) {
    try {
      fn(next);
    } catch {
      // ignore listener errors
    }
  }
  return next;
}

export function subscribeAudioPrefs(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
