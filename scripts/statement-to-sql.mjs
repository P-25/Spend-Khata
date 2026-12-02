// Turns an ICICI savings statement (text from `pdftotext -raw`) into SQL inserts.
//   pdftotext -raw -opw <password> statement.pdf private/statement.txt
//   node scripts/statement-to-sql.mjs private/statement.txt private/seed.sql
// Output goes to private/ (git-ignored). The phase-2 cross-check reuses this parser in the browser.
import { readFileSync, writeFileSync } from 'node:fs';

export function parseIciciStatement(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /Statement of Transactions/.test(l));
  const end = lines.findIndex((l, i) => i > start && /^TOTAL\b/.test(l.trim()));
  const skip = /^(Page \d|Your Base Branch|TOWER,|\d{6},,|Visit www|Dial your|MR\.|MRS\.|MS\.|DATE MODE)/;
  const num = (s) => parseFloat(s.replace(/,/g, ''));

  const recs = [];
  let cur = null;
  for (let i = start + 1; i < (end > 0 ? end : lines.length); i++) {
    const l = lines[i].trim();
    if (!l || skip.test(l)) continue;
    const m = l.match(/^(\d{2})-(\d{2})-(\d{4})\s*(.*)$/);
    if (m) {
      if (cur) recs.push(cur);
      cur = { date: `${m[3]}-${m[2]}-${m[1]}`, text: m[4] };
    } else if (cur) cur.text += ' ' + l;
  }
  if (cur) recs.push(cur);

  let balance = null;
  const out = [];
  for (const r of recs) {
    const mm = r.text.match(/([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s*$/);
    if (!mm) {
      const b = r.text.match(/([\d,]+\.\d{2})\s*$/); // B/F opening balance
      if (b) balance = num(b[1]);
      continue;
    }
    const amount = num(mm[1]);
    const bal = num(mm[2]);
    let desc = r.text.slice(0, mm.index).trim();
    // Direction from the running balance, so it never depends on column layout.
    const direction = balance !== null && Math.abs(balance + amount - bal) < 0.02 ? 'credit' : 'debit';
    balance = bal;
    desc = desc.replace(/^(ICICI CRM|OTHER ATMS)\s+/, '');
    out.push({ date: r.date, direction, amount, balance: bal, description: desc, payee: payeeOf(desc), upiRef: upiRefOf(desc) });
  }
  return out;
}

function upiRefOf(desc) {
  if (!desc.startsWith('UPI/')) return null;
  const m = desc.match(/(?:^|\/)(\d{12})(?=\/)/);
  return m ? m[1] : null;
}

function payeeOf(desc) {
  const u = desc.match(/^UPI\/([^/]+)\/([^/]+)\//);
  if (u) {
    const short = u[1].trim();
    if (/^\d+$/.test(short)) return u[2].replace(/[0-9a-f]{6,}.*$/i, '') || short; // collect request: UPI/<ref>/GROWW…
    // Full name sits at the end, after the transaction id; find it by the 10-char short name.
    const at = desc.lastIndexOf(short);
    if (at > u[0].length) return desc.slice(at).trim();
    return short;
  }
  if (/CASH WDL/.test(desc)) return 'ATM cash withdrawal';
  if (/^ACH\//.test(desc)) return desc.split('/')[1].replace(/\s+PR$/, '').trim();
  if (/^To RD Ac/.test(desc)) return 'Recurring deposit';
  if (/Closure Proceeds/.test(desc)) return 'FD closure';
  if (/CC BillPay/.test(desc)) return 'Credit card bill';
  return desc.slice(0, 40);
}

const q = (s) => (s == null ? 'null' : `'${String(s).replace(/'/g, "''")}'`);

if (process.argv[2]) {
  const rows = parseIciciStatement(readFileSync(process.argv[2], 'latin1'));
  const perDay = {};
  const values = rows.map((t) => {
    const n = (perDay[t.date] = (perDay[t.date] ?? 0) + 1);
    // Statements have no times: spread the day's rows from 08:00 in statement order.
    const at = `${t.date} ${String(8 + Math.floor(n / 4)).padStart(2, '0')}:${String((n % 4) * 15).padStart(2, '0')}:00+05:30`;
    return `  (${[q(t.direction), t.amount.toFixed(2), q(t.date), q(at), q(t.payee), q(t.description), q('statement'), q(t.upiRef)].join(', ')})`;
  });
  const debit = rows.filter((t) => t.direction === 'debit').reduce((s, t) => s + t.amount, 0);
  const credit = rows.filter((t) => t.direction === 'credit').reduce((s, t) => s + t.amount, 0);
  const sql = `-- ${rows.length} rows · debits ${debit.toFixed(2)} · credits ${credit.toFixed(2)}
insert into public.transactions (account_id, direction, amount, occurred_on, occurred_at, payee, description, source, upi_ref)
select (select id from public.accounts where kind = 'bank' order by sort, id limit 1),
       v.direction, v.amount, v.occurred_on::date, v.occurred_at::timestamptz, v.payee, v.description, v.source, v.upi_ref
  from (values
${values.join(',\n')}
  ) as v(direction, amount, occurred_on, occurred_at, payee, description, source, upi_ref)
on conflict do nothing;
`;
  writeFileSync(process.argv[3], sql);
  console.log(`${rows.length} rows · debits ${debit.toFixed(2)} · credits ${credit.toFixed(2)} → ${process.argv[3]}`);
}
