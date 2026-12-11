-- home_test.sql
-- Checks for the home screen functions (get_safe_to_spend, get_upcoming_bills,
-- get_net_worth). Run after all migrations, as a superuser:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/home_test.sql
-- One transaction, rolled back. Fake data only.

begin;

-- recurring_next_date is pure date math.
do $$ begin
  if public.recurring_next_date('2026-01-31', 'monthly', '2026-02-01') <> '2026-02-28' then raise exception 'FAIL h1: month end'; end if;
  if public.recurring_next_date('2026-01-31', 'monthly', '2026-03-01') <> '2026-03-31' then raise exception 'FAIL h1: no drift'; end if;
  if public.recurring_next_date('2026-01-01', 'weekly', '2026-01-09') <> '2026-01-15' then raise exception 'FAIL h1: weekly'; end if;
  if public.recurring_next_date('2026-01-01', 'irregular', '2026-01-09') is not null then raise exception 'FAIL h1: irregular'; end if;
  if public.recurring_next_date('2026-02-01', 'irregular', '2026-01-09') <> '2026-02-01' then raise exception 'FAIL h1: future anchor'; end if;
  raise notice 'ok h1 - recurring_next_date';
end $$;

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a@example.test'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b@example.test');

-- Pin "today" by putting both users in UTC and computing relative dates.
update public.profiles set timezone = 'UTC', safe_to_spend_buffer = 50 where id = 'aaaaaaaa-0000-0000-0000-000000000001';
update public.profiles set timezone = 'UTC' where id = 'bbbbbbbb-0000-0000-0000-000000000002';

insert into public.plaid_items (id, user_id, plaid_item_id, institution_name, status) values
  ('aaaaaaaa-1111-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'item-a', 'Test Bank', 'active'),
  ('aaaaaaaa-1111-0000-0000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000001', 'item-a2', 'Old Bank', 'login_required'),
  ('bbbbbbbb-1111-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'item-b', 'Test Bank', 'active');

insert into public.accounts (id, user_id, item_id, plaid_account_id, name, type, subtype,
                             current_balance, available_balance, include_in_safe_to_spend, is_hidden) values
  -- A: checking counts (available 1200), savings counts (300), hidden checking doesn't,
  -- stale checking on a broken item counts (100), card and loan don't.
  ('aaaaaaaa-2222-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-1111-0000-0000-000000000001', 'a-chk', 'Checking', 'depository', 'checking', 1250, 1200, true, false),
  ('aaaaaaaa-2222-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-1111-0000-0000-000000000001', 'a-sav', 'Savings', 'depository', 'savings', 300, null, true, false),
  ('aaaaaaaa-2222-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-1111-0000-0000-000000000001', 'a-hid', 'Hidden', 'depository', 'checking', 999, 999, true, true),
  ('aaaaaaaa-2222-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-1111-0000-0000-000000000001', 'a-card', 'Card', 'credit', 'credit card', 400, null, false, false),
  ('aaaaaaaa-2222-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-1111-0000-0000-000000000001', 'a-loan', 'Car loan', 'loan', 'auto', 5000, null, false, false),
  ('aaaaaaaa-2222-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-1111-0000-0000-000000000009', 'a-old', 'Old checking', 'depository', 'checking', 100, null, true, false),
  ('bbbbbbbb-2222-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'bbbbbbbb-1111-0000-0000-000000000002', 'b-chk', 'Checking', 'depository', 'checking', 90000, 90000, true, false);

-- A: paid every 14 days, next payday in 10 days.
insert into public.recurring_items (user_id, kind, name, frequency, average_amount, next_due_date) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'income', 'Paycheck', 'biweekly', -2000, current_date + 10),
  -- Bills: weekly gym (due today+2, +9; +16 is after payday) = 2 x 10
  ('aaaaaaaa-0000-0000-0000-000000000001', 'subscription', 'Gym', 'weekly', 10, current_date + 2),
  -- rent due on payday counts (conservative)
  ('aaaaaaaa-0000-0000-0000-000000000001', 'bill', 'Rent', 'monthly', 800, current_date + 10),
  -- phone with a stale next_due_date 25 days ago -> rolls forward a month, still before payday
  ('aaaaaaaa-0000-0000-0000-000000000001', 'bill', 'Phone', 'monthly', 60, current_date - 25),
  -- after payday: not counted
  ('aaaaaaaa-0000-0000-0000-000000000001', 'bill', 'Insurance', 'monthly', 100, current_date + 11);
insert into public.recurring_items (user_id, kind, name, frequency, average_amount, next_due_date, status) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'bill', 'Cancelled thing', 'monthly', 500, current_date + 1, 'cancelled');
-- B's bill must never reach A.
insert into public.recurring_items (user_id, kind, name, frequency, average_amount, next_due_date) values
  ('bbbbbbbb-0000-0000-0000-000000000002', 'bill', 'B rent', 'monthly', 3000, current_date + 1);

-- A goal: 3000 target, 0 saved, 10 months -> 300/month -> 10 days = 100.00
insert into public.goals (user_id, name, target_amount, target_date) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Emergency fund', 3000, (current_date + interval '10 months')::date);

insert into public.net_worth_snapshots (user_id, as_of, assets, liabilities) values
  ('aaaaaaaa-0000-0000-0000-000000000001', current_date - 30, 2000, 5600),
  ('aaaaaaaa-0000-0000-0000-000000000001', current_date - 1, 2500, 5400),
  ('bbbbbbbb-0000-0000-0000-000000000002', current_date - 1, 90000, 0);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';

-- h2. Safe to spend for A:
--   cash 1200 + 300 + 100 = 1600 (hidden excluded, available preferred)
--   bills 10 + 10 + 60 + 800 = 880; goals 100; buffer 50 -> 570; per day 57
do $$ declare r jsonb; begin
  r := public.get_safe_to_spend();
  if (r->>'cash')::numeric <> 1600 then raise exception 'FAIL h2: cash %', r; end if;
  if (r->>'bills_due')::numeric <> 880 then raise exception 'FAIL h2: bills %', r; end if;
  if jsonb_array_length(r->'bills') <> 4 then raise exception 'FAIL h2: bill rows %', r->'bills'; end if;
  if (r->>'goal_set_aside')::numeric <> 100 then raise exception 'FAIL h2: goals %', r; end if;
  if (r->>'buffer')::numeric <> 50 then raise exception 'FAIL h2: buffer'; end if;
  if (r->>'amount')::numeric <> 570 then raise exception 'FAIL h2: amount %', r; end if;
  if (r->>'per_day')::numeric <> 57 then raise exception 'FAIL h2: per_day %', r; end if;
  if r->>'period_end_source' <> 'income' or (r->>'days_left')::int <> 10 then raise exception 'FAIL h2: period %', r; end if;
  if (r->>'accounts_counted')::int <> 3 or (r->>'stale_accounts')::int <> 1 then raise exception 'FAIL h2: counts %', r; end if;
  raise notice 'ok h2 - safe to spend = 570.00 with bills, goals and buffer';
end $$;

-- h3. Net worth for A: assets 1250+300+999+100 = 2649, debts 400+5000 = 5400.
do $$ declare r jsonb; begin
  r := public.get_net_worth(90);
  if (r->>'assets')::numeric <> 2649 or (r->>'liabilities')::numeric <> 5400 then raise exception 'FAIL h3: %', r; end if;
  if (r->>'net_worth')::numeric <> -2751 then raise exception 'FAIL h3: net %', r; end if;
  if jsonb_array_length(r->'history') <> 2 then raise exception 'FAIL h3: history leaks or missing %', r->'history'; end if;
  raise notice 'ok h3 - net worth from live balances, own snapshots only';
end $$;

-- h4. Payday override wins; no income and no override falls back to month end.
reset role;
update public.profiles set next_payday_override = current_date + 3 where id = 'aaaaaaaa-0000-0000-0000-000000000001';
set local role authenticated;
do $$ declare r jsonb; begin
  r := public.get_safe_to_spend();
  if r->>'period_end_source' <> 'payday_override' or (r->>'days_left')::int <> 3 then raise exception 'FAIL h4: %', r; end if;
  -- gym at +2 only -> 10 bills; goals 300*3/30 = 30; 1600-10-30-50 = 1510
  if (r->>'amount')::numeric <> 1510 then raise exception 'FAIL h4: amount %', r; end if;
  raise notice 'ok h4 - payday override';
end $$;

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-0000-0000-000000000002","role":"authenticated"}';
do $$ declare r jsonb; begin
  r := public.get_safe_to_spend();
  if r->>'period_end_source' <> 'month_end' then raise exception 'FAIL h5: %', r; end if;
  if (r->>'amount')::numeric <> 87000 then raise exception 'FAIL h5: B sees A data? %', r; end if;
  raise notice 'ok h5 - month-end fallback, and B sees only B';
end $$;

-- h6. No accounts: no number, never a made-up zero.
reset role;
insert into auth.users (id, email) values ('cccccccc-0000-0000-0000-000000000003', 'c@example.test');
set local role authenticated;
set local request.jwt.claims = '{"sub":"cccccccc-0000-0000-0000-000000000003","role":"authenticated"}';
do $$ declare r jsonb; begin
  r := public.get_safe_to_spend();
  if r->'amount' <> 'null'::jsonb or (r->>'accounts_counted')::int <> 0 then raise exception 'FAIL h6: %', r; end if;
  raise notice 'ok h6 - no accounts means no number';
end $$;

-- h7. Signed out and anon are refused.
set local request.jwt.claims = '{}';
do $$ begin
  begin
    perform public.get_safe_to_spend();
    raise exception 'FAIL h7: ran without a user';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local role anon;
do $$ begin
  begin
    perform public.get_net_worth(90);
    raise exception 'FAIL h7: anon ran get_net_worth';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok h7 - signed-out callers refused';
end $$;

rollback;
