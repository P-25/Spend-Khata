import { useEffect, useRef, useState } from 'preact/hooks';
import { errText } from '../api';
import { TxnRow } from '../components/ui';
import { addDays, fmtDay, inr, today } from '../format';
import { isPhone } from '../native';
import { smsAccounts } from '../phone';
import { accMap, cachedDay, catMap, goDay, isSpend, loadDay, prefetchDay, reviewCount, sheet, version } from '../store';
import type { Txn } from '../types';

export function Day({ date }: { date: string }) {
  const [rows, setRows] = useState<Txn[] | undefined>(cachedDay(date));
  const [err, setErr] = useState('');
  const v = version.value;
  const isToday = date === today();

  useEffect(() => {
    let live = true;
    setRows(cachedDay(date));
    setErr('');
    loadDay(date)
      .then((r) => {
        if (!live) return;
        setRows(r);
        prefetchDay(addDays(date, -1)); // the day you're most likely to open next
      })
      .catch((e) => live && setErr(errText(e)));
    return () => {
      live = false;
    };
  }, [date, v]);

  // Swipe left/right on the list to change day.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY });
  const onTouchEnd = (e: TouchEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s) return;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    if (Math.abs(dx) < 70 || Math.abs(dy) > 50) return;
    if (dx > 0) goDay(addDays(date, -1));
    else if (!isToday) goDay(addDays(date, 1));
  };

  const list = rows ?? [];
  const spend = list.filter(isSpend);
  const spent = spend.reduce((s, t) => s + Number(t.amount), 0);
  const cash = spend.filter((t) => accMap.value.get(t.account_id)?.kind === 'cash').reduce((s, t) => s + Number(t.amount), 0);
  const received = list
    .filter((t) => t.direction === 'credit' && catMap.value.get(t.category_id ?? -1)?.kind !== 'transfer')
    .reduce((s, t) => s + Number(t.amount), 0);
  const pending = list.filter((t) => t.status === 'review').length;

  return (
    <section class="screen" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <header class="datebar">
        <button type="button" class="arrow" aria-label="Previous day" onClick={() => goDay(addDays(date, -1))}>
          ‹
        </button>
        <label class="date-pick">
          <span>{isToday ? `Today · ${fmtDay(date).replace(/^\w+, /, '')}` : fmtDay(date)}</span>
          <input
            type="date"
            value={date}
            max={today()}
            aria-label="Pick a date"
            onClick={(e) => (e.currentTarget as HTMLInputElement).showPicker?.()}
            onChange={(e) => e.currentTarget.value && goDay(e.currentTarget.value)}
          />
        </label>
        <button type="button" class="arrow" aria-label="Next day" disabled={isToday} onClick={() => goDay(addDays(date, 1))}>
          ›
        </button>
      </header>

      <div class="card total">
        <div class="total-label">Spent</div>
        <div class="total-num">{rows ? inr(spent) : '…'}</div>
        <div class="total-split">
          Bank {inr(spent - cash)} · Cash {inr(cash)}
          {received > 0 && <> · Received {inr(received)}</>}
        </div>
        {(pending > 0 || reviewCount.value > 0) && (
          <a class="pill" href="#/review">
            {reviewCount.value} to review
          </a>
        )}
        {isPhone && smsAccounts().length === 0 && (
          <a class="pill" href="#/more">
            Set up bank SMS
          </a>
        )}
        {!isToday && (
          <button type="button" class="link today" onClick={() => goDay(today())}>
            Back to today
          </button>
        )}
      </div>

      {err && <p class="error">{err}</p>}

      {rows && list.length === 0 && !err && (
        <p class="empty">
          No payments on this day.
          <br />
          Tap <b>+</b> to add one.
        </p>
      )}

      {!rows && !err && <div class="skeleton" />}

      <div class="list">
        {list.map((t) => (
          <TxnRow key={t.id} t={t} onOpen={(txn) => (sheet.value = { txn })} />
        ))}
      </div>
    </section>
  );
}
