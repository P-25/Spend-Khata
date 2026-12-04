// CSV and Markdown versions of the month exports. PDF is in pdf.ts.
import type { Group, Line, MonthReport } from './report';

export type Kind = 'full' | 'statement' | 'category' | 'payee';

export const KIND_LABEL: Record<Kind, string> = {
  full: 'Full month report',
  statement: 'All payments (statement)',
  category: 'Category-wise',
  payee: 'Paid-to-wise',
};

export const fileName = (r: MonthReport, kind: Kind, ext: string) =>
  `Spend-Khata_${r.month}_${{ full: 'report', statement: 'payments', category: 'by-category', payee: 'by-paid-to' }[kind]}.${ext}`;

// ───────── shared bits ─────────

const in2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const in0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
/** 1,02,226.99 · 156 (Indian grouping, no symbol) */
export const amt = (n: number) => (Number.isInteger(n) ? in0 : in2).format(n);
export const rs = (n: number) => `₹${amt(n)}`;
export const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
export const dateLabel = (iso: string) =>
  new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
export const generatedLabel = (d: Date) =>
  d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Headline numbers, as label/value pairs, used by every format. */
export function summaryPairs(r: MonthReport): [string, string][] {
  const out: [string, string][] = [
    ['Total spent', rs(r.total)],
    ['Payments', String(r.payments)],
    ['Average per day', `${rs(r.dailyAverage)} (over ${r.days} days)`],
    ['Days with spending', `${r.daysWithSpending} of ${r.days}`],
  ];
  if (r.biggestDay) out.push(['Biggest day', `${dateLabel(r.biggestDay.date)} · ${rs(r.biggestDay.total)}`]);
  if (r.biggestPayment) out.push(['Biggest payment', `${r.biggestPayment.payee} · ${rs(r.biggestPayment.counts)} (${dateLabel(r.biggestPayment.date)})`]);
  if (r.byCategory[0]) out.push(['Top category', `${r.byCategory[0].name} · ${rs(r.byCategory[0].total)} (${pct(r.byCategory[0].share)})`]);
  if (r.oneOff > 0) out.push(['One-off payments', `${rs(r.oneOff)} · without them ${rs(r.total - r.oneOff)}`]);
  if (r.gotBack > 0) out.push(['Got back (same month)', `${rs(r.gotBack)}, already taken off`]);
  if (r.notReviewed > 0) out.push(['Not reviewed yet', `${r.notReviewed} payments (counted as spending)`]);
  return out;
}

/** Payments grouped under each category (or payee), biggest group first. */
export function grouped(r: MonthReport, kind: 'category' | 'payee'): { group: Group; lines: Line[] }[] {
  const groups = kind === 'category' ? r.byCategory : r.byPayee;
  const key = (l: Line) => (kind === 'category' ? l.category : l.payee || '(no name)');
  return groups.map((g) => ({ group: g, lines: r.spend.filter((l) => key(l) === g.name && l.counts > 0) }));
}

// ───────── CSV (opens in Excel / Google Sheets; plain numbers so sums work) ─────────

const cell = (v: string | number) => {
  const s = typeof v === 'number' ? String(v) : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const row = (xs: (string | number)[]) => xs.map(cell).join(',');

const STATEMENT_HEAD = ['Date', 'Paid to', 'Category', 'Account', 'Amount', 'Got back', 'Counted as spending', 'Type', 'Reviewed', 'One-off', 'Note', 'Source', 'UPI ref'];
const statementRow = (l: Line) =>
  row([l.date, l.payee, l.category, l.account, l.amount, l.gotBack, l.counts, l.spending ? 'Spending' : 'Not spending (own money moved)', l.reviewed ? 'Yes' : 'No', l.oneOff ? 'Yes' : '', l.note, l.source, l.upiRef]);
const groupHead = (what: string) => row([what, 'Payments', 'Amount', 'Share of month', 'Biggest payment']);
const groupRow = (g: Group) => row([g.name, g.payments, g.total, `${(g.share * 100).toFixed(1)}%`, g.biggest]);

export function toCsv(r: MonthReport, kind: Kind): string {
  const out: string[] = [];
  const title = (t: string) => out.push(row([t]));
  const blank = () => out.push('');

  if (kind === 'statement') {
    out.push(row(STATEMENT_HEAD));
    r.lines.forEach((l) => out.push(statementRow(l)));
    out.push(row(['', 'TOTAL SPENT', '', '', '', '', r.total]));
  } else {
    title(`Spend Khata · ${r.title} · ${KIND_LABEL[kind]}`);
    blank();
    if (kind === 'full' || kind === 'category') {
      title('Summary');
      summaryPairs(r).forEach(([k, v]) => out.push(row([k, v])));
      blank();
    }
    if (kind === 'full' || kind === 'category') {
      title('By category');
      out.push(groupHead('Category'));
      r.byCategory.forEach((g) => out.push(groupRow(g)));
      out.push(row(['TOTAL', r.payments, r.total, '100%']));
      blank();
    }
    if (kind === 'full' || kind === 'payee') {
      title('By paid to');
      out.push(groupHead('Paid to'));
      r.byPayee.forEach((g) => out.push(groupRow(g)));
      out.push(row(['TOTAL', r.payments, r.total, '100%']));
      blank();
    }
    if (kind === 'full') {
      title('By day');
      out.push(row(['Date', 'Payments', 'Amount']));
      r.byDay.forEach((d) => out.push(row([d.date, d.payments, d.total])));
      blank();
    }
    if (kind === 'category' || kind === 'payee') {
      title(kind === 'category' ? 'Payments by category' : 'Payments by paid to');
      out.push(row([kind === 'category' ? 'Category' : 'Paid to', 'Date', kind === 'category' ? 'Paid to' : 'Category', 'Account', 'Amount', 'Got back', 'Counted', 'Note']));
      for (const { group, lines } of grouped(r, kind)) {
        for (const l of lines) out.push(row([group.name, l.date, kind === 'category' ? l.payee : l.category, l.account, l.amount, l.gotBack, l.counts, l.note]));
        out.push(row([`${group.name} total`, '', '', '', '', '', group.total]));
      }
      blank();
    }
    if (kind === 'full') {
      title('All payments');
      out.push(row(STATEMENT_HEAD));
      r.lines.forEach((l) => out.push(statementRow(l)));
    }
  }
  // BOM so Excel reads ₹ and names correctly
  return '﻿' + out.join('\r\n') + '\r\n';
}

// ───────── Markdown ─────────

const md = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const mdTable = (head: string[], align: ('l' | 'r')[], rows: string[][]) =>
  [
    `| ${head.map(md).join(' | ')} |`,
    `|${align.map((a) => (a === 'r' ? '---:' : ':---')).join('|')}|`,
    ...rows.map((r) => `| ${r.map(md).join(' | ')} |`),
  ].join('\n');

const mdGroups = (what: string, gs: Group[], r: MonthReport) =>
  mdTable(
    [what, 'Payments', 'Amount', 'Share', 'Biggest'],
    ['l', 'r', 'r', 'r', 'r'],
    [...gs.map((g) => [g.name, String(g.payments), rs(g.total), pct(g.share), rs(g.biggest)]), ['**Total**', `**${r.payments}**`, `**${rs(r.total)}**`, '100%', '']],
  );

const mdStatement = (r: MonthReport) =>
  mdTable(
    ['Date', 'Paid to', 'Category', 'Account', 'Amount', 'Counts'],
    ['l', 'l', 'l', 'l', 'r', 'r'],
    [
      ...r.lines.map((l) => [
        dateLabel(l.date),
        l.payee + (l.note ? ` — ${l.note}` : ''),
        l.category + (l.reviewed ? '' : ' *(to review)*'),
        l.account,
        rs(l.amount),
        !l.spending ? '— *(not spending)*' : l.gotBack > 0 ? `${rs(l.counts)} *(got ${rs(l.gotBack)} back)*` : rs(l.counts),
      ]),
      ['', '**Total spent**', '', '', '', `**${rs(r.total)}**`],
    ],
  );

export function toMarkdown(r: MonthReport, kind: Kind): string {
  const out: string[] = [`# Spend Khata · ${r.title}`, `*${KIND_LABEL[kind]} · 1–${r.days} ${r.title} · made ${generatedLabel(r.generated)}*`, ''];

  if (kind !== 'statement') {
    out.push(`## Summary`, '', mdTable(['', ''], ['l', 'r'], summaryPairs(r).map(([k, v]) => [k, v])), '');
  }
  if (kind === 'full' || kind === 'category') out.push('## By category', '', mdGroups('Category', r.byCategory, r), '');
  if (kind === 'full' || kind === 'payee') out.push('## By paid to', '', mdGroups('Paid to', r.byPayee, r), '');
  if (kind === 'full') {
    out.push('## By day', '', mdTable(['Date', 'Payments', 'Amount'], ['l', 'r', 'r'], r.byDay.map((d) => [dateLabel(d.date), String(d.payments), rs(d.total)])), '');
  }
  if (kind === 'category' || kind === 'payee') {
    out.push(kind === 'category' ? '## Payments in each category' : '## Payments to each payee', '');
    for (const { group, lines } of grouped(r, kind)) {
      out.push(`### ${md(group.name)} · ${rs(group.total)} (${pct(group.share)})`, '');
      out.push(
        mdTable(
          ['Date', kind === 'category' ? 'Paid to' : 'Category', 'Account', 'Counts'],
          ['l', 'l', 'l', 'r'],
          lines.map((l) => [dateLabel(l.date), (kind === 'category' ? l.payee : l.category) + (l.note ? ` — ${l.note}` : ''), l.account, rs(l.counts)]),
        ),
        '',
      );
    }
  }
  if (kind === 'full' || kind === 'statement') {
    out.push('## All payments', '', mdStatement(r), '');
    out.push('*"Not spending" = your own money moved (ATM, savings, self transfer); listed for the record, not counted.*', '');
  }
  return out.join('\n');
}
