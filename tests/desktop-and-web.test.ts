import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCAL_SERVER_URL,
  normalizeServerUrl,
  resolveApiBaseUrl,
  resolveWebSocketUrl,
} from '../apps/client/src/api/client';
import { rankLanIpAddresses } from '../apps/server/src/discovery';

const require = createRequire(import.meta.url);
const netUtils = require('../apps/desktop/src/net-utils.cjs') as {
  AUTO_LAUNCH_REG_NAME: string;
  AUTO_LAUNCH_FLAG: string;
  selectPrimaryMacAddress: (ifaces: Record<string, unknown[]>) => string | null;
  ipv4BroadcastAddress: (ip: string, netmask: string) => string | null;
  getDiscoveryTargets: (ifaces: Record<string, unknown[]>) => string[];
  resolveRendererTarget: (opts: {
    clientUrl?: string;
    serverUrl?: string;
    loadRemote?: boolean;
    packagedDistPath?: string;
    devDistPath?: string;
    existsSync: (p: string) => boolean;
  }) => { type: 'file' | 'url'; target: string };
  isLaunchedAtLogin: (argv: string[]) => boolean;
  buildAutoLaunchSettings: (opts: {
    enabled: boolean;
    execPath: string;
    appPath?: string;
    isPackaged: boolean;
    cacheDir?: string;
    serverUrl?: string;
  }) => { name: string; openAtLogin: boolean; path: string; args: string[] };
  isTeacherEmergencyUnlockShortcut: (input: Record<string, unknown>) => boolean;
  shouldBlockLockedShortcut: (input: Record<string, unknown>) => boolean;
};

describe('Desktop & Web URL resolution', () => {
  it('normalizes user-configured server URLs cleanly', () => {
    expect(normalizeServerUrl('')).toBe('');
    expect(normalizeServerUrl('   ')).toBe('');
    expect(normalizeServerUrl('192.168.1.100:8780/')).toBe('http://192.168.1.100:8780');
    expect(normalizeServerUrl('https://arena.school.local///')).toBe('https://arena.school.local');
  });

  it('uses relative same-origin paths in Web mode and safe localhost fallback in Electron file:// mode', () => {
    // Web HTTP / HTTPS defaults to relative ''
    expect(resolveApiBaseUrl({ storedUrl: '', defaultDesktopUrl: '', protocol: 'http:' })).toBe('');
    expect(resolveApiBaseUrl({ storedUrl: '', defaultDesktopUrl: '', protocol: 'https:' })).toBe('');

    // Web with explicit override
    expect(
      resolveApiBaseUrl({ storedUrl: '192.168.1.88:8780/', defaultDesktopUrl: '', protocol: 'http:' }),
    ).toBe('http://192.168.1.88:8780');

    // Electron file:// without stored URL falls back to desktop default or 127.0.0.1:8780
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

  it('builds valid WebSocket URLs for both Web and Electron file:// origins', () => {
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

describe('Windows multi-NIC ranking & Electron desktop helpers', () => {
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

  it('ranks physical LAN IP ahead of virtual TUN/WSL adapters', () => {
    const ranked = rankLanIpAddresses(sampleWinIfaces as never);
    expect(ranked[0]).toBe('192.168.0.110');
    expect(ranked).toContain('172.28.144.1');
    expect(rankLanIpAddresses({})).toEqual(['127.0.0.1']);
  });

  it('selects physical NIC MAC address and computes directed LAN broadcast targets', () => {
    expect(netUtils.selectPrimaryMacAddress(sampleWinIfaces)).toBe('6C:1F:F7:F3:DD:E9');
    expect(netUtils.ipv4BroadcastAddress('192.168.0.110', '255.255.255.0')).toBe('192.168.0.255');
    expect(netUtils.ipv4BroadcastAddress('bad', '255.255.255.0')).toBeNull();

    const targets = netUtils.getDiscoveryTargets(sampleWinIfaces);
    expect(targets).toEqual(['127.0.0.1', '192.168.0.255', '255.255.255.255']);
  });

  it('resolves Electron renderer entry for HMR dev, packaged client-dist, workspace dist, and fallback', () => {
    // 1. Vite HMR URL takes top priority
    expect(
      netUtils.resolveRendererTarget({
        clientUrl: 'http://127.0.0.1:5173',
        packagedDistPath: '/app/client-dist/index.html',
        devDistPath: '/repo/apps/client/dist/index.html',
        existsSync: () => true,
      }),
    ).toEqual({ type: 'url', target: 'http://127.0.0.1:5173' });

    // 2. Packaged Electron app picks client-dist/index.html
    expect(
      netUtils.resolveRendererTarget({
        packagedDistPath: '/app/client-dist/index.html',
        devDistPath: '/repo/apps/client/dist/index.html',
        existsSync: (p) => p === '/app/client-dist/index.html',
      }),
    ).toEqual({ type: 'file', target: '/app/client-dist/index.html' });

    // 3. Dev workspace picks apps/client/dist/index.html
    expect(
      netUtils.resolveRendererTarget({
        packagedDistPath: '/app/client-dist/index.html',
        devDistPath: '/repo/apps/client/dist/index.html',
        existsSync: (p) => p === '/repo/apps/client/dist/index.html',
      }),
    ).toEqual({ type: 'file', target: '/repo/apps/client/dist/index.html' });

    // 4. Explicit remote load or missing local bundle falls back to server URL
    expect(
      netUtils.resolveRendererTarget({
        serverUrl: 'http://192.168.1.100:8780',
        loadRemote: true,
        packagedDistPath: '/app/client-dist/index.html',
        existsSync: () => true,
      }),
    ).toEqual({ type: 'url', target: 'http://192.168.1.100:8780' });

    expect(
      netUtils.resolveRendererTarget({
        packagedDistPath: '/app/client-dist/index.html',
        devDistPath: '/repo/apps/client/dist/index.html',
        existsSync: () => false,
      }),
    ).toEqual({ type: 'url', target: 'http://127.0.0.1:8780' });
  });

  it('builds consistent Windows auto-launch settings for packaged and dev Electron runs', () => {
    expect(netUtils.AUTO_LAUNCH_REG_NAME).toBe('YQArenaOSEdu');
    expect(netUtils.isLaunchedAtLogin(['app.exe', '--autostart'])).toBe(true);
    expect(netUtils.isLaunchedAtLogin(['app.exe'])).toBe(false);

    expect(
      netUtils.buildAutoLaunchSettings({
        enabled: true,
        execPath: 'C:\\Program Files\\YQ\\YQ Arena 具身智能教育实训平台.exe',
        isPackaged: true,
      }),
    ).toEqual({
      name: 'YQArenaOSEdu',
      openAtLogin: true,
      path: 'C:\\Program Files\\YQ\\YQ Arena 具身智能教育实训平台.exe',
      args: ['--autostart'],
    });

    expect(
      netUtils.buildAutoLaunchSettings({
        enabled: true,
        execPath: 'C:\\Program Files\\YQ\\YQ Arena 具身智能教育实训平台.exe',
        isPackaged: true,
        cacheDir: 'D:\\YQArenaCache',
        serverUrl: 'http://192.168.1.100:8780',
      }),
    ).toEqual({
      name: 'YQArenaOSEdu',
      openAtLogin: true,
      path: 'C:\\Program Files\\YQ\\YQ Arena 具身智能教育实训平台.exe',
      args: ['--autostart', '--cache-dir=D:\\YQArenaCache', '--server-url=http://192.168.1.100:8780'],
    });

    expect(
      netUtils.buildAutoLaunchSettings({
        enabled: false,
        execPath: 'C:\\node_modules\\electron\\electron.exe',
        appPath: 'C:\\repo\\apps\\desktop',
        isPackaged: false,
      }),
    ).toEqual({
      name: 'YQArenaOSEdu',
      openAtLogin: false,
      path: 'C:\\node_modules\\electron\\electron.exe',
      args: ['C:\\repo\\apps\\desktop', '--autostart'],
    });

    const autoLaunch = require('../apps/desktop/src/auto-launch.cjs') as {
      formatWindowsAutoLaunchCommand: (opts: {
        execPath: string;
        appPath?: string;
        isPackaged: boolean;
        cacheDir?: string;
        serverUrl?: string;
      }) => string;
    };
    expect(
      autoLaunch.formatWindowsAutoLaunchCommand({
        execPath: 'C:\\Program Files\\YQ Arena\\YQ Arena 具身智能教育实训平台.exe',
        isPackaged: true,
      }),
    ).toBe('"C:\\Program Files\\YQ Arena\\YQ Arena 具身智能教育实训平台.exe" --autostart');
    expect(
      autoLaunch.formatWindowsAutoLaunchCommand({
        execPath: 'C:\\Program Files\\YQ Arena\\YQ Arena 具身智能教育实训平台.exe',
        isPackaged: true,
        cacheDir: 'D:\\YQ Cache',
      }),
    ).toBe('"C:\\Program Files\\YQ Arena\\YQ Arena 具身智能教育实训平台.exe" --autostart "--cache-dir=D:\\YQ Cache"');
  });

  it('blocks escape shortcuts while classroom focus lock is active and preserves teacher emergency unlock', () => {
    expect(netUtils.shouldBlockLockedShortcut({ type: 'keyDown', alt: true, key: 'F4' })).toBe(true);
    expect(netUtils.shouldBlockLockedShortcut({ type: 'keyDown', control: true, key: 'w' })).toBe(true);
    expect(netUtils.shouldBlockLockedShortcut({ type: 'keyDown', control: true, key: 'r' })).toBe(true);
    expect(netUtils.shouldBlockLockedShortcut({ type: 'keyDown', key: 'F11' })).toBe(true);
    expect(netUtils.shouldBlockLockedShortcut({ type: 'keyDown', key: 'Escape' })).toBe(true);
    expect(netUtils.shouldBlockLockedShortcut({ type: 'keyDown', key: 'a' })).toBe(false);

    // 教师本地应急解锁快捷键 Ctrl+Shift+Alt+U 放行
    const emergency = { type: 'keyDown', control: true, shift: true, alt: true, key: 'U' };
    expect(netUtils.isTeacherEmergencyUnlockShortcut(emergency)).toBe(true);
    expect(netUtils.shouldBlockLockedShortcut(emergency)).toBe(false);
  });

  it('evaluates anti-kill watchdog relaunch state machine cleanly', () => {
    const watchdog = require('../apps/desktop/src/watchdog-agent.cjs') as {
      parseArgs: (argv: string[]) => { monitorPid: number; lockFile: string; agentMode: boolean; serverUrl: string; seatNo: number; dryRun: boolean };
      evaluateWatchdogAction: (input: {
        pidAlive: boolean;
        lockState: { locked?: boolean; gracefulQuit?: boolean } | null;
        relaunchCount: number;
        maxRelaunches?: number;
      }) => string;
    };

    const parsed = watchdog.parseArgs([
      '--monitor-pid=4321',
      '--lock-file=C:\\tmp\\lock.json',
      '--agent-mode',
      '--server-url=192.168.10.2:8780',
      '--seat-no=12',
      '--dry-run',
    ]);
    expect(parsed.monitorPid).toBe(4321);
    expect(parsed.agentMode).toBe(true);
    expect(parsed.serverUrl).toBe('http://192.168.10.2:8780');
    expect(parsed.seatNo).toBe(12);
    expect(parsed.dryRun).toBe(true);

    expect(watchdog.evaluateWatchdogAction({ pidAlive: true, lockState: { locked: true, gracefulQuit: false }, relaunchCount: 0 })).toBe('wait');
    expect(watchdog.evaluateWatchdogAction({ pidAlive: false, lockState: { locked: true, gracefulQuit: false }, relaunchCount: 0 })).toBe('relaunch');
    expect(watchdog.evaluateWatchdogAction({ pidAlive: false, lockState: { locked: true, gracefulQuit: true }, relaunchCount: 0 })).toBe('exit_graceful');
    expect(watchdog.evaluateWatchdogAction({ pidAlive: false, lockState: { locked: false, gracefulQuit: false }, relaunchCount: 0 })).toBe('exit_unlocked');
    expect(watchdog.evaluateWatchdogAction({ pidAlive: false, lockState: { locked: true, gracefulQuit: false }, relaunchCount: 8, maxRelaunches: 8 })).toBe('exit_limit');
    expect(watchdog.evaluateWatchdogAction({ pidAlive: false, lockState: null, relaunchCount: 0 })).toBe('exit_no_state');
  });

  it('verifies Windows native Win32 guard helper IPC & dry-run power command safely', async () => {
    const sysGuard = require('../apps/desktop/src/system-guard.cjs') as {
      resolveNativeGuardPath: () => string | null;
      detectWindowsPolicyStatus: (platform?: string) => { supported: boolean; taskMgrDisabled: boolean; winKeysDisabled: boolean };
      createSystemGuardController: (opts: { dryRunPower?: boolean; onEvent?: (ev: Record<string, unknown>) => void }) => {
        ensureRunning: () => boolean;
        executePower: (mode: string, delayS?: number) => { ok: boolean; dry_run?: boolean };
        getStatus: () => { supported: boolean; nativeHelperAvailable: boolean };
        stop: () => void;
      };
    };

    const nonWinPol = sysGuard.detectWindowsPolicyStatus('linux');
    expect(nonWinPol.supported).toBe(false);

    if (process.platform === 'win32') {
      const exe = sysGuard.resolveNativeGuardPath();
      expect(exe).toBeTruthy();
      const events: Array<Record<string, unknown>> = [];
      const ctrl = sysGuard.createSystemGuardController({
        dryRunPower: true,
        onEvent: (ev) => events.push(ev),
      });
      try {
        expect(ctrl.getStatus().nativeHelperAvailable).toBe(true);
        expect(ctrl.ensureRunning()).toBe(true);
        const pwr = ctrl.executePower('reboot', 15);
        expect(pwr.ok).toBe(true);
        expect(pwr.dry_run).toBe(true);
        await new Promise((r) => setTimeout(r, 350));
        expect(events.some((e) => e.event === 'ready' && e.ok === true)).toBe(true);
        expect(events.some((e) => e.event === 'power_result' && e.dry_run === true)).toBe(true);
      } finally {
        ctrl.stop();
      }
    }
  });
});
