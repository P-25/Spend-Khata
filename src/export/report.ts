// Everything an export needs for one month, built from the month's payments (1st to last day).
import { api } from '../api';
import { addMonths, fmtMonth } from '../format';
import { accMap, catMap, LIST_FIELDS, net } from '../store';
import type { Txn } from '../types';

export interface Line {
  date: string; // YYYY-MM-DD
  payee: string;
  category: string;
  account: string;
  amount: number; // what the bank / wallet paid
  gotBack: number; // paid back in the same month
  counts: number; // what the month counts (0 for transfers like ATM or savings)
  spending: boolean; // false = moved your own money (ATM, savings, self transfer), not counted
  reviewed: boolean;
  oneOff: boolean;
  note: string;
  source: string;
  upiRef: string;
}

export interface Group {
  name: string;
  payments: number;
  total: number;
  share: number; // 0..1 of the month's spending
  biggest: number;
}

export interface MonthReport {
  month: string; // YYYY-MM
  title: string; // December 2026
  days: number; // days in the month
  generated: Date;
  lines: Line[]; // date order, like a bank statement
  spend: Line[]; // only what counts
  total: number;
  oneOff: number;
  payments: number;
  notReviewed: number;
  gotBack: number;
  dailyAverage: number;
  daysWithSpending: number;
  biggestPayment?: Line;
  biggestDay?: { date: string; total: number };
  byCategory: Group[];
  byPayee: Group[];
  byDay: { date: string; payments: number; total: number }[];
}

const SOURCE: Record<string, string> = { sms: 'Bank SMS', manual: 'Added by hand', statement: 'Bank statement' };

export async function buildReport(month: string): Promise<MonthReport> {
  const end = `${addMonths(month, 1)}-01`;
  const rows = await api.get<Txn[]>(
    `transactions?select=${LIST_FIELDS},upi_ref&occurred_on=gte.${month}-01&occurred_on=lt.${end}` +
      `&direction=eq.debit&deleted_at=is.null&status=neq.rejected&order=occurred_on.asc,occurred_at.asc&limit=5000`,
  );

  const lines: Line[] = rows.map((t) => {
    const c = t.category_id ? catMap.value.get(t.category_id) : undefined;
    const spending = !c || c.kind === 'expense';
    return {
      date: t.occurred_on,
      payee: t.payee || t.description || c?.name || '',
      category: c ? c.name : 'Not reviewed yet',
      account: accMap.value.get(t.account_id)?.name ?? '',
      amount: Number(t.amount),
      gotBack: Number(t.got_back ?? 0),
      counts: spending ? net(t) : 0,
      spending,
      reviewed: t.status === 'confirmed',
      oneOff: t.one_off,
      note: t.note ?? '',
      source: SOURCE[t.source] ?? t.source,
      upiRef: t.upi_ref ?? '',
    };
  });

  const spend = lines.filter((l) => l.spending);
  const total = round(sum(spend.map((l) => l.counts)));
  const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const byDay = groupBy(spend, (l) => l.date).map(([date, ls]) => ({ date, payments: ls.length, total: round(sum(ls.map((l) => l.counts))) }));
  byDay.sort((a, b) => a.date.localeCompare(b.date));

  const group = (key: (l: Line) => string): Group[] =>
    groupBy(spend, key)
      .map(([name, ls]) => {
        const t = round(sum(ls.map((l) => l.counts)));
        return { name, payments: ls.length, total: t, share: total > 0 ? t / total : 0, biggest: Math.max(...ls.map((l) => l.counts)) };
      })
      .filter((g) => g.total > 0)
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const biggestPayment = [...spend].sort((a, b) => b.counts - a.counts)[0];
  const biggestDay = [...byDay].sort((a, b) => b.total - a.total)[0];

  return {
    month,
    title: fmtMonth(month),
    days,
    generated: new Date(),
    lines,
    spend,
    total,
    oneOff: round(sum(spend.filter((l) => l.oneOff).map((l) => l.counts))),
    payments: spend.length,
    notReviewed: spend.filter((l) => !l.reviewed).length,
    gotBack: round(sum(spend.map((l) => l.gotBack))),
    dailyAverage: round(total / days),
    daysWithSpending: byDay.filter((d) => d.total > 0).length,
    biggestPayment: biggestPayment && biggestPayment.counts > 0 ? biggestPayment : undefined,
    biggestDay: biggestDay && biggestDay.total > 0 ? biggestDay : undefined,
    byCategory: group((l) => l.category),
    byPayee: group((l) => l.payee || '(no name)'),
    byDay,
  };
}

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const round = (n: number) => Math.round(n * 100) / 100;

function groupBy<T>(xs: T[], key: (x: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const list = m.get(k);
    if (list) list.push(x);
    else m.set(k, [x]);
  }
  return [...m.entries()];
}
