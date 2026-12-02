import { API_KEY, REST_URL, setToken, token } from './session';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

async function call(method: string, path: string, body?: unknown, prefer?: string): Promise<Response> {
  const headers: Record<string, string> = { apikey: API_KEY };
  if (token.value) headers['x-khata-session'] = token.value;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (prefer) headers['Prefer'] = prefer;

  let r: Response;
  try {
    r = await fetch(`${REST_URL}/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'No internet connection');
  }

  if (!r.ok) {
    let message = r.statusText || `Error ${r.status}`;
    let code: string | undefined;
    try {
      const j = await r.json();
      message = j.message || message;
      code = j.code;
    } catch {
      /* empty body (HEAD) */
    }
    // Expired or missing session → back to the PIN screen.
    if (r.status === 401 || code === '42501') setToken(null);
    if (/got_back/.test(message)) message = 'The database needs an update: run supabase/03-got-back.sql in the Supabase SQL Editor.';
    if (code === '23505') message = 'This transaction already exists (same UPI ref).';
    throw new ApiError(r.status, message, code);
  }
  return r;
}

async function json<T>(r: Response): Promise<T> {
  const text = await r.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  get: <T>(path: string) => call('GET', path).then((r) => json<T>(r)),
  post: <T>(path: string, body: unknown) => call('POST', path, body, 'return=representation').then((r) => json<T>(r)),
  patch: <T>(path: string, body: unknown) => call('PATCH', path, body, 'return=representation').then((r) => json<T>(r)),
  rpc: <T>(fn: string, args: object = {}) => call('POST', `rpc/${fn}`, args).then((r) => json<T>(r)),
  async count(path: string): Promise<number> {
    const r = await call('HEAD', path, undefined, 'count=exact');
    return Number((r.headers.get('content-range') || '').split('/')[1]) || 0;
  },
};

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
