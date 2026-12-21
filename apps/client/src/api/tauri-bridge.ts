import type { DesktopBridge } from './client';

interface TauriBootMeta {
  isPackaged?: boolean;
  launchedAtLogin?: boolean;
  platform?: string;
  defaultServerUrl?: string;
}

interface TauriGlobal {
  core?: {
    invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  event?: {
    listen: <T = unknown>(
      event: string,
      handler: (ev: { payload: T }) => void,
    ) => Promise<() => void>;
  };
}

type TauriWindow = Window & {
  yqDesktop?: DesktopBridge;
  __TAURI_INTERNALS__?: unknown;
  __TAURI__?: TauriGlobal;
  __YQ_TAURI_BOOT__?: TauriBootMeta;
};

function createEventSubscriber<T>(
  eventApi: NonNullable<TauriGlobal['event']>,
  eventName: string,
  cb: (payload: T) => void,
): () => void {
  let cancelled = false;
  let unlisten: (() => void) | null = null;
  void eventApi
    .listen<T>(eventName, (ev) => {
      if (!cancelled) cb(ev.payload);
    })
    .then((fn) => {
      if (cancelled) {
        try {
          fn();
        } catch {
          // ignore
        }
      } else {
        unlisten = fn;
      }
    })
    .catch(() => {
      // ignore listen errors on teardown
    });

  return () => {
    cancelled = true;
    if (unlisten) {
      const fn = unlisten;
      unlisten = null;
      try {
        fn();
      } catch {
        // ignore
      }
    }
  };
}

export function initTauriDesktopBridge(): void {
  if (typeof window === 'undefined') return;
  const win = window as TauriWindow;
  if (win.yqDesktop) return;
  if (!win.__TAURI_INTERNALS__) return;

  const core = win.__TAURI__?.core;
  const eventApi = win.__TAURI__?.event;
  if (!core?.invoke) return;

  const boot = win.__YQ_TAURI_BOOT__ ?? {};
  const invoke = core.invoke;

  const bridge: DesktopBridge = {
    isElectron: false,
    isTauri: true,
    isDesktop: true,
    isPackaged: Boolean(boot.isPackaged),
    launchedAtLogin: Boolean(boot.launchedAtLogin),
    platform: boot.platform || 'win32',
    defaultServerUrl: boot.defaultServerUrl || '',
    getMacAddress: () => invoke<string | null>('yq_get_mac'),
    discoverServer: () => invoke('yq_discover_server'),
    getCacheDir: () => invoke<string | null>('yq_get_cache_dir'),
    getAutoLaunch: () => invoke('yq_get_auto_launch'),
    setAutoLaunch: (enabled) => invoke('yq_set_auto_launch', { enabled: Boolean(enabled) }),
    getHostStatus: () => invoke('yq_get_host_status'),
    setDeploymentMode: (mode) => invoke('yq_set_deployment_mode', { mode }),
    setClassroomLock: (locked) => invoke('yq_set_classroom_lock', { locked: Boolean(locked) }),
    setBlackScreen: (enabled, message) =>
      invoke('yq_set_black_screen', { enabled: Boolean(enabled), message: message || '' }),
    setInputLock: (locked) => invoke('yq_set_input_lock', { locked: Boolean(locked) }),
    executePowerAction: (mode, delayS) =>
      invoke('yq_execute_power_action', { mode: String(mode || ''), delayS: Number(delayS || 10) }),
    getSystemGuardStatus: () => invoke('yq_get_system_guard_status'),
    recallWindow: () => invoke('yq_recall_window'),
    onWindowFocusChange: eventApi
      ? (cb) => createEventSubscriber<boolean>(eventApi, 'yq:window-focus', (focused) => cb(Boolean(focused)))
      : undefined,
    onClassroomLockChanged: eventApi
      ? (cb) =>
          createEventSubscriber<boolean>(eventApi, 'yq:classroom-lock-changed', (locked) =>
            cb(Boolean(locked)),
          )
      : undefined,
    onSystemGuardEvent: eventApi
      ? (cb) => createEventSubscriber<Record<string, unknown>>(eventApi, 'yq:system-guard-event', cb)
      : undefined,
  };

  win.yqDesktop = bridge;
}
