import { signal } from '@preact/signals';

export const REST_URL = import.meta.env.VITE_REST_URL as string;
export const API_KEY = import.meta.env.VITE_API_KEY as string;

// The session lives in sessionStorage: it survives a refresh, but closing the tab
// means the PIN is asked again. After 30 minutes without use the app locks itself.
const TOKEN_KEY = 'sk.session';
const ACTIVE_KEY = 'sk.active';
const IDLE_MS = 30 * 60 * 1000;

export const token = signal<string | null>(sessionStorage.getItem(TOKEN_KEY));

let lastActive = Number(sessionStorage.getItem(ACTIVE_KEY)) || Date.now();
let lastSaved = 0;

export function setToken(t: string | null) {
  token.value = t;
  if (t) sessionStorage.setItem(TOKEN_KEY, t);
  else sessionStorage.removeItem(TOKEN_KEY);
}

export type UnlockResult =
  | { ok: true; token: string }
  | { ok: false; error: 'wrong_pin' | 'locked' | 'no_pin'; left?: number; until?: string };

export async function unlock(pin: string): Promise<UnlockResult> {
  let r: Response;
  try {
    r = await fetch(`${REST_URL}/rpc/unlock`, {
      method: 'POST',
      headers: { apikey: API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ p_pin: pin, p_device: 'web' }),
    });
  } catch {
    throw new Error('No internet connection');
  }
  if (!r.ok) throw new Error(`Could not unlock (error ${r.status})`);
  const res = (await r.json()) as UnlockResult;
  if (res.ok) {
    markActive(true);
    setToken(res.token);
  }
  return res;
}

export function lockNow() {
  const t = token.value;
  setToken(null);
  if (t) {
    fetch(`${REST_URL}/rpc/lock`, { method: 'POST', headers: { apikey: API_KEY, 'x-khata-session': t } }).catch(() => {});
  }
}

function markActive(force = false) {
  lastActive = Date.now();
  if (force || lastActive - lastSaved > 10_000) {
    lastSaved = lastActive;
    sessionStorage.setItem(ACTIVE_KEY, String(lastActive));
  }
}

function idleCheck() {
  if (token.value && Date.now() - lastActive > IDLE_MS) lockNow();
}

idleCheck();
for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
  addEventListener(e, () => markActive(), { passive: true, capture: true });
}
setInterval(idleCheck, 30_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') idleCheck();
});
