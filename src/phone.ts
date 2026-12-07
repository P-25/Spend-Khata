// Keeps the Android SMS listener in step with the app: session, accounts, notification buttons.
import { signal } from '@preact/signals';
import { isPhone, native, type PhoneStatus } from './native';
import { API_KEY, REST_URL, token } from './session';
import { addDays, today } from './format';
import { accounts, categories, changed, sheet } from './store';

export const phoneStatus = signal<PhoneStatus | null>(null);

const BUTTONS_KEY = 'sk.buttons';
const DEFAULT_BUTTONS = ['Taxi', 'Office Expense'];

/** The two category buttons on the debit notification (Reject is always third). */
export function notificationButtons(): number[] {
  try {
    const saved = JSON.parse(localStorage.getItem(BUTTONS_KEY) ?? 'null');
    if (Array.isArray(saved) && saved.every((n) => typeof n === 'number')) return saved.slice(0, 2);
  } catch {}
  return DEFAULT_BUTTONS.map((n) => categories.value.find((c) => c.name === n)?.id).filter((n): n is number => !!n);
}

export function setNotificationButtons(ids: number[]) {
  localStorage.setItem(BUTTONS_KEY, JSON.stringify(ids.slice(0, 2)));
  return configurePhone();
}

/** Bank accounts the SMS listener can match (they need last digits). */
export const smsAccounts = () =>
  accounts.value.filter((a) => a.kind === 'bank' && !a.archived && a.last_digits).map((a) => ({ id: a.id, last: a.last_digits! }));

/** Called after every unlock and whenever accounts, categories or buttons change. */
export async function configurePhone() {
  if (!isPhone || !token.value) return;
  const cats: Record<string, string> = {};
  for (const c of categories.value) if (!c.archived) cats[c.id] = c.name;
  try {
    const before = phoneStatus.value?.pending ?? 0;
    phoneStatus.value = await native.configure({
      restUrl: new URL(REST_URL, location.href).href.replace(/\/$/, ''),
      apiKey: API_KEY,
      token: token.value,
      accounts: smsAccounts(),
      categories: cats,
      buttons: notificationButtons(),
    });
    if (before > phoneStatus.value.pending) refreshAll();
  } catch {}
}

export async function refreshPhoneStatus() {
  if (!isPhone) return;
  try {
    phoneStatus.value = await native.getStatus();
  } catch {}
}

/** New SMS transactions may have arrived while the app was in the background. */
function refreshAll() {
  const t = today();
  changed(t, addDays(t, -1), addDays(t, -2), addDays(t, -3));
}

/** Opens a screen from a notification. "#/day/<date>/add" (evening reminder) opens quick add on that day. */
export function go(route: string) {
  const add = /^#\/day\/(\d{4}-\d{2}-\d{2})\/add$/.exec(route);
  if (add) {
    location.hash = '#/day/' + add[1];
    sheet.value = { date: add[1] };
  } else {
    location.hash = route;
  }
}

let started = false;
/** One-time listeners: notification taps open the right screen; coming back refreshes. */
export function startPhone() {
  if (!isPhone || started) return;
  started = true;
  native.takeLaunchRoute().then(({ route }) => route && go(route)).catch(() => {});
  native.addListener('route', ({ route }) => go(route)).catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !token.value) return;
    refreshAll();
    native.flush().then((s) => (phoneStatus.value = s), () => {});
  });
}
