-- 20261211000100_foundation.sql
-- Schemas, shared helpers, and user profiles.
--
-- Conventions used in every migration:
--   * Every table that holds user data has a user_id column that references
--     auth.users and Row Level Security turned on.
--   * Policies compare against (select auth.uid()) so Postgres evaluates the
--     user id once per query instead of once per row.
--   * Grants are explicit. anon gets nothing. authenticated gets only the
--     verbs and columns the app needs. Writes that must come from trusted code
--     (Plaid sync, AI jobs) are left to service_role, which bypasses RLS.
--   * Money is numeric(14,2). Plaid sign convention: positive = money out.

create extension if not exists pgcrypto with schema extensions;

-- "private" holds secrets and internal tables. It is never added to the
-- PostgREST exposed schemas, and anon/authenticated get no usage on it.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles: one row per auth user, created automatically on sign-up.
-- ---------------------------------------------------------------------------

create table public.profiles (
  id                      uuid primary key references auth.users (id) on delete cascade,
  display_name            text check (char_length(display_name) <= 80),
  timezone                text not null default 'America/New_York',
  currency                text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  -- Safe-to-spend inputs. GUESS: payday is normally inferred from recurring
  -- income; these let the user override it.
  pay_frequency           text check (pay_frequency in ('weekly', 'biweekly', 'semimonthly', 'monthly', 'irregular')),
  next_payday_override    date,
  safe_to_spend_buffer    numeric(14,2) not null default 0 check (safe_to_spend_buffer >= 0),
  -- Notification settings, e.g. {"low_balance": true, "price_increase": false}
  alert_settings          jsonb not null default '{}'::jsonb,
  weekly_recap_enabled    boolean not null default true,
  -- Doc: "do not train models on customer data without opt-in".
  ai_training_opt_in      boolean not null default false,
  onboarded_at            timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

alter table public.profiles enable row level security;

create policy "profiles: read own"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

create policy "profiles: update own"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, timezone, currency, pay_frequency, next_payday_override,
              safe_to_spend_buffer, alert_settings, weekly_recap_enabled,
              ai_training_opt_in, onboarded_at)
  on public.profiles to authenticated;
grant all on public.profiles to service_role;

-- Create a profile row whenever someone signs up.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();
