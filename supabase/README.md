# Supabase schema (MVP)

Migrations run in filename order:

| File | What it holds |
|---|---|
| `20261211000100_foundation.sql` | `private` schema, helpers, `profiles` (auto-created on sign-up) |
| `20261211000200_banking.sql` | `plaid_items`, `private.plaid_item_secrets`, `linking_consents`, `accounts`, `categories`, `recurring_items`, `transactions`, `category_rules`, `category_corrections`, `private.plaid_webhook_events`, server-only Plaid RPCs |
| `20261211000300_planning.sql` | `goals` + `goal_progress` view, `budgets`, `budget_lines`, `net_worth_snapshots` |
| `20261211000400_assistant.sql` | `alerts`, `weekly_recaps`, `ai_conversations`, `ai_messages`, `ai_proposals`, `audit_log`, `decide_ai_proposal()` |
| `20261211000500_seed_system_categories.sql` | 23 system categories mapped from Plaid PFC codes |
| `20261211000600_auto_categorize.sql` | Insert trigger: user rules first, then Plaid category -> system category |

Test: `psql "$DB_URL" -v ON_ERROR_STOP=1 -f tests/rls_and_ownership_test.sql` (runs in a transaction, rolls back). 18 checks; all pass on Postgres 16 with Supabase's auth/roles stubbed.

## How the rules are enforced

- **RLS on every table** in `public` and `private` (test 0 checks this). `anon` has no grants at all.
- **Column-level grants.** Users can only change the fields a person should change: a transaction's category, notes and "exclude"; an account's nickname and visibility; never amounts, balances or bank data. `plaid_items.transactions_cursor` and `sync_locked_until` are not readable by clients, so select explicit columns from `plaid_items` (no `select *`).
- **Composite foreign keys** `(parent_id, user_id)` mean a row can never point at another user's account, transaction, budget or conversation, even from `service_role`. Category references are checked by trigger (system categories have no owner).
- **Plaid tokens.** Encrypted with AES-256-GCM in the Edge Function; only ciphertext + IV + key version reach the database, in `private.plaid_item_secrets`. The `private` schema is not exposed by the API. Edge Functions use `put_plaid_secret`, `get_plaid_secret`, `claim_plaid_sync`, `release_plaid_sync`, `record_plaid_webhook`, `mark_plaid_webhook_processed` (service_role only).
- **AI changes need Approve.** The AI writes `ai_proposals`. The Approve button calls `decide_ai_proposal(id, true)` with the user's JWT, which records the decision and an audit row. Server code applies only `approved` proposals and then sets `applied`. AI-drafted budgets cannot be `active` without `approved_at` (check constraint).
- **Corrections train categorization.** When a signed-in user changes a category, a trigger sets `category_source = 'user'` and writes `category_corrections`.
- **Audit log** is append-only (updates blocked by trigger, no client writes).
- **Delete everything.** Every user table cascades from `auth.users`. Call Plaid `/item/remove` before deleting the user.

## Guesses to confirm (marked `GUESS` in the SQL)

1. Recurring bills are detected by our own job, not Plaid's paid Recurring Transactions product (`plaid_stream_id` is there if we switch).
2. Audit log rows are deleted with the account. SOC 2 may prefer keeping scrubbed rows.
3. One linked account per goal; progress = that balance + a manual amount.
4. Category list and names in the seed file.
5. Payday comes from recurring income; `profiles.next_payday_override` lets the user fix it.

## Left out on purpose (beyond MVP per the context doc)

- `households` and sharing (doc: post-MVP). Adding later means a `household_members` table and widening policies.
- `ai_memories` / saved user context (in the doc's data model but not marked MVP).
- Investment holdings, receipts, forecasts, debt planner, credit data, subscriptions/payments.
