import { APP_VERSION } from '@yq-edu/shared';

const SERVER_URL_KEY = 'yq_server_base_url';
const TOKEN_KEY_PREFIX = 'yq_auth_token_';

export function getServerBaseUrl(): string {
  return localStorage.getItem(SERVER_URL_KEY) || '';
}

export function setServerBaseUrl(url: string): void {
  let clean = url.trim().replace(/\/+$/, '');
  if (!clean) {
    localStorage.removeItem(SERVER_URL_KEY);
    return;
  }
  if (!/^https?:\/\//i.test(clean)) {
    clean = `http://${clean}`;
  }
  localStorage.setItem(SERVER_URL_KEY, clean);
}

export function getAuthToken(role: 'teacher' | 'admin'): string | null {
  return sessionStorage.getItem(`${TOKEN_KEY_PREFIX}${role}`);
}

export function setAuthToken(role: 'teacher' | 'admin', token: string | null): void {
  if (!token) sessionStorage.removeItem(`${TOKEN_KEY_PREFIX}${role}`);
  else sessionStorage.setItem(`${TOKEN_KEY_PREFIX}${role}`, token);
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
    isFormData?: boolean;
    allowWhenSimOffline?: boolean;
  },
): Promise<T> {
  if (getSimulatedOffline() && !options?.allowWhenSimOffline) {
    throw new ApiError('当前处于模拟断网状态', 0, 'E301');
  }
  const base = getServerBaseUrl();
  const headers: Record<string, string> = {};
  if (options?.role) {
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

  const res = await fetch(`${base}${path}`, {
    method: options?.method ?? 'GET',
    headers,
    body,
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { message: text };
  }

  if (!res.ok) {
    throw new ApiError(
      String(json.message ?? `请求失败 (${res.status})`),
      res.status,
      json.code ? String(json.code) : undefined,
      json,
    );
  }
  return json as T;
}

export function buildDownloadUrl(path: string, role: 'teacher' | 'admin'): string {
  const base = getServerBaseUrl();
  const token = getAuthToken(role) ?? '';
  const sep = path.includes('?') ? '&' : '?';
  return `${base}${path}${sep}token=${encodeURIComponent(token)}`;
}

export function openClassroomWebSocket(params: {
  role: 'student' | 'teacher' | 'admin';
  sessionId?: string;
  seatNo?: number;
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
    let wsUrl: string;
    if (base) {
      wsUrl = base.replace(/^http/i, 'ws') + '/ws';
    } else {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      wsUrl = `${proto}//${window.location.host}/ws`;
    }
    const qs = new URLSearchParams({
      role: params.role,
      client_version: params.clientVersion ?? APP_VERSION,
    });
    if (params.role === 'teacher' || params.role === 'admin') {
      const tok = getAuthToken(params.role);
      if (tok) qs.set('token', tok);
    }
    if (params.sessionId) qs.set('session_id', params.sessionId);
    if (params.seatNo) qs.set('seat_no', String(params.seatNo));

    try {
      ws = new WebSocket(`${wsUrl}?${qs.toString()}`);
      ws.onopen = () => params.onStatusChange?.(true);
      ws.onmessage = (ev) => {
        try {
          params.onMessage(JSON.parse(String(ev.data)) as Record<string, unknown>);
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        params.onStatusChange?.(false);
        if (!closed) retryTimer = window.setTimeout(connect, 1800);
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
      closed = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      ws?.close();
    },
  };
}
