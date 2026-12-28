import { APP_VERSION } from '@yq-edu/shared';
import { getSavedLocale, pickLocaleText } from '../i18n';

export type AuthRole = 'teacher' | 'admin';

const SERVER_URL_KEY = 'yq_server_base_url';
const TOKEN_KEY_PREFIX = 'yq_auth_token_';
export const DEFAULT_LOCAL_SERVER_URL = 'http://127.0.0.1:8780';

export interface DesktopDiscoveryResult {
  service?: string;
  url?: string;
  ips?: string[];
  port?: number;
  server_serial?: string;
  school_name?: string;
  venue_name?: string;
  version?: string;
  setup_completed?: boolean;
  has_valid_license?: boolean;
  runtime_mode?: RuntimeMode;
}

export type RuntimeMode = 'production' | 'demo';
export type DesktopEdition = 'teacher' | 'student';

const RUNTIME_MODE_KEY = 'yq_runtime_mode';

export function getRuntimeMode(): RuntimeMode {
  if (typeof sessionStorage === 'undefined') return 'production';
  return sessionStorage.getItem(RUNTIME_MODE_KEY) === 'demo' ? 'demo' : 'production';
}

export function setRuntimeMode(mode: RuntimeMode): void {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.setItem(RUNTIME_MODE_KEY, mode);
}

export function isDemoMode(): boolean {
  return getRuntimeMode() === 'demo';
}

export interface DesktopHostStatus {
  mode: 'host' | 'client';
  bundledServerAvailable: boolean;
  running: boolean;
  port: number;
  localUrl: string;
  lanUrl: string;
  dataDir: string;
  firstRunOtp: string | null;
  lastError?: string | null;
}

export interface DesktopAutoLaunchStatus {
  supported: boolean;
  openAtLogin: boolean;
  launchedAtLogin: boolean;
  isPackaged: boolean;
  registryName: string;
  executablePath: string;
}

export interface DesktopSystemGuardStatus {
  supported: boolean;
  nativeHelperAvailable: boolean;
  helperRunning: boolean;
  keysLocked: boolean;
  inputLocked: boolean;
  blackScreen: boolean;
  kbHookActive: boolean;
  mouseHookActive: boolean;
  elevated: boolean;
  monitors: number;
  classroomLocked?: boolean;
  watchdogActive?: boolean;
  policy?: {
    supported: boolean;
    taskMgrDisabled: boolean;
    winKeysDisabled: boolean;
    kioskPolicyActive: boolean;
  };
}

export interface DesktopDownloadEvent {
  phase: 'started' | 'finished';
  success?: boolean;
  fileName: string;
  path: string | null;
}

export interface DesktopBridge {
  isTauri: boolean;
  isDesktop?: boolean;
  isPackaged?: boolean;
  launchedAtLogin?: boolean;
  watchdogRelaunched?: boolean;
  configuredSeatNo?: number | null;
  platform?: string;
  edition?: DesktopEdition;
  defaultServerUrl?: string;
  getMacAddress: () => Promise<string | null>;
  discoverServer: () => Promise<DesktopDiscoveryResult | null>;
  probeSchoolServer?: (url: string) => Promise<DesktopDiscoveryResult | null>;
  getCacheDir: () => Promise<string | null>;
  getAutoLaunch?: () => Promise<DesktopAutoLaunchStatus>;
  setAutoLaunch?: (enabled: boolean) => Promise<DesktopAutoLaunchStatus>;
  getHostStatus?: () => Promise<DesktopHostStatus>;
  setClassroomLock?: (
    locked: boolean,
    confirmed?: boolean,
  ) => Promise<{ locked: boolean; guard?: DesktopSystemGuardStatus }>;
  setBlackScreen?: (enabled: boolean, message?: string) => Promise<{ enabled: boolean; guard?: DesktopSystemGuardStatus }>;
  setInputLock?: (locked: boolean) => Promise<{ locked: boolean; guard?: DesktopSystemGuardStatus }>;
  executePowerAction?: (mode: 'reboot' | 'shutdown' | 'cancel', delayS?: number) => Promise<{ ok: boolean }>;
  getSystemGuardStatus?: () => Promise<DesktopSystemGuardStatus>;
  recallWindow?: () => Promise<{ ok: boolean }>;
  minimizeWindow?: () => Promise<{ ok: boolean; blocked?: boolean }>;
  toggleMaximizeWindow?: () => Promise<boolean>;
  isWindowMaximized?: () => Promise<boolean>;
  closeWindow?: () => Promise<{ ok: boolean; blocked?: boolean }>;
  startWindowDragging?: () => Promise<{ ok: boolean }>;
  revealInFolder?: (path: string) => Promise<{ ok: boolean; message?: string }>;
  onDownloadEvent?: (cb: (ev: DesktopDownloadEvent) => void) => () => void;
  onWindowMaximizedChange?: (cb: (maximized: boolean) => void) => () => void;
  onWindowFocusChange?: (cb: (focused: boolean) => void) => () => void;
  onClassroomLockChanged?: (cb: (locked: boolean) => void) => () => void;
  onSystemGuardEvent?: (cb: (payload: Record<string, unknown>) => void) => () => void;
}

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const desktop = (window as Window & { yqDesktop?: DesktopBridge }).yqDesktop;
  return desktop?.isTauri || desktop?.isDesktop ? desktop : null;
}

export function isDesktopClient(): boolean {
  return Boolean(getDesktopBridge());
}

export function normalizeServerUrl(url: string): string {
  let clean = url.trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) {
    clean = `http://${clean}`;
  }
  return clean;
}

export function isPackagedDesktopOrigin(protocol?: string, host?: string): boolean {
  if (protocol === 'file:' || protocol === 'tauri:') return true;
  if (!host) return false;
  const bareHost = host.split(':')[0].toLowerCase();
  return bareHost === 'tauri.localhost' || bareHost.endsWith('.tauri.localhost');
}

export function resolveApiBaseUrl(options: {
  storedUrl?: string | null;
  defaultDesktopUrl?: string | null;
  protocol?: string;
  host?: string;
  isDesktopApp?: boolean;
}): string {
  const stored = normalizeServerUrl(options.storedUrl ?? '');
  if (stored) return stored;
  if (options.isDesktopApp || isPackagedDesktopOrigin(options.protocol, options.host)) {
    const desktopDefault = normalizeServerUrl(options.defaultDesktopUrl ?? '');
    return desktopDefault || DEFAULT_LOCAL_SERVER_URL;
  }
  return '';
}

export function resolveWebSocketUrl(options: {
  baseUrl?: string | null;
  protocol?: string;
  host?: string;
  isDesktopApp?: boolean;
}): string {
  const base = normalizeServerUrl(options.baseUrl ?? '');
  if (base) {
    return base.replace(/^http/i, 'ws') + '/ws';
  }
  if (options.isDesktopApp || isPackagedDesktopOrigin(options.protocol, options.host) || !options.host) {
    return DEFAULT_LOCAL_SERVER_URL.replace(/^http/i, 'ws') + '/ws';
  }
  const proto = options.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${options.host}/ws`;
}

/** 返回用户在本地手工保存或自动发现后持久化的服务器地址（未设置时返回空串） */
export function getRawConfiguredServerUrl(): string {
  if (typeof localStorage === 'undefined') return '';
  return localStorage.getItem(SERVER_URL_KEY) || '';
}

/**
 * 返回当前生效的 API 基地址：
 * - 浏览器 HTTP/HTTPS 访问且未指定自定义地址时返回空串（走同源相对路径）
 * - 桌面端加载本地离线包（file:// 或 Tauri tauri.localhost）且未指定地址时回退到默认本机地址
 */
export function getServerBaseUrl(): string {
  const desktop = getDesktopBridge();
  const stored = desktop?.edition === 'teacher' ? '' : getRawConfiguredServerUrl();
  const protocol = typeof window !== 'undefined' ? window.location.protocol : '';
  const host = typeof window !== 'undefined' ? window.location.host : '';
  const defaultDesktopUrl = desktop?.defaultServerUrl ?? '';
  return resolveApiBaseUrl({ storedUrl: stored, defaultDesktopUrl, protocol, host });
}

export function setServerBaseUrl(url: string): void {
  const clean = normalizeServerUrl(url);
  if (!clean) {
    localStorage.removeItem(SERVER_URL_KEY);
  } else {
    localStorage.setItem(SERVER_URL_KEY, clean);
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event !== 'undefined') {
    window.dispatchEvent(new Event('yq:server-changed'));
  }
}

export function getAuthToken(role: 'teacher' | 'admin'): string | null {
  return sessionStorage.getItem(`${TOKEN_KEY_PREFIX}${role}`);
}

export function setAuthToken(role: 'teacher' | 'admin', token: string | null): void {
  if (!token) sessionStorage.removeItem(`${TOKEN_KEY_PREFIX}${role}`);
  else sessionStorage.setItem(`${TOKEN_KEY_PREFIX}${role}`, token);
}

const BROWSER_DEVICE_TOKEN_KEY = 'yq_browser_seat_device_token';

/** PRD V2.0 2.1：纯浏览器持久化认座标识（机房认座模式 localStorage 记忆） */
export function getBrowserDeviceToken(): string {
  if (typeof localStorage === 'undefined') return '';
  let tok = localStorage.getItem(BROWSER_DEVICE_TOKEN_KEY);
  if (!tok) {
    tok = `bdev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(BROWSER_DEVICE_TOKEN_KEY, tok);
  }
  return tok;
}

export function setBrowserDeviceToken(token: string): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(BROWSER_DEVICE_TOKEN_KEY, token);
}

let serverReportedVersion: string | null = null;
const versionListeners = new Set<(ver: string) => void>();

export function onServerVersionUpdate(cb: (ver: string) => void): () => void {
  versionListeners.add(cb);
  if (serverReportedVersion && serverReportedVersion !== APP_VERSION) {
    cb(serverReportedVersion);
  }
  return () => {
    versionListeners.delete(cb);
  };
}

export function getClientId(): string {
  let id = localStorage.getItem('yq_client_device_id');
  if (!id) {
    id = `dev_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem('yq_client_device_id', id);
  }
  return id;
}

export function getSimulatedOffline(): boolean {
  return sessionStorage.getItem('yq_sim_offline') === '1';
}

export function setSimulatedOffline(offline: boolean): void {
  if (offline) sessionStorage.setItem('yq_sim_offline', '1');
  else sessionStorage.removeItem('yq_sim_offline');
}

export class ApiError extends Error {
  code?: string;
  status: number;
  data?: Record<string, unknown>;
  constructor(message: string, status: number, code?: string, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options?: {
    method?: string;
    body?: unknown;
    role?: 'teacher' | 'admin';
    tokenOverride?: string | null;
    isFormData?: boolean;
    allowWhenSimOffline?: boolean;
    priority?: 'high' | 'low' | 'auto';
    timeoutMs?: number;
  },
): Promise<T> {
  if (getSimulatedOffline() && !options?.allowWhenSimOffline) {
    throw new ApiError(
      pickLocaleText(
        getSavedLocale(),
        '当前处于模拟断网状态',
        'Modo offline simulado ativo',
        'Simulated offline mode is active',
      ),
      0,
      'E301',
    );
  }
  const base = getServerBaseUrl();
  const headers: Record<string, string> = {};
  if (options?.tokenOverride) {
    headers.Authorization = `Bearer ${options.tokenOverride}`;
  } else if (options?.role) {
    const token = getAuthToken(options.role);
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  let body: BodyInit | undefined;
  if (options?.body !== undefined) {
    if (options.isFormData && options.body instanceof FormData) {
      body = options.body;
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
  }

  const init: RequestInit & { priority?: 'high' | 'low' | 'auto' } = {
    method: options?.method ?? 'GET',
    headers,
    body,
  };
  if (options?.priority) {
    init.priority = options.priority;
  }
  if (options?.timeoutMs && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(options.timeoutMs);
  }

  const res = await fetch(`${base}${path}`, init);

  const remoteVer = res.headers.get('X-App-Version');
  if (remoteVer && remoteVer !== serverReportedVersion) {
    serverReportedVersion = remoteVer;
    if (remoteVer !== APP_VERSION) {
      for (const fn of versionListeners) fn(remoteVer);
    }
  }

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { message: text };
  }

  if (!res.ok) {
    throw new ApiError(
      String(
        json.message ??
          pickLocaleText(
            getSavedLocale(),
            `请求失败 (${res.status})`,
            `Pedido falhou (${res.status})`,
            `Request failed (${res.status})`,
          ),
      ),
      res.status,
      json.code ? String(json.code) : undefined,
      json,
    );
  }
  return json as T;
}

function extractDownloadFilename(contentDisposition: string | null, fallback: string): string {
  if (!contentDisposition) return fallback;
  const starMatch = contentDisposition.match(/filename\*=UTF-8''([^;\r\n]+)/i);
  if (starMatch?.[1]) {
    try {
      return decodeURIComponent(starMatch[1].trim());
    } catch {
      return starMatch[1].trim();
    }
  }
  const plainMatch = contentDisposition.match(/filename="?([^";\r\n]+)"?/i);
  return plainMatch?.[1]?.trim() || fallback;
}

/**
 * Authenticated file download (or printable HTML preview tab) using Authorization: Bearer header
 * so auth tokens are never leaked in URL query strings.
 */
export async function downloadApiFile(
  path: string,
  role: AuthRole,
  fallbackFilename?: string,
  options?: { openInNewTab?: boolean },
): Promise<void> {
  if (getSimulatedOffline()) {
    throw new ApiError(
      pickLocaleText(
        getSavedLocale(),
        '当前处于模拟断网状态',
        'Modo offline simulado ativo',
        'Simulated offline mode is active',
      ),
      0,
      'E301',
    );
  }
  const pendingWin = options?.openInNewTab ? window.open('', '_blank') : null;
  if (pendingWin) {
    try {
      pendingWin.opener = null;
    } catch {
      // ignore read-only opener
    }
  }
  const base = getServerBaseUrl();
  const headers: Record<string, string> = {};
  const token = getAuthToken(role);
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { method: 'GET', headers });
  } catch (err) {
    pendingWin?.close();
    throw err;
  }

  if (!res.ok) {
    pendingWin?.close();
    const text = await res.text().catch(() => '');
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      json = { message: text };
    }
    throw new ApiError(
      String(
        json.message ??
          pickLocaleText(
            getSavedLocale(),
            `下载失败 (${res.status})`,
            `Falha ao transferir (${res.status})`,
            `Download failed (${res.status})`,
          ),
      ),
      res.status,
      json.code ? String(json.code) : undefined,
      json,
    );
  }

  const contentType = res.headers.get('Content-Type') ?? '';
  const disposition = res.headers.get('Content-Disposition');
  const isAttachment = Boolean(disposition && /attachment/i.test(disposition));

  if (options?.openInNewTab && !isAttachment && contentType.includes('text/html')) {
    const html = await res.text();
    if (pendingWin && !pendingWin.closed) {
      pendingWin.document.open();
      pendingWin.document.write(html);
      pendingWin.document.close();
      try {
        pendingWin.document
          .querySelectorAll('.print-btn, [data-yq-print], button[onclick*="print"]')
          .forEach((btn) => {
            btn.removeAttribute('onclick');
            btn.addEventListener('click', () => {
              try {
                pendingWin.focus();
                pendingWin.print();
              } catch {
                // ignore print errors
              }
            });
          });
      } catch {
        // ignore DOM binding errors
      }
      try {
        pendingWin.opener = null;
      } catch {
        // ignore read-only opener
      }
      return;
    }
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const opened = window.open(blobUrl, '_blank', 'noopener');
    if (!opened) {
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = extractDownloadFilename(disposition, fallbackFilename ?? 'document.html');
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    return;
  }

  pendingWin?.close();
  const blob = await res.blob();
  const filename = extractDownloadFilename(disposition, fallbackFilename ?? 'download.bin');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openClassroomWebSocket(params: {
  role: 'student' | 'teacher' | 'admin' | 'showcase';
  tokenOverride?: string | null;
  sessionId?: string;
  seatNo?: number;
  claimToken?: string;
  clientVersion?: string;
  onMessage: (data: Record<string, unknown>) => void;
  onStatusChange?: (connected: boolean) => void;
}): { send: (data: Record<string, unknown>) => void; close: () => void } {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryTimer: number | null = null;

  const connect = () => {
    if (closed) return;
    if (getSimulatedOffline()) {
      params.onStatusChange?.(false);
      retryTimer = window.setTimeout(connect, 1500);
      return;
    }
    const base = getServerBaseUrl();
    const wsUrl = resolveWebSocketUrl({
      baseUrl: base,
      protocol: window.location.protocol,
      host: window.location.host,
    });
    const qs = new URLSearchParams({
      role: params.role,
      client_version: params.clientVersion ?? APP_VERSION,
    });
    if (params.tokenOverride) {
      qs.set('token', params.tokenOverride);
    } else if (params.role === 'teacher' || params.role === 'admin') {
      const tok = getAuthToken(params.role);
      if (tok) qs.set('token', tok);
    } else if (params.role === 'showcase') {
      const tok = getAuthToken('teacher');
      if (tok) qs.set('token', tok);
    }
    if (params.sessionId) qs.set('session_id', params.sessionId);
    if (params.seatNo) qs.set('seat_no', String(params.seatNo));
    if (params.claimToken) qs.set('claim_token', params.claimToken);

    try {
      ws = new WebSocket(`${wsUrl}?${qs.toString()}`);
      ws.onopen = () => { if (!closed) params.onStatusChange?.(true); };
      ws.onmessage = (ev) => {
        if (closed) return;
        try {
          params.onMessage(JSON.parse(String(ev.data)) as Record<string, unknown>);
        } catch {
          // ignore
        }
      };
      ws.onclose = (ev) => {
        if (closed) return;
        params.onStatusChange?.(false);
        // Terminal auth/policy close code 1008 must not trigger an infinite reconnect storm
        if (ev.code !== 1008) retryTimer = window.setTimeout(connect, 1800);
      };
      ws.onerror = () => {
        ws?.close();
      };
    } catch {
      params.onStatusChange?.(false);
      retryTimer = window.setTimeout(connect, 2500);
    }
  };

  connect();

  return {
    send(data) {
      if (ws && ws.readyState === WebSocket.OPEN && !getSimulatedOffline()) {
        ws.send(JSON.stringify(data));
      }
    },
    close() {
      if (closed) return;
      closed = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      params.onStatusChange?.(false);
      ws?.close();
    },
  };
}
