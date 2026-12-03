# Spend Khata

Personal daily expense book: bank + cash spending only (money received is not tracked), one-tap categories, month report.
Web app (Preact + Vite) on GitHub Pages, data in your own Supabase project, opened with a 6-digit PIN.

## One-time Supabase setup

In the Supabase dashboard → **SQL Editor** → **New query**, run these in order:

1. **`supabase/01-schema.sql`** — paste the whole file, click **Run**. Creates the tables, PIN lock and rules.
2. **Your PIN** — run this line with your own 6 digits (it is stored only as a scrambled hash):
   ```sql
   select public.set_pin('your 6 digits here');
   ```
   Run the same line again any time to change or reset the PIN (it also locks every device).
3. **`supabase/03-got-back.sql`** — expense-only month report + "got money back" (only if you ran step 1 before 2 Dec 2026; new setups already have it).
4. *(Optional)* **`private/02-my-rules.sql`** — your account digits + self-transfer rule. Not in GitHub.
5. *(Optional)* **`private/seed-nov-2026.sql`** — your November 2026 statement as test data. Not in GitHub.

Wrong PINs: 5 tries, then entry locks for 15 min, doubling each time (max 24 h).

## Run it

```powershell
npm install
npm run local-db      # local Postgres + API in Docker (test copy, not your real data)
npm run dev           # http://localhost:5173 — uses the local test database
```

`npm run build` makes the GitHub Pages version in `dist/`, pointed at your real Supabase (`.env.production`).
The publishable key in `.env.production` is meant to be public: without a PIN session it can't read anything.

## Deploy (GitHub Pages)

**Off for now** (the repo is private; Pages on a private repo needs a paid plan). `.github/workflows/deploy.yml` only runs when started by hand.
To publish: **Settings → Pages → Source: GitHub Actions**, then **Actions → Deploy to GitHub Pages → Run workflow**. Site: `https://p-25.github.io/Spend-Khata/`.

## Android app (bank SMS → notification)

Built in the cloud by `.github/workflows/android.yml` (no Android Studio needed). Each push that touches the app
publishes a release; the newest APK is always at
`https://github.com/P-25/Spend-Khata/releases/latest/download/spend-khata.apk`.

- **Signing (one time):** repo **Settings → Secrets and variables → Actions → New repository secret**:
  `ANDROID_KEYSTORE_B64` = contents of `private/spendkhata.jks.b64`,
  `ANDROID_KEYSTORE_PASSWORD` = the value in `private/android-keystore-password.txt`.
  Back up `private/spendkhata.jks` + password: without them, future versions can't install over the current one.
  Without the secrets the build makes a debug APK instead.
- **On the phone:** install the APK, unlock with your PIN, then **More → Bank SMS on this phone** → Allow SMS and
  notifications. If Android says *Restricted setting*: App info → ⋮ → *Allow restricted settings*.
  Your ICICI account needs its last digits set under **Accounts**.
- Only ICICI savings-account debit SMS are read (`IciciSms.java`, same rules as `src/sms/icici.ts`; both are tested
  against `tests/sms-fixtures.json`: `npm test`, `npm run test:java`). Every other SMS, OTPs included, is dropped on the phone.
- Offline or locked: the debit waits on the phone and is sent the next time the app is opened or another debit arrives.

## Never committed

`private/` (statements, seeds, SMS samples, signing key) and `local-stack/.env.local` are in `.gitignore`.

## Layout

| Path | What |
|---|---|
| `supabase/01-schema.sql` | Tables, PIN unlock, access rules, category suggestions, month report |
| `src/screens/` | Day (home), Review, Month, More (settings), TxnSheet (add/edit) |
| `src/store.ts` | Data loading, per-day cache, routing |
| `scripts/statement-to-sql.mjs` | ICICI statement → SQL (reused for the phase-2 cross-check) |
| `local-stack/` | Docker stand-in for Supabase, for testing |
