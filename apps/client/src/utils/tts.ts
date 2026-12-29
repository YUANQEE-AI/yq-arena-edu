/**
 * ST-03 / 表 4-2 / NF-06：离线自然人声点读引擎（支持简体中文 / 繁體中文 / Português / English）
 *
 * 播放优先级（全程 100% 本地局域网，零外网请求）：
 *   1. 显式传入的单元包预录音频 `options.audioUrl`（仅中文模式）
 *   2. 内置离线神经网络人声语音包 `/audio/tts/manifest.json`（简体中文优先；繁中若本机无离线繁体人声亦可回退）
 *   3. 本机系统离线语音合成（AVSpeechSynthesizer / SAPI5）：
 *      - 自动按当前界面语言（zh-CN / zh-TW / pt-PT / en-US）优选对应本地离线音色
 *      - 严格屏蔽 macOS Eloquence 机械/搞怪音色
 *      - 仅使用 localService === true 本地离线音色，确保零外网请求
 */

import { getLocaleMeta, type Locale } from '@yq-edu/shared';
import { toTraditionalChinese } from '../i18n/zh-tw-converter';
import { getAudioPrefs } from './audio-prefs';
import { getSavedLocale } from './locale';

export interface PrerecordedVoiceMeta {
  id: string;
  label: string;
  description?: string;
  engine?: string;
  source_voice?: string;
  dir: string;
  count: number;
  size_bytes?: number;
}

export interface VoiceManifest {
  version: number;
  generated_at: string;
  default_voice: string;
  voices: PrerecordedVoiceMeta[];
  phrases: Record<string, string>;
}

export interface RankedSystemVoice {
  voice: SpeechSynthesisVoice;
  label: string;
  score: number;
  qualityTag: string;
}

export interface SpeakOptions {
  audioUrl?: string | null;
  rate?: number;
  locale?: Locale;
  /** 覆盖偏好里的语音模式（例如设置面板试听系统语音时） */
  forceMode?: 'prerecorded' | 'system';
  /** 覆盖预录人声音色 ID */
  voiceId?: string;
  /** 覆盖系统语音 URI */
  systemVoiceUri?: string;
  /** 延迟毫秒数后再播报（例如先让完成和弦柔和响起，再自然开口） */
  delayMs?: number;
  onStart?: () => void;
  onEnd?: () => void;
  /** 当本机未安装匹配当前语言的离线系统语音包且无可用预录音频时回调，供界面提示而非静默无响应 */
  onUnavailable?: () => void;
}

const TTS_BASE = `${import.meta.env.BASE_URL}audio/tts`;
const MANIFEST_URL = `${TTS_BASE}/manifest.json`;

/** 屏蔽早期共振峰机械音与搞怪特效音（特别是 macOS 上按字母排在第一位的 Eddy！） */
const ROBOTIC_VOICE_BLOCKLIST = [
  'eddy',
  'flo',
  'grandma',
  'grandpa',
  'reed',
  'rocko',
  'sandy',
  'shelley',
  'albert',
  'bad news',
  'bahh',
  'bells',
  'boing',
  'bubbles',
  'cellos',
  'good news',
  'jester',
  'organ',
  'superstar',
  'trinoids',
  'whisper',
  'wobble',
  'zarvox',
  'fred',
  'junior',
  'kathy',
  'ralph',
  'deranged',
  'hysterical',
  'espeak',
];

let manifestCache: VoiceManifest | null = null;
let manifestPromise: Promise<VoiceManifest | null> | null = null;
let zhTwPhrasesCache: { manifest: VoiceManifest; map: Record<string, string> } | null = null;

function getZhTwPhrases(manifest: VoiceManifest): Record<string, string> {
  if (zhTwPhrasesCache && zhTwPhrasesCache.manifest === manifest) {
    return zhTwPhrasesCache.map;
  }
  const map: Record<string, string> = {};
  for (const [scKey, fname] of Object.entries(manifest.phrases)) {
    const twKey = normalizeTtsKey(toTraditionalChinese(scKey));
    if (twKey && !(twKey in manifest.phrases) && !(twKey in map)) {
      map[twKey] = fname;
    }
  }
  zhTwPhrasesCache = { manifest, map };
  return map;
}

let playToken = 0;
let currentAudio: HTMLAudioElement | null = null;
let pendingTimer: number | null = null;
let safetyTimer: number | null = null;
let activeOnEnd: (() => void) | null = null;

/** 与 apps/tools/src/generate-tts-pack.py 保持完全一致的归一化规则 */
export function normalizeTtsKey(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/。{2,}/g, '。')
    .replace(/[。！？.!?；;]+$/, '');
}

/** 预加载离线语音包清单（静默失败，自动回退到系统离线语音） */
export async function loadVoiceManifest(): Promise<VoiceManifest | null> {
  if (manifestCache) return manifestCache;
  if (typeof window === 'undefined') return null;
  if (!manifestPromise) {
    manifestPromise = fetch(MANIFEST_URL, { cache: 'default' })
      .then(async (res) => {
        if (!res.ok) {
          manifestPromise = null;
          return null;
        }
        const data = (await res.json()) as VoiceManifest;
        if (!data || !data.phrases || !Array.isArray(data.voices) || data.voices.length === 0) {
          manifestPromise = null;
          return null;
        }
        manifestCache = data;
        return data;
      })
      .catch(() => {
        manifestPromise = null;
        return null;
      });
  }
  return manifestPromise;
}

export function getCachedVoiceManifest(): VoiceManifest | null {
  return manifestCache;
}

/** 立即停止当前正在播放的人声或排队中的朗读任务 */
export function stopSpeaking(): void {
  playToken += 1;
  if (pendingTimer !== null) {
    window.clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  if (safetyTimer !== null) {
    window.clearTimeout(safetyTimer);
    safetyTimer = null;
  }
  if (currentAudio) {
    try {
      currentAudio.onplay = null;
      currentAudio.onended = null;
      currentAudio.onerror = null;
      currentAudio.pause();
      currentAudio.removeAttribute('src');
      currentAudio.load();
    } catch {
      // ignore
    }
    currentAudio = null;
  }
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // ignore
  }
  if (activeOnEnd) {
    const cb = activeOnEnd;
    activeOnEnd = null;
    try {
      cb();
    } catch {
      // ignore
    }
  }
}

function isRoboticVoiceName(name: string): boolean {
  const lower = name.toLowerCase();
  return ROBOTIC_VOICE_BLOCKLIST.some((bad) => lower.includes(bad));
}

function voiceMatchesLocale(langRaw: string, locale: Locale): boolean {
  const lang = langRaw.toLowerCase().replace('_', '-');
  if (locale === 'zh-CN' || locale === 'zh-TW') return lang.startsWith('zh');
  if (locale === 'pt-PT') return lang.startsWith('pt');
  return lang.startsWith('en');
}

function scoreSystemVoice(v: SpeechSynthesisVoice, locale: Locale): { score: number; qualityTag: string } {
  const name = v.name.toLowerCase();
  const uri = (v.voiceURI || '').toLowerCase();
  const lang = v.lang.toLowerCase().replace('_', '-');
  let score = 0;
  let qualityTag = '';

  if (locale === 'zh-CN') {
    if (lang === 'zh-cn' || lang.startsWith('zh-hans')) score += 45;
    else if (lang === 'zh-tw' || lang.startsWith('zh-hant')) score += 28;
    else if (lang === 'zh-hk') score += 16;
    else if (lang.startsWith('zh')) score += 12;
  } else if (locale === 'zh-TW') {
    if (lang === 'zh-tw' || lang.startsWith('zh-hant')) score += 52;
    else if (lang === 'zh-hk' || lang === 'zh-mo') score += 36;
    else if (lang === 'zh-cn' || lang.startsWith('zh-hans')) score += 22;
    else if (lang.startsWith('zh')) score += 12;
  } else if (locale === 'pt-PT') {
    if (lang === 'pt-pt') score += 52;
    else if (lang === 'pt-br') score += 34;
    else if (lang.startsWith('pt')) score += 24;
  } else {
    if (lang === 'en-us') score += 48;
    else if (lang === 'en-gb') score += 40;
    else if (lang.startsWith('en')) score += 26;
  }

  if (name.includes('natural') || name.includes('neural') || uri.includes('neural')) {
    score += 85;
    qualityTag = 'Neural';
  } else if (name.includes('premium') || uri.includes('premium')) {
    score += 75;
    qualityTag = 'Premium';
  } else if (
    name.includes('enhanced') ||
    uri.includes('enhanced') ||
    name.includes('增强') ||
    name.includes('优化')
  ) {
    score += 62;
    qualityTag = 'Enhanced';
  } else if (name.includes('siri') || uri.includes('siri')) {
    score += 58;
    qualityTag = 'Siri';
  }

  if (locale === 'zh-CN' || locale === 'zh-TW') {
    if (/xiaoxiao|xiaoyi|yunxi|yunjian|yunyang|hsiaochen|hsiaoyu|yunjhe|hiugaai|wanlung/.test(name)) {
      score += 60;
    } else if (/tingting|ting-ting|婷婷|meijia|mei-jia|美佳/.test(name)) {
      score += 42;
    } else if (/lili|yu-shu|shanshan|sinji|善怡|binbin|han|yating|hanhan|zhiwei/.test(name)) {
      score += 34;
    } else if (/yaoyao|kangkang/.test(name)) {
      score += 24;
    } else if (/huihui/.test(name)) {
      score += 10;
    }
  } else if (locale === 'pt-PT') {
    if (/raquel|duarte|joana|catarina|helia|cristiano|francisca|antonio/.test(name)) {
      score += 48;
    }
  } else {
    if (/aria|jenny|guy|samantha|ava|allison|zira|david|mark|sonia|libby/.test(name)) {
      score += 42;
    }
  }

  if (v.localService) score += 10;
  if (isRoboticVoiceName(name)) {
    score -= 200;
    qualityTag = 'Robotic';
  }

  return { score, qualityTag };
}

/** 列出当前浏览器/系统可用的本地离线人声（按指定语言匹配并按自然度降序） */
export function getRankedSystemVoices(
  locale: Locale = getSavedLocale(),
  includeRobotic = false,
): RankedSystemVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const all = window.speechSynthesis.getVoices();
  // NF-06 离线合规：仅使用 localService === true 的本地语音
  const localPool = all.filter((v) => v.localService && voiceMatchesLocale(v.lang, locale));

  const dedup = new Map<string, RankedSystemVoice>();
  for (const v of localPool) {
    const robotic = isRoboticVoiceName(v.name);
    if (robotic && !includeRobotic) continue;
    const { score, qualityTag } = scoreSystemVoice(v, locale);
    const cleanName = v.name
      .replace(/\s*\(中文（中国大陆）\)/g, '')
      .replace(/\s*\(Chinese.*?\)/gi, '')
      .replace(/\s*\(Portuguese.*?\)/gi, '')
      .replace(/\s*\(English.*?\)/gi, '');
    const langTag = v.lang.replace('_', '-');
    const label = `${cleanName} · ${langTag}${qualityTag ? ` (${qualityTag})` : ''}`;
    const key = v.voiceURI || `${v.name}_${v.lang}`;
    const existing = dedup.get(key);
    if (!existing || score > existing.score) {
      dedup.set(key, { voice: v, label, score, qualityTag });
    }
  }

  return [...dedup.values()].sort((a, b) => b.score - a.score);
}

/** Backward-compatible alias */
export function getRankedZhVoices(includeRobotic = false): RankedSystemVoice[] {
  return getRankedSystemVoices(getSavedLocale(), includeRobotic);
}

/** 等待浏览器加载完成系统语音列表（最多等待 350ms） */
export function waitForSystemVoices(
  timeoutMs = 350,
  locale: Locale = getSavedLocale(),
): Promise<RankedSystemVoice[]> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return Promise.resolve([]);
  }
  const initial = window.speechSynthesis.getVoices();
  if (initial.length > 0) {
    return Promise.resolve(getRankedSystemVoices(locale, false));
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener?.('voiceschanged', done);
      resolve(getRankedSystemVoices(locale, false));
    };
    window.speechSynthesis.addEventListener?.('voiceschanged', done);
    window.setTimeout(done, timeoutMs);
  });
}

interface PlaylistItem {
  url: string;
  pauseAfterMs: number;
}

function pickVoiceDir(manifest: VoiceManifest, preferredId?: string): string {
  const target =
    manifest.voices.find((v) => v.id === preferredId) ??
    manifest.voices.find((v) => v.id === manifest.default_voice) ??
    manifest.voices[0];
  return target.dir;
}

/** 将文本解析为 100% 命中的离线预录 MP3 播放序列；若有任意片段缺失则返回 null 回退系统语音 */
export function resolvePrerecordedPlaylist(
  text: string,
  manifest: VoiceManifest,
  preferredVoiceId?: string,
): PlaylistItem[] | null {
  const norm = normalizeTtsKey(text);
  if (!norm) return null;
  const dir = pickVoiceDir(manifest, preferredVoiceId);
  const zhTwPhrases = getZhTwPhrases(manifest);
  const toUrl = (key: string): string | null => {
    const normKey = normalizeTtsKey(key);
    const fname = manifest.phrases[normKey] ?? zhTwPhrases[normKey];
    return fname ? `${TTS_BASE}/${dir}/${fname}` : null;
  };

  // 1) 整句精确命中
  const exact = toUrl(norm);
  if (exact) return [{ url: exact, pauseAfterMs: 0 }];

  // 1b) 常见口播前缀别名 / 引导词组合（零冗余覆盖「今日目标 / 目标」「实验前预测：...」）
  const goalAliasMatch = norm.match(/^(?:今日)?目[标標][：:]\s*(.+)$/);
  if (goalAliasMatch) {
    const rest = goalAliasMatch[1].trim();
    const alt = toUrl(`今日目标：${rest}`) ?? toUrl(`目标：${rest}`);
    if (alt) return [{ url: alt, pauseAfterMs: 0 }];
  }
  const predictMatch = norm.match(/^(?:实验前预测|實驗前預測)[：:]\s*(.+)$/);
  if (predictMatch) {
    const rest = predictMatch[1].trim();
    const cueUrl = toUrl('实验前预测');
    const restUrl = toUrl(rest);
    if (cueUrl && restUrl) {
      return [
        { url: cueUrl, pauseAfterMs: 180 },
        { url: restUrl, pauseAfterMs: 0 },
      ];
    }
    if (restUrl) return [{ url: restUrl, pauseAfterMs: 0 }];
  }

  // 2) W04 运行结果动态时长："<结果标题>，用时<X>秒" / "<結果標題>，用時<X>秒"
  const durMatch = norm.match(/^(.+?)[，,。]\s*用[时時]\s*(\d+(?:\.\d+)?)\s*秒$/);
  if (durMatch) {
    const [, prefix, rawNum] = durMatch;
    const prefixUrl = toUrl(prefix);
    if (prefixUrl) {
      const exactDurUrl = toUrl(`用时${rawNum}秒`);
      if (exactDurUrl) {
        return [
          { url: prefixUrl, pauseAfterMs: 180 },
          { url: exactDurUrl, pauseAfterMs: 0 },
        ];
      }
      const n = Number(rawNum);
      if (Number.isFinite(n)) {
        const rounded = Math.round(n);
        const durKey =
          rounded < 1 ? '用时不到1秒' : rounded <= 180 ? `用时约${rounded}秒` : '用时超过3分钟';
        const durUrl = toUrl(durKey) ?? (rounded > 120 ? toUrl('用时超过2分钟') : null);
        if (durUrl) {
          return [
            { url: prefixUrl, pauseAfterMs: 180 },
            { url: durUrl, pauseAfterMs: 0 },
          ];
        }
      }
    }
  }

  // 3) 多句分段拼接（用于 48 个单元任务卡全篇点读，自然气口停顿）
  const rawParts = norm
    .split(/[。！？!?]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (rawParts.length <= 1) return null;

  const list: PlaylistItem[] = [];
  for (let i = 0; i < rawParts.length; i++) {
    const part = rawParts[i];
    if (/^(?:步骤|步驟)[：:]/.test(part)) {
      const rest = part.replace(/^(?:步骤|步驟)[：:]\s*/, '').trim();
      const cueUrl = toUrl('步骤如下');
      if (cueUrl) list.push({ url: cueUrl, pauseAfterMs: 140 });
      const restUrl = toUrl(rest);
      if (!restUrl) return null;
      list.push({ url: restUrl, pauseAfterMs: 160 });
      continue;
    }
    const u = toUrl(part);
    if (!u) return null;
    const isStep = /^第\d+步/.test(part);
    list.push({ url: u, pauseAfterMs: isStep ? 150 : 220 });
  }
  if (list.length === 0) return null;
  list[list.length - 1].pauseAfterMs = 0;
  return list;
}

function playAudioSequence(
  items: PlaylistItem[],
  token: number,
  rate: number,
  onStart: () => void,
  onDone: () => void,
  onErrorFallback: () => void,
): void {
  let idx = 0;
  let started = false;

  const playNext = () => {
    if (token !== playToken) return;
    if (idx >= items.length) {
      currentAudio = null;
      onDone();
      return;
    }
    const item = items[idx];
    idx += 1;
    try {
      const audio = new Audio(item.url);
      audio.preload = 'auto';
      audio.playbackRate = rate;
      const pitchAware = audio as HTMLAudioElement & {
        preservesPitch?: boolean;
        webkitPreservesPitch?: boolean;
        mozPreservesPitch?: boolean;
      };
      pitchAware.preservesPitch = true;
      pitchAware.webkitPreservesPitch = true;
      pitchAware.mozPreservesPitch = true;

      currentAudio = audio;
      audio.onplay = () => {
        if (token !== playToken) {
          audio.pause();
          return;
        }
        if (!started) {
          started = true;
          onStart();
        }
      };
      audio.onended = () => {
        if (token !== playToken) return;
        currentAudio = null;
        if (item.pauseAfterMs > 0 && idx < items.length) {
          pendingTimer = window.setTimeout(() => {
            pendingTimer = null;
            playNext();
          }, Math.round(item.pauseAfterMs / rate));
        } else {
          playNext();
        }
      };
      let failedOnce = false;
      const handleFailure = () => {
        if (failedOnce || token !== playToken) return;
        failedOnce = true;
        currentAudio = null;
        if (!started) onErrorFallback();
        else onDone();
      };
      audio.onerror = handleFailure;
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(handleFailure);
      }
    } catch {
      if (!started) onErrorFallback();
      else onDone();
    }
  };

  playNext();
}

async function speakViaSystemVoice(
  text: string,
  token: number,
  rate: number,
  preferredUri: string,
  locale: Locale,
  onStart: () => void,
  onDone: () => void,
  onUnavailable?: () => void,
): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onUnavailable?.();
    onDone();
    return;
  }

  const ranked = await waitForSystemVoices(350, locale);
  if (token !== playToken) return;

  try {
    const targetLang = getLocaleMeta(locale).speechLang;
    const preferredVoice = preferredUri
      ? ranked.find((r) => r.voice.voiceURI === preferredUri && r.voice.localService === true)?.voice
      : undefined;
    const chosen = preferredVoice ?? ranked.find((r) => r.voice.localService === true)?.voice;

    // NF-06 strict offline compliance: never leave utter.voice unset (which silently falls back to cloud TTS)
    if (!chosen || chosen.localService !== true) {
      onUnavailable?.();
      onDone();
      return;
    }

    // 清理中点与冗余标点，避免系统引擎生读“点”或顿挫
    const spokenText = text
      .replace(/\s*·\s*/g, locale === 'zh-CN' || locale === 'zh-TW' ? '，' : ', ')
      .replace(/。{2,}/g, '。')
      .trim();
    const utter = new SpeechSynthesisUtterance(spokenText);
    utter.voice = chosen;
    utter.lang = chosen.lang || targetLang;
    utter.rate = Math.min(1.25, Math.max(0.8, rate));
    utter.pitch = 1.0;

    let ended = false;
    const finish = () => {
      if (ended || token !== playToken) return;
      ended = true;
      if (safetyTimer !== null) {
        window.clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      onDone();
    };

    utter.onstart = () => {
      if (token === playToken) onStart();
    };
    utter.onend = finish;
    utter.onerror = finish;

    onStart();
    window.speechSynthesis.speak(utter);
    safetyTimer = window.setTimeout(finish, Math.max(2800, Math.round((text.length * 380) / rate)));
  } catch {
    onDone();
  }
}

/**
 * 主动点读 / 试听（即使关闭“自动语音播报”，用户手动点击点读按钮仍会立即发声）
 */
export function speakOffline(text: string, options?: SpeakOptions): void {
  stopSpeaking();
  const clean = text.trim();
  if (!clean) return;

  const token = playToken;
  const prefs = getAudioPrefs();
  const locale = options?.locale ?? getSavedLocale();
  const rate = options?.rate ?? prefs.rate;
  const mode = options?.forceMode ?? prefs.voiceMode;
  const voiceId = options?.voiceId ?? prefs.prerecordedVoiceId;
  const sysUri = options?.systemVoiceUri ?? prefs.systemVoiceUri;
  const useChinesePrerecorded = locale === 'zh-CN' || locale === 'zh-TW';

  let finished = false;
  let started = false;
  const notifyStart = () => {
    if (started || token !== playToken) return;
    started = true;
    options?.onStart?.();
  };
  const notifyEnd = () => {
    if (finished) return;
    finished = true;
    if (activeOnEnd === notifyEnd) activeOnEnd = null;
    if (safetyTimer !== null) {
      window.clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    options?.onEnd?.();
  };
  activeOnEnd = notifyEnd;

  const run = async () => {
    if (token !== playToken) return;

    // 1) 单元包显式 tts_audio（仅中文预录音频包）
    if (useChinesePrerecorded && options?.audioUrl && mode === 'prerecorded') {
      playAudioSequence(
        [{ url: options.audioUrl, pauseAfterMs: 0 }],
        token,
        rate,
        notifyStart,
        notifyEnd,
        () => {
          void runPrerecordedOrSystem();
        },
      );
      return;
    }

    await runPrerecordedOrSystem();
  };

  const runPrerecordedOrSystem = async () => {
    if (token !== playToken) return;

    // 2) 内置离线自然人声语音包（简体中文优先；葡文/英文直接使用本机对应语言离线语音）
    if (useChinesePrerecorded && mode === 'prerecorded') {
      const manifest = await loadVoiceManifest();
      if (token !== playToken) return;
      if (manifest) {
        const playlist = resolvePrerecordedPlaylist(clean, manifest, voiceId);
        if (playlist && playlist.length > 0) {
          playAudioSequence(playlist, token, rate, notifyStart, notifyEnd, () => {
            void speakViaSystemVoice(clean, token, rate, sysUri, locale, notifyStart, notifyEnd, options?.onUnavailable);
          });
          return;
        }
      }
    }

    // 3) 优选本地离线系统人声（自动匹配 zh-CN / zh-TW / pt-PT / en-US）
    await speakViaSystemVoice(clean, token, rate, sysUri, locale, notifyStart, notifyEnd, options?.onUnavailable);
  };

  if (options?.delayMs && options.delayMs > 0) {
    pendingTimer = window.setTimeout(() => {
      pendingTimer = null;
      void run();
    }, options.delayMs);
  } else {
    void run();
  }
}

/**
 * 自动语音提示（遵循用户「自动语音鼓励/提示」开关，支持轻微延迟避免与提示和弦叠音）
 */
export function speakAuto(text: string, options?: SpeakOptions): void {
  if (!getAudioPrefs().autoVoiceEnabled) return;
  speakOffline(text, options);
}

// 浏览器空闲时静默预热离线语音清单（仅校端教室使用，跳过总部多单位管理后台）
if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/master') && !window.location.pathname.startsWith('/hq-admin')) {
  window.setTimeout(() => {
    void loadVoiceManifest();
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.getVoices();
      } catch {
        // ignore
      }
    }
  }, 400);
}
