/**
 * 100% 离线温润声学微交互音效（Web Audio 滤波物理建模合成，零刺耳电子蜂鸣）
 * - 复用单一 AudioContext，避免频繁创建/关闭引发爆音或资源泄漏
 * - 用低通/带通滤波噪声与阻尼泛音模拟木质积木、柔和快门、卡林巴/木琴和弦
 */

import { getAudioPrefs, setAudioPrefs } from './audio-prefs';

let sharedCtx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;

export function isSoundMuted(): boolean {
  const p = getAudioPrefs();
  return !p.sfxEnabled && !p.autoVoiceEnabled;
}

export function setSoundMuted(muted: boolean): void {
  setAudioPrefs({ sfxEnabled: !muted, autoVoiceEnabled: !muted });
}

function getReadyAudioCtx(forcePlay = false): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!forcePlay && !getAudioPrefs().sfxEnabled) return null;
  try {
    if (!sharedCtx || sharedCtx.state === 'closed') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      sharedCtx = new Ctx();
      noiseBuffer = null;
    }
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  const len = Math.floor(ctx.sampleRate * 0.25);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  // 轻度粉红化白噪声，听感更柔和自然
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    prev = prev * 0.45 + white * 0.55;
    data[i] = prev;
  }
  noiseBuffer = buf;
  return buf;
}

/** 播放一小段带通滤波噪声瞬态（模拟木槌敲击或机械快门叶片） */
function triggerNoiseBurst(
  ctx: AudioContext,
  startTime: number,
  opts: { dur: number; freq: number; q: number; gain: number; target?: AudioNode },
): void {
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);

  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(opts.freq, startTime);
  bp.Q.setValueAtTime(opts.q, startTime);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, startTime);
  g.gain.linearRampToValueAtTime(opts.gain, startTime + 0.0025);
  g.gain.exponentialRampToValueAtTime(0.0001, startTime + opts.dur);

  src.connect(bp);
  bp.connect(g);
  g.connect(opts.target ?? ctx.destination);
  src.start(startTime);
  src.stop(startTime + opts.dur + 0.01);
}

/** 模拟温润木琴 / 卡林巴单音（基频 + 迅速衰减的 2 次轻泛音 + 极轻木槌瞬态 + 低通暖色） */
function triggerWarmBar(
  ctx: AudioContext,
  startTime: number,
  opts: { freq: number; dur: number; gain: number; cutoff?: number },
): void {
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(opts.cutoff ?? 2200, startTime);
  lp.frequency.exponentialRampToValueAtTime(Math.max(600, (opts.cutoff ?? 2200) * 0.45), startTime + opts.dur);
  lp.Q.setValueAtTime(0.6, startTime);
  lp.connect(ctx.destination);

  // 基频
  const osc1 = ctx.createOscillator();
  const g1 = ctx.createGain();
  osc1.type = 'sine';
  osc1.frequency.setValueAtTime(opts.freq, startTime);
  g1.gain.setValueAtTime(0.0001, startTime);
  g1.gain.linearRampToValueAtTime(opts.gain, startTime + 0.008);
  g1.gain.exponentialRampToValueAtTime(0.0001, startTime + opts.dur);
  osc1.connect(g1);
  g1.connect(lp);
  osc1.start(startTime);
  osc1.stop(startTime + opts.dur + 0.02);

  // 柔和二次泛音（更快衰减，带来木质/琴键质感而非纯电子正弦波）
  const osc2 = ctx.createOscillator();
  const g2 = ctx.createGain();
  osc2.type = 'sine';
  osc2.frequency.setValueAtTime(opts.freq * 2, startTime);
  g2.gain.setValueAtTime(0.0001, startTime);
  g2.gain.linearRampToValueAtTime(opts.gain * 0.16, startTime + 0.005);
  g2.gain.exponentialRampToValueAtTime(0.0001, startTime + opts.dur * 0.35);
  osc2.connect(g2);
  g2.connect(lp);
  osc2.start(startTime);
  osc2.stop(startTime + opts.dur * 0.4 + 0.02);

  // 极轻软槌起音
  triggerNoiseBurst(ctx, startTime, {
    dur: 0.016,
    freq: Math.min(2600, opts.freq * 2.8),
    q: 1.8,
    gain: opts.gain * 0.22,
    target: lp,
  });
}

/** 拼入积木：温润木质轻扣声 */
export function playSnapSound(forcePlay = false): void {
  const ctx = getReadyAudioCtx(forcePlay);
  if (!ctx) return;
  const t = ctx.currentTime;

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(2100, t);
  lp.connect(ctx.destination);

  // 木块空腔共鸣（短促下坠）
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(360, t);
  osc.frequency.exponentialRampToValueAtTime(210, t + 0.048);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.085, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.058);
  osc.connect(g);
  g.connect(lp);
  osc.start(t);
  osc.stop(t + 0.07);

  // 清脆木纹接触瞬态
  triggerNoiseBurst(ctx, t, {
    dur: 0.015,
    freq: 1450,
    q: 2.1,
    gain: 0.055,
    target: lp,
  });
}

/** 拍照快门：柔和真实的双帘机械快门声 */
export function playShutterSound(forcePlay = false): void {
  const ctx = getReadyAudioCtx(forcePlay);
  if (!ctx) return;
  const t = ctx.currentTime;

  // 第一帘轻响 + 极轻机身低频
  triggerNoiseBurst(ctx, t, { dur: 0.022, freq: 2300, q: 1.5, gain: 0.065 });
  const thud = ctx.createOscillator();
  const tg = ctx.createGain();
  thud.type = 'sine';
  thud.frequency.setValueAtTime(165, t);
  thud.frequency.exponentialRampToValueAtTime(85, t + 0.032);
  tg.gain.setValueAtTime(0.0001, t);
  tg.gain.linearRampToValueAtTime(0.045, t + 0.003);
  tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.036);
  thud.connect(tg);
  tg.connect(ctx.destination);
  thud.start(t);
  thud.stop(t + 0.045);

  // 第二帘回弹（约 48ms 后）
  triggerNoiseBurst(ctx, t + 0.048, { dur: 0.026, freq: 1800, q: 1.6, gain: 0.05 });
}

/** 任务完成鼓励和弦（E200）：温暖木琴 / 卡林巴上行琶音 */
export function playSuccessChord(forcePlay = false): void {
  const ctx = getReadyAudioCtx(forcePlay);
  if (!ctx) return;
  const t = ctx.currentTime;
  const notes = [
    { freq: 392.0, delay: 0.0, dur: 0.34, gain: 0.055, cutoff: 1800 }, // G4
    { freq: 523.25, delay: 0.075, dur: 0.38, gain: 0.065, cutoff: 2100 }, // C5
    { freq: 659.25, delay: 0.15, dur: 0.44, gain: 0.062, cutoff: 2200 }, // E5
    { freq: 783.99, delay: 0.225, dur: 0.56, gain: 0.058, cutoff: 2300 }, // G5
  ];
  for (const n of notes) {
    triggerWarmBar(ctx, t + n.delay, n);
  }
}

/** 温和提醒音（碰撞/未完成/超时）：柔和低暖两音木钟，安抚无挫败感 */
export function playGentleRetrySound(forcePlay = false): void {
  const ctx = getReadyAudioCtx(forcePlay);
  if (!ctx) return;
  const t = ctx.currentTime;
  triggerWarmBar(ctx, t, { freq: 349.23, dur: 0.28, gain: 0.05, cutoff: 1400 });
  triggerWarmBar(ctx, t + 0.14, { freq: 293.66, dur: 0.38, gain: 0.046, cutoff: 1250 });
}

/** 极轻触控反馈音（可选用于键盘/切换） */
export function playTapSound(forcePlay = false): void {
  const ctx = getReadyAudioCtx(forcePlay);
  if (!ctx) return;
  const t = ctx.currentTime;
  triggerNoiseBurst(ctx, t, { dur: 0.01, freq: 1200, q: 2.0, gain: 0.025 });
}
