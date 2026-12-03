import { useEffect } from 'preact/hooks';
import { errText } from './api';
import { Lazy, Nav, ToastBar } from './components/ui';
import { Day } from './screens/Day';
import { Pin } from './screens/Pin';
import { Review } from './screens/Review';
import { TxnSheet } from './screens/TxnSheet';
import { configurePhone } from './phone';
import { token } from './session';
import { bootstrap, ready, route, sheet, showToast } from './store';

// Month (charts) and More (settings) download only when first opened.
const loadMonth = () => import('./screens/Month');
const loadMore = () => import('./screens/More');

export function App() {
  if (!token.value) return <Pin />;
  return <Shell />;
}

function Shell() {
  useEffect(() => {
    bootstrap()
      .then(() => {
        configurePhone();
        // Fetch the Month and More screens quietly so those tabs open without a pause.
        setTimeout(() => Promise.all([loadMonth(), loadMore()]).catch(() => {}), 1500);
      })
      .catch((e) => showToast(errText(e)));
  }, []);

  if (!ready.value) return <div class="loading full">Loading…</div>;

  const r = route.value;
  const s = sheet.value;
  return (
    <div class="shell">
      <main>
        {r.name === 'day' && <Day date={r.date} />}
        {r.name === 'review' && <Review />}
        {r.name === 'month' && <Lazy load={loadMonth} props={{ month: r.month }} />}
        {r.name === 'more' && <Lazy load={loadMore} props={{}} />}
      </main>
      {r.name !== 'more' && (
        <button
          type="button"
          class="fab"
          aria-label="Add transaction"
          onClick={() => (sheet.value = { date: r.name === 'day' ? r.date : undefined })}
        >
          +
        </button>
      )}
      <Nav />
      {s && <TxnSheet key={s.txn?.id ?? 'new'} txn={s.txn} date={s.date} />}
      <ToastBar />
    </div>
  );
}
