export type DesktopGuardReason = 'mobile_device' | 'narrow_viewport' | null;

export interface DeviceSignals {
  userAgent: string;
  userAgentMobile?: boolean;
  maxTouchPoints: number;
  innerWidth: number;
  innerHeight: number;
  screenWidth: number;
  screenHeight: number;
  pointerCoarse: boolean;
  hoverNone: boolean;
  isElectron?: boolean;
  isTauri?: boolean;
  isDesktop?: boolean;
}

export const MIN_DESKTOP_VIEWPORT_WIDTH = 768;

const MOBILE_UA_PATTERN =
  /iPhone|iPod|iPad|Android|HarmonyOS|OpenHarmony|Windows Phone|IEMobile|BlackBerry|BB10|Opera Mini|Opera Mobi|\bMobile\b|MQQBrowser|UCBrowser|MiuiBrowser|BaiduBoxApp|Quark/i;

/**
 * 判断当前访问环境是否为手机/移动端或过窄窗口。
 * 返回 null 表示允许桌面端正常进入。
 */
export function evaluateDesktopAccess(signals: DeviceSignals): DesktopGuardReason {
  const ua = signals.userAgent || '';

  // 桌面端客户端始终放行
  if (signals.isElectron || signals.isTauri || signals.isDesktop || /\bElectron\//i.test(ua)) {
    return null;
  }

  // 1. 移动端 User-Agent 或 User-Agent Client Hints 明确标识为移动设备
  if (signals.userAgentMobile === true || MOBILE_UA_PATTERN.test(ua)) {
    return 'mobile_device';
  }

  // 2. 拦截手机/平板开启“请求桌面版网站”后的伪装场景（触屏为主、无鼠标悬停或小物理屏）
  const minScreen = Math.min(signals.screenWidth || 0, signals.screenHeight || 0);
  if (signals.pointerCoarse && signals.maxTouchPoints > 0) {
    if (minScreen > 0 && minScreen < 600) {
      return 'mobile_device';
    }
    if (signals.hoverNone && /Macintosh/i.test(ua) && signals.maxTouchPoints > 1) {
      return 'mobile_device';
    }
  }

  // 3. 视口宽度低于桌面端最小宽度（兼容移动模拟与窄屏）
  if (signals.innerWidth > 0 && signals.innerWidth < MIN_DESKTOP_VIEWPORT_WIDTH) {
    return 'narrow_viewport';
  }

  return null;
}

export function checkCurrentDesktopAccess(): DesktopGuardReason {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return null;
  }

  const nav = navigator as Navigator & {
    userAgentData?: { mobile?: boolean };
  };
  const win = window as Window & {
    yqDesktop?: { isElectron?: boolean; isTauri?: boolean; isDesktop?: boolean };
  };

  const match = (query: string): boolean => {
    try {
      return typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false;
    } catch {
      return false;
    }
  };

  return evaluateDesktopAccess({
    userAgent: nav.userAgent || '',
    userAgentMobile: nav.userAgentData?.mobile,
    maxTouchPoints: nav.maxTouchPoints || 0,
    innerWidth: window.innerWidth || 0,
    innerHeight: window.innerHeight || 0,
    screenWidth: window.screen?.width || 0,
    screenHeight: window.screen?.height || 0,
    pointerCoarse: match('(pointer: coarse)'),
    hoverNone: match('(hover: none)'),
    isElectron: Boolean(win.yqDesktop?.isElectron),
    isTauri: Boolean(win.yqDesktop?.isTauri),
    isDesktop: Boolean(win.yqDesktop?.isDesktop),
  });
}
