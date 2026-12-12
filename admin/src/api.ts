/** Tiny fetch wrapper. The admin token and the admin's name live in localStorage (demo-grade auth). */
const TOKEN_KEY = 'alcovia.adminToken';
const NAME_KEY = 'alcovia.adminName';

export const session = {
  token: () => localStorage.getItem(TOKEN_KEY) ?? '',
  name: () => localStorage.getItem(NAME_KEY) ?? '',
  save(token: string, name: string) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(NAME_KEY, name);
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
  },
};

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: any) {
    super(message);
  }
}

type Opts = { method?: string; body?: unknown; headers?: Record<string, string>; auth?: 'admin' | string | null };

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const auth = opts.auth === undefined ? 'admin' : opts.auth;
  if (auth === 'admin') {
    headers.authorization = `Bearer ${session.token()}`;
    if (session.name()) headers['x-admin-name'] = session.name();
  } else if (auth) {
    headers.authorization = `Bearer ${auth}`;
  }
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    if (res.status === 401 && auth === 'admin') {
      session.clear();
      window.location.assign('/login');
    }
    const msg = Array.isArray(data?.message) ? data.message.join(', ') : data?.message ?? res.statusText;
    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

/** One key per click-intent, so a double click or retried request can't do the action twice. */
export const newIdempotencyKey = () => `ui-${crypto.randomUUID()}`;
