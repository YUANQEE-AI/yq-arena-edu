import { describe, expect, it } from 'vitest';
import { evaluateDesktopAccess } from '../apps/client/src/utils/device-guard';

describe('DesktopOnlyGate device guard', () => {
  it('blocks iPhone portrait and landscape', () => {
    expect(
      evaluateDesktopAccess({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        maxTouchPoints: 5,
        innerWidth: 390,
        innerHeight: 844,
        screenWidth: 390,
        screenHeight: 844,
        pointerCoarse: true,
        hoverNone: true,
      }),
    ).toBe('mobile_device');

    // 横屏 iPhone（innerWidth >= 768 依然必须拦截）
    expect(
      evaluateDesktopAccess({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        maxTouchPoints: 5,
        innerWidth: 844,
        innerHeight: 390,
        screenWidth: 390,
        screenHeight: 844,
        pointerCoarse: true,
        hoverNone: true,
      }),
    ).toBe('mobile_device');
  });

  it('blocks iPhone even when Request Desktop Website is enabled', () => {
    expect(
      evaluateDesktopAccess({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
        maxTouchPoints: 5,
        innerWidth: 980,
        innerHeight: 1680,
        screenWidth: 390,
        screenHeight: 844,
        pointerCoarse: true,
        hoverNone: true,
      }),
    ).toBe('mobile_device');
  });

  it('blocks Android and HarmonyOS phones including WeChat webview', () => {
    expect(
      evaluateDesktopAccess({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.49',
        userAgentMobile: true,
        maxTouchPoints: 5,
        innerWidth: 412,
        innerHeight: 915,
        screenWidth: 412,
        screenHeight: 915,
        pointerCoarse: true,
        hoverNone: true,
      }),
    ).toBe('mobile_device');

    expect(
      evaluateDesktopAccess({
        userAgent:
          'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile',
        maxTouchPoints: 5,
        innerWidth: 384,
        innerHeight: 854,
        screenWidth: 384,
        screenHeight: 854,
        pointerCoarse: true,
        hoverNone: true,
      }),
    ).toBe('mobile_device');
  });

  it('blocks narrow desktop viewport below 768px', () => {
    expect(
      evaluateDesktopAccess({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        userAgentMobile: false,
        maxTouchPoints: 0,
        innerWidth: 640,
        innerHeight: 800,
        screenWidth: 1920,
        screenHeight: 1080,
        pointerCoarse: false,
        hoverNone: false,
      }),
    ).toBe('narrow_viewport');
  });

  it('allows macOS, Windows, touch classroom whiteboards, and Tauri 2 desktop client', () => {
    expect(
      evaluateDesktopAccess({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        userAgentMobile: false,
        maxTouchPoints: 0,
        innerWidth: 1440,
        innerHeight: 900,
        screenWidth: 1440,
        screenHeight: 900,
        pointerCoarse: false,
        hoverNone: false,
      }),
    ).toBeNull();

    // 教室 Windows 触控大屏（如希沃白板）应放行
    expect(
      evaluateDesktopAccess({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        userAgentMobile: false,
        maxTouchPoints: 10,
        innerWidth: 1920,
        innerHeight: 1080,
        screenWidth: 1920,
        screenHeight: 1080,
        pointerCoarse: true,
        hoverNone: false,
      }),
    ).toBeNull();

    // Tauri 2 桌面客户端放行
    expect(
      evaluateDesktopAccess({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
        maxTouchPoints: 0,
        innerWidth: 720,
        innerHeight: 600,
        screenWidth: 1920,
        screenHeight: 1080,
        pointerCoarse: false,
        hoverNone: false,
        isTauri: true,
        isDesktop: true,
      }),
    ).toBeNull();
  });
});
