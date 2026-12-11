-- 20261211000200_banking.sql
-- Plaid items and tokens, accounts, categories, recurring items, transactions,
-- categorization rules and user corrections.
--
-- Ownership is enforced twice: RLS limits what a user can see, and composite
-- foreign keys (child.parent_id, child.user_id) -> parent(id, user_id) make it
-- impossible for a row to point at another user's parent row, even when the
-- write comes from service_role.

-- ---------------------------------------------------------------------------
-- plaid_items: one row per bank login (Plaid "Item").
-- Clients can read status only. All writes come from Edge Functions.
-- ---------------------------------------------------------------------------

create table public.plaid_items (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users (id) on delete cascade,
  plaid_item_id         text not null unique,
  institution_id        text,
  institution_name      text,
  status                text not null default 'active'
                          check (status in ('active', 'login_required', 'pending_expiration', 'revoked', 'error')),
  error_code            text,
  transactions_cursor   text,               -- /transactions/sync cursor
  consent_id            uuid,               -- -> linking_consents.id (FK added below)
  consent_expires_at    timestamptz,
  last_synced_at        timestamptz,
  sync_locked_until     timestamptz,        -- lease so two syncs never run at once
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (id, user_id)
);

create index plaid_items_user_id_idx on public.plaid_items (user_id);

create trigger plaid_items_set_updated_at
  before update on public.plaid_items
  for each row execute function private.set_updated_at();

alter table public.plaid_items enable row level security;

create policy "plaid_items: read own"
  on public.plaid_items for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.plaid_items from anon, authenticated;
-- The sync cursor and lock are internal, so clients get a column list.
grant select (id, user_id, plaid_item_id, institution_id, institution_name, status,
              error_code, consent_expires_at, last_synced_at, created_at, updated_at)
  on public.plaid_items to authenticated;
grant all on public.plaid_items to service_role;

-- ---------------------------------------------------------------------------
-- private.plaid_item_secrets: encrypted Plaid access tokens.
-- Encrypted in the Edge Function with AES-256-GCM; the key lives in function
-- secrets (later a KMS). The database only ever sees ciphertext.
-- No grants to anon/authenticated, and the schema is not exposed by the API.
-- ---------------------------------------------------------------------------

create table private.plaid_item_secrets (
  item_id                  uuid primary key references public.plaid_items (id) on delete cascade,
  access_token_ciphertext  bytea not null,
  iv                       bytea not null,
  key_version              integer not null check (key_version > 0),
  created_at               timestamptz not null default now(),
  rotated_at               timestamptz
);

alter table private.plaid_item_secrets enable row level security;  -- no policies: deny all but bypassrls roles
revoke all on private.plaid_item_secrets from public, anon, authenticated;
grant select, insert, update, delete on private.plaid_item_secrets to service_role;

-- ---------------------------------------------------------------------------
-- linking_consents: record of the privacy/data-use consent shown at linking
-- (GLBA privacy notice). Written by the server when Link opens.
-- ---------------------------------------------------------------------------

create table public.linking_consents (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  policy_version   text not null,
  consented_at     timestamptz not null default now(),
  ip               inet,
  user_agent       text,
  unique (id, user_id)
);

create index linking_consents_user_id_idx on public.linking_consents (user_id);

alter table public.plaid_items
  add constraint plaid_items_consent_fk
  foreign key (consent_id, user_id) references public.linking_consents (id, user_id)
  on delete set null (consent_id);

alter table public.linking_consents enable row level security;

create policy "linking_consents: read own"
  on public.linking_consents for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.linking_consents from anon, authenticated;
grant select on public.linking_consents to authenticated;
grant all on public.linking_consents to service_role;

-- ---------------------------------------------------------------------------
-- accounts
-- ---------------------------------------------------------------------------

create table public.accounts (
  id                        uuid primary key default gen_random_uuid(),
  user_id                   uuid not null references auth.users (id) on delete cascade,
  item_id                   uuid not null,
  plaid_account_id          text not null unique,
  name                      text not null,
  official_name             text,
  display_name              text check (char_length(display_name) <= 80),  -- user's nickname
  mask                      text check (mask ~ '^[0-9A-Za-z]{0,4}$'),       -- last 4 only, never full numbers
  type                      text not null check (type in ('depository', 'credit', 'loan', 'investment', 'other')),
  subtype                   text,
  current_balance           numeric(14,2),
  available_balance         numeric(14,2),
  credit_limit              numeric(14,2),
  iso_currency_code         text default 'USD',
  last_balance_at           timestamptz,
  is_hidden                 boolean not null default false,
  -- GUESS: checking/savings count toward safe-to-spend by default; the sync
  -- code sets this on insert based on type/subtype.
  include_in_safe_to_spend  boolean not null default false,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (id, user_id),
  foreign key (item_id, user_id) references public.plaid_items (id, user_id) on delete cascade
);

create index accounts_user_id_idx on public.accounts (user_id);
create index accounts_item_id_idx on public.accounts (item_id);

create trigger accounts_set_updated_at
  before update on public.accounts
  for each row execute function private.set_updated_at();

alter table public.accounts enable row level security;

create policy "accounts: read own"
  on public.accounts for select to authenticated
  using (user_id = (select auth.uid()));

create policy "accounts: update own settings"
  on public.accounts for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.accounts from anon, authenticated;
grant select on public.accounts to authenticated;
grant update (display_name, is_hidden, include_in_safe_to_spend) on public.accounts to authenticated;
grant all on public.accounts to service_role;

-- ---------------------------------------------------------------------------
-- categories: system categories (user_id is null, seeded) plus each user's
-- own custom categories.
-- ---------------------------------------------------------------------------

create table public.categories (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references auth.users (id) on delete cascade,   -- null = system category
  parent_id    uuid references public.categories (id) on delete cascade,
  slug         text,                                                -- stable key for system categories
  name         text not null check (char_length(name) between 1 and 60),
  kind         text not null check (kind in ('expense', 'income', 'transfer')),
  icon         text,
  sort_order   integer not null default 0,
  plaid_pfc    text[] not null default '{}',   -- Plaid personal_finance_category codes that map here
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint categories_system_has_slug check (user_id is not null or slug is not null)
);

create unique index categories_system_slug_key on public.categories (slug) where user_id is null;
create unique index categories_name_key
  on public.categories (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid),
                        coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
                        lower(name));
create index categories_user_id_idx on public.categories (user_id);

create trigger categories_set_updated_at
  before update on public.categories
  for each row execute function private.set_updated_at();

-- A custom category may only sit under a system category or one of the
-- same user's categories.
create or replace function private.check_category_parent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  parent_owner uuid;
  parent_found boolean;
begin
  if new.parent_id is null then
    return new;
  end if;
  select true, c.user_id into parent_found, parent_owner
    from public.categories c where c.id = new.parent_id;
  if not coalesce(parent_found, false) then
    raise exception 'parent category not found' using errcode = '23503';
  end if;
  if parent_owner is not null and parent_owner is distinct from new.user_id then
    raise exception 'parent category belongs to another user' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger categories_check_parent
  before insert or update of parent_id, user_id on public.categories
  for each row execute function private.check_category_parent();

alter table public.categories enable row level security;

create policy "categories: read system and own"
  on public.categories for select to authenticated
  using (user_id is null or user_id = (select auth.uid()));

create policy "categories: insert own"
  on public.categories for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "categories: update own"
  on public.categories for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "categories: delete own"
  on public.categories for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.categories from anon, authenticated;
grant select, delete on public.categories to authenticated;
grant insert (user_id, parent_id, name, kind, icon, sort_order) on public.categories to authenticated;
grant update (parent_id, name, kind, icon, sort_order) on public.categories to authenticated;
grant all on public.categories to service_role;

-- Shared check: a row's category must be a system category or the same
-- user's own. Used by every table with a category_id column.
create or replace function private.check_category_visible()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  cat_owner uuid;
  cat_found boolean;
begin
  if new.category_id is null then
    return new;
  end if;
  select true, c.user_id into cat_found, cat_owner
    from public.categories c where c.id = new.category_id;
  if not coalesce(cat_found, false) then
    raise exception 'category not found' using errcode = '23503';
  end if;
  if cat_owner is not null and cat_owner is distinct from new.user_id then
    raise exception 'category belongs to another user' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- recurring_items: bills, subscriptions and income streams.
-- Detected by our own job from transaction history (GUESS: we do not pay for
-- Plaid's Recurring Transactions product at launch; plaid_stream_id is there
-- in case we turn it on). Drives the bill calendar and payday for
-- safe-to-spend.
-- ---------------------------------------------------------------------------

create table public.recurring_items (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  account_id        uuid,
  category_id       uuid references public.categories (id) on delete set null,
  kind              text not null check (kind in ('bill', 'subscription', 'income')),
  name              text not null,
  merchant_name     text,
  frequency         text not null
                      check (frequency in ('weekly', 'biweekly', 'semimonthly', 'monthly', 'quarterly', 'annual', 'irregular')),
  average_amount    numeric(14,2),
  last_amount       numeric(14,2),
  last_date         date,
  next_due_date     date,
  status            text not null default 'active'
                      check (status in ('active', 'paused', 'cancelled', 'ended')),
  detection_source  text not null default 'detector' check (detection_source in ('detector', 'plaid', 'user')),
  confidence        numeric(3,2) check (confidence between 0 and 1),
  user_confirmed    boolean not null default false,
  plaid_stream_id   text unique,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (id, user_id),
  foreign key (account_id, user_id) references public.accounts (id, user_id) on delete set null (account_id)
);

create index recurring_items_user_due_idx on public.recurring_items (user_id, next_due_date)
  where status = 'active';
create index recurring_items_account_id_idx on public.recurring_items (account_id);

create trigger recurring_items_set_updated_at
  before update on public.recurring_items
  for each row execute function private.set_updated_at();

create trigger recurring_items_check_category
  before insert or update of category_id, user_id on public.recurring_items
  for each row execute function private.check_category_visible();

alter table public.recurring_items enable row level security;

create policy "recurring_items: read own"
  on public.recurring_items for select to authenticated
  using (user_id = (select auth.uid()));

create policy "recurring_items: update own"
  on public.recurring_items for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.recurring_items from anon, authenticated;
grant select on public.recurring_items to authenticated;
-- User can rename, recategorize, mark as subscription vs bill, confirm, or
-- say "I cancelled this". Amounts and dates stay system-owned.
grant update (name, category_id, kind, status, user_confirmed) on public.recurring_items to authenticated;
grant all on public.recurring_items to service_role;

-- ---------------------------------------------------------------------------
-- transactions
-- ---------------------------------------------------------------------------

create table public.transactions (
  id                        uuid primary key default gen_random_uuid(),
  user_id                   uuid not null references auth.users (id) on delete cascade,
  account_id                uuid not null,
  plaid_transaction_id      text not null unique,
  amount                    numeric(14,2) not null,   -- Plaid sign: positive = money out
  iso_currency_code         text default 'USD',
  date                      date not null,
  authorized_date           date,
  name                      text not null,
  merchant_name             text,
  merchant_entity_id        text,
  pending                   boolean not null default false,
  pending_transaction_id    text,
  plaid_category_primary    text,
  plaid_category_detailed   text,
  category_id               uuid references public.categories (id) on delete set null,
  category_source           text check (category_source in ('plaid', 'rule', 'model', 'user')),
  recurring_item_id         uuid,
  notes                     text check (char_length(notes) <= 500),
  is_excluded               boolean not null default false,  -- hide from budgets/safe-to-spend
  removed_at                timestamptz,                      -- Plaid "removed"; soft delete
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (id, user_id),
  foreign key (account_id, user_id) references public.accounts (id, user_id) on delete cascade,
  foreign key (recurring_item_id, user_id) references public.recurring_items (id, user_id)
    on delete set null (recurring_item_id)
);

create index transactions_user_date_idx on public.transactions (user_id, date desc)
  where removed_at is null;
create index transactions_account_date_idx on public.transactions (account_id, date desc)
  where removed_at is null;
create index transactions_user_category_date_idx on public.transactions (user_id, category_id, date desc)
  where removed_at is null;
create index transactions_user_merchant_idx on public.transactions (user_id, lower(merchant_name))
  where removed_at is null;
create index transactions_recurring_item_idx on public.transactions (recurring_item_id)
  where recurring_item_id is not null;

create trigger transactions_set_updated_at
  before update on public.transactions
  for each row execute function private.set_updated_at();

create trigger transactions_check_category
  before insert or update of category_id, user_id on public.transactions
  for each row execute function private.check_category_visible();

alter table public.transactions enable row level security;

create policy "transactions: read own"
  on public.transactions for select to authenticated
  using (user_id = (select auth.uid()));

create policy "transactions: update own"
  on public.transactions for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.transactions from anon, authenticated;
grant select on public.transactions to authenticated;
grant update (category_id, notes, is_excluded) on public.transactions to authenticated;
grant all on public.transactions to service_role;

-- ---------------------------------------------------------------------------
-- category_rules: per-user "always put X in Y" rules. Applied before the
-- model during categorization. Created when the user says "do this for all
-- future X" after a correction, or by hand.
-- ---------------------------------------------------------------------------

create table public.category_rules (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  category_id       uuid not null references public.categories (id) on delete cascade,
  match_field       text not null check (match_field in ('merchant_name', 'name', 'merchant_entity_id')),
  match_type        text not null default 'equals' check (match_type in ('equals', 'contains')),
  pattern           text not null check (char_length(pattern) between 1 and 200),
  account_id        uuid,
  min_amount        numeric(14,2),
  max_amount        numeric(14,2),
  priority          integer not null default 100,
  source            text not null default 'user' check (source in ('user', 'correction')),
  times_applied     integer not null default 0,
  last_applied_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (min_amount is null or max_amount is null or min_amount <= max_amount),
  foreign key (account_id, user_id) references public.accounts (id, user_id) on delete cascade
);

create unique index category_rules_unique_match_idx
  on public.category_rules (user_id, match_field, match_type, lower(pattern),
                            coalesce(account_id, '00000000-0000-0000-0000-000000000000'::uuid));

create trigger category_rules_set_updated_at
  before update on public.category_rules
  for each row execute function private.set_updated_at();

create trigger category_rules_check_category
  before insert or update of category_id, user_id on public.category_rules
  for each row execute function private.check_category_visible();

alter table public.category_rules enable row level security;

create policy "category_rules: read own"
  on public.category_rules for select to authenticated
  using (user_id = (select auth.uid()));

create policy "category_rules: insert own"
  on public.category_rules for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "category_rules: update own"
  on public.category_rules for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "category_rules: delete own"
  on public.category_rules for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.category_rules from anon, authenticated;
grant select, delete on public.category_rules to authenticated;
grant insert (user_id, category_id, match_field, match_type, pattern, account_id,
              min_amount, max_amount, priority, source)
  on public.category_rules to authenticated;
grant update (category_id, match_field, match_type, pattern, account_id,
              min_amount, max_amount, priority)
  on public.category_rules to authenticated;
grant all on public.category_rules to service_role;

-- ---------------------------------------------------------------------------
-- category_corrections: every time a user changes a transaction's category.
-- This is the per-user training signal. Written only by the trigger below.
-- ---------------------------------------------------------------------------

create table public.category_corrections (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  transaction_id      uuid not null,
  from_category_id    uuid references public.categories (id) on delete set null,
  to_category_id      uuid references public.categories (id) on delete set null,
  from_source         text,
  merchant_name       text,       -- snapshots, so the signal survives Plaid removals
  transaction_name    text,
  amount              numeric(14,2),
  created_at          timestamptz not null default now(),
  foreign key (transaction_id, user_id) references public.transactions (id, user_id) on delete cascade
);

create index category_corrections_user_created_idx on public.category_corrections (user_id, created_at desc);
create index category_corrections_transaction_idx on public.category_corrections (transaction_id);

alter table public.category_corrections enable row level security;

create policy "category_corrections: read own"
  on public.category_corrections for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.category_corrections from anon, authenticated;
grant select on public.category_corrections to authenticated;
grant all on public.category_corrections to service_role;

-- When a signed-in user changes a category, mark it as theirs and log the
-- correction. Server-side recategorization (auth.uid() is null) is not a
-- correction. Approved AI recategorizations are logged by the approval
-- function through audit_log instead.
create or replace function private.on_transaction_category_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.category_id is distinct from old.category_id and auth.uid() is not null then
    new.category_source := 'user';
    insert into public.category_corrections
      (user_id, transaction_id, from_category_id, to_category_id, from_source,
       merchant_name, transaction_name, amount)
    values
      (new.user_id, new.id, old.category_id, new.category_id, old.category_source,
       new.merchant_name, new.name, new.amount);
  end if;
  return new;
end;
$$;

create trigger transactions_record_correction
  before update of category_id on public.transactions
  for each row execute function private.on_transaction_category_change();

-- ---------------------------------------------------------------------------
-- private.plaid_webhook_events: raw webhook log for retries and debugging.
-- ---------------------------------------------------------------------------

create table private.plaid_webhook_events (
  id             uuid primary key default gen_random_uuid(),
  plaid_item_id  text,
  webhook_type   text,
  webhook_code   text,
  payload        jsonb not null,
  received_at    timestamptz not null default now(),
  processed_at   timestamptz,
  error          text
);

create index plaid_webhook_events_unprocessed_idx on private.plaid_webhook_events (received_at)
  where processed_at is null;

alter table private.plaid_webhook_events enable row level security;
revoke all on private.plaid_webhook_events from public, anon, authenticated;
grant select, insert, update, delete on private.plaid_webhook_events to service_role;

-- ---------------------------------------------------------------------------
-- Server-only RPCs for Edge Functions. supabase-js can call public functions,
-- but these are executable by service_role only.
-- ---------------------------------------------------------------------------

create or replace function public.put_plaid_secret(
  p_item_id uuid, p_ciphertext_b64 text, p_iv_b64 text, p_key_version int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.plaid_item_secrets (item_id, access_token_ciphertext, iv, key_version)
  values (p_item_id, decode(p_ciphertext_b64, 'base64'), decode(p_iv_b64, 'base64'), p_key_version)
  on conflict (item_id) do update
    set access_token_ciphertext = excluded.access_token_ciphertext,
        iv = excluded.iv,
        key_version = excluded.key_version,
        rotated_at = now();
end;
$$;

create or replace function public.get_plaid_secret(p_item_id uuid)
returns table (ciphertext_b64 text, iv_b64 text, key_version int)
language sql
stable
security definer
set search_path = ''
as $$
  select encode(s.access_token_ciphertext, 'base64'), encode(s.iv, 'base64'), s.key_version
  from private.plaid_item_secrets s
  where s.item_id = p_item_id;
$$;

create or replace function public.claim_plaid_sync(p_item_id uuid, p_lease_seconds int default 300)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed boolean;
begin
  update public.plaid_items
     set sync_locked_until = now() + make_interval(secs => greatest(p_lease_seconds, 1))
   where id = p_item_id
     and (sync_locked_until is null or sync_locked_until < now())
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

create or replace function public.release_plaid_sync(p_item_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.plaid_items set sync_locked_until = null where id = p_item_id;
$$;

create or replace function public.record_plaid_webhook(p_payload jsonb)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into private.plaid_webhook_events (plaid_item_id, webhook_type, webhook_code, payload)
  values (p_payload ->> 'item_id', p_payload ->> 'webhook_type', p_payload ->> 'webhook_code', p_payload)
  returning id;
$$;

create or replace function public.mark_plaid_webhook_processed(p_event_id uuid, p_error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.plaid_webhook_events
     set processed_at = now(), error = p_error
   where id = p_event_id;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.put_plaid_secret(uuid, text, text, int)',
    'public.get_plaid_secret(uuid)',
    'public.claim_plaid_sync(uuid, int)',
    'public.release_plaid_sync(uuid)',
    'public.record_plaid_webhook(jsonb)',
    'public.mark_plaid_webhook_processed(uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
