import { computed, signal } from '@preact/signals';
import { api } from './api';
import { readCache, writeCache } from './cache';
import { addDays, addMonths, isISODate, thisMonth, today } from './format';
import type { Account, Category, MonthSummary, Txn } from './types';

// ───────── reference data ─────────
// Shown straight from the last visit (cache.ts), then refreshed in the background.

type Ref = { categories: Category[]; accounts: Account[] };
const cachedRef = readCache<Ref>('ref');

export const categories = signal<Category[]>(cachedRef?.categories ?? []);
export const accounts = signal<Account[]>(cachedRef?.accounts ?? []);
export const catMap = computed(() => new Map(categories.value.map((c) => [c.id, c])));
export const accMap = computed(() => new Map(accounts.value.map((a) => [a.id, a])));
export const ready = signal(!!cachedRef);
export const reviewCount = signal(readCache<number>('reviewCount') ?? 0);
/** Bumped after every change so open screens refetch what they show. */
export const version = signal(0);

async function fetchRef(keepOrder: boolean) {
  const [c, a] = await Promise.all([
    api.get<Category[]>('categories?select=*&order=uses.desc,sort.asc,id.asc'),
    api.get<Account[]>('accounts?select=*&order=sort.asc,id.asc'),
  ]);
  writeCache('ref', { categories: c, accounts: a }); // next open gets the fresh "most used first" order
  // Within a session the chip order stays put, so buttons never jump under your finger.
  if (keepOrder) {
    const pos = new Map(categories.value.map((x, i) => [x.id, i]));
    c.sort((x, y) => (pos.get(x.id) ?? 1e9) - (pos.get(y.id) ?? 1e9));
  }
  categories.value = c;
  accounts.value = a;
}

export async function bootstrap() {
  // Start the day list and the review count at the same time as categories, not after.
  prefetchDay(today());
  refreshReviewCount();
  await fetchRef(categories.value.length > 0);
  ready.value = true;
  // Warm the Month tab in the background so it opens with numbers already there.
  setTimeout(() => loadMonth(thisMonth()).catch(() => {}), 1000);
}

export const reloadReference = () => fetchRef(true);

export function refreshReviewCount() {
  api
    .count('transactions?status=eq.review&direction=eq.debit&deleted_at=is.null')
    .then((n) => {
      reviewCount.value = n;
      writeCache('reviewCount', n);
    })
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

export function cachedDay(d: string) {
  let rows = dayCache.get(d);
  if (!rows) {
    rows = readCache<Txn[]>(`day.${d}`);
    if (rows) dayCache.set(d, rows);
  }
  return rows;
}

function putDay(d: string, rows: Txn[]) {
  dayCache.set(d, rows);
  writeCache(`day.${d}`, rows);
}

// One request per day at a time (the startup prefetch and the Day screen share it).
const inflight = new Map<string, { v: number; p: Promise<Txn[]> }>();

export function loadDay(d: string) {
  const running = inflight.get(d);
  if (running && running.v === version.peek()) return running.p;
  const p: Promise<Txn[]> = api
    .get<Txn[]>(
      `transactions?select=${LIST_FIELDS}&occurred_on=eq.${d}&direction=eq.debit&deleted_at=is.null&status=neq.rejected&order=occurred_at.desc`,
    )
    .then((rows) => {
      putDay(d, rows);
      return rows;
    })
    .finally(() => {
      if (inflight.get(d)?.p === p) inflight.delete(d);
    });
  inflight.set(d, { v: version.peek(), p });
  return p;
}

export function prefetchDay(d: string) {
  if (!cachedDay(d)) loadDay(d).catch(() => {});
}

/** Put a changed row into the cached day lists right away, so screens update without waiting. */
function placeRow(row: Txn, oldDay?: string) {
  for (const d of new Set([oldDay, row.occurred_on])) {
    if (!d) continue;
    const list = cachedDay(d);
    if (!list) continue;
    let next = list.filter((t) => t.id !== row.id);
    if (d === row.occurred_on && row.direction === 'debit' && !row.deleted_at && row.status !== 'rejected') {
      next = [row, ...next].sort((x, y) => Date.parse(y.occurred_at) - Date.parse(x.occurred_at));
    }
    putDay(d, next);
  }
}

/** Something changed: open screens show what they have and refetch in the background. */
export function changed(..._days: (string | undefined)[]) {
  version.value++;
  refreshReviewCount();
}

// ───────── month report ─────────

export const cachedMonth = (m: string) => readCache<MonthSummary>(`month.${m}`);

export async function loadMonth(m: string) {
  const d = await api.rpc<MonthSummary>('month_summary', { p_month: `${m}-01` });
  writeCache(`month.${m}`, d);
  return d;
}

export async function saveTxn(data: Partial<Txn>, existing?: Txn) {
  if (existing) {
    const [row] = await api.patch<Txn[]>(`transactions?id=eq.${existing.id}`, data);
    placeRow(row, existing.occurred_on);
    changed(existing.occurred_on, row.occurred_on);
    return row;
  }
  const [row] = await api.post<Txn[]>('transactions', data);
  placeRow(row);
  changed(row.occurred_on);
  return row;
}

const idList = (rows: Txn[]) => `(${rows.map((r) => r.id).join(',')})`;

export async function categorize(rows: Txn[], categoryId: number) {
  await api.patch(`transactions?id=in.${idList(rows)}`, { category_id: categoryId, status: 'confirmed' });
  for (const r of rows) placeRow({ ...r, category_id: categoryId, status: 'confirmed' });
  changed(...rows.map((r) => r.occurred_on));
}

export async function reject(rows: Txn[]) {
  await api.patch(`transactions?id=in.${idList(rows)}`, { status: 'rejected' });
  for (const r of rows) placeRow({ ...r, status: 'rejected' });
  changed(...rows.map((r) => r.occurred_on));
}

export async function softDelete(t: Txn) {
  await api.patch(`transactions?id=eq.${t.id}`, { deleted_at: new Date().toISOString() });
  placeRow({ ...t, deleted_at: new Date().toISOString() });
  changed(t.occurred_on);
}

export async function restore(t: Txn) {
  await api.patch(`transactions?id=eq.${t.id}`, { deleted_at: null });
  placeRow({ ...t, deleted_at: null });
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
