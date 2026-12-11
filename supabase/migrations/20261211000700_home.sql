-- 20261211000700_home.sql
-- Read-only functions behind the home screen. The AI chat's tools call the
-- same functions, so the app and the assistant always show the same numbers.
--
-- All of them are SECURITY INVOKER: they run as the calling user, so Row
-- Level Security limits every read to that user's own rows. They write
-- nothing.

-- ---------------------------------------------------------------------------
-- recurring_next_date: first date on or after p_from that a recurring item
-- with this anchor date and frequency falls on. Pure date math.
-- 'irregular' items have no pattern, so only the anchor itself counts.
-- ---------------------------------------------------------------------------

create or replace function public.recurring_next_date(p_anchor date, p_frequency text, p_from date)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  d    date := p_anchor;
  step interval;
  i    int := 0;
begin
  if p_anchor is null then
    return null;
  end if;
  if d >= p_from then
    return d;
  end if;

  step := case p_frequency
    when 'weekly'      then interval '7 days'
    when 'biweekly'    then interval '14 days'
    when 'semimonthly' then interval '15 days'   -- close enough for a forecast
    when 'monthly'     then interval '1 month'
    when 'quarterly'   then interval '3 months'
    when 'annual'      then interval '1 year'
    else null
  end;
  if step is null then
    return null;   -- irregular and in the past: no reliable next date
  end if;

  -- Step from the anchor (not from the last result) so the 31st of a month
  -- stays the 31st (or the month's last day), instead of drifting earlier.
  while d < p_from and i < 1000 loop
    i := i + 1;
    d := (p_anchor + step * i)::date;
  end loop;
  return d;
end;
$$;

-- ---------------------------------------------------------------------------
-- get_upcoming_bills: every expected bill and subscription charge between
-- p_from and p_to (inclusive). Weekly items can appear more than once.
-- ---------------------------------------------------------------------------

create or replace function public.get_upcoming_bills(p_from date, p_to date)
returns table (
  recurring_item_id uuid,
  name              text,
  kind              text,
  due_date          date,
  amount            numeric,
  account_id        uuid,
  user_confirmed    boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  with items as (
    select
      r.*,
      public.recurring_next_date(
        coalesce(r.next_due_date, r.last_date), r.frequency, p_from) as first_due,
      case r.frequency
        when 'weekly'      then interval '7 days'
        when 'biweekly'    then interval '14 days'
        when 'semimonthly' then interval '15 days'
        when 'monthly'     then interval '1 month'
        when 'quarterly'   then interval '3 months'
        when 'annual'      then interval '1 year'
      end as step
    from public.recurring_items r
    where r.user_id = (select auth.uid())
      and r.status = 'active'
      and r.kind in ('bill', 'subscription')
  )
  select
    i.id,
    coalesce(i.merchant_name, i.name),
    i.kind,
    occ.d,
    abs(coalesce(i.average_amount, i.last_amount, 0))::numeric(14,2),
    i.account_id,
    i.user_confirmed
  from items i
  cross join lateral (
    select (i.first_due + coalesce(i.step, interval '0') * n)::date as d
    from generate_series(0, case when i.step is null then 0 else 60 end) as n
  ) occ
  where i.first_due is not null
    and occ.d between p_from and p_to
  order by occ.d, 2;
$$;

-- ---------------------------------------------------------------------------
-- get_safe_to_spend: the home screen's headline number.
--
--   safe to spend = cash in counted accounts
--                 - bills and subscriptions due before the next payday
--                 - what goals need set aside for those days
--                 - the user's own buffer
--
-- GUESSES (to confirm with Jack):
--   * "Cash" is the available balance (falls back to current) of checking and
--     savings accounts marked include_in_safe_to_spend and not hidden.
--   * Next payday = the user's override if set, else the next date of their
--     detected income, else the last day of this month.
--   * Bills due on payday itself are counted (the conservative choice).
--   * Goals: each active goal's monthly amount, prorated by days to payday
--     (days / 30).
--   * Credit card spending is not subtracted on its own; the card payment
--     counts once it is detected as a bill.
--
-- Returns jsonb. All money is in dollars with 2 decimals. amount can be
-- negative; the app shows that calmly as "$0" plus the shortfall.
-- ---------------------------------------------------------------------------

create or replace function public.get_safe_to_spend()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  uid            uuid := (select auth.uid());
  prof           public.profiles;
  today          date;
  period_end     date;
  end_source     text;
  days_left      int;
  cash           numeric(14,2);
  counted        int;
  stale          int;
  bills_total    numeric(14,2);
  bills_json     jsonb;
  goals_total    numeric(14,2);
  buffer         numeric(14,2);
  amount         numeric(14,2);
  month_end      date;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select * into prof from public.profiles p where p.id = uid;
  today := (now() at time zone coalesce(prof.timezone, 'America/New_York'))::date;
  buffer := coalesce(prof.safe_to_spend_buffer, 0);

  -- Cash, and how many of those accounts need reconnecting (stale balances).
  select
    coalesce(sum(coalesce(a.available_balance, a.current_balance, 0)), 0),
    count(*),
    count(*) filter (where pi.status in ('login_required', 'revoked', 'error'))
  into cash, counted, stale
  from public.accounts a
  join public.plaid_items pi on pi.id = a.item_id
  where a.user_id = uid
    and a.include_in_safe_to_spend
    and not a.is_hidden;

  -- Next payday, strictly after today.
  if prof.next_payday_override is not null and prof.next_payday_override > today then
    period_end := prof.next_payday_override;
    end_source := 'payday_override';
  else
    select min(public.recurring_next_date(coalesce(r.next_due_date, r.last_date), r.frequency, today + 1))
    into period_end
    from public.recurring_items r
    where r.user_id = uid and r.status = 'active' and r.kind = 'income';
    if period_end is not null then
      end_source := 'income';
    end if;
  end if;

  if period_end is null then
    month_end := (date_trunc('month', today) + interval '1 month' - interval '1 day')::date;
    if month_end <= today then
      month_end := (date_trunc('month', today) + interval '2 months' - interval '1 day')::date;
    end if;
    period_end := month_end;
    end_source := 'month_end';
  end if;

  days_left := greatest(period_end - today, 1);

  select
    coalesce(sum(b.amount), 0),
    coalesce(jsonb_agg(jsonb_build_object(
      'recurring_item_id', b.recurring_item_id,
      'name', b.name,
      'due_date', b.due_date,
      'amount', b.amount) order by b.due_date, b.name), '[]'::jsonb)
  into bills_total, bills_json
  from public.get_upcoming_bills(today, period_end) b;

  select coalesce(sum(round(gp.monthly_amount_needed * days_left / 30.0, 2)), 0)
  into goals_total
  from public.goal_progress gp
  join public.goals g on g.id = gp.goal_id
  where g.user_id = uid and g.status = 'active' and gp.monthly_amount_needed is not null;

  amount := cash - bills_total - goals_total - buffer;

  return jsonb_build_object(
    'amount',            case when counted = 0 then null else amount end,
    'cash',              cash,
    'bills_due',         bills_total,
    'goal_set_aside',    goals_total,
    'buffer',            buffer,
    'period_end',        period_end,
    'period_end_source', end_source,
    'days_left',         days_left,
    'per_day',           case when counted = 0 then null
                              else round(greatest(amount, 0) / days_left, 2) end,
    'bills',             bills_json,
    'accounts_counted',  counted,
    'stale_accounts',    stale,
    'as_of',             today
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- get_net_worth: today's assets minus debts from live balances, plus the
-- nightly snapshots for the trend line.
-- Assets = depository + investment; debts = credit + loan. Hidden accounts
-- still count: hiding tidies lists, it doesn't make a debt go away.
-- ---------------------------------------------------------------------------

create or replace function public.get_net_worth(p_days int default 90)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with acct as (
    select a.type, coalesce(a.current_balance, 0) as bal
    from public.accounts a
    where a.user_id = (select auth.uid())
  ),
  totals as (
    select
      coalesce(sum(bal) filter (where type in ('depository', 'investment')), 0) as assets,
      coalesce(sum(abs(bal)) filter (where type in ('credit', 'loan')), 0) as liabilities,
      count(*) as n
    from acct
  ),
  history as (
    select coalesce(jsonb_agg(jsonb_build_object('as_of', s.as_of, 'net_worth', s.net_worth)
                              order by s.as_of), '[]'::jsonb) as points
    from public.net_worth_snapshots s
    where s.user_id = (select auth.uid())
      and s.as_of >= current_date - least(greatest(p_days, 1), 3650)
  )
  select jsonb_build_object(
    'assets', t.assets,
    'liabilities', t.liabilities,
    'net_worth', t.assets - t.liabilities,
    'accounts_counted', t.n,
    'history', h.points
  )
  from totals t, history h;
$$;

revoke all on function public.recurring_next_date(date, text, date) from public, anon;
revoke all on function public.get_upcoming_bills(date, date) from public, anon;
revoke all on function public.get_safe_to_spend() from public, anon;
revoke all on function public.get_net_worth(int) from public, anon;
grant execute on function public.recurring_next_date(date, text, date) to authenticated, service_role;
grant execute on function public.get_upcoming_bills(date, date) to authenticated, service_role;
grant execute on function public.get_safe_to_spend() to authenticated, service_role;
grant execute on function public.get_net_worth(int) to authenticated, service_role;
