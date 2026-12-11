-- 20261211220000_home_widgets.sql
-- Which Home widgets a person shows, and in what order. Shape: {"order": [...ids], "hidden": [...ids]}.
-- Stored on their own profile row, so the existing "profiles: update own" policy applies (RLS).
-- The app ignores ids it doesn't know, so new widgets can ship without a data change.

alter table public.profiles
  add column home_widgets jsonb not null default '{}'::jsonb
  check (jsonb_typeof(home_widgets) = 'object' and pg_column_size(home_widgets) <= 2048);

grant update (home_widgets) on public.profiles to authenticated;
