# Spend Khata

Personal daily expense book: bank + cash, one-tap categories, month report.
Web app (Preact + Vite) on GitHub Pages, data in your own Supabase project, opened with a 6-digit PIN.

## One-time Supabase setup

In the Supabase dashboard → **SQL Editor** → **New query**, run these in order:

1. **`supabase/01-schema.sql`** — paste the whole file, click **Run**. Creates the tables, PIN lock and rules.
2. **Your PIN** — run this line with your own 6 digits (it is stored only as a scrambled hash):
   ```sql
   select public.set_pin('your 6 digits here');
   ```
   Run the same line again any time to change or reset the PIN (it also locks every device).
3. *(Optional)* **`private/02-my-rules.sql`** — your account digits + self-transfer rule. Not in GitHub.
4. *(Optional)* **`private/seed-nov-2026.sql`** — your November 2026 statement as test data. Not in GitHub.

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

Push to a GitHub repo (branch `master`), then in the repo: **Settings → Pages → Source: GitHub Actions**.
`.github/workflows/deploy.yml` builds and publishes on every push. Site: `https://p-25.github.io/Spend-Khata/`.

## Never committed

`private/` (statements, seeds, SMS samples) and `local-stack/.env.local` are in `.gitignore`.

## Layout

| Path | What |
|---|---|
| `supabase/01-schema.sql` | Tables, PIN unlock, access rules, category suggestions, month report |
| `src/screens/` | Day (home), Review, Month, More (settings), TxnSheet (add/edit) |
| `src/store.ts` | Data loading, per-day cache, routing |
| `scripts/statement-to-sql.mjs` | ICICI statement → SQL (reused for the phase-2 cross-check) |
| `local-stack/` | Docker stand-in for Supabase, for testing |
