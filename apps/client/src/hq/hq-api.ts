const TOKEN_KEY = 'yq_hq_admin_token';
const USER_KEY = 'yq_hq_admin_user';

export const HQ_API_BASE = '/hq-admin/api/v1';

export class HqApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getHqToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setHqSession(token: string | null, user?: { username: string; display_name: string }) {
  try {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
      if (user) sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(USER_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function getHqStoredUser(): { username: string; display_name: string } | null {
  try {
    const raw = sessionStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as { username: string; display_name: string }) : null;
  } catch {
    return null;
  }
}

export async function hqRequest<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const { method = 'GET', body, auth = true } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const token = getHqToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const resp = await fetch(`${HQ_API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { message: text || `HTTP ${resp.status}` };
  }
  if (!resp.ok || parsed.ok === false) {
    throw new HqApiError(
      String(parsed.message ?? `请求失败（HTTP ${resp.status}）`),
      resp.status,
      parsed.code ? String(parsed.code) : undefined,
    );
  }
  return parsed as T;
}

export function buildHqDownloadUrl(path: string): string {
  const token = getHqToken();
  const sep = path.includes('?') ? '&' : '?';
  return token ? `${HQ_API_BASE}${path}${sep}token=${encodeURIComponent(token)}` : `${HQ_API_BASE}${path}`;
}
