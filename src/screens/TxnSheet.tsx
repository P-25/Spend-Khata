import { useEffect, useRef, useState } from 'preact/hooks';
import { api, errText } from '../api';
import { CategoryChips } from '../components/ui';
import { addDays, fmtShortDay, hhmm, inr, today } from '../format';
import { accounts, restore, saveTxn, sheet, showToast, softDelete } from '../store';
import type { Txn } from '../types';

const LAST_ACCOUNT = 'sk.lastAccount';

export function TxnSheet({ txn, date }: { txn?: Txn; date?: string }) {
  return txn ? <EditSheet txn={txn} /> : <QuickAdd date={date} />;
}

const close = () => (sheet.value = null);

function useEscape() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
}

const cleanAmount = (v: string) => v.replace(/[^\d.]/g, '');
const round2 = (n: number) => Math.round(n * 100) / 100;

// ───────── Quick add: amount → (date) → tap a category = saved ─────────

function QuickAdd({ date }: { date?: string }) {
  const live = accounts.value.filter((a) => !a.archived);
  // Bank payments arrive by SMS, so manual entries are mostly cash: start on Cash, then remember the last choice.
  const remembered = Number(localStorage.getItem(LAST_ACCOUNT));
  const [accountId, setAccountId] = useState<number | undefined>(
    live.find((a) => a.id === remembered)?.id ?? live.find((a) => a.kind === 'cash')?.id ?? live[0]?.id,
  );
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(date && date <= today() ? date : today());
  const [payee, setPayee] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const amountRef = useRef<HTMLInputElement>(null);
  useEscape();
  useEffect(() => amountRef.current?.focus(), []);

  const value = Number(amount);
  const t = today();
  const yest = addDays(t, -1);

  const save = async (cat: number | null) => {
    if (busy) return;
    if (!(value > 0)) {
      setCategoryId(cat);
      amountRef.current?.focus();
      return;
    }
    if (cat == null || accountId == null) return;
    setBusy(true);
    setErr('');
    try {
      await saveTxn({
        direction: 'debit',
        amount: round2(value),
        account_id: accountId,
        category_id: cat,
        status: 'confirmed',
        source: 'manual',
        payee: payee.trim() || null,
        occurred_on: day,
        // No time is asked; today's entries keep "now" so they list in the order you add them.
        occurred_at: day === t ? new Date().toISOString() : new Date(`${day}T12:00`).toISOString(),
      });
      localStorage.setItem(LAST_ACCOUNT, String(accountId));
      showToast(`Added ${inr(round2(value))}${day === t ? '' : ` on ${fmtShortDay(day)}`}`);
      close();
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };

  return (
    <div class="overlay" onClick={(e) => e.target === e.currentTarget && close()}>
      <form
        class="sheet"
        aria-label="Add expense"
        onSubmit={(e) => {
          e.preventDefault();
          save(categoryId);
        }}
      >
        <div class="sheet-head">
          <h2>Add expense</h2>
          <button type="button" class="link" onClick={close}>
            Close
          </button>
        </div>

        <label class="amount">
          <span>₹</span>
          <input
            ref={amountRef}
            inputMode="decimal"
            enterKeyHint="done"
            placeholder="0"
            value={amount}
            aria-label="Amount"
            onInput={(e) => setAmount(cleanAmount(e.currentTarget.value))}
          />
        </label>

        <div class="chips">
          <button type="button" class={'chip' + (day === t ? ' on' : '')} onClick={() => setDay(t)}>
            Today
          </button>
          <button type="button" class={'chip' + (day === yest ? ' on' : '')} onClick={() => setDay(yest)}>
            Yesterday
          </button>
          <label class={'chip date-chip' + (day !== t && day !== yest ? ' on' : '')}>
            📅 {day !== t && day !== yest ? fmtShortDay(day) : 'Other day'}
            <input
              type="date"
              value={day}
              max={t}
              aria-label="Pick a date"
              onClick={(e) => (e.currentTarget as HTMLInputElement).showPicker?.()}
              onChange={(e) => e.currentTarget.value && setDay(e.currentTarget.value)}
            />
          </label>
          <span class="chip-sep" aria-hidden="true" />
          {live.map((a) => (
            <button type="button" class={'chip' + (a.id === accountId ? ' on' : '')} onClick={() => setAccountId(a.id)}>
              {a.kind === 'cash' ? '💵' : '🏦'} {a.name}
            </button>
          ))}
        </div>

        <input class="input" value={payee} placeholder="What for? (optional) e.g. Sabzi, Auto" aria-label="What for" onInput={(e) => setPayee(e.currentTarget.value)} />

        <div class="field">
          <span class="flabel">{value > 0 ? 'Tap a category to save' : 'Category'}</span>
          <CategoryChips direction="debit" value={categoryId} onPick={save} limit={10} />
        </div>

        {err && <p class="error">{err}</p>}
        {busy && <p class="hint">Saving…</p>}
      </form>
    </div>
  );
}

// ───────── Edit an existing payment ─────────

function EditSheet({ txn }: { txn: Txn }) {
  const [full, setFull] = useState<Txn>(txn);
  const [amount, setAmount] = useState(String(Number(txn.amount)));
  const [accountId, setAccountId] = useState(txn.account_id);
  const [categoryId, setCategoryId] = useState<number | null>(txn.category_id);
  const [payee, setPayee] = useState(txn.payee ?? '');
  const [day, setDay] = useState(txn.occurred_on);
  const [note, setNote] = useState(txn.note ?? '');
  const [oneOff, setOneOff] = useState(txn.one_off);
  const [gotBack, setGotBack] = useState(Number(txn.got_back) > 0 ? String(Number(txn.got_back)) : '');
  const [showBack, setShowBack] = useState(Number(txn.got_back) > 0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEscape();

  useEffect(() => {
    // The list only carries light fields; fetch the SMS text etc. for the edit view.
    if (txn.sms_text === undefined) {
      api
        .get<Txn[]>(`transactions?id=eq.${txn.id}&select=*`)
        .then(([r]) => r && setFull(r))
        .catch(() => {});
    }
  }, []);

  const value = Number(amount);
  const back = Number(gotBack) || 0;
  const backOk = back >= 0 && back <= value;
  const valid = value > 0 && backOk;

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setErr('');
    const data: Partial<Txn> = {
      amount: round2(value),
      account_id: accountId,
      category_id: categoryId,
      payee: payee.trim() || null,
      occurred_on: day,
      note: note.trim() || null,
      one_off: oneOff,
      got_back: round2(back),
    };
    // Moving it to another day keeps the original time of day (only used for ordering).
    if (day !== txn.occurred_on) data.occurred_at = new Date(`${day}T${hhmm(new Date(txn.occurred_at))}`).toISOString();
    if (categoryId != null) data.status = 'confirmed';
    try {
      await saveTxn(data, txn);
      showToast(back > 0 ? `Saved · counts ${inr(round2(value - back))}` : 'Saved');
      close();
    } catch (e2) {
      setErr(errText(e2));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await softDelete(txn);
      close();
      showToast('Deleted', {
        label: 'Undo',
        run: () => restore(txn).catch((e) => showToast(errText(e))),
      });
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };

  const liveAccounts = accounts.value.filter((a) => !a.archived || a.id === accountId);
  const origDiffers = full.original_amount != null && Number(full.original_amount) !== value;

  return (
    <div class="overlay" onClick={(e) => e.target === e.currentTarget && close()}>
      <form class="sheet" onSubmit={submit} aria-label="Edit expense">
        <div class="sheet-head">
          <h2>Edit expense</h2>
          <button type="button" class="link" onClick={close}>
            Close
          </button>
        </div>

        <label class="amount">
          <span>₹</span>
          <input inputMode="decimal" placeholder="0" value={amount} aria-label="Amount" onInput={(e) => setAmount(cleanAmount(e.currentTarget.value))} />
        </label>

        <div class="field">
          <span class="flabel">From</span>
          <div class="chips">
            {liveAccounts.map((a) => (
              <button type="button" class={'chip' + (a.id === accountId ? ' on' : '')} onClick={() => setAccountId(a.id)}>
                {a.kind === 'cash' ? '💵' : '🏦'} {a.name}
              </button>
            ))}
          </div>
        </div>

        <div class="field">
          <span class="flabel">Category</span>
          <CategoryChips
            direction="debit"
            value={categoryId}
            suggested={full.suggested_category_id}
            onPick={(id) => setCategoryId(id === categoryId ? null : id)}
            limit={8}
          />
        </div>

        <label class="field">
          <span class="flabel">Paid to / what for</span>
          <input class="input" value={payee} placeholder="e.g. Rapido, Sabzi wala" onInput={(e) => setPayee(e.currentTarget.value)} />
        </label>

        <div class="row2">
          <label class="field">
            <span class="flabel">Date</span>
            <input class="input" type="date" value={day} max={today()} onInput={(e) => setDay(e.currentTarget.value)} />
          </label>
          <label class="field">
            <span class="flabel">Note</span>
            <input class="input" value={note} placeholder="Optional" onInput={(e) => setNote(e.currentTarget.value)} />
          </label>
        </div>

        {showBack ? (
          <div class="field back">
            <span class="flabel">Got money back (same month)</span>
            <div class="row2">
              <label class="amount small">
                <span>₹</span>
                <input inputMode="decimal" placeholder="0" value={gotBack} aria-label="Amount got back" onInput={(e) => setGotBack(cleanAmount(e.currentTarget.value))} />
              </label>
              <button type="button" class={'chip' + (value > 0 && back === value ? ' on' : '')} onClick={() => setGotBack(String(value))}>
                All {value > 0 ? inr(value) : ''}
              </button>
            </div>
            {backOk ? (
              <p class="hint">
                This month counts <b>{inr(round2(Math.max(0, value - back)))}</b> for this payment. If the money comes back in a later month, leave
                this empty: it stays that month's spending.
              </p>
            ) : (
              <p class="error">Can't be more than the payment ({inr(value)}).</p>
            )}
          </div>
        ) : (
          <button type="button" class="link back-link" onClick={() => setShowBack(true)}>
            ↩ Got money back for this? (e.g. a friend paid you back)
          </button>
        )}

        <label class="check">
          <input type="checkbox" checked={oneOff} onChange={(e) => setOneOff(e.currentTarget.checked)} />
          One-off (big, unusual payment — shown apart in Month)
        </label>

        {full.source !== 'manual' && (
          <div class="origin">
            <div>
              From {full.source === 'sms' ? 'bank SMS' : 'bank statement'}
              {full.upi_ref ? ` · UPI ref ${full.upi_ref}` : ''}
              {origDiffers ? ` · bank amount ${inr(Number(full.original_amount))}` : ''}
            </div>
            {(full.sms_text || full.description) && (
              <details>
                <summary>{full.sms_text ? 'Original SMS' : 'Statement line'}</summary>
                <pre>{full.sms_text || full.description}</pre>
                {full.sms_sender && <small>Sender: {full.sms_sender}</small>}
              </details>
            )}
          </div>
        )}

        {err && <p class="error">{err}</p>}

        <div class="sheet-actions">
          <button type="button" class="btn danger" disabled={busy} onClick={remove}>
            Delete
          </button>
          <button type="submit" class="btn primary" disabled={!valid || busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}
