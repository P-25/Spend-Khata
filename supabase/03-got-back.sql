-- Spend Khata · update 3 (2026-12-02): expense-only report + "got money back".
-- Run once in Supabase → SQL Editor (safe to run again). Already included in 01-schema.sql for new setups.
--
-- got_back: money returned for a payment in the same month (e.g. you paid ₹1,000 for a friend
-- on the 5th and they paid you back on the 20th). The month counts amount − got_back.
-- If it comes back in a later month you leave this at 0: it stays that month's spending.

alter table public.transactions add column if not exists got_back numeric(12, 2) not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'transactions_got_back_ok') then
    alter table public.transactions
      add constraint transactions_got_back_ok check (got_back >= 0 and got_back <= amount);
  end if;
end $$;

-- Month report: this month's spending only (1st to last day), net of money got back.
-- Money received, income and cash-in-hand are no longer reported.
create or replace function public.month_summary(p_month date) returns json
language sql stable as $$
with b as (
  select date_trunc('month', p_month)::date as m0,
         (date_trunc('month', p_month) + interval '1 month')::date as m1
),
spend as (
  select t.category_id, t.payee, t.occurred_on, t.one_off, t.status, t.account_id,
         t.amount - t.got_back as amt
    from public.transactions t
    left join public.categories c on c.id = t.category_id
    cross join b
   where t.deleted_at is null and t.status <> 'rejected' and t.direction = 'debit'
     and coalesce(c.kind, 'expense') = 'expense'
     and t.occurred_on >= b.m0 and t.occurred_on < b.m1
)
select json_build_object(
  'total',      coalesce((select sum(amt) from spend), 0),
  'one_off',    coalesce((select sum(amt) from spend where one_off), 0),
  'count',      (select count(*) from spend),
  'unreviewed', (select count(*) from spend where status = 'review'),
  'by_category', coalesce((
      select json_agg(x order by x.total desc nulls last) from (
        select category_id, sum(amt) as total, count(*) as n
          from spend group by category_id having sum(amt) > 0) x), '[]'::json),
  'by_account', coalesce((
      select json_agg(x) from (
        select account_id, sum(amt) as total from spend group by account_id) x), '[]'::json),
  'top_payees', coalesce((
      select json_agg(x) from (
        select payee, sum(amt) as total, count(*) as n
          from spend where payee is not null
         group by payee having sum(amt) > 0 order by 2 desc limit 8) x), '[]'::json),
  'daily', coalesce((
      select json_object_agg(occurred_on, total) from (
        select occurred_on, sum(amt) as total from spend group by occurred_on having sum(amt) > 0) x), '{}'::json)
);
$$;

notify pgrst, 'reload schema';
