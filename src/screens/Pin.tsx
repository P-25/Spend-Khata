import { useEffect, useState } from 'preact/hooks';
import { fmtTime } from '../format';
import { unlock } from '../session';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];

export function Pin() {
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const press = (k: string) => {
    if (busy) return;
    setMsg('');
    if (k === '⌫') setPin((p) => p.slice(0, -1));
    else if (/^\d$/.test(k)) setPin((p) => (p.length < 6 ? p + k : p));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('⌫');
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [busy]);

  useEffect(() => {
    if (pin.length !== 6) return;
    setBusy(true);
    unlock(pin)
      .then((r) => {
        if (r.ok) return;
        setPin('');
        if (r.error === 'wrong_pin') setMsg(`Wrong PIN · ${r.left} ${r.left === 1 ? 'try' : 'tries'} left`);
        else if (r.error === 'locked') setMsg(`Too many wrong tries. Try again after ${fmtTime(r.until!)}.`);
        else setMsg('No PIN set yet. Set one in Supabase (see README).');
      })
      .catch((e) => {
        setPin('');
        setMsg(e.message);
      })
      .finally(() => setBusy(false));
  }, [pin]);

  return (
    <div class="pin">
      <div class="pin-top">
        <img src="./icon.svg" alt="" width="64" height="64" />
        <h1>Spend Khata</h1>
        <p class="pin-hint">Enter your 6-digit PIN</p>
        <div class={'dots' + (msg ? ' shake' : '')} aria-label={`${pin.length} of 6 digits entered`}>
          {Array.from({ length: 6 }, (_, i) => (
            <span class={'dot' + (i < pin.length ? ' on' : '')} />
          ))}
        </div>
        <p class="pin-msg" role="alert">
          {busy ? 'Checking…' : msg}
        </p>
      </div>
      <div class="keypad">
        {KEYS.map((k) =>
          k ? (
            <button type="button" class="key" aria-label={k === '⌫' ? 'Delete' : k} onClick={() => press(k)} disabled={busy}>
              {k}
            </button>
          ) : (
            <span />
          ),
        )}
      </div>
    </div>
  );
}
