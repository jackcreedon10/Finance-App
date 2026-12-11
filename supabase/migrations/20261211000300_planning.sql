-- 20261211000300_planning.sql
-- Goals, budgets (AI-drafted, user-approved), and net worth snapshots.

-- ---------------------------------------------------------------------------
-- goals
-- ---------------------------------------------------------------------------

create table public.goals (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  name               text not null check (char_length(name) between 1 and 80),
  kind               text not null default 'custom'
                       check (kind in ('emergency_fund', 'vacation', 'down_payment', 'custom')),
  target_amount      numeric(14,2) not null check (target_amount > 0),
  target_date        date,
  -- Progress either comes from a linked savings account's balance or is
  -- entered by hand. GUESS: one linked account per goal is enough for MVP.
  linked_account_id  uuid,
  manual_saved_amount numeric(14,2) not null default 0 check (manual_saved_amount >= 0),
  status             text not null default 'active'
                       check (status in ('active', 'paused', 'achieved', 'archived')),
  achieved_at        timestamptz,
  created_by         text not null default 'user' check (created_by in ('user', 'ai')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (id, user_id),
  foreign key (linked_account_id, user_id) references public.accounts (id, user_id)
    on delete set null (linked_account_id)
);

create index goals_user_id_idx on public.goals (user_id) where status = 'active';

create trigger goals_set_updated_at
  before update on public.goals
  for each row execute function private.set_updated_at();

alter table public.goals enable row level security;

create policy "goals: read own"   on public.goals for select to authenticated
  using (user_id = (select auth.uid()));
create policy "goals: insert own" on public.goals for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "goals: update own" on public.goals for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "goals: delete own" on public.goals for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.goals from anon, authenticated;
grant select, delete on public.goals to authenticated;
grant insert (user_id, name, kind, target_amount, target_date, linked_account_id, manual_saved_amount)
  on public.goals to authenticated;
grant update (name, kind, target_amount, target_date, linked_account_id, manual_saved_amount,
              status, achieved_at)
  on public.goals to authenticated;
grant all on public.goals to service_role;

-- Progress and the auto-calculated monthly amount, computed in SQL so the
-- app and the AI tools read the same exact numbers. security_invoker keeps
-- the caller's RLS in force.
create view public.goal_progress
with (security_invoker = true)
as
select
  g.id as goal_id,
  g.user_id,
  g.name,
  g.target_amount,
  g.target_date,
  saved.amount as saved_amount,
  greatest(g.target_amount - saved.amount, 0) as remaining_amount,
  least(round(saved.amount / g.target_amount, 4), 1) as fraction_complete,
  months.n as months_left,
  case
    when g.target_date is null then null
    else ceil(greatest(g.target_amount - saved.amount, 0) / greatest(months.n, 1) * 100) / 100
  end as monthly_amount_needed
from public.goals g
left join public.accounts a on a.id = g.linked_account_id
cross join lateral (
  select greatest(coalesce(a.current_balance, 0), 0) + g.manual_saved_amount as amount
) saved
cross join lateral (
  select case
    when g.target_date is null then null
    else greatest(
      (extract(year from age(g.target_date, current_date)) * 12
       + extract(month from age(g.target_date, current_date)))::int, 0)
  end as n
) months;

revoke all on public.goal_progress from anon, authenticated;
grant select on public.goal_progress to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- budgets + budget_lines
-- The AI drafts a budget from the last 90 days (status = 'draft',
-- source = 'ai_draft'). It only becomes active when the user approves it.
-- ---------------------------------------------------------------------------

create table public.budgets (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  period_start     date not null check (extract(day from period_start) = 1),  -- monthly budgets
  status           text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  source           text not null default 'user' check (source in ('ai_draft', 'user')),
  based_on_start   date,
  based_on_end     date,
  approved_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (id, user_id),
  -- An AI draft can never be active without an approval timestamp.
  constraint budgets_ai_needs_approval
    check (source <> 'ai_draft' or status = 'draft' or approved_at is not null)
);

create unique index budgets_one_active_per_month_idx
  on public.budgets (user_id, period_start) where status = 'active';

create trigger budgets_set_updated_at
  before update on public.budgets
  for each row execute function private.set_updated_at();

-- When the user activates an AI draft themselves, stamp the approval time.
create or replace function private.stamp_budget_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'active' and old.status = 'draft' and new.approved_at is null then
    new.approved_at := now();
  end if;
  return new;
end;
$$;

create trigger budgets_stamp_approval
  before update of status on public.budgets
  for each row execute function private.stamp_budget_approval();

alter table public.budgets enable row level security;

create policy "budgets: read own"   on public.budgets for select to authenticated
  using (user_id = (select auth.uid()));
create policy "budgets: insert own" on public.budgets for insert to authenticated
  with check (user_id = (select auth.uid()) and source = 'user');
create policy "budgets: update own" on public.budgets for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "budgets: delete own" on public.budgets for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.budgets from anon, authenticated;
grant select, delete on public.budgets to authenticated;
grant insert (user_id, period_start, status, source) on public.budgets to authenticated;
grant update (status) on public.budgets to authenticated;
grant all on public.budgets to service_role;

create table public.budget_lines (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references auth.users (id) on delete cascade,
  budget_id            uuid not null,
  category_id          uuid not null references public.categories (id) on delete cascade,
  amount               numeric(14,2) not null check (amount >= 0),
  ai_suggested_amount  numeric(14,2),   -- what the AI proposed, kept for "you changed this"
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (budget_id, category_id),
  foreign key (budget_id, user_id) references public.budgets (id, user_id) on delete cascade
);

create index budget_lines_user_id_idx on public.budget_lines (user_id);

create trigger budget_lines_set_updated_at
  before update on public.budget_lines
  for each row execute function private.set_updated_at();

create trigger budget_lines_check_category
  before insert or update of category_id, user_id on public.budget_lines
  for each row execute function private.check_category_visible();

alter table public.budget_lines enable row level security;

create policy "budget_lines: read own"   on public.budget_lines for select to authenticated
  using (user_id = (select auth.uid()));
create policy "budget_lines: insert own" on public.budget_lines for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "budget_lines: update own" on public.budget_lines for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "budget_lines: delete own" on public.budget_lines for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.budget_lines from anon, authenticated;
grant select, delete on public.budget_lines to authenticated;
grant insert (user_id, budget_id, category_id, amount) on public.budget_lines to authenticated;
grant update (amount) on public.budget_lines to authenticated;
grant all on public.budget_lines to service_role;

-- ---------------------------------------------------------------------------
-- net_worth_snapshots: one row per user per day, written by a nightly job
-- after sync. Assets = depository + investment balances; liabilities =
-- credit + loan balances. Breakdown is per account type for the chart.
-- ---------------------------------------------------------------------------

create table public.net_worth_snapshots (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  as_of         date not null,
  assets        numeric(14,2) not null default 0,
  liabilities   numeric(14,2) not null default 0,
  net_worth     numeric(14,2) generated always as (assets - liabilities) stored,
  breakdown     jsonb not null default '{}'::jsonb,   -- {"depository": 1234.56, "credit": 400.00, ...}
  created_at    timestamptz not null default now(),
  unique (user_id, as_of)
);

alter table public.net_worth_snapshots enable row level security;

create policy "net_worth_snapshots: read own"
  on public.net_worth_snapshots for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.net_worth_snapshots from anon, authenticated;
grant select on public.net_worth_snapshots to authenticated;
grant all on public.net_worth_snapshots to service_role;
