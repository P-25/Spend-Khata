import { useEffect, useState } from 'preact/hooks';
import { api, errText } from '../api';
import { readCache, writeCache } from '../cache';
import { CategoryChips } from '../components/ui';
import { fmtShortDay, fmtTime, inr } from '../format';
import {
  LIST_FIELDS,
  accMap,
  catMap,
  categorize,
  reject,
  reviewCount,
  setAlways,
  sheet,
  showToast,
  version,
} from '../store';
import type { Txn } from '../types';

const PAGE = 50;

export function Review() {
  // Last list shown instantly; the fresh one replaces it when it arrives.
  const [items, setItems] = useState<Txn[] | undefined>(readCache<Txn[]>('review'));
  const [more, setMore] = useState(false);
  const [err, setErr] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [always, setAlwaysFor] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const v = version.value;

  const fetchPage = (offset: number) =>
    api.get<Txn[]>(
      `transactions?select=${LIST_FIELDS},sms_text&status=eq.review&direction=eq.debit&deleted_at=is.null&order=occurred_at.desc&limit=${PAGE}&offset=${offset}`,
    );

  useEffect(() => {
    let live = true;
    fetchPage(0)
      .then((r) => {
        if (!live) return;
        setItems(r);
        setMore(r.length === PAGE);
        setErr('');
      })
      .catch((e) => live && setErr(errText(e)));
    return () => {
      live = false;
    };
  }, [v]);

  useEffect(() => {
    if (items) writeCache('review', items.slice(0, PAGE));
  }, [items]);

  const loadMore = async () => {
    const r = await fetchPage(items?.length ?? 0);
    setItems([...(items ?? []), ...r]);
    setMore(r.length === PAGE);
  };

  /** Tag rows, remove them from the list straight away, and learn the payee. */
  const done = async (rows: Txn[], categoryId: number | 'reject') => {
    const ids = new Set(rows.map((r) => r.id));
    const before = items ?? [];
    let next = before.filter((t) => !ids.has(t.id));
    if (categoryId !== 'reject') {
      // Other pending payments to the same payee now suggest the same category.
      const keys = new Set(rows.map((r) => `${r.payee_key}|${r.direction}`));
      next = next.map((t) => (keys.has(`${t.payee_key}|${t.direction}`) ? { ...t, suggested_category_id: categoryId } : t));
    }
    setItems(next);
    setPicked(new Set());
    reviewCount.value = Math.max(0, reviewCount.value - rows.length);
    setBusy(true);
    try {
      if (categoryId === 'reject') {
        await reject(rows);
        showToast(rows.length === 1 ? 'Rejected — not counted anywhere' : `${rows.length} rejected`);
      } else {
        await categorize(rows, categoryId);
        for (const r of rows) if (always.has(r.id)) await setAlways(r, categoryId);
        const c = catMap.value.get(categoryId);
        showToast(rows.length === 1 ? `Saved as ${c?.emoji} ${c?.name}` : `${rows.length} saved as ${c?.emoji} ${c?.name}`);
      }
    } catch (e) {
      setItems(before);
      showToast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (set: Set<string>, id: string) => {
    const n = new Set(set);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  };

  const pickedRows = (items ?? []).filter((t) => picked.has(t.id));
  const pickedDirection = pickedRows[0]?.direction ?? 'debit';
  const mixed = pickedRows.some((t) => t.direction !== pickedDirection);

  return (
    <section class="screen">
      <header class="head">
        <h1>To review</h1>
        {items && items.length > 1 && (
          <button
            type="button"
            class="link"
            onClick={() => {
              setSelecting(!selecting);
              setPicked(new Set());
            }}
          >
            {selecting ? 'Cancel' : 'Select'}
          </button>
        )}
      </header>

      {err && <p class="error">{err}</p>}
      {!items && !err && <div class="skeleton" />}
      {items && items.length === 0 && (
        <p class="empty">
          All caught up ✓
          <br />
          New SMS payments will show up here.
        </p>
      )}

      <div class="cards">
        {items?.map((t) => {
          const acc = accMap.value.get(t.account_id);
          const text = t.description || t.sms_text;
          return (
            <article class={'rcard' + (picked.has(t.id) ? ' picked' : '')} key={t.id}>
              <div class="rcard-top" onClick={() => selecting && setPicked(toggle(picked, t.id))}>
                {selecting && <input type="checkbox" checked={picked.has(t.id)} aria-label="Select" />}
                <div class="rcard-main">
                  <div class="rcard-payee">{t.payee || 'Unknown payee'}</div>
                  <div class="rcard-meta">
                    {fmtShortDay(t.occurred_on)} · {fmtTime(t.occurred_at)} · {acc?.name} · {t.source === 'sms' ? 'SMS' : t.source === 'statement' ? 'Statement' : 'Manual'}
                  </div>
                </div>
                <div class="rcard-amt">
                  −{inr(t.amount)}
                </div>
              </div>
              {text && <div class="rcard-text">{text}</div>}
              {!selecting && (
                <>
                  <CategoryChips
                    direction={t.direction}
                    suggested={t.suggested_category_id}
                    onPick={(id) => done([t], id)}
                    limit={6}
                  />
                  <div class="rcard-actions">
                    {t.payee_key && (
                      <label class="always">
                        <input type="checkbox" checked={always.has(t.id)} onChange={() => setAlwaysFor(toggle(always, t.id))} />
                        Always for this payee
                      </label>
                    )}
                    <button type="button" class="link" onClick={() => (sheet.value = { txn: t })}>
                      Edit
                    </button>
                    <button type="button" class="link danger" onClick={() => done([t], 'reject')}>
                      Reject
                    </button>
                  </div>
                </>
              )}
            </article>
          );
        })}
      </div>

      {more && (
        <button type="button" class="btn ghost wide" onClick={loadMore}>
          Load more
        </button>
      )}

      {selecting && picked.size > 0 && (
        <div class="bulkbar">
          <div class="bulk-head">
            <b>{picked.size} selected</b>
            <button type="button" class="link danger" disabled={busy} onClick={() => done(pickedRows, 'reject')}>
              Reject all
            </button>
          </div>
          {mixed ? (
            <p class="hint">Pick only payments, or only money received, to tag them together.</p>
          ) : (
            <CategoryChips direction={pickedDirection} onPick={(id) => done(pickedRows, id)} limit={6} disabled={busy} />
          )}
        </div>
      )}
    </section>
  );
}
