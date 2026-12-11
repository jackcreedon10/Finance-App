-- 20261211001000_categorize_direction.sql
-- Plaid's category doesn't always say which side of the money you're on. Two cases the
-- categorizer now handles (only on the Plaid path; a user's own rules and corrections still win):
--
-- 1. A payment arriving at a loan or credit card account. Plaid labels both sides of a loan
--    payment LOAN_PAYMENTS: the money leaving checking, and the same money landing on the loan.
--    Counting the second one as a "Loan payments" refund made spending go negative and counted
--    each payment twice. Money arriving at a credit card or loan is now a transfer.
-- 2. A paycheck Plaid filed under a spending category (for example, a deposit from an employer
--    that is also a restaurant chain). Money coming into a cash account whose description says
--    payroll or direct deposit is now income.
--
-- Spending, cash flow, Safe to spend and the AI chat all read category kind, so they stay in step.

create or replace function private.auto_categorize_transaction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rule_id   uuid;
  cat_id    uuid;
  acct_type text;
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

  -- 2. Money in (Plaid sign: negative amount) where Plaid's category points the wrong way.
  if new.amount < 0 then
    select a.type into acct_type from public.accounts a where a.id = new.account_id;

    if acct_type in ('credit', 'loan') and new.plaid_category_primary = 'LOAN_PAYMENTS' then
      select c.id into cat_id
      from public.categories c
      where c.user_id is null
        and c.slug = case when acct_type = 'credit' then 'credit_card_payment' else 'transfer_in' end;
    elsif acct_type = 'depository'
      and coalesce(new.plaid_category_primary, '') not in ('INCOME', 'TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS')
      and (new.name ~* '(payroll|direct dep|dir dep)' or coalesce(new.merchant_name, '') ~* 'payroll') then
      select c.id into cat_id from public.categories c where c.user_id is null and c.slug = 'income';
    end if;

    if cat_id is not null then
      new.category_id := cat_id;
      new.category_source := 'plaid';
      return new;
    end if;
  end if;

  -- 3. Plaid PFC -> system category (detailed beats primary)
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

-- Re-run the categorizer on money-in rows it hasn't been told to leave alone. Touching the Plaid
-- category column fires the trigger; with no signed-in user this is not logged as a correction.
update public.transactions
   set plaid_category_primary = plaid_category_primary
 where amount < 0
   and removed_at is null
   and (category_source is null or category_source = 'plaid');
