const TOKEN_KEY = 'yq_hq_admin_token';
const REFRESH_KEY = 'yq_hq_admin_refresh_token';
const USER_KEY = 'yq_hq_admin_user';
const ACTIVE_TENANT_KEY = 'yq_hq_active_tenant_id';

export const HQ_API_BASE = '/master/api/v1';

export interface HqStoredTenantBrief {
  tenant_id: string;
  tenant_code: string;
  tenant_name: string;
  tenant_type: 'platform' | 'city_agent' | 'edu_bureau' | 'oem_brand';
  status?: string;
  brand_name: string;
  brand_subtitle?: string | null;
  brand_primary_color?: string;
}

export interface HqStoredUser {
  uid?: string;
  username: string;
  display_name: string;
  role?: string;
  role_label?: string;
  tenant_id?: string;
  platform_scope?: boolean;
  tenant?: HqStoredTenantBrief;
  mfa_enabled?: boolean;
  must_change_password?: boolean;
}

export function getActiveTenantId(): string | null {
  try {
    return sessionStorage.getItem(ACTIVE_TENANT_KEY);
  } catch {
    return null;
  }
}

export function setActiveTenantId(tenantId: string | null) {
  try {
    if (tenantId && tenantId.trim()) {
      sessionStorage.setItem(ACTIVE_TENANT_KEY, tenantId.trim());
    } else {
      sessionStorage.removeItem(ACTIVE_TENANT_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export class HqApiError extends Error {
  status: number;
  code?: string;
  traceId?: string;
  readonly staleEpoch?: boolean;
  constructor(
    message: string,
    status: number,
    code?: string,
    traceId?: string,
    staleEpoch?: boolean,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.traceId = traceId;
    this.staleEpoch = staleEpoch;
  }
}

export function getHqToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getHqRefreshToken(): string | null {
  try {
    return sessionStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
}

let sessionEpoch = 0;

const NO_REFRESH_PATHS = new Set(['/auth/login', '/auth/refresh', '/auth/logout', '/auth/logout-all']);

export function setHqSession(
  token: string | null,
  user?: HqStoredUser,
  refreshToken?: string | null,
  options?: { fromRefresh?: boolean },
) {
  if (!options?.fromRefresh) {
    sessionEpoch += 1;
    inflightRefresh = null;
  }
  try {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
      if (refreshToken === null) {
        sessionStorage.removeItem(REFRESH_KEY);
      } else if (refreshToken !== undefined) {
        sessionStorage.setItem(REFRESH_KEY, refreshToken);
      }
      if (user) sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(REFRESH_KEY);
      sessionStorage.removeItem(USER_KEY);
      sessionStorage.removeItem(ACTIVE_TENANT_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

/** Update stored HQ user metadata in-place without rotating tokens or bumping sessionEpoch. */
export function updateHqStoredUser(user: HqStoredUser) {
  try {
    if (getHqToken()) {
      sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function getHqStoredUser(): HqStoredUser | null {
  try {
    const raw = sessionStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as HqStoredUser) : null;
  } catch {
    return null;
  }
}

let inflightRefresh: Promise<boolean> | null = null;

async function tryRotateRefreshToken(): Promise<boolean> {
  const rt = getHqRefreshToken();
  if (!rt) return false;
  if (!inflightRefresh) {
    const epoch = sessionEpoch;
    let promise: Promise<boolean> | null = null;
    promise = (async () => {
      try {
        const resp = await fetch(`${HQ_API_BASE}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: rt }),
        });
        if (!resp.ok || epoch !== sessionEpoch) return false;
        const data = (await resp.json()) as {
          ok?: boolean;
          token?: string;
          refresh_token?: string;
          user?: HqStoredUser;
        };
        if (epoch !== sessionEpoch) return false;
        if (data.ok && data.token) {
          setHqSession(data.token, data.user ?? getHqStoredUser() ?? undefined, data.refresh_token ?? null, {
            fromRefresh: true,
          });
          return true;
        }
        return false;
      } catch {
        return false;
      } finally {
        if (inflightRefresh === promise) {
          inflightRefresh = null;
        }
      }
    })();
    inflightRefresh = promise;
  }
  return inflightRefresh;
}

export async function hqRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    auth?: boolean;
    tokenOverride?: string | null;
    _retried?: boolean;
    priority?: 'high' | 'low' | 'auto';
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const { method = 'GET', body, auth = true, tokenOverride, _retried = false, priority, timeoutMs } = options;
  const requestEpoch = sessionEpoch;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const sentToken = tokenOverride !== undefined ? tokenOverride : auth ? getHqToken() : null;
  if (sentToken) {
    headers.Authorization = `Bearer ${sentToken}`;
    const storedUser = getHqStoredUser();
    const activeTenant = getActiveTenantId();
    if (storedUser?.platform_scope && activeTenant) {
      headers['X-Tenant-Id'] = activeTenant;
    }
  }
  const init: RequestInit & { priority?: 'high' | 'low' | 'auto' } = {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };
  if (priority) init.priority = priority;
  if (timeoutMs && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(timeoutMs);
  }
  const resp = await fetch(`${HQ_API_BASE}${path}`, init);

  // Seamless single-use Refresh Token rotation on 401 (never on auth endpoints; never replay across session changes)
  const basePath = path.split('?')[0];
  if (
    resp.status === 401 &&
    auth &&
    !_retried &&
    !NO_REFRESH_PATHS.has(basePath) &&
    requestEpoch === sessionEpoch
  ) {
    const latestToken = getHqToken();
    if (latestToken && latestToken !== sentToken) {
      return hqRequest<T>(path, { ...options, _retried: true });
    }
    const refreshed = await tryRotateRefreshToken();
    if (refreshed && requestEpoch === sessionEpoch) {
      return hqRequest<T>(path, { ...options, _retried: true });
    }
  }

  const text = await resp.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { message: text || `HTTP ${resp.status}` };
  }
  if (!resp.ok || parsed.ok === false) {
    const staleEpoch = resp.status === 401 && auth && requestEpoch !== sessionEpoch;
    throw new HqApiError(
      String(parsed.message ?? `请求失败（HTTP ${resp.status}）`),
      resp.status,
      parsed.code ? String(parsed.code) : undefined,
      parsed.trace_id ? String(parsed.trace_id) : undefined,
      staleEpoch,
    );
  }
  return parsed as T;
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
 * Authenticated file download using Authorization: Bearer header (never leaks tokens in URL query strings).
 * Supports transparent single-use Refresh Token rotation on 401.
 */
export async function downloadHqFile(
  path: string,
  fallbackFilename = 'download.bin',
  _retried = false,
): Promise<void> {
  const requestEpoch = sessionEpoch;
  const headers: Record<string, string> = {};
  const sentToken = getHqToken();
  if (sentToken) {
    headers.Authorization = `Bearer ${sentToken}`;
    const storedUser = getHqStoredUser();
    const activeTenant = getActiveTenantId();
    if (storedUser?.platform_scope && activeTenant) {
      headers['X-Tenant-Id'] = activeTenant;
    }
  }

  const resp = await fetch(`${HQ_API_BASE}${path}`, { method: 'GET', headers });
  if (resp.status === 401 && !_retried && requestEpoch === sessionEpoch) {
    const latestToken = getHqToken();
    if (latestToken && latestToken !== sentToken) {
      return downloadHqFile(path, fallbackFilename, true);
    }
    const refreshed = await tryRotateRefreshToken();
    if (refreshed && requestEpoch === sessionEpoch) {
      return downloadHqFile(path, fallbackFilename, true);
    }
  }
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    let msg = `下载失败（HTTP ${resp.status}）`;
    let code: string | undefined;
    let traceId: string | undefined;
    try {
      const parsed = text
        ? (JSON.parse(text) as { message?: string; code?: string; trace_id?: string })
        : {};
      if (parsed.message) msg = parsed.message;
      if (parsed.code) code = String(parsed.code);
      if (parsed.trace_id) traceId = String(parsed.trace_id);
    } catch {
      // ignore non-JSON error body
    }
    const staleEpoch = resp.status === 401 && requestEpoch !== sessionEpoch;
    throw new HqApiError(msg, resp.status, code, traceId, staleEpoch);
  }

  const blob = await resp.blob();
  const filename = extractDownloadFilename(resp.headers.get('Content-Disposition'), fallbackFilename);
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
