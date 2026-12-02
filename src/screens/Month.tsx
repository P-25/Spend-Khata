import { useEffect, useState } from 'preact/hooks';
import { api, errText } from '../api';
import { TxnRow } from '../components/ui';
import { addMonths, fmtMonth, fmtShortDay, inr, thisMonth } from '../format';
import { LIST_FIELDS, accMap, catMap, goMonth, sheet, version } from '../store';
import type { MonthSummary, Txn } from '../types';

// Everything on this page is the chosen month only: the 1st to the last day, nothing from other months.
const cache = new Map<string, MonthSummary>();
const cashCache = new Map<string, number>();

/** Cash that came in this month (ATM, cash convert) minus cash spends logged this month. */
async function monthCash(month: string) {
  const rows = await api.get<Pick<Txn, 'amount' | 'direction' | 'account_id' | 'category_id'>[]>(
    `transactions?select=amount,direction,account_id,category_id&occurred_on=gte.${month}-01&occurred_on=lt.${addMonths(month, 1)}-01&status=eq.confirmed&deleted_at=is.null`,
  );
  let n = 0;
  for (const t of rows) {
    const acc = accMap.value.get(t.account_id);
    const flow = t.category_id ? catMap.value.get(t.category_id)?.cash_flow : null;
    const amt = Number(t.amount);
    if (acc?.kind === 'cash') n += t.direction === 'credit' ? amt : -amt;
    else if (flow === 'in') n += amt;
    else if (flow === 'out') n -= amt;
  }
  return n;
}

export default function Month({ month }: { month: string }) {
  const [data, setData] = useState<MonthSummary | undefined>(cache.get(month));
  const [err, setErr] = useState('');
  const [cash, setCash] = useState<number | undefined>(cashCache.get(month));
  const [open, setOpen] = useState<number | null | undefined>(undefined); // category drill-down
  const v = version.value;

  useEffect(() => {
    let live = true;
    setData(cache.get(month));
    setErr('');
    setOpen(undefined);
    setCash(cashCache.get(month));
    monthCash(month)
      .then((n) => {
        cashCache.set(month, n);
        if (live) setCash(n);
      })
      .catch(() => {});
    api
      .rpc<MonthSummary>('month_summary', { p_month: `${month}-01` })
      .then((d) => {
        cache.set(month, d);
        if (live) setData(d);
      })
      .catch((e) => live && setErr(errText(e)));
    return () => {
      live = false;
    };
  }, [month, v]);

  const isCurrent = month === thisMonth();
  const cats = data ? data.by_category.filter((c) => c.total > 0) : [];
  const maxCat = Math.max(1, ...cats.map((c) => c.total));
  const monthName = fmtMonth(month).split(' ')[0];

  return (
    <section class="screen">
      <header class="datebar">
        <button type="button" class="arrow" aria-label="Previous month" onClick={() => goMonth(addMonths(month, -1))}>
          ‹
        </button>
        <div class="date-pick static">{fmtMonth(month)}</div>
        <button type="button" class="arrow" aria-label="Next month" disabled={isCurrent} onClick={() => goMonth(addMonths(month, 1))}>
          ›
        </button>
      </header>

      {err && <p class="error">{err}</p>}
      {!data && !err && <div class="skeleton" />}

      {data && (
        <>
          <div class="card total">
            <div class="total-label">Spent{isCurrent ? ' so far' : ''}</div>
            <div class="total-num">{inr(data.total)}</div>
            <div class="total-split">
              {data.count} {data.count === 1 ? 'payment' : 'payments'} · 1–{lastDay(month)} {monthName}
            </div>
            <div class="stats">
              {data.one_off > 0 && (
                <span>
                  Without one-offs <b>{inr(data.total - data.one_off)}</b>
                </span>
              )}
              {data.income > 0 && (
                <span>
                  Income <b>{inr(data.income)}</b>
                </span>
              )}
              {cash != null && cash > 0 && (
                <span>
                  Cash not logged as spent <b>{inr(cash)}</b>
                </span>
              )}
            </div>
            {data.unreviewed > 0 && (
              <a class="pill" href="#/review">
                Includes {data.unreviewed} not yet reviewed
              </a>
            )}
          </div>

          <DailyColumns month={month} daily={data.daily} />

          <h2 class="sec">By category</h2>
          <div class="cats">
            {cats.length === 0 && <p class="empty">No spending this month.</p>}
            {cats.map((c) => {
              const cat = c.category_id ? catMap.value.get(c.category_id) : undefined;
              const isOpen = open === c.category_id;
              return (
                <div class="cat" key={String(c.category_id)}>
                  <button type="button" class="cat-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? undefined : c.category_id)}>
                    <span class="cat-name">
                      <span aria-hidden="true">{cat ? cat.emoji : '❔'}</span> {cat ? cat.name : 'Not reviewed yet'}
                      <small> · {c.n}</small>
                    </span>
                    <span class="cat-amt">{inr(c.total)}</span>
                    <span class="bar-track" aria-hidden="true">
                      <span class="bar" style={{ width: `${(c.total / maxCat) * 100}%` }} />
                    </span>
                  </button>
                  {isOpen && <CategoryList month={month} categoryId={c.category_id} />}
                </div>
              );
            })}
          </div>

          {data.top_payees.length > 0 && (
            <>
              <h2 class="sec">Top payees</h2>
              <table class="payees">
                <tbody>
                  {data.top_payees.map((p) => (
                    <tr>
                      <td>{p.payee}</td>
                      <td class="n">{p.n}×</td>
                      <td class="amt">{inr(p.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </section>
  );
}

/** Single-series column chart of daily spending. Tap a column to open that day. */
function DailyColumns({ month, daily }: { month: string; daily: Record<string, number> }) {
  const [hover, setHover] = useState<number | null>(null);
  const days = lastDay(month);
  const values = Array.from({ length: days }, (_, i) => Number(daily[`${month}-${String(i + 1).padStart(2, '0')}`] ?? 0));
  const max = Math.max(...values);
  if (max === 0) return null;

  // Clean top tick: 1, 2, 2.5 or 5 × 10^n
  const pow = 10 ** Math.floor(Math.log10(max));
  const top = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((t) => t >= max)!;
  const W = 340;
  const H = 120;
  const left = 34;
  const plotW = W - left;
  const slot = plotW / days;
  const bw = Math.min(24, Math.max(2, slot - 2)); // 2px surface gap between columns
  const y = (val: number) => H - (val / top) * H;
  const tick = (n: number) => (n >= 1000 ? `${n / 1000}K` : String(n));

  return (
    <div class="card chart">
      <h2 class="sec flush">Daily spending</h2>
      <div class="chart-wrap" onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label="Daily spending this month">
          {[0, top / 2, top].map((t) => (
            <g>
              <line x1={left} x2={W} y1={y(t)} y2={y(t)} class="grid" />
              <text x={left - 4} y={y(t) + 3} class="axis" text-anchor="end">
                {tick(t)}
              </text>
            </g>
          ))}
          {values.map((val, i) => {
            const x = left + i * slot + (slot - bw) / 2;
            const h = H - y(val);
            const r = Math.min(4, bw / 2, h);
            return (
              <g key={i}>
                {val > 0 && (
                  <path
                    class={'col' + (hover === i ? ' hot' : '')}
                    d={`M${x},${H} V${H - h + r} Q${x},${H - h} ${x + r},${H - h} H${x + bw - r} Q${x + bw},${H - h} ${x + bw},${H - h + r} V${H} Z`}
                  />
                )}
                {/* hit target: the whole slot, taller than the mark */}
                <rect
                  x={left + i * slot}
                  y={0}
                  width={slot}
                  height={H + 18}
                  fill="transparent"
                  onPointerEnter={() => setHover(i)}
                  onClick={() => val > 0 && (location.hash = `#/day/${month}-${String(i + 1).padStart(2, '0')}`)}
                />
              </g>
            );
          })}
          {[1, 10, 20, days].map((d) => (
            <text x={left + (d - 0.5) * slot} y={H + 14} class="axis" text-anchor="middle">
              {d}
            </text>
          ))}
        </svg>
        {hover != null && (
          <div class="tip" style={{ left: `${((left + (hover + 0.5) * slot) / W) * 100}%` }}>
            <b>{inr(values[hover])}</b>
            <span>{fmtShortDay(`${month}-${String(hover + 1).padStart(2, '0')}`)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function lastDay(month: string) {
  return new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
}

function CategoryList({ month, categoryId }: { month: string; categoryId: number | null }) {
  const [rows, setRows] = useState<Txn[] | undefined>();
  useEffect(() => {
    const end = `${addMonths(month, 1)}-01`;
    const cat = categoryId == null ? 'category_id=is.null&direction=eq.debit' : `category_id=eq.${categoryId}`;
    api
      .get<Txn[]>(
        `transactions?select=${LIST_FIELDS}&${cat}&occurred_on=gte.${month}-01&occurred_on=lt.${end}&deleted_at=is.null&status=neq.rejected&order=occurred_at.desc&limit=200`,
      )
      .then(setRows)
      .catch(() => setRows([]));
  }, [month, categoryId]);
  if (!rows) return <div class="loading small">Loading…</div>;
  return (
    <div class="list nested">
      {rows.map((t) => (
        <TxnRow key={t.id} t={t} onOpen={(txn) => (sheet.value = { txn })} />
      ))}
    </div>
  );
}
