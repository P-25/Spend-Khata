import { useEffect, useRef, useState } from 'preact/hooks';
import { api, errText } from '../api';
import { CategoryChips } from '../components/ui';
import { hhmm, inr, today } from '../format';
import { accounts, catMap, restore, saveTxn, sheet, showToast, softDelete } from '../store';
import type { Direction, Txn } from '../types';

export function TxnSheet({ txn, date }: { txn?: Txn; date?: string }) {
  const editing = !!txn;
  const [full, setFull] = useState<Txn | undefined>(txn);
  const [direction, setDirection] = useState<Direction>(txn?.direction ?? 'debit');
  const [amount, setAmount] = useState(txn ? String(Number(txn.amount)) : '');
  const [accountId, setAccountId] = useState<number | undefined>(
    txn?.account_id ?? accounts.value.find((a) => !a.archived)?.id,
  );
  const [categoryId, setCategoryId] = useState<number | null>(txn?.category_id ?? null);
  const [payee, setPayee] = useState(txn?.payee ?? '');
  const [day, setDay] = useState(txn?.occurred_on ?? date ?? today());
  const [time, setTime] = useState(txn ? hhmm(new Date(txn.occurred_at)) : hhmm(new Date()));
  const [note, setNote] = useState(txn?.note ?? '');
  const [oneOff, setOneOff] = useState(txn?.one_off ?? false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const amountRef = useRef<HTMLInputElement>(null);

  const close = () => (sheet.value = null);

  useEffect(() => {
    if (!editing) amountRef.current?.focus();
    // The list only carries light fields; fetch the SMS text etc. for the edit view.
    if (txn && txn.sms_text === undefined) {
      api
        .get<Txn[]>(`transactions?id=eq.${txn.id}&select=*`)
        .then(([r]) => r && setFull(r))
        .catch(() => {});
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const flip = (d: Direction) => {
    setDirection(d);
    const c = categoryId ? catMap.value.get(categoryId) : undefined;
    if (c && c.kind !== 'transfer' && (c.kind === 'expense') !== (d === 'debit')) setCategoryId(null);
  };

  const value = Number(amount);
  const valid = value > 0 && accountId != null && (editing || categoryId != null);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setErr('');
    const data: Partial<Txn> = {
      direction,
      amount: Math.round(value * 100) / 100,
      account_id: accountId!,
      category_id: categoryId,
      payee: payee.trim() || null,
      occurred_on: day,
      occurred_at: new Date(`${day}T${time || '12:00'}`).toISOString(),
      note: note.trim() || null,
      one_off: oneOff,
    };
    if (categoryId != null) data.status = 'confirmed';
    if (!editing) data.source = 'manual';
    try {
      await saveTxn(data, txn);
      showToast(editing ? 'Saved' : `Added ${inr(data.amount!)}`);
      close();
    } catch (e2) {
      setErr(errText(e2));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!txn) return;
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
  const origDiffers = full?.original_amount != null && Number(full.original_amount) !== value;

  return (
    <div class="overlay" onClick={(e) => e.target === e.currentTarget && close()}>
      <form class="sheet" onSubmit={submit} aria-label={editing ? 'Edit transaction' : 'Add transaction'}>
        <div class="sheet-head">
          <h2>{editing ? 'Edit' : 'Add'} transaction</h2>
          <button type="button" class="link" onClick={close}>
            Close
          </button>
        </div>

        <div class="seg">
          <button type="button" class={direction === 'debit' ? 'on' : ''} onClick={() => flip('debit')}>
            Paid
          </button>
          <button type="button" class={direction === 'credit' ? 'on' : ''} onClick={() => flip('credit')}>
            Received
          </button>
        </div>

        <label class="amount">
          <span>₹</span>
          <input
            ref={amountRef}
            inputMode="decimal"
            placeholder="0"
            value={amount}
            aria-label="Amount"
            onInput={(e) => setAmount(e.currentTarget.value.replace(/[^\d.]/g, ''))}
          />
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
          <span class="flabel">Category{!editing && categoryId == null ? ' — pick one' : ''}</span>
          <CategoryChips
            direction={direction}
            value={categoryId}
            suggested={full?.suggested_category_id}
            onPick={(id) => setCategoryId(id === categoryId && editing ? null : id)}
            limit={8}
          />
        </div>

        <label class="field">
          <span class="flabel">{direction === 'debit' ? 'Paid to' : 'Received from'}</span>
          <input class="input" value={payee} placeholder="e.g. Rapido, Sabzi wala" onInput={(e) => setPayee(e.currentTarget.value)} />
        </label>

        <div class="row2">
          <label class="field">
            <span class="flabel">Date</span>
            <input class="input" type="date" value={day} onInput={(e) => setDay(e.currentTarget.value)} />
          </label>
          <label class="field">
            <span class="flabel">Time</span>
            <input class="input" type="time" value={time} onInput={(e) => setTime(e.currentTarget.value)} />
          </label>
        </div>

        <label class="field">
          <span class="flabel">Note</span>
          <input class="input" value={note} placeholder="Optional" onInput={(e) => setNote(e.currentTarget.value)} />
        </label>

        <label class="check">
          <input type="checkbox" checked={oneOff} onChange={(e) => setOneOff(e.currentTarget.checked)} />
          One-off (big, unusual payment — shown apart in Month)
        </label>

        {full && full.source !== 'manual' && (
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
          {editing && (
            <button type="button" class="btn danger" disabled={busy} onClick={remove}>
              Delete
            </button>
          )}
          <button type="submit" class="btn primary" disabled={!valid || busy}>
            {busy ? 'Saving…' : editing ? 'Save' : 'Add'}
          </button>
        </div>
      </form>
    </div>
  );
}
