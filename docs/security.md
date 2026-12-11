# Security rules

1. Row Level Security on every table that holds user data. Tests: `supabase/tests/`.
2. Plaid access tokens are encrypted (AES-256-GCM) inside Edge Functions and stored in `private.plaid_item_secrets`. They never reach the browser, logs or the model.
3. The AI only reads through tools. Any change is a proposal the user approves.
4. No investment advice, lending, credit data or money movement.
5. No real credentials, account numbers or customer data in code, prompts or tests. Use fixtures.
