import { signal } from '@preact/signals';
import { clearCache } from './cache';
import { isPhone, native } from './native';

export const REST_URL = import.meta.env.VITE_REST_URL as string;
export const API_KEY = import.meta.env.VITE_API_KEY as string;

// Web: the session lives in sessionStorage: it survives a refresh, but closing the tab
// means the PIN is asked again, and after 30 minutes without use the app locks itself.
// Phone app: the session is kept (a year, set by the server) so SMS capture keeps working;
// "Lock now" in More ends it.
const TOKEN_KEY = 'sk.session';
const ACTIVE_KEY = 'sk.active';
const IDLE_MS = 30 * 60 * 1000;

const store = isPhone ? localStorage : sessionStorage;
export const token = signal<string | null>(store.getItem(TOKEN_KEY));

let lastActive = Number(store.getItem(ACTIVE_KEY)) || Date.now();
let lastSaved = 0;

export function setToken(t: string | null) {
  token.value = t;
  if (t) store.setItem(TOKEN_KEY, t);
  else {
    store.removeItem(TOKEN_KEY);
    clearCache(); // locked: no saved spending data left on the device
    if (isPhone) native.clearSession().catch(() => {});
  }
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
      body: JSON.stringify({ p_pin: pin, p_device: isPhone ? 'phone' : 'web' }),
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
    store.setItem(ACTIVE_KEY, String(lastActive));
  }
}

function idleCheck() {
  if (!isPhone && token.value && Date.now() - lastActive > IDLE_MS) lockNow();
}

idleCheck();
for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
  addEventListener(e, () => markActive(), { passive: true, capture: true });
}
setInterval(idleCheck, 30_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') idleCheck();
});
