-- Dashboard numbers: spending by category and monthly cash flow.
-- Same rules as the AI chat's get_spending_summary tool (supabase/functions/_shared/ai/tools.ts):
--   excluded transactions don't count; transfer categories (card payments, moving money between
--   your own accounts) don't count; income categories are income; expense categories are
--   spending, so refunds lower spending; uncategorized money out is spending and money in is
--   income. Pending transactions are included. Plaid sign: positive amount = money out.
-- security invoker: Row Level Security limits every row to the signed-in user.

-- get_spending_overview: totals and spending by category for a date range (inclusive).
create or replace function public.get_spending_overview(p_from date, p_to date)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with t as (
    select
      tx.amount,
      tx.category_id,
      c.name as category_name,
      c.icon as category_icon,
      case
        when tx.is_excluded then 'excluded'
        when c.kind = 'transfer' then 'transfer'
        when c.kind = 'income' then 'income'
        when c.kind = 'expense' then 'spending'
        when tx.amount >= 0 then 'spending'
        else 'income'
      end as flow
    from public.transactions tx
    left join public.categories c on c.id = tx.category_id
    where tx.user_id = (select auth.uid())
      and tx.removed_at is null
      and tx.date between p_from and least(p_to, p_from + 731)
  ),
  cats as (
    select category_id, coalesce(category_name, 'Uncategorized') as name, category_icon as icon,
           sum(amount) as amount, count(*) as n
    from t
    where flow = 'spending'
    group by category_id, category_name, category_icon
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'spending', coalesce((select sum(amount) from t where flow = 'spending'), 0),
    'income', coalesce((select -sum(amount) from t where flow = 'income'), 0),
    'transaction_count', (select count(*) from t where flow in ('spending', 'income')),
    'by_category', coalesce((
      select jsonb_agg(jsonb_build_object('category_id', category_id, 'name', name, 'icon', icon,
                                          'amount', amount, 'count', n) order by amount desc)
      from cats where amount > 0
    ), '[]'::jsonb)
  );
$$;

-- get_monthly_cash_flow: money in and out for each of the last p_months calendar months,
-- ending with the month that contains p_today (the user's own "today").
create or replace function public.get_monthly_cash_flow(p_today date, p_months int default 6)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with months as (
    select (date_trunc('month', p_today) - make_interval(months => g))::date as month_start
    from generate_series(0, least(greatest(p_months, 1), 24) - 1) g
  ),
  t as (
    select date_trunc('month', tx.date)::date as month_start, tx.amount,
           case
        when tx.is_excluded then 'excluded'
        when c.kind = 'transfer' then 'transfer'
        when c.kind = 'income' then 'income'
        when c.kind = 'expense' then 'spending'
        when tx.amount >= 0 then 'spending'
        else 'income'
      end as flow
    from public.transactions tx
    left join public.categories c on c.id = tx.category_id
    where tx.user_id = (select auth.uid())
      and tx.removed_at is null
      and tx.date >= (select min(month_start) from months)
      and tx.date <= p_today
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'month', m.month_start,
    'spending', coalesce((select sum(amount) from t where t.month_start = m.month_start and flow = 'spending'), 0),
    'income', coalesce((select -sum(amount) from t where t.month_start = m.month_start and flow = 'income'), 0)
  ) order by m.month_start), '[]'::jsonb)
  from months m;
$$;

revoke all on function public.get_spending_overview(date, date) from public, anon;
revoke all on function public.get_monthly_cash_flow(date, int) from public, anon;
grant execute on function public.get_spending_overview(date, date) to authenticated, service_role;
grant execute on function public.get_monthly_cash_flow(date, int) to authenticated, service_role;
