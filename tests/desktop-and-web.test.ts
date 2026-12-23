import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LOCAL_SERVER_URL,
  getDesktopBridge,
  getServerBaseUrl,
  normalizeServerUrl,
  resolveApiBaseUrl,
  resolveWebSocketUrl,
  setServerBaseUrl,
} from '../apps/client/src/api/client';
import { initTauriDesktopBridge } from '../apps/client/src/api/tauri-bridge';
import { rankLanIpAddresses } from '../apps/server/src/discovery';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

describe('Desktop & Web URL resolution', () => {
  it('normalizes user-configured server URLs cleanly', () => {
    expect(normalizeServerUrl('')).toBe('');
    expect(normalizeServerUrl('   ')).toBe('');
    expect(normalizeServerUrl('192.168.1.100:8780/')).toBe('http://192.168.1.100:8780');
    expect(normalizeServerUrl('https://arena.school.local///')).toBe('https://arena.school.local');
  });

  it('uses relative same-origin paths in Web mode and safe localhost fallback in local file:// mode', () => {
    expect(resolveApiBaseUrl({ storedUrl: '', defaultDesktopUrl: '', protocol: 'http:' })).toBe('');
    expect(resolveApiBaseUrl({ storedUrl: '', defaultDesktopUrl: '', protocol: 'https:' })).toBe('');

    expect(
      resolveApiBaseUrl({ storedUrl: '192.168.1.88:8780/', defaultDesktopUrl: '', protocol: 'http:' }),
    ).toBe('http://192.168.1.88:8780');

    expect(resolveApiBaseUrl({ storedUrl: '', defaultDesktopUrl: '', protocol: 'file:' })).toBe(
      DEFAULT_LOCAL_SERVER_URL,
    );
    expect(
      resolveApiBaseUrl({
        storedUrl: '',
        defaultDesktopUrl: 'http://192.168.1.100:8780/',
        protocol: 'file:',
      }),
    ).toBe('http://192.168.1.100:8780');
    expect(
      resolveApiBaseUrl({
        storedUrl: 'http://10.0.0.5:8780',
        defaultDesktopUrl: 'http://192.168.1.100:8780',
        protocol: 'file:',
      }),
    ).toBe('http://10.0.0.5:8780');
  });

  it('builds valid WebSocket URLs for both Web and local file:// origins', () => {
    expect(resolveWebSocketUrl({ baseUrl: '', protocol: 'http:', host: '127.0.0.1:8780' })).toBe(
      'ws://127.0.0.1:8780/ws',
    );
    expect(resolveWebSocketUrl({ baseUrl: '', protocol: 'https:', host: 'edu.example.com' })).toBe(
      'wss://edu.example.com/ws',
    );
    expect(resolveWebSocketUrl({ baseUrl: '', protocol: 'file:', host: '' })).toBe(
      'ws://127.0.0.1:8780/ws',
    );
    expect(resolveWebSocketUrl({ baseUrl: 'http://192.168.0.110:8780', protocol: 'file:', host: '' })).toBe(
      'ws://192.168.0.110:8780/ws',
    );
  });

  it('resolves Tauri 2 packaged origins (http://tauri.localhost and tauri://localhost) safely', () => {
    expect(
      resolveApiBaseUrl({ storedUrl: '', defaultDesktopUrl: '', protocol: 'http:', host: 'tauri.localhost' }),
    ).toBe(DEFAULT_LOCAL_SERVER_URL);
    expect(
      resolveApiBaseUrl({
        storedUrl: '',
        defaultDesktopUrl: 'http://192.168.10.2:8780/',
        protocol: 'https:',
        host: 'app.tauri.localhost',
      }),
    ).toBe('http://192.168.10.2:8780');
    expect(
      resolveApiBaseUrl({ storedUrl: '', defaultDesktopUrl: '', protocol: 'tauri:', host: 'localhost' }),
    ).toBe(DEFAULT_LOCAL_SERVER_URL);
    expect(
      resolveWebSocketUrl({ baseUrl: '', protocol: 'http:', host: 'tauri.localhost' }),
    ).toBe('ws://127.0.0.1:8780/ws');
    expect(
      resolveWebSocketUrl({ baseUrl: '', protocol: 'tauri:', host: 'localhost' }),
    ).toBe('ws://127.0.0.1:8780/ws');
  });
});

describe('Tauri 2 desktop bridge & Windows multi-NIC ranking', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('mounts window.yqDesktop via initTauriDesktopBridge, forwards IPC, and cleans up listeners', async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'yq_get_mac') return '6C:1F:F7:F3:DD:E9';
      if (cmd === 'yq_get_host_status') return { mode: 'host', running: true, port: 8780 };
      if (cmd === 'yq_set_classroom_lock') return { locked: true };
      if (cmd === 'yq_reveal_in_folder') return { ok: true };
      return null;
    });
    const unlisten = vi.fn();
    const handlers = new Map<string, (ev: { payload: unknown }) => void>();
    const listen = vi.fn(async (event: string, handler: (ev: { payload: unknown }) => void) => {
      handlers.set(event, handler);
      return unlisten;
    });

    const fakeWindow: Record<string, unknown> = {
      location: { protocol: 'http:', host: 'tauri.localhost' },
      __TAURI_INTERNALS__: {},
      __TAURI__: { core: { invoke }, event: { listen } },
      __YQ_TAURI_BOOT__: {
        isPackaged: true,
        launchedAtLogin: true,
        watchdogRelaunched: true,
        configuredSeatNo: 12,
        platform: 'win32',
        edition: 'teacher',
        defaultServerUrl: 'http://192.168.1.100:8780',
      },
      dispatchEvent: vi.fn(),
    };
    vi.stubGlobal('window', fakeWindow);

    initTauriDesktopBridge();
    const bridge = getDesktopBridge();
    expect(bridge).not.toBeNull();
    expect(bridge?.isTauri).toBe(true);
    expect(bridge?.isDesktop).toBe(true);
    expect(bridge?.isPackaged).toBe(true);
    expect(bridge?.launchedAtLogin).toBe(true);
    expect(bridge?.watchdogRelaunched).toBe(true);
    expect(bridge?.configuredSeatNo).toBe(12);
    expect(bridge?.edition).toBe('teacher');
    expect(bridge?.defaultServerUrl).toBe('http://192.168.1.100:8780');
    const storage = new Map<string, string>([['yq_server_base_url', 'http://192.168.1.99:8780']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v); },
      removeItem: (k: string) => { storage.delete(k); },
    });
    expect(getServerBaseUrl()).toBe('http://192.168.1.100:8780');
    setServerBaseUrl('192.168.1.50:8780/');
    expect(storage.get('yq_server_base_url')).toBe('http://192.168.1.50:8780');
    expect(fakeWindow.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'yq:server-changed' }));

    expect(await bridge?.getMacAddress()).toBe('6C:1F:F7:F3:DD:E9');
    expect(invoke).toHaveBeenCalledWith('yq_get_mac');

    expect(await bridge?.getHostStatus?.()).toEqual({ mode: 'host', running: true, port: 8780 });
    expect(invoke).toHaveBeenCalledWith('yq_get_host_status');

    expect(await bridge?.setClassroomLock?.(true)).toEqual({ locked: true });
    expect(invoke).toHaveBeenCalledWith('yq_set_classroom_lock', { locked: true });

    const focusSpy = vi.fn();
    const unsubscribe = bridge?.onWindowFocusChange?.(focusSpy);
    await Promise.resolve();
    expect(listen).toHaveBeenCalledWith('yq:window-focus', expect.any(Function));
    handlers.get('yq:window-focus')?.({ payload: false });
    expect(focusSpy).toHaveBeenCalledWith(false);

    unsubscribe?.();
    expect(unlisten).toHaveBeenCalledTimes(1);
    handlers.get('yq:window-focus')?.({ payload: true });
    expect(focusSpy).toHaveBeenCalledTimes(1);

    expect(await bridge?.revealInFolder?.('C:\\Users\\test\\Downloads\\kit.zip')).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledWith('yq_reveal_in_folder', { path: 'C:\\Users\\test\\Downloads\\kit.zip' });

    const dlSpy = vi.fn();
    const unsubDl = bridge?.onDownloadEvent?.(dlSpy);
    await Promise.resolve();
    expect(listen).toHaveBeenCalledWith('yq:download-event', expect.any(Function));
    const dlPayload = {
      phase: 'finished' as const,
      success: true,
      fileName: 'YQ-Arena-OS-Windows-Lab-Policy-Kit.zip',
      path: 'C:\\Users\\test\\Downloads\\YQ-Arena-OS-Windows-Lab-Policy-Kit.zip',
    };
    handlers.get('yq:download-event')?.({ payload: dlPayload });
    expect(dlSpy).toHaveBeenCalledWith(dlPayload);
    unsubDl?.();
    expect(unlisten).toHaveBeenCalledTimes(2);
    handlers.get('yq:download-event')?.({ payload: dlPayload });
    expect(dlSpy).toHaveBeenCalledTimes(1);
  });

  it('ranks physical LAN IP ahead of virtual TUN/WSL adapters', () => {
    const sampleWinIfaces = {
      FlClash: [
        {
          address: '198.18.0.1',
          netmask: '255.255.255.252',
          family: 'IPv4',
          mac: '00:00:00:00:00:00',
          internal: false,
          cidr: '198.18.0.1/30',
        },
      ],
      'vEthernet (WSL)': [
        {
          address: '172.28.144.1',
          netmask: '255.255.240.0',
          family: 'IPv4',
          mac: '00:15:5d:aa:bb:cc',
          internal: false,
          cidr: '172.28.144.1/20',
        },
      ],
      WLAN: [
        {
          address: '192.168.0.110',
          netmask: '255.255.255.0',
          family: 'IPv4',
          mac: '6c:1f:f7:f3:dd:e9',
          internal: false,
          cidr: '192.168.0.110/24',
        },
      ],
      'Loopback Pseudo-Interface 1': [
        {
          address: '127.0.0.1',
          netmask: '255.0.0.0',
          family: 'IPv4',
          mac: '00:00:00:00:00:00',
          internal: true,
          cidr: '127.0.0.1/8',
        },
      ],
    };

    const ranked = rankLanIpAddresses(sampleWinIfaces as never);
    expect(ranked[0]).toBe('192.168.0.110');
    expect(ranked).toContain('172.28.144.1');
    expect(rankLanIpAddresses({})).toEqual(['127.0.0.1']);
  });

  it('verifies Windows native Win32 guard helper IPC & dry-run power command safely', () => {
    if (process.platform !== 'win32') return;
    const guardExe = path.join(rootDir, 'apps/desktop-tauri/src-tauri/resources/native/yq-system-guard.exe');
    expect(fs.existsSync(guardExe)).toBe(true);

    const probe = spawnSync(guardExe, ['--dry-run-power'], {
      input: '{"cmd":"status"}\n{"cmd":"power","mode":"reboot","delay_s":15}\n{"cmd":"quit"}\n',
      encoding: 'utf8',
      timeout: 8000,
    });
    expect(probe.status).toBe(0);
    const events = probe.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(events.some((e) => e.event === 'ready' && e.ok === true)).toBe(true);
    expect(events.some((e) => e.event === 'power_result' && e.ok === true && e.dry_run === true)).toBe(true);
  });

  it('checks the split student edition guard binary path in verify-lab-policy.ps1', () => {
    const script = fs.readFileSync(path.join(rootDir, 'deploy/windows/verify-lab-policy.ps1'), 'utf8');
    expect(script).toContain('YQ Arena 学生端\\resources\\native\\yq-system-guard.exe');
    expect(script).toContain('YQArenaOSEduStudent');
  });
});
