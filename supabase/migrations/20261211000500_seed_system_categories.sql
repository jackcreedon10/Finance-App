-- 20261211000500_seed_system_categories.sql
-- System categories (user_id is null), mapped from Plaid's
-- personal_finance_category (PFC) codes. Names are plain language.
-- GUESS: this list and its names are a first pass; edit freely before launch.
-- Matching order in the categorizer: detailed code first, then primary.

insert into public.categories (slug, name, kind, icon, sort_order, plaid_pfc) values
  ('income',            'Income',               'income',   'wallet',        10, '{INCOME}'),
  ('transfer_in',       'Money moved in',       'transfer', 'arrow-down',    20, '{TRANSFER_IN}'),
  ('transfer_out',      'Money moved out',      'transfer', 'arrow-up',      30, '{TRANSFER_OUT}'),
  ('loan_payments',     'Loan payments',        'expense',  'landmark',      40, '{LOAN_PAYMENTS}'),
  ('bank_fees',         'Bank fees',            'expense',  'receipt',       50, '{BANK_FEES}'),
  ('entertainment',     'Fun',                  'expense',  'ticket',        60, '{ENTERTAINMENT}'),
  ('food_and_drink',    'Food and drink',       'expense',  'utensils',      70, '{FOOD_AND_DRINK}'),
  ('shopping',          'Shopping',             'expense',  'shopping-bag',  80, '{GENERAL_MERCHANDISE}'),
  ('home',              'Home',                 'expense',  'home',          90, '{HOME_IMPROVEMENT}'),
  ('health',            'Health',               'expense',  'heart-pulse',  100, '{MEDICAL}'),
  ('personal_care',     'Personal care',        'expense',  'sparkles',     110, '{PERSONAL_CARE}'),
  ('services',          'Services',             'expense',  'wrench',       120, '{GENERAL_SERVICES}'),
  ('taxes_and_giving',  'Taxes and giving',     'expense',  'building',     130, '{GOVERNMENT_AND_NON_PROFIT}'),
  ('transportation',    'Getting around',       'expense',  'car',          140, '{TRANSPORTATION}'),
  ('travel',            'Travel',               'expense',  'plane',        150, '{TRAVEL}'),
  ('bills',             'Bills and utilities',  'expense',  'plug',         160, '{RENT_AND_UTILITIES}'),
  ('other',             'Other',                'expense',  'circle',       999, '{OTHER}')
on conflict do nothing;

-- Children worth splitting out for the budget and chat ("how much on
-- groceries?"). Credit card payments are transfers, not spending, so they
-- don't double-count in budgets or safe-to-spend.
insert into public.categories (slug, parent_id, name, kind, icon, sort_order, plaid_pfc)
select v.slug, p.id, v.name, v.kind, v.icon, v.sort_order, v.plaid_pfc
from (values
  ('groceries',            'food_and_drink', 'Groceries',            'expense',  'shopping-cart',  71, '{FOOD_AND_DRINK_GROCERIES}'::text[]),
  ('restaurants',          'food_and_drink', 'Eating out',           'expense',  'utensils',       72, '{FOOD_AND_DRINK_RESTAURANT,FOOD_AND_DRINK_FAST_FOOD}'),
  ('coffee',               'food_and_drink', 'Coffee',               'expense',  'coffee',         73, '{FOOD_AND_DRINK_COFFEE}'),
  ('rent',                 'bills',          'Rent',                 'expense',  'key',           161, '{RENT_AND_UTILITIES_RENT}'),
  ('gas',                  'transportation', 'Gas',                  'expense',  'fuel',          141, '{TRANSPORTATION_GAS}'),
  ('credit_card_payment',  'loan_payments',  'Credit card payment',  'transfer', 'credit-card',    41, '{LOAN_PAYMENTS_CREDIT_CARD_PAYMENT}')
) as v(slug, parent_slug, name, kind, icon, sort_order, plaid_pfc)
join public.categories p on p.slug = v.parent_slug and p.user_id is null
on conflict do nothing;
