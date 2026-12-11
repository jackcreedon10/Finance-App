# Finance App

AI-first personal finance app. Web first (Next.js), then iOS and Android (Expo).

```
apps/web          Next.js app (launch)
apps/mobile       Expo app (later)
packages/core     money logic in integer cents, no network
packages/copy     plain-language UI strings
packages/db       generated Supabase types
packages/api-client, packages/ui-tokens, packages/config
supabase/         migrations, RLS tests, Edge Functions
docs/             architecture, security, Plaid linking, decisions
```

## Getting started

```
corepack enable
pnpm install
cp .env.example apps/web/.env.local   # fill in Supabase URL + anon key
pnpm dev
```

Database: `supabase link --project-ref trcciinzwbizoyuvtvjs`, then `supabase db push`.
Plaid setup and secrets: `docs/plaid-linking.md`. Schema notes: `supabase/README.md`.
