-- rls_and_ownership_test.sql
-- Plain-SQL checks for RLS, grants, ownership FKs and the server-only RPCs.
-- Run as a superuser against a fresh database after all migrations:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_and_ownership_test.sql
-- Everything runs in one transaction and is rolled back. Any failed check
-- raises an exception and stops the script.

begin;

-- 0. Every table in public and private has RLS on.
do $$
declare t text;
begin
  select string_agg(n.nspname || '.' || c.relname, ', ') into t
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'r' and n.nspname in ('public', 'private') and not c.relrowsecurity;
  if t is not null then raise exception 'FAIL: RLS off on %', t; end if;
  raise notice 'ok 0 - RLS on for every table';
end $$;

-- Fixtures (fake data only).
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a@example.test'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b@example.test');

insert into public.plaid_items (id, user_id, plaid_item_id, institution_name, transactions_cursor) values
  ('aaaaaaaa-1111-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'item-a', 'Test Bank', 'cursor-a'),
  ('bbbbbbbb-1111-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'item-b', 'Test Bank', 'cursor-b');

insert into public.accounts (id, user_id, item_id, plaid_account_id, name, mask, type, subtype, current_balance) values
  ('aaaaaaaa-2222-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-1111-0000-0000-000000000001', 'acct-a', 'Checking', '0001', 'depository', 'checking', 1500.00),
  ('bbbbbbbb-2222-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'bbbbbbbb-1111-0000-0000-000000000002', 'acct-b', 'Checking', '0002', 'depository', 'checking', 900.00);

insert into public.transactions (id, user_id, account_id, plaid_transaction_id, amount, date, name, merchant_name, category_id, category_source) values
  ('aaaaaaaa-3333-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-2222-0000-0000-000000000001', 'txn-a1', 54.20, current_date, 'FRESH MART 123', 'Fresh Mart',
     (select id from public.categories where slug = 'shopping'), 'plaid'),
  ('bbbbbbbb-3333-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'bbbbbbbb-2222-0000-0000-000000000002', 'txn-b1', 12.00, current_date, 'COFFEE', 'Bean Co', null, null);

insert into public.categories (id, user_id, name, kind) values
  ('bbbbbbbb-4444-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'B private category', 'expense');

insert into public.ai_proposals (id, user_id, kind, title, payload) values
  ('aaaaaaaa-5555-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'create_goal', 'Start an emergency fund', '{}'),
  ('bbbbbbbb-5555-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'create_goal', 'B goal', '{}');

insert into public.goals (user_id, name, kind, target_amount, target_date, manual_saved_amount) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Emergency fund', 'emergency_fund', 3000, (current_date + interval '10 months')::date, 500),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'B trip', 'vacation', 1000, null, 0);

-- 1. Profiles are created on sign-up.
do $$ begin
  if (select count(*) from public.profiles) <> 2 then raise exception 'FAIL 1: profiles not auto-created'; end if;
  raise notice 'ok 1 - profile created on sign-up';
end $$;

-- 2. Ownership FKs: service_role can't attach A's transaction to B's account.
set local role service_role;
do $$ begin
  begin
    insert into public.transactions (user_id, account_id, plaid_transaction_id, amount, date, name)
    values ('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-2222-0000-0000-000000000002', 'txn-x', 1, current_date, 'x');
    raise exception 'FAIL 2: cross-user account accepted';
  exception when foreign_key_violation then raise notice 'ok 2 - cross-user account rejected by FK';
  end;
end $$;

-- 3. Server-only RPCs work for service_role.
do $$
declare r record; c1 boolean; c2 boolean;
begin
  perform public.put_plaid_secret('aaaaaaaa-1111-0000-0000-000000000001', encode('fake-ciphertext', 'base64'), encode('fake-iv-12by', 'base64'), 1);
  select * into r from public.get_plaid_secret('aaaaaaaa-1111-0000-0000-000000000001');
  if convert_from(decode(r.ciphertext_b64, 'base64'), 'UTF8') <> 'fake-ciphertext' or r.key_version <> 1 then
    raise exception 'FAIL 3: secret round trip';
  end if;
  c1 := public.claim_plaid_sync('aaaaaaaa-1111-0000-0000-000000000001', 60);
  c2 := public.claim_plaid_sync('aaaaaaaa-1111-0000-0000-000000000001', 60);
  if not c1 or c2 then raise exception 'FAIL 3: sync lease (% %)', c1, c2; end if;
  perform public.release_plaid_sync('aaaaaaaa-1111-0000-0000-000000000001');
  if not public.claim_plaid_sync('aaaaaaaa-1111-0000-0000-000000000001') then raise exception 'FAIL 3: release'; end if;
  perform public.mark_plaid_webhook_processed(public.record_plaid_webhook('{"item_id":"item-a","webhook_type":"TRANSACTIONS","webhook_code":"SYNC_UPDATES_AVAILABLE"}'));
  raise notice 'ok 3 - secret, lease and webhook RPCs work for service_role';
end $$;

-- 4. An AI-drafted budget can't be active without approval.
do $$ begin
  begin
    insert into public.budgets (user_id, period_start, status, source)
    values ('aaaaaaaa-0000-0000-0000-000000000001', date_trunc('month', current_date)::date, 'active', 'ai_draft');
    raise exception 'FAIL 4: unapproved AI budget activated';
  exception when check_violation then raise notice 'ok 4 - AI budget needs approval';
  end;
end $$;
insert into public.budgets (id, user_id, period_start, status, source)
values ('aaaaaaaa-6666-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', date_trunc('month', current_date)::date, 'draft', 'ai_draft');
reset role;

-- Now act as user A, the way PostgREST does.
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';

-- 5. A sees only A's rows.
do $$ begin
  if (select count(*) from public.transactions) <> 1 then raise exception 'FAIL 5: transactions'; end if;
  if (select count(*) from public.accounts) <> 1 then raise exception 'FAIL 5: accounts'; end if;
  if (select count(*) from public.plaid_items where user_id <> auth.uid()) <> 0 then raise exception 'FAIL 5: plaid_items'; end if;
  if (select count(*) from public.ai_proposals) <> 1 then raise exception 'FAIL 5: proposals'; end if;
  if (select count(*) from public.goal_progress) <> 1 then raise exception 'FAIL 5: goal_progress view leaks'; end if;
  if exists (select 1 from public.categories where user_id is not null and user_id <> auth.uid()) then raise exception 'FAIL 5: categories'; end if;
  if (select count(*) from public.categories where user_id is null) < 17 then raise exception 'FAIL 5: system categories hidden'; end if;
  raise notice 'ok 5 - user A sees only their own rows (and system categories)';
end $$;

-- 6. Goal monthly amount: (3000 - 1500 linked? no; 500 manual) over 10 months.
do $$ declare m numeric; begin
  select monthly_amount_needed into m from public.goal_progress;
  if m <> 250.00 then raise exception 'FAIL 6: monthly amount %', m; end if;
  raise notice 'ok 6 - goal monthly amount = 250.00';
end $$;

-- 7. Column-level protection on plaid_items: cursor and lock are hidden.
do $$ begin
  begin
    perform transactions_cursor from public.plaid_items;
    raise exception 'FAIL 7: cursor readable';
  exception when insufficient_privilege then raise notice 'ok 7 - sync cursor not readable by clients';
  end;
end $$;

-- 8. No access to secrets: not the table, not the RPCs.
do $$ begin
  begin
    perform 1 from private.plaid_item_secrets;
    raise exception 'FAIL 8: secrets table readable';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.get_plaid_secret('aaaaaaaa-1111-0000-0000-000000000001');
    raise exception 'FAIL 8: get_plaid_secret callable';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.claim_plaid_sync('aaaaaaaa-1111-0000-0000-000000000001');
    raise exception 'FAIL 8: claim_plaid_sync callable';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok 8 - secrets and server RPCs blocked for users';
end $$;

-- 9. Users can't create or rewrite bank data.
do $$ begin
  begin
    insert into public.transactions (user_id, account_id, plaid_transaction_id, amount, date, name)
    values (auth.uid(), 'aaaaaaaa-2222-0000-0000-000000000001', 'fake', 1, current_date, 'fake');
    raise exception 'FAIL 9: user inserted a transaction';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.transactions set amount = 0;
    raise exception 'FAIL 9: user changed an amount';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.accounts set current_balance = 1e6;
    raise exception 'FAIL 9: user changed a balance';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok 9 - users cannot insert transactions or edit amounts/balances';
end $$;

-- 10. A recategorizes their own transaction -> correction logged.
do $$ declare n int; src text; begin
  update public.transactions set category_id = (select id from public.categories where slug = 'groceries')
   where id = 'aaaaaaaa-3333-0000-0000-000000000001';
  select category_source into src from public.transactions where id = 'aaaaaaaa-3333-0000-0000-000000000001';
  select count(*) into n from public.category_corrections;
  if src <> 'user' or n <> 1 then raise exception 'FAIL 10: source=% corrections=%', src, n; end if;
  raise notice 'ok 10 - user correction recorded and source set to user';
end $$;

-- 11. A can't use B's private category, or touch B's rows.
do $$ declare n int; begin
  begin
    update public.transactions set category_id = 'bbbbbbbb-4444-0000-0000-000000000002'
     where id = 'aaaaaaaa-3333-0000-0000-000000000001';
    raise exception 'FAIL 11: used B category';
  exception when insufficient_privilege or foreign_key_violation then null;
  end;
  begin
    insert into public.categories (user_id, parent_id, name, kind)
    values (auth.uid(), 'bbbbbbbb-4444-0000-0000-000000000002', 'sneaky', 'expense');
    raise exception 'FAIL 11: nested under B category';
  exception when insufficient_privilege or foreign_key_violation then null;
  end;
  begin
    insert into public.categories (user_id, name, kind) values ('bbbbbbbb-0000-0000-0000-000000000002', 'planted', 'expense');
    raise exception 'FAIL 11: created category for B';
  exception when insufficient_privilege then null;
  end;
  update public.transactions set notes = 'hi' where id = 'bbbbbbbb-3333-0000-0000-000000000002';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 11: updated B transaction'; end if;
  raise notice 'ok 11 - cross-user category and row access blocked';
end $$;

-- 12. Approvals: A approves own proposal (audited), can't touch B's,
--     can't approve twice, can't flip status directly.
do $$ declare p public.ai_proposals; begin
  p := public.decide_ai_proposal('aaaaaaaa-5555-0000-0000-000000000001', true);
  if p.status <> 'approved' then raise exception 'FAIL 12: status %', p.status; end if;
  if (select count(*) from public.audit_log where action = 'proposal.approved') <> 1 then raise exception 'FAIL 12: no audit row'; end if;
  begin
    perform public.decide_ai_proposal('bbbbbbbb-5555-0000-0000-000000000002', true);
    raise exception 'FAIL 12: decided B proposal';
  exception when no_data_found then null;
  end;
  begin
    perform public.decide_ai_proposal('aaaaaaaa-5555-0000-0000-000000000001', false);
    raise exception 'FAIL 12: decided twice';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    update public.ai_proposals set status = 'approved';
    raise exception 'FAIL 12: direct status update';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok 12 - approvals go through decide_ai_proposal only';
end $$;

-- 13. Users can't fake AI budgets or write audit rows; can approve their draft.
do $$ begin
  begin
    insert into public.budgets (user_id, period_start, status, source)
    values (auth.uid(), (date_trunc('month', current_date) + interval '1 month')::date, 'draft', 'ai_draft');
    raise exception 'FAIL 13: user created ai_draft budget';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.audit_log (user_id, actor, action) values (auth.uid(), 'ai', 'fake');
    raise exception 'FAIL 13: user wrote audit log';
  exception when insufficient_privilege then null;
  end;
  update public.budgets set status = 'active' where id = 'aaaaaaaa-6666-0000-0000-000000000001';
  if (select approved_at from public.budgets where id = 'aaaaaaaa-6666-0000-0000-000000000001') is null then
    raise exception 'FAIL 13: approval not stamped';
  end if;
  raise notice 'ok 13 - budget approval stamped; no fake AI budgets or audit rows';
end $$;

reset role;

-- 14. anon sees nothing.
set local role anon;
do $$ begin
  begin
    perform 1 from public.transactions;
    raise exception 'FAIL 14: anon read transactions';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.categories;
    raise exception 'FAIL 14: anon read categories';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok 14 - anon has no access';
end $$;
reset role;

-- 15. audit_log is append-only, even for service_role.
set local role service_role;
do $$ begin
  begin
    update public.audit_log set action = 'tampered';
    raise exception 'FAIL 15: audit row edited';
  exception when insufficient_privilege then raise notice 'ok 15 - audit_log is append-only';
  end;
end $$;
reset role;

-- 16. Deleting a user removes all their data.
delete from auth.users where id = 'bbbbbbbb-0000-0000-0000-000000000002';
do $$ begin
  if exists (select 1 from public.transactions where user_id = 'bbbbbbbb-0000-0000-0000-000000000002')
     or exists (select 1 from public.plaid_items where user_id = 'bbbbbbbb-0000-0000-0000-000000000002')
     or exists (select 1 from public.categories where user_id = 'bbbbbbbb-0000-0000-0000-000000000002') then
    raise exception 'FAIL 16: data left after user delete';
  end if;
  raise notice 'ok 16 - deleting a user cascades';
end $$;

-- 17. Auto-categorization on sync: user rule first, then Plaid PFC.
insert into public.category_rules (user_id, category_id, match_field, match_type, pattern)
values ('aaaaaaaa-0000-0000-0000-000000000001', (select id from public.categories where slug = 'coffee'),
        'merchant_name', 'contains', 'bean');
set local role service_role;
insert into public.transactions (id, user_id, account_id, plaid_transaction_id, amount, date, name, merchant_name,
                                 plaid_category_primary, plaid_category_detailed) values
  ('aaaaaaaa-3333-0000-0000-000000000011', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-2222-0000-0000-000000000001',
   'txn-a2', 80.10, current_date, 'GREEN GROCER', 'Green Grocer', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES'),
  ('aaaaaaaa-3333-0000-0000-000000000012', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-2222-0000-0000-000000000001',
   'txn-a3', 4.50, current_date, 'BEAN CO 22', 'Bean Co', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT'),
  ('aaaaaaaa-3333-0000-0000-000000000013', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-2222-0000-0000-000000000001',
   'txn-a4', 9.99, current_date, 'MYSTERY', null, 'TRAVEL', 'TRAVEL_SOMETHING_NEW');
do $$ declare a text; b text; c text; begin
  select c2.slug || '/' || t.category_source into a from public.transactions t join public.categories c2 on c2.id = t.category_id where t.plaid_transaction_id = 'txn-a2';
  select c2.slug || '/' || t.category_source into b from public.transactions t join public.categories c2 on c2.id = t.category_id where t.plaid_transaction_id = 'txn-a3';
  select c2.slug || '/' || t.category_source into c from public.transactions t join public.categories c2 on c2.id = t.category_id where t.plaid_transaction_id = 'txn-a4';
  if a is distinct from 'groceries/plaid' or b is distinct from 'coffee/rule' or c is distinct from 'travel/plaid' then
    raise exception 'FAIL 17: % % %', a, b, c;
  end if;
  if (select times_applied from public.category_rules) <> 1 then raise exception 'FAIL 17: rule count'; end if;
  -- Plaid later changes its category: user-corrected rows stay put.
  update public.transactions set plaid_category_detailed = 'FOOD_AND_DRINK_COFFEE' where plaid_transaction_id = 'txn-a1';
  if (select category_id from public.transactions where plaid_transaction_id = 'txn-a1')
     <> (select id from public.categories where slug = 'groceries') then
    raise exception 'FAIL 17: Plaid update overwrote a user correction';
  end if;
  raise notice 'ok 17 - auto-categorization: rule > Plaid detailed > Plaid primary; user choices kept';
end $$;
reset role;

rollback;
