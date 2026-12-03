// Last-seen data, so screens show instantly and refresh in the background.
// Phone app: kept between opens (only you open the app; "Lock now" wipes it).
// Website: kept only for this tab, like the PIN session, and wiped on lock.
import { isPhone } from './native';

const store: Storage = isPhone ? localStorage : sessionStorage;
const PREFIX = 'sk.c.';
const MAX_DAYS = 45;

export function readCache<T>(key: string): T | undefined {
  try {
    const s = store.getItem(PREFIX + key);
    return s ? (JSON.parse(s) as T) : undefined;
  } catch {
    return undefined;
  }
}

export function writeCache(key: string, value: unknown) {
  try {
    store.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // storage full: drop old days and carry on without caching this one
    trimDays(10);
  }
  if (key.startsWith('day.')) trimDays(MAX_DAYS);
}

export function dropCache(key: string) {
  store.removeItem(PREFIX + key);
}

export function clearCache() {
  for (const k of keys()) store.removeItem(k);
}

function keys() {
  const out: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.startsWith(PREFIX)) out.push(k);
  }
  return out;
}

/** Keep only the newest `max` cached days. */
function trimDays(max: number) {
  const days = keys()
    .filter((k) => k.startsWith(PREFIX + 'day.'))
    .sort()
    .reverse();
  for (const k of days.slice(max)) store.removeItem(k);
}
