# Architecture

Full proposal and reasoning: https://claude.ai/artifact/DixMBFgQ5uKXn47ym1yEcC

- `apps/web` Next.js (App Router). Talks to Supabase with the anon key and the user's session only.
- `apps/mobile` Expo, later.
- `packages/core` pure money logic in integer cents, no network. Used by web, mobile and Edge Functions.
- `supabase/` migrations (RLS next to each table), tests, Edge Functions.
- Browsers and phones never call Plaid or Claude directly. Edge Functions do, after checking the user's JWT.
- AI drafts go to `ai_proposals`. Approve calls `decide_ai_proposal`; only server code applies approved rows.
