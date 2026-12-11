-- 20261211000400_assistant.sql
-- Alerts, weekly recaps, AI chat, AI proposals (approval cards), audit log.

-- ---------------------------------------------------------------------------
-- alerts: smart alerts. Detection is deterministic code; the LLM only writes
-- title/body. dedupe_key stops the same alert firing twice.
-- ---------------------------------------------------------------------------

create table public.alerts (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  kind               text not null check (kind in (
                       'price_increase', 'duplicate_charge', 'unusual_spending',
                       'low_balance_before_bill', 'bill_due', 'account_needs_attention',
                       'goal_milestone')),
  severity           text not null default 'info' check (severity in ('info', 'warning', 'urgent')),
  title              text not null,
  body               text,
  data               jsonb not null default '{}'::jsonb,   -- exact figures the copy refers to
  account_id         uuid,
  transaction_id     uuid,
  recurring_item_id  uuid,
  dedupe_key         text not null,
  read_at            timestamptz,
  dismissed_at       timestamptz,
  pushed_at          timestamptz,
  expires_at         timestamptz,
  created_at         timestamptz not null default now(),
  unique (user_id, dedupe_key),
  foreign key (account_id, user_id) references public.accounts (id, user_id)
    on delete set null (account_id),
  foreign key (transaction_id, user_id) references public.transactions (id, user_id)
    on delete set null (transaction_id),
  foreign key (recurring_item_id, user_id) references public.recurring_items (id, user_id)
    on delete set null (recurring_item_id)
);

create index alerts_user_inbox_idx on public.alerts (user_id, created_at desc)
  where dismissed_at is null;

alter table public.alerts enable row level security;

create policy "alerts: read own"   on public.alerts for select to authenticated
  using (user_id = (select auth.uid()));
create policy "alerts: update own" on public.alerts for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.alerts from anon, authenticated;
grant select on public.alerts to authenticated;
grant update (read_at, dismissed_at) on public.alerts to authenticated;
grant all on public.alerts to service_role;

-- ---------------------------------------------------------------------------
-- weekly_recaps: figures computed by code (figures), words by the model
-- (narrative), plus at most one suggested action.
-- ---------------------------------------------------------------------------

create table public.weekly_recaps (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references auth.users (id) on delete cascade,
  week_start             date not null,
  figures                jsonb not null,
  narrative              text,
  suggested_proposal_id  uuid,   -- FK added after ai_proposals exists
  delivered_at           timestamptz,
  read_at                timestamptz,
  created_at             timestamptz not null default now(),
  unique (user_id, week_start)
);

alter table public.weekly_recaps enable row level security;

create policy "weekly_recaps: read own"   on public.weekly_recaps for select to authenticated
  using (user_id = (select auth.uid()));
create policy "weekly_recaps: update own" on public.weekly_recaps for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.weekly_recaps from anon, authenticated;
grant select on public.weekly_recaps to authenticated;
grant update (read_at) on public.weekly_recaps to authenticated;
grant all on public.weekly_recaps to service_role;

-- ---------------------------------------------------------------------------
-- ai_conversations + ai_messages
-- The client can start, rename, archive and delete conversations. Messages
-- are written only by the chat Edge Function, so assistant and tool turns
-- can't be forged from the browser.
-- ---------------------------------------------------------------------------

create table public.ai_conversations (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  title         text check (char_length(title) <= 120),
  archived_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (id, user_id)
);

create index ai_conversations_user_recent_idx on public.ai_conversations (user_id, updated_at desc);

create trigger ai_conversations_set_updated_at
  before update on public.ai_conversations
  for each row execute function private.set_updated_at();

alter table public.ai_conversations enable row level security;

create policy "ai_conversations: read own"   on public.ai_conversations for select to authenticated
  using (user_id = (select auth.uid()));
create policy "ai_conversations: insert own" on public.ai_conversations for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "ai_conversations: update own" on public.ai_conversations for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "ai_conversations: delete own" on public.ai_conversations for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.ai_conversations from anon, authenticated;
grant select, delete on public.ai_conversations to authenticated;
grant insert (user_id, title) on public.ai_conversations to authenticated;
grant update (title, archived_at) on public.ai_conversations to authenticated;
grant all on public.ai_conversations to service_role;

create table public.ai_messages (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  conversation_id  uuid not null,
  role             text not null check (role in ('user', 'assistant', 'tool')),
  content          jsonb not null,          -- Anthropic content blocks, incl. tool_use / tool_result
  -- Records behind any number shown, for "show the work" links:
  -- [{"type":"transaction","id":"..."}, {"type":"account","id":"..."}]
  citations        jsonb not null default '[]'::jsonb,
  model            text,
  input_tokens     integer,
  output_tokens    integer,
  created_at       timestamptz not null default now(),
  foreign key (conversation_id, user_id) references public.ai_conversations (id, user_id) on delete cascade
);

create index ai_messages_conversation_idx on public.ai_messages (conversation_id, created_at);
create index ai_messages_user_month_idx on public.ai_messages (user_id, created_at)
  where role = 'user';   -- for the free-tier monthly question count

alter table public.ai_messages enable row level security;

create policy "ai_messages: read own" on public.ai_messages for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.ai_messages from anon, authenticated;
grant select on public.ai_messages to authenticated;
grant all on public.ai_messages to service_role;

-- ---------------------------------------------------------------------------
-- ai_proposals: approval cards. The AI never changes data directly. It
-- writes a proposal; the user approves or rejects it through
-- decide_ai_proposal() from their own session; only then does the server
-- apply it (status -> applied).
-- ---------------------------------------------------------------------------

create table public.ai_proposals (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  conversation_id  uuid,
  kind             text not null check (kind in (
                     'activate_budget',      -- MVP: AI-drafted budget
                     'create_goal',          -- MVP: goal suggested in chat
                     'recategorize',         -- MVP: bulk fix suggested in chat
                     'create_category_rule')),
  title            text not null,
  summary          text,
  payload          jsonb not null,
  status           text not null default 'pending'
                     check (status in ('pending', 'approved', 'rejected', 'applied', 'failed', 'expired')),
  decided_at       timestamptz,
  applied_at       timestamptz,
  error            text,
  expires_at       timestamptz not null default now() + interval '7 days',
  created_at       timestamptz not null default now(),
  unique (id, user_id),
  foreign key (conversation_id, user_id) references public.ai_conversations (id, user_id)
    on delete set null (conversation_id),
  constraint ai_proposals_decided_has_time
    check (status = 'pending' or status = 'expired' or decided_at is not null)
);

create index ai_proposals_user_pending_idx on public.ai_proposals (user_id, created_at desc)
  where status = 'pending';

alter table public.ai_proposals enable row level security;

create policy "ai_proposals: read own" on public.ai_proposals for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.ai_proposals from anon, authenticated;
grant select on public.ai_proposals to authenticated;
grant all on public.ai_proposals to service_role;

alter table public.weekly_recaps
  add constraint weekly_recaps_suggested_proposal_fk
  foreign key (suggested_proposal_id) references public.ai_proposals (id) on delete set null;

-- ---------------------------------------------------------------------------
-- audit_log: every AI action, approval decision and data export.
-- Append-only: no client writes, and UPDATE is blocked for everyone.
-- GUESS: rows are deleted with the user's account (on delete cascade) to
-- honour "delete everything". If SOC 2 counsel wants retention, switch to
-- dropping the FK and scrubbing details instead.
-- ---------------------------------------------------------------------------

create table public.audit_log (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  actor         text not null check (actor in ('user', 'ai', 'system')),
  action        text not null,      -- e.g. 'proposal.approved', 'budget.activated', 'data.exported'
  entity_type   text,
  entity_id     uuid,
  proposal_id   uuid references public.ai_proposals (id) on delete set null,
  details       jsonb not null default '{}'::jsonb,   -- no account numbers, tokens or raw prompts
  created_at    timestamptz not null default now()
);

create index audit_log_user_created_idx on public.audit_log (user_id, created_at desc);

create or replace function private.block_audit_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Allow the FK's "set null" on proposal_id; block every other change.
  if (new.user_id, new.actor, new.action, new.entity_type, new.entity_id, new.details, new.created_at)
     is not distinct from
     (old.user_id, old.actor, old.action, old.entity_type, old.entity_id, old.details, old.created_at)
     and new.proposal_id is null then
    return new;
  end if;
  raise exception 'audit_log is append-only' using errcode = '42501';
end;
$$;

create trigger audit_log_no_update
  before update on public.audit_log
  for each row execute function private.block_audit_update();

alter table public.audit_log enable row level security;

create policy "audit_log: read own" on public.audit_log for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;
grant select, insert, delete on public.audit_log to service_role;
grant usage on sequence public.audit_log_id_seq to service_role;

-- ---------------------------------------------------------------------------
-- decide_ai_proposal: the Approve / Not now buttons call this with the
-- user's own JWT. It checks ownership and expiry, records the decision and
-- writes the audit entry. Applying the change is the server's job and must
-- require status = 'approved'.
-- ---------------------------------------------------------------------------

create or replace function public.decide_ai_proposal(p_proposal_id uuid, p_approve boolean)
returns public.ai_proposals
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  p   public.ai_proposals;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select * into p from public.ai_proposals
   where id = p_proposal_id and user_id = uid
   for update;

  if not found then
    raise exception 'proposal not found' using errcode = 'P0002';
  end if;
  if p.status <> 'pending' then
    raise exception 'proposal already %', p.status using errcode = '55000';
  end if;
  if p.expires_at < now() then
    -- A scheduled job flips these to 'expired'; here we just refuse.
    raise exception 'proposal expired' using errcode = '55000';
  end if;

  update public.ai_proposals
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_at = now()
   where id = p.id
  returning * into p;

  insert into public.audit_log (user_id, actor, action, entity_type, entity_id, proposal_id, details)
  values (uid, 'user',
          case when p_approve then 'proposal.approved' else 'proposal.rejected' end,
          'ai_proposal', p.id, p.id,
          jsonb_build_object('kind', p.kind));

  return p;
end;
$$;

revoke all on function public.decide_ai_proposal(uuid, boolean) from public, anon;
grant execute on function public.decide_ai_proposal(uuid, boolean) to authenticated, service_role;
