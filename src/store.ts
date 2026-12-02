import { computed, signal } from '@preact/signals';
import { api } from './api';
import { addDays, addMonths, isISODate, thisMonth, today } from './format';
import type { Account, Category, Txn } from './types';

// ───────── reference data (loaded once per unlock) ─────────

export const categories = signal<Category[]>([]);
export const accounts = signal<Account[]>([]);
export const catMap = computed(() => new Map(categories.value.map((c) => [c.id, c])));
export const accMap = computed(() => new Map(accounts.value.map((a) => [a.id, a])));
export const ready = signal(false);
export const reviewCount = signal(0);
/** Bumped after every change so open screens refetch what they show. */
export const version = signal(0);

export async function bootstrap() {
  const [c, a] = await Promise.all([
    // Chip order is fixed for the session (most used first) so buttons don't jump around.
    api.get<Category[]>('categories?select=*&order=uses.desc,sort.asc,id.asc'),
    api.get<Account[]>('accounts?select=*&order=sort.asc,id.asc'),
  ]);
  categories.value = c;
  accounts.value = a;
  ready.value = true;
  refreshReviewCount();
}

export async function reloadReference() {
  const [c, a] = await Promise.all([
    api.get<Category[]>('categories?select=*&order=uses.desc,sort.asc,id.asc'),
    api.get<Account[]>('accounts?select=*&order=sort.asc,id.asc'),
  ]);
  categories.value = c;
  accounts.value = a;
}

export function refreshReviewCount() {
  api
    .count('transactions?status=eq.review&direction=eq.debit&deleted_at=is.null')
    .then((n) => (reviewCount.value = n))
    .catch(() => {});
}

/** Categories that make sense for a debit (spending + transfers) or a credit (income + transfers). */
export function categoriesFor(direction: Txn['direction']) {
  const fits = categories.value.filter(
    (c) => !c.archived && (c.kind === 'transfer' || (c.kind === 'expense') === (direction === 'debit')),
  );
  // Everyday categories first (most used first); transfers like Got cash after them.
  return [...fits.filter((c) => c.kind !== 'transfer'), ...fits.filter((c) => c.kind === 'transfer')];
}

/** What a payment costs you: its amount minus anything paid back in the same month. */
export const net = (t: Txn) => Number(t.amount) - Number(t.got_back ?? 0);

/** Spending = debits that aren't transfers. Unreviewed debits count until you say otherwise. */
export function isSpend(t: Txn) {
  if (t.direction !== 'debit' || t.status === 'rejected') return false;
  const c = t.category_id ? catMap.value.get(t.category_id) : undefined;
  return !c || c.kind === 'expense';
}

// ───────── transactions ─────────

export const LIST_FIELDS =
  'id,account_id,direction,amount,occurred_on,occurred_at,payee,payee_key,description,category_id,suggested_category_id,status,one_off,note,source,got_back';

const dayCache = new Map<string, Txn[]>();
export const cachedDay = (d: string) => dayCache.get(d);

export async function loadDay(d: string) {
  const rows = await api.get<Txn[]>(
    `transactions?select=${LIST_FIELDS}&occurred_on=eq.${d}&direction=eq.debit&deleted_at=is.null&status=neq.rejected&order=occurred_at.desc`,
  );
  dayCache.set(d, rows);
  return rows;
}

export function prefetchDay(d: string) {
  if (!dayCache.has(d)) loadDay(d).catch(() => {});
}

export function changed(...days: (string | undefined)[]) {
  for (const d of days) if (d) dayCache.delete(d);
  version.value++;
  refreshReviewCount();
}

export async function saveTxn(data: Partial<Txn>, existing?: Txn) {
  if (existing) {
    const [row] = await api.patch<Txn[]>(`transactions?id=eq.${existing.id}`, data);
    changed(existing.occurred_on, row.occurred_on);
    return row;
  }
  const [row] = await api.post<Txn[]>('transactions', data);
  changed(row.occurred_on);
  return row;
}

const idList = (rows: Txn[]) => `(${rows.map((r) => r.id).join(',')})`;

export async function categorize(rows: Txn[], categoryId: number) {
  await api.patch(`transactions?id=in.${idList(rows)}`, { category_id: categoryId, status: 'confirmed' });
  changed(...rows.map((r) => r.occurred_on));
}

export async function reject(rows: Txn[]) {
  await api.patch(`transactions?id=in.${idList(rows)}`, { status: 'rejected' });
  changed(...rows.map((r) => r.occurred_on));
}

export async function softDelete(t: Txn) {
  await api.patch(`transactions?id=eq.${t.id}`, { deleted_at: new Date().toISOString() });
  changed(t.occurred_on);
}

export async function restore(t: Txn) {
  await api.patch(`transactions?id=eq.${t.id}`, { deleted_at: null });
  changed(t.occurred_on);
}

/** "Always use this category for this payee": future payments skip Review. */
export async function setAlways(t: Txn, categoryId: number) {
  if (!t.payee_key) return;
  await api.patch(
    `payee_rules?payee_key=eq.${encodeURIComponent(t.payee_key)}&direction=eq.${t.direction}`,
    { always: true, category_id: categoryId },
  );
}

// ───────── toast + edit sheet ─────────

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}
export const toast = signal<Toast | null>(null);

export function showToast(text: string, action?: Toast['action']) {
  const id = Date.now();
  toast.value = { id, text, action };
  setTimeout(() => {
    if (toast.value?.id === id) toast.value = null;
  }, action ? 8000 : 3500);
}

/** The add/edit sheet: open with a transaction to edit, or a date to add on. */
export const sheet = signal<{ txn?: Txn; date?: string } | null>(null);

// ───────── routing (#/day/2026-12-02 · #/review · #/month/2026-11 · #/more) ─────────

export type Route =
  | { name: 'day'; date: string }
  | { name: 'review' }
  | { name: 'month'; month: string }
  | { name: 'more' };

function parseRoute(): Route {
  const [page, arg] = location.hash.replace(/^#\/?/, '').split('/');
  if (page === 'review') return { name: 'review' };
  if (page === 'more') return { name: 'more' };
  if (page === 'month') return { name: 'month', month: /^\d{4}-\d{2}$/.test(arg ?? '') ? arg : thisMonth() };
  return { name: 'day', date: isISODate(arg) ? arg : today() };
}

export const route = signal<Route>(parseRoute());
addEventListener('hashchange', () => (route.value = parseRoute()));

export const go = (hash: string) => (location.hash = hash);
/** Moving between days/months replaces history so Back leaves the screen, not the last 20 dates. */
export const swap = (hash: string) => location.replace(hash);

export const goDay = (d: string) => swap(`#/day/${d}`);
export const goMonth = (m: string) => swap(`#/month/${m}`);
export { addDays, addMonths };
