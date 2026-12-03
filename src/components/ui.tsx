import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { inr } from '../format';
import { accMap, catMap, categoriesFor, net, reviewCount, route, toast } from '../store';
import type { Direction, Txn } from '../types';

// ───────── category chips: one tap to tag ─────────

export function CategoryChips(props: {
  direction: Direction;
  value?: number | null;
  suggested?: number | null;
  onPick: (id: number) => void;
  limit?: number;
  disabled?: boolean;
}) {
  const [all, setAll] = useState(false);
  const list = categoriesFor(props.direction);
  const first = props.suggested ?? props.value;
  const ordered = first ? [...list.filter((c) => c.id === first), ...list.filter((c) => c.id !== first)] : list;
  const limit = props.limit ?? 8;
  const shown = all ? ordered : ordered.slice(0, limit);

  return (
    <div class="chips">
      {shown.map((c) => (
        <button
          type="button"
          key={c.id}
          disabled={props.disabled}
          class={'chip' + (c.id === props.value ? ' on' : '') + (c.id === props.suggested && props.value == null ? ' sug' : '')}
          onClick={() => props.onPick(c.id)}
        >
          <span aria-hidden="true">{c.emoji}</span> {c.name}
        </button>
      ))}
      {!all && ordered.length > shown.length && (
        <button type="button" class="chip more" onClick={() => setAll(true)}>
          More…
        </button>
      )}
    </div>
  );
}

// ───────── one transaction line ─────────

export function TxnRow({ t, onOpen }: { t: Txn; onOpen: (t: Txn) => void }) {
  const c = t.category_id ? catMap.value.get(t.category_id) : undefined;
  const a = accMap.value.get(t.account_id);
  const transfer = c?.kind === 'transfer';
  const sub = [c ? c.name : 'To review', a?.name, t.note, t.one_off ? 'one-off' : null].filter(Boolean).join(' · ');
  return (
    <button type="button" class={'row' + (transfer ? ' muted' : '') + (t.status === 'review' ? ' pending' : '')} onClick={() => onOpen(t)}>
      <span class="row-ico" aria-hidden="true">
        {c ? c.emoji : '❔'}
      </span>
      <span class="row-main">
        <span class="row-title">{t.payee || t.description || c?.name || 'No name'}</span>
        <span class="row-sub">{sub}</span>
      </span>
      <span class="row-amt">
        {inr(net(t))}
        {Number(t.got_back) > 0 && <small class="row-back">got {inr(Number(t.got_back))} back</small>}
      </span>
    </button>
  );
}

// ───────── bottom navigation ─────────

export function Nav() {
  const r = route.value.name;
  const n = reviewCount.value;
  const item = (name: string, href: string, icon: string, label: string, badge?: number) => (
    <a href={href} class={'nav-i' + (r === name ? ' on' : '')} aria-current={r === name ? 'page' : undefined}>
      <span class="nav-ico" aria-hidden="true">
        <span class="nav-emoji">{icon}</span>
        {badge ? <span class="badge">{badge > 99 ? '99+' : badge}</span> : null}
      </span>
      <span>{label}</span>
    </a>
  );
  return (
    <nav class="nav">
      {item('day', '#/day', '📅', 'Day')}
      {item('review', '#/review', '📥', 'Review', n)}
      {item('month', '#/month', '📊', 'Month')}
      {item('more', '#/more', '⚙️', 'More')}
    </nav>
  );
}

// ───────── toast with optional Undo ─────────

export function ToastBar() {
  const t = toast.value;
  if (!t) return null;
  return (
    <div class="toast" role="status">
      <span>{t.text}</span>
      {t.action && (
        <button
          type="button"
          onClick={() => {
            t.action!.run();
            toast.value = null;
          }}
        >
          {t.action.label}
        </button>
      )}
    </div>
  );
}

// ───────── lazy screens: their code downloads only when opened ─────────

const loaded = new Map<() => Promise<{ default: ComponentType<any> }>, ComponentType<any>>();

export function Lazy<P extends object>({ load, props }: { load: () => Promise<{ default: ComponentType<P> }>; props: P }) {
  const [C, setC] = useState<ComponentType<P> | undefined>(() => loaded.get(load));
  useEffect(() => {
    if (C) return;
    load().then((m) => {
      loaded.set(load, m.default);
      setC(() => m.default);
    });
  }, [load]);
  return C ? <C {...props} /> : <div class="loading">Loading…</div>;
}
