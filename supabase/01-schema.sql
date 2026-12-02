-- Spend Khata — database schema.
-- Run once in Supabase: SQL Editor → New query → paste this whole file → Run.
-- Safe to run again: it only creates what is missing and replaces functions.
--
-- Security model (no login, PIN only):
--   * The publishable/anon key is public (it ships inside the web app).
--   * Every table only answers requests that carry a valid session token
--     in the `x-khata-session` header. Tokens come from unlock(pin).
--   * The PIN is stored as a bcrypt hash; 5 wrong tries lock entry, and each
--     lock doubles (15 min, 30 min, 1 h … up to 24 h).

create extension if not exists pgcrypto with schema extensions;

-- ───────────────────────── PIN + sessions (never exposed) ─────────────────────────

create table if not exists public.app_lock (
  id smallint primary key default 1 check (id = 1),
  pin_hash text,
  failed_attempts smallint not null default 0,
  lock_level smallint not null default 0,
  locked_until timestamptz
);
insert into public.app_lock (id) values (1) on conflict do nothing;

create table if not exists public.app_sessions (
  token_hash text primary key,
  device text not null default 'web',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

alter table public.app_lock enable row level security;
alter table public.app_sessions enable row level security;
revoke all on public.app_lock, public.app_sessions from anon, authenticated;

-- Hash of the token sent in the request header ('' when absent).
create or replace function public.request_token_hash() returns text
language sql stable security definer set search_path = public, extensions as $$
  select encode(extensions.digest(coalesce(
    nullif(current_setting('request.headers', true), '')::json ->> 'x-khata-session', ''), 'sha256'), 'hex');
$$;

-- Used by every policy: true, or an error that makes the app show the PIN screen.
create or replace function public.require_session() returns boolean
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if exists (select 1 from public.app_sessions
             where token_hash = public.request_token_hash() and expires_at > now()) then
    return true;
  end if;
  raise exception 'Spend Khata is locked' using errcode = '42501', hint = 'Unlock with your PIN';
end $$;

create or replace function public.ping() returns boolean
language sql stable as $$ select public.require_session(); $$;

create or replace function public.unlock(p_pin text, p_device text default 'web') returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  l public.app_lock;
  v_token text;
  v_until timestamptz;
begin
  select * into l from public.app_lock where id = 1 for update;
  if l.pin_hash is null then
    return json_build_object('ok', false, 'error', 'no_pin');
  end if;
  if l.locked_until is not null and l.locked_until > now() then
    return json_build_object('ok', false, 'error', 'locked', 'until', l.locked_until);
  end if;

  if p_pin is null or p_pin !~ '^\d{6}$' or extensions.crypt(p_pin, l.pin_hash) <> l.pin_hash then
    if l.failed_attempts + 1 >= 5 then
      v_until := now() + least(interval '15 minutes' * power(2, l.lock_level), interval '24 hours');
      update public.app_lock
         set failed_attempts = 0, lock_level = least(l.lock_level + 1, 10), locked_until = v_until
       where id = 1;
      return json_build_object('ok', false, 'error', 'locked', 'until', v_until);
    end if;
    update public.app_lock set failed_attempts = l.failed_attempts + 1 where id = 1;
    return json_build_object('ok', false, 'error', 'wrong_pin', 'left', 4 - l.failed_attempts);
  end if;

  update public.app_lock set failed_attempts = 0, lock_level = 0, locked_until = null where id = 1;
  delete from public.app_sessions where expires_at < now();
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.app_sessions (token_hash, device, expires_at)
  values (encode(extensions.digest(v_token, 'sha256'), 'hex'),
          case when p_device = 'phone' then 'phone' else 'web' end,
          now() + case when p_device = 'phone' then interval '365 days' else interval '12 hours' end);
  return json_build_object('ok', true, 'token', v_token);
end $$;

create or replace function public.lock() returns void
language sql security definer set search_path = public, extensions as $$
  delete from public.app_sessions where token_hash = public.request_token_hash();
$$;

-- Set or change the PIN. Only runnable from the SQL Editor, never from the app.
--   select public.set_pin('123456');
create or replace function public.set_pin(p_pin text) returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_pin is null or p_pin !~ '^\d{6}$' then
    raise exception 'PIN must be exactly 6 digits';
  end if;
  update public.app_lock
     set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 10)),
         failed_attempts = 0, lock_level = 0, locked_until = null
   where id = 1;
  delete from public.app_sessions;
  return 'PIN saved. Every device is locked and must unlock with the new PIN.';
end $$;

-- ───────────────────────── Data tables ─────────────────────────

create table if not exists public.accounts (
  id smallint generated by default as identity primary key,
  name text not null unique,
  kind text not null check (kind in ('bank', 'cash')),
  last_digits text,
  sort smallint not null default 0,
  archived boolean not null default false
);

create table if not exists public.categories (
  id smallint generated by default as identity primary key,
  name text not null unique,
  emoji text not null default '•',
  -- expense: counts as spending · income: money earned/received · transfer: neither
  kind text not null check (kind in ('expense', 'income', 'transfer')),
  -- 'in'  = money goes into the Cash wallet (Got cash, on a bank debit)
  -- 'out' = money leaves the Cash wallet (Gave cash, on a bank credit)
  cash_flow text check (cash_flow in ('in', 'out')),
  uses integer not null default 0,
  sort smallint not null default 0,
  archived boolean not null default false
);

create table if not exists public.payee_rules (
  payee_key text not null,
  direction text not null check (direction in ('debit', 'credit')),
  category_id smallint not null references public.categories (id) on delete cascade,
  always boolean not null default false,
  uses integer not null default 1,
  updated_at timestamptz not null default now(),
  primary key (payee_key, direction)
);

create table if not exists public.keyword_rules (
  id smallint generated by default as identity primary key,
  pattern text not null,              -- case-insensitive regex on payee + description
  category_id smallint not null references public.categories (id) on delete cascade,
  direction text check (direction in ('debit', 'credit')),
  auto_confirm boolean not null default false,
  priority smallint not null default 100
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  account_id smallint not null references public.accounts (id),
  direction text not null check (direction in ('debit', 'credit')),
  amount numeric(12, 2) not null check (amount > 0),
  occurred_on date not null,
  occurred_at timestamptz not null default now(),
  payee text,
  payee_key text,
  description text,
  category_id smallint references public.categories (id),
  suggested_category_id smallint references public.categories (id),
  status text not null default 'review' check (status in ('review', 'confirmed', 'rejected')),
  one_off boolean not null default false,
  note text,
  source text not null default 'manual' check (source in ('sms', 'manual', 'statement')),
  upi_ref text,
  bank_ref text,
  original_amount numeric(12, 2),
  sms_text text,
  sms_sender text,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tx_day on public.transactions (occurred_on, occurred_at desc) where deleted_at is null;
create index if not exists tx_review on public.transactions (occurred_at desc) where status = 'review' and deleted_at is null;
create index if not exists tx_category on public.transactions (category_id, occurred_on) where deleted_at is null;
create unique index if not exists tx_upi_ref on public.transactions (account_id, upi_ref)
  where upi_ref is not null and deleted_at is null;

-- ───────────────────────── Category suggestions + payee memory ─────────────────────────

create or replace function public.tx_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_text text;
begin
  new.updated_at := now();
  if new.payee is not null and (tg_op = 'INSERT' or new.payee is distinct from old.payee) then
    new.payee_key := lower(btrim(regexp_replace(new.payee, '\s+', ' ', 'g')));
  end if;

  if tg_op = 'INSERT' then
    if new.original_amount is null and new.source <> 'manual' then
      new.original_amount := new.amount;
    end if;

    if new.category_id is not null then
      if new.status = 'review' and new.source = 'manual' then new.status := 'confirmed'; end if;
      return new;
    end if;

    -- 1. what you picked last time for this payee
    select p.category_id, p.always into r
      from public.payee_rules p join public.categories c on c.id = p.category_id
     where p.payee_key = new.payee_key and p.direction = new.direction and not c.archived;
    if found then
      new.suggested_category_id := r.category_id;
      if r.always then new.category_id := r.category_id; new.status := 'confirmed'; end if;
      return new;
    end if;

    -- 2. keyword rules (Rapido → Taxi, CASH WDL → Got cash, …)
    v_text := coalesce(new.payee, '') || ' ' || coalesce(new.description, '');
    select k.category_id, k.auto_confirm into r
      from public.keyword_rules k join public.categories c on c.id = k.category_id
     where v_text ~* k.pattern and (k.direction is null or k.direction = new.direction) and not c.archived
     order by k.priority, k.id
     limit 1;
    if found then
      new.suggested_category_id := r.category_id;
      if r.auto_confirm then new.category_id := r.category_id; new.status := 'confirmed'; end if;
    end if;
  end if;
  return new;
end $$;

create or replace function public.tx_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'confirmed' and new.category_id is not null and new.deleted_at is null
     and (tg_op = 'INSERT' or old.category_id is distinct from new.category_id or old.status is distinct from new.status) then
    update public.categories set uses = uses + 1 where id = new.category_id;
    if new.payee_key is not null and new.payee_key <> '' then
      insert into public.payee_rules (payee_key, direction, category_id)
      values (new.payee_key, new.direction, new.category_id)
      on conflict (payee_key, direction) do update
        set category_id = excluded.category_id, uses = public.payee_rules.uses + 1, updated_at = now();
    end if;
  end if;
  return null;
end $$;

drop trigger if exists tx_before on public.transactions;
create trigger tx_before before insert or update on public.transactions
  for each row execute function public.tx_before();
drop trigger if exists tx_after on public.transactions;
create trigger tx_after after insert or update on public.transactions
  for each row execute function public.tx_after();

-- ───────────────────────── Month report (one call, ~2 KB) ─────────────────────────

create or replace function public.month_summary(p_month date) returns json
language sql stable as $$
with b as (
  select date_trunc('month', p_month)::date as m0,
         (date_trunc('month', p_month) + interval '1 month')::date as m1,
         (date_trunc('month', p_month) - interval '1 month')::date as p0
),
t as (
  select t.*, c.kind as ckind, (t.occurred_on >= b.m0) as cur
    from public.transactions t
    left join public.categories c on c.id = t.category_id
    cross join b
   where t.deleted_at is null and t.status <> 'rejected'
     and t.occurred_on >= b.p0 and t.occurred_on < b.m1
),
spend as (
  select * from t where direction = 'debit' and coalesce(ckind, 'expense') = 'expense'
)
select json_build_object(
  'total',      coalesce((select sum(amount) from spend where cur), 0),
  'prev_total', coalesce((select sum(amount) from spend where not cur), 0),
  'one_off',    coalesce((select sum(amount) from spend where cur and one_off), 0),
  'count',      (select count(*) from spend where cur),
  'unreviewed', (select count(*) from t where cur and status = 'review'),
  'income',     coalesce((select sum(amount) from t where cur and direction = 'credit' and ckind = 'income'), 0),
  'by_category', coalesce((
      select json_agg(x order by x.total desc nulls last) from (
        select category_id,
               coalesce(sum(amount) filter (where cur), 0) as total,
               coalesce(sum(amount) filter (where not cur), 0) as prev,
               count(*) filter (where cur) as n
          from spend group by category_id) x), '[]'::json),
  'by_account', coalesce((
      select json_agg(x) from (
        select account_id, sum(amount) as total from spend where cur group by account_id) x), '[]'::json),
  'top_payees', coalesce((
      select json_agg(x) from (
        select payee, sum(amount) as total, count(*) as n
          from spend where cur and payee is not null
         group by payee order by 2 desc limit 8) x), '[]'::json),
  'daily', coalesce((
      select json_object_agg(occurred_on, total) from (
        select occurred_on, sum(amount) as total from spend where cur group by occurred_on) x), '{}'::json),
  'cash_balance', (
      select coalesce(sum(case
               when a.kind = 'cash' and t2.direction = 'credit' then t2.amount
               when a.kind = 'cash' and t2.direction = 'debit'  then -t2.amount
               when a.kind = 'bank' and c2.cash_flow = 'in'     then t2.amount
               when a.kind = 'bank' and c2.cash_flow = 'out'    then -t2.amount
               else 0 end), 0)
        from public.transactions t2
        join public.accounts a on a.id = t2.account_id
        left join public.categories c2 on c2.id = t2.category_id
       where t2.deleted_at is null and t2.status = 'confirmed')
);
$$;

-- ───────────────────────── Access rules ─────────────────────────

do $$
declare t text;
begin
  foreach t in array array['accounts', 'categories', 'payee_rules', 'keyword_rules', 'transactions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists pin_session on public.%I', t);
    execute format('create policy pin_session on public.%I for all to anon, authenticated '
                   'using ((select public.require_session())) with check ((select public.require_session()))', t);
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
  end loop;
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.request_token_hash(), public.require_session(), public.ping(),
  public.unlock(text, text), public.lock(), public.month_summary(date) to anon, authenticated;

-- ───────────────────────── Starting data ─────────────────────────

insert into public.accounts (name, kind, sort) values
  ('ICICI', 'bank', 1),
  ('Cash', 'cash', 9)
on conflict (name) do nothing;

insert into public.categories (name, emoji, kind, cash_flow, sort) values
  ('Taxi',             '🚕', 'expense',  null,  1),
  ('Food',             '🍔', 'expense',  null,  2),
  ('Groceries',        '🛒', 'expense',  null,  3),
  ('Office Expense',   '💼', 'expense',  null,  4),
  ('Bills & Recharge', '📱', 'expense',  null,  5),
  ('Home',             '🏠', 'expense',  null,  6),
  ('Family & Gifts',   '🎁', 'expense',  null,  7),
  ('Health',           '💊', 'expense',  null,  8),
  ('Shopping',         '🛍️', 'expense',  null,  9),
  ('Entertainment',    '🎬', 'expense',  null, 10),
  ('Card bill',        '💳', 'expense',  null, 11),
  ('Other',            '❔', 'expense',  null, 12),
  ('Got cash',         '💵', 'transfer', 'in', 20),
  ('Gave cash',        '🪙', 'transfer', 'out', 21),
  ('Self transfer',    '🔁', 'transfer', null, 22),
  ('Savings',          '📈', 'transfer', null, 23),
  ('Income',           '💰', 'income',   null, 30),
  ('Money received',   '📥', 'income',   null, 31),
  ('Refund',           '↩️', 'income',   null, 32)
on conflict (name) do nothing;

insert into public.keyword_rules (pattern, category_id, direction, auto_confirm, priority)
select r.pattern, c.id, r.direction, r.auto_confirm, r.priority
  from (values
    ('CASH WDL|\yATM\y',                                         'Got cash',         'debit',  true,  1),
    ('GROWW|ZERODHA|To RD Ac|Closure Proceeds|MUTUAL FUND',      'Savings',          null,     true,  2),
    ('CC BillPay|CREDIT CARD|CRED CLUB',                         'Card bill',        'debit',  false, 5),
    ('RAPIDO|\yUBER\y|\yOLA\y|ROPPEN',                           'Taxi',             'debit',  false, 10),
    ('SWIGGY|ZOMATO|JUBILANT|DOMINO|PIZZA|BAKERY|SWEETS|CAFE|RESTAURANT|DHABA|HALDIRAM|BIKANER', 'Food', 'debit', false, 20),
    ('BLINKIT|ZEPTO|BIGBASKET|INSTAMART|KIRANA|DMART|GROCERY|GENERAL STORE', 'Groceries', 'debit', false, 20),
    ('\yJIO\y|AIRTEL|VODAFONE|\yBSNL\y|ELECTRICITY|NETFLIX|GOOGLE PLA|SPOTIFY|HOTSTAR|YOUTUBE', 'Bills & Recharge', 'debit', false, 20),
    ('BOOKMYSHOW|\yPVR\y|\yINOX\y',                              'Entertainment',    'debit',  false, 20),
    ('PHARMA|MEDICAL|CHEMIST|HOSPITAL|CLINIC|APOLLO',            'Health',          'debit',  false, 30),
    ('AMAZON|FLIPKART|MYNTRA|MEESHO|\yAJIO\y',                   'Shopping',         'debit',  false, 50),
    ('REFUND|REVERSAL|REVERSED',                                 'Refund',           'credit', false, 10)
  ) as r(pattern, category, direction, auto_confirm, priority)
  join public.categories c on c.name = r.category
 where not exists (select 1 from public.keyword_rules);

notify pgrst, 'reload schema';
