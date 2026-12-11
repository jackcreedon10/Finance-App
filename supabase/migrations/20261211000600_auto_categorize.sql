-- 20261211000600_auto_categorize.sql
-- First-pass categorization inside the database, so every sync path gets it.
-- Order (doc: "rules and merchant data first; a small model for the long
-- tail; user corrections retrain per user"):
--   1. the user's own category_rules (highest priority first)  -> source 'rule'
--   2. Plaid detailed PFC code, then primary code -> system category -> source 'plaid'
--   3. otherwise left null for the model job                     -> source 'model' (later)
-- Runs on insert when no category is given, and when Plaid changes its
-- category on a transaction the user hasn't touched.

create or replace function private.auto_categorize_transaction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rule_id uuid;
  cat_id  uuid;
begin
  if tg_op = 'UPDATE' then
    if new.category_source is not null and new.category_source <> 'plaid' then
      return new;   -- never override a user, rule or model choice
    end if;
    if new.category_id is distinct from old.category_id then
      return new;   -- caller set it explicitly
    end if;
  elsif new.category_id is not null then
    new.category_source := coalesce(new.category_source, 'plaid');
    return new;
  end if;

  -- 1. User rules
  select r.id, r.category_id into rule_id, cat_id
  from public.category_rules r
  where r.user_id = new.user_id
    and (r.account_id is null or r.account_id = new.account_id)
    and (r.min_amount is null or new.amount >= r.min_amount)
    and (r.max_amount is null or new.amount <= r.max_amount)
    and case r.match_field
          when 'merchant_name'      then new.merchant_name
          when 'name'               then new.name
          when 'merchant_entity_id' then new.merchant_entity_id
        end is not null
    and case r.match_type
          when 'equals' then lower(case r.match_field
                                     when 'merchant_name' then new.merchant_name
                                     when 'name' then new.name
                                     else new.merchant_entity_id end) = lower(r.pattern)
          else position(lower(r.pattern) in lower(case r.match_field
                                     when 'merchant_name' then new.merchant_name
                                     when 'name' then new.name
                                     else new.merchant_entity_id end)) > 0
        end
  order by r.priority, r.created_at
  limit 1;

  if rule_id is not null then
    new.category_id := cat_id;
    new.category_source := 'rule';
    update public.category_rules
       set times_applied = times_applied + 1, last_applied_at = now()
     where id = rule_id;
    return new;
  end if;

  -- 2. Plaid PFC -> system category (detailed beats primary)
  select c.id into cat_id
  from public.categories c
  where c.user_id is null
    and (new.plaid_category_detailed = any (c.plaid_pfc) or new.plaid_category_primary = any (c.plaid_pfc))
  order by (new.plaid_category_detailed = any (c.plaid_pfc)) desc
  limit 1;

  new.category_id := cat_id;
  new.category_source := case when cat_id is null then null else 'plaid' end;
  return new;
end;
$$;

create trigger transactions_auto_categorize
  before insert or update of plaid_category_primary, plaid_category_detailed on public.transactions
  for each row execute function private.auto_categorize_transaction();
