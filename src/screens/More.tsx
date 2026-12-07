import { useEffect, useState } from 'preact/hooks';
import { api, errText } from '../api';
import { isPhone, native } from '../native';
import { configurePhone, notificationButtons, phoneStatus, refreshPhoneStatus, setNotificationButtons, smsAccounts } from '../phone';
import { lockNow } from '../session';
import { accounts, categories, reloadReference, showToast } from '../store';
import type { Account, Category } from '../types';

const KIND_LABEL: Record<Category['kind'], string> = {
  expense: 'Spending',
  income: 'Money in',
  transfer: 'Not spending (transfer)',
};

export default function More() {
  return (
    <section class="screen">
      <header class="head">
        <h1>More</h1>
        <button type="button" class="btn ghost" onClick={lockNow}>
          🔒 Lock now
        </button>
      </header>
      {isPhone && <PhoneCapture />}
      <Categories />
      <Accounts />
      <p class="footnote">
        Spend Khata · personal · data stays in your own Supabase project.
        <br />
        {isPhone ? 'On this phone it stays unlocked until you tap Lock now.' : 'Locks itself after 30 minutes without use.'}
      </p>
    </section>
  );
}

function PhoneCapture() {
  const s = phoneStatus.value;
  const [buttons, setButtons] = useState(notificationButtons());
  const noDigits = smsAccounts().length === 0;

  useEffect(() => {
    refreshPhoneStatus();
    const again = () => document.visibilityState === 'visible' && refreshPhoneStatus();
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, []);

  const ask = async (fn: () => Promise<typeof s>) => {
    try {
      phoneStatus.value = await fn();
    } catch (e) {
      showToast(errText(e));
    }
  };

  const pick = (id: number) => {
    const next = buttons.includes(id) ? buttons.filter((b) => b !== id) : [...buttons, id].slice(-2);
    setButtons(next);
    setNotificationButtons(next);
  };

  return (
    <div class="card">
      <h2 class="sec flush">Bank SMS on this phone</h2>
      {noDigits && (
        <p class="error">Add the last digits of your ICICI account under Accounts below, or debit SMS can't be matched.</p>
      )}
      <div class="acc">
        <span>Read bank SMS</span>
        {s?.sms ? (
          <small>On</small>
        ) : (
          <button type="button" class="btn primary" onClick={() => ask(() => native.requestSms())}>
            Allow
          </button>
        )}
      </div>
      <div class="acc">
        <span>Notifications</span>
        {s?.notifications ? (
          <small>On</small>
        ) : (
          <button type="button" class="btn primary" onClick={() => ask(() => native.requestNotifications())}>
            Allow
          </button>
        )}
      </div>
      <div class="acc">
        <span>
          Evening reminders
          <br />
          <small>7, 8 and 9 pm: add payments that had no bank SMS</small>
        </span>
        {s && (
          <button type="button" class={'btn ' + (s.reminders ? 'ghost' : 'primary')} onClick={() => ask(() => native.setReminders({ on: !s.reminders }))}>
            {s.reminders ? 'Turn off' : 'Turn on'}
          </button>
        )}
      </div>
      {s && s.pending > 0 && (
        <div class="acc">
          <span>{s.pending} waiting to send</span>
          <button type="button" class="btn ghost" onClick={() => ask(() => native.flush())}>
            Send now
          </button>
        </div>
      )}
      {s && !s.sms && (
        <p class="hint">
          If Android says <b>Restricted setting</b>, open{' '}
          <button type="button" class="link" onClick={() => native.openAppSettings()}>
            App info
          </button>
          , tap ⋮ (top right) → <b>Allow restricted settings</b>, then come back and tap Allow again.
        </p>
      )}
      <div class="group-label">Notification buttons (pick 2 · Reject is always there)</div>
      <div class="chips">
        {categories.value
          .filter((c) => !c.archived && c.kind === 'expense')
          .map((c) => (
            <button type="button" class={'chip' + (buttons.includes(c.id) ? ' on' : '')} onClick={() => pick(c.id)}>
              {c.emoji} {c.name}
            </button>
          ))}
      </div>
      <p class="hint">Only ICICI savings-account debit SMS are read. Every other SMS, OTPs included, is ignored on the phone and never leaves it.</p>
    </div>
  );
}

function Categories() {
  const [edit, setEdit] = useState<Partial<Category> | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!edit?.name?.trim()) return;
    setBusy(true);
    try {
      const body = { name: edit.name.trim(), emoji: edit.emoji?.trim() || '•', kind: edit.kind ?? 'expense', archived: edit.archived ?? false };
      if (edit.id) await api.patch(`categories?id=eq.${edit.id}`, body);
      else await api.post('categories', { ...body, sort: 50 });
      await reloadReference();
      configurePhone();
      setEdit(null);
      showToast('Category saved');
    } catch (e) {
      showToast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  // Money received is not tracked, so income categories are not offered.
  const groups: Category['kind'][] = ['expense', 'transfer'];

  return (
    <div class="card">
      <div class="head">
        <h2 class="sec flush">Categories</h2>
        <button type="button" class="link" onClick={() => setEdit({ kind: 'expense', emoji: '' })}>
          + Add
        </button>
      </div>
      {edit && (
        <div class="editor">
          <div class="row2">
            <input class="input emoji" value={edit.emoji ?? ''} placeholder="🙂" maxLength={4} aria-label="Emoji" onInput={(e) => setEdit({ ...edit, emoji: e.currentTarget.value })} />
            <input class="input" value={edit.name ?? ''} placeholder="Name" aria-label="Name" onInput={(e) => setEdit({ ...edit, name: e.currentTarget.value })} />
          </div>
          {!edit.id && (
            <select class="input" value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.currentTarget.value as Category['kind'] })}>
              {groups.map((k) => (
                <option value={k}>{KIND_LABEL[k]}</option>
              ))}
            </select>
          )}
          {edit.id && (
            <label class="check">
              <input type="checkbox" checked={!!edit.archived} onChange={(e) => setEdit({ ...edit, archived: e.currentTarget.checked })} />
              Hide this category (old transactions keep it)
            </label>
          )}
          <div class="sheet-actions">
            <button type="button" class="btn ghost" onClick={() => setEdit(null)}>
              Cancel
            </button>
            <button type="button" class="btn primary" disabled={busy || !edit.name?.trim()} onClick={save}>
              Save
            </button>
          </div>
        </div>
      )}
      {groups.map((k) => (
        <div>
          <div class="group-label">{KIND_LABEL[k]}</div>
          <div class="chips">
            {categories.value
              .filter((c) => c.kind === k)
              .sort((a, b) => a.sort - b.sort || a.id - b.id)
              .map((c) => (
                <button type="button" class={'chip' + (c.archived ? ' off' : '')} onClick={() => setEdit(c)}>
                  {c.emoji} {c.name}
                </button>
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Accounts() {
  const [edit, setEdit] = useState<Partial<Account> | null>(null);

  const save = async () => {
    if (!edit?.name?.trim()) return;
    try {
      const body = { name: edit.name.trim(), last_digits: edit.last_digits?.trim() || null, archived: edit.archived ?? false };
      if (edit.id) await api.patch(`accounts?id=eq.${edit.id}`, body);
      else await api.post('accounts', { ...body, kind: 'bank', sort: 5 });
      await reloadReference();
      configurePhone();
      setEdit(null);
      showToast('Account saved');
    } catch (e) {
      showToast(errText(e));
    }
  };

  return (
    <div class="card">
      <div class="head">
        <h2 class="sec flush">Accounts</h2>
        <button type="button" class="link" onClick={() => setEdit({})}>
          + Add bank
        </button>
      </div>
      {accounts.value.map((a) => (
        <button type="button" class="acc" onClick={() => setEdit(a)}>
          <span>
            {a.kind === 'cash' ? '💵' : '🏦'} {a.name}
            {a.archived ? ' (hidden)' : ''}
          </span>
          <small>{a.kind === 'cash' ? 'Cash wallet' : a.last_digits ? `A/c ending ${a.last_digits}` : 'Bank'}</small>
        </button>
      ))}
      {edit && (
        <div class="editor">
          <input class="input" value={edit.name ?? ''} placeholder="Bank name, e.g. HDFC" onInput={(e) => setEdit({ ...edit, name: e.currentTarget.value })} />
          {edit.kind !== 'cash' && (
            <input
              class="input"
              inputMode="numeric"
              value={edit.last_digits ?? ''}
              placeholder="Last 3–4 digits as shown in SMS (e.g. 123)"
              onInput={(e) => setEdit({ ...edit, last_digits: e.currentTarget.value.replace(/\D/g, '').slice(0, 6) })}
            />
          )}
          {edit.id && edit.kind !== 'cash' && (
            <label class="check">
              <input type="checkbox" checked={!!edit.archived} onChange={(e) => setEdit({ ...edit, archived: e.currentTarget.checked })} />
              Hide this account
            </label>
          )}
          <div class="sheet-actions">
            <button type="button" class="btn ghost" onClick={() => setEdit(null)}>
              Cancel
            </button>
            <button type="button" class="btn primary" disabled={!edit.name?.trim()} onClick={save}>
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
