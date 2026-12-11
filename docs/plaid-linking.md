# Plaid account linking (v1)

End-to-end flow: consent → link token → Plaid Link → public token exchange → encrypted
access token → accounts → first transaction sync → webhooks keep it fresh.

```
Browser                         Edge Functions (Deno)                  Plaid
───────                         ─────────────────────                  ─────
ConsentStep "Agree" ──────────▶ plaid-link-token
                                  records linking_consents row
                                  checks Trial cap (10) + per-user cap
                                  /link/token/create ─────────────────▶
◀──────── link_token, consentId ◀─
Plaid Link (bank sign-in) ◀─────────────────────────────────────────────▶
onSuccess(public_token) ──────▶ plaid-exchange-token
                                  /item/public_token/exchange ────────▶
                                  duplicate check (same bank + mask)
                                  insert plaid_items
                                  AES-256-GCM encrypt → put_plaid_secret
                                  /accounts/get → upsert accounts
                                  first /transactions/sync (background)
◀──────── accounts (no token) ◀──
                                plaid-webhook  ◀──── SYNC_UPDATES_AVAILABLE, ITEM events
                                  verify ES256 signature + body hash
                                  /transactions/sync until has_more=false
```

The browser only ever holds the short-lived `link_token` and `public_token`. The access token
is decrypted only inside an Edge Function and is never returned, logged or sent to the model.

## Files

| Path | What it does |
| - | - |
| `supabase/functions/plaid-link-token` | Records consent, enforces caps, creates the link token (also update mode for repairs) |
| `supabase/functions/plaid-exchange-token` | Exchanges, encrypts and stores the token, saves accounts, starts first sync. Rolls back at Plaid on any failure |
| `supabase/functions/plaid-webhook` | Verifies Plaid's signature, logs the event, runs sync, updates item status |
| `supabase/functions/plaid-remove-item` | Disconnect: `/item/remove`, then deletes the item and its data |
| `supabase/functions/_shared/crypto.ts` | AES-256-GCM with key versions; item id bound as AAD |
| `supabase/functions/_shared/sync.ts` | `/transactions/sync` loop with lease, restart-on-mutation, cursor saved last |
| `supabase/functions/_tests` | 12 Deno tests (crypto, sync paging, webhook signature). Stubbed fetch, fixtures only |
| `apps/web/lib/linking-copy.ts` | Consent and status copy + `LINKING_POLICY_VERSION` |
| `apps/web/lib/plaid-api.ts` | Browser calls to the functions |
| `apps/web/components/plaid/*` | `ConsentStep`, `usePlaidLinkFlow`, `LinkAccountButton` |
| `apps/web/app/plaid/oauth/page.tsx` | OAuth return page (Chase and other OAuth banks) |

Database objects (tables, `put_plaid_secret`, `get_plaid_secret`, `claim_plaid_sync`,
`release_plaid_sync`, `record_plaid_webhook`, `mark_plaid_webhook_processed`) come from the
schema thread's migrations in `/supabase/migrations/`.

## Setup

1. Secrets (Supabase dashboard → Edge Functions → Secrets, or `supabase secrets set`):

   | Name | Value |
   | - | - |
   | `PLAID_CLIENT_ID`, `PLAID_SECRET` | From the Plaid Dashboard. Use the Production secret for the Trial plan |
   | `PLAID_ENV` | `sandbox` while testing, `production` for Trial/real banks |
   | `PLAID_WEBHOOK_URL` | `https://<project-ref>.supabase.co/functions/v1/plaid-webhook` |
   | `PLAID_REDIRECT_URI` | `https://<your-domain>/plaid/oauth` (also add it in Plaid Dashboard → Allowed redirect URIs) |
   | `PLAID_TOKEN_KEY_V1` | `openssl rand -base64 32` |
   | `PLAID_TOKEN_KEY_CURRENT` | `1` |
   | `LINKING_POLICY_VERSION` | Same string as `apps/web/lib/linking-copy.ts` |
   | `ALLOWED_ORIGINS` | e.g. `https://app.example.com,http://localhost:3000` |
   | Optional | `PLAID_MAX_ITEMS` (10), `PLAID_MAX_ITEMS_PER_USER` (3), `PLAID_DAYS_REQUESTED` (180), `PLAID_ADDITIONAL_PRODUCTS` (liabilities,investments), `PLAID_CLIENT_NAME` |

2. Deploy:
   ```
   supabase functions deploy plaid-link-token plaid-exchange-token plaid-remove-item
   supabase functions deploy plaid-webhook --no-verify-jwt
   ```
3. Web: `npm i react-plaid-link`. Add the Plaid Link script domain (`cdn.plaid.com`) to your CSP.
4. Test in Sandbox with `user_good` / `pass_good`, then fire a webhook with
   `/sandbox/item/fire_webhook` (code `SYNC_UPDATES_AVAILABLE`).
5. Run tests: `cd supabase/functions && deno test --allow-env --allow-net=localhost _tests/`

**Rotating the token key:** add `PLAID_TOKEN_KEY_V2`, set `PLAID_TOKEN_KEY_CURRENT=2`. New tokens
use v2, old ones still open with v1. Re-encrypt old rows with a one-off script, then remove v1.

## Not done yet
- Daily backstop sync (cron calling `syncItem` for items not synced in 24h) in case a webhook is missed.
- "Fix connection" UI that calls `createUpdateLinkToken(itemId)` when status is `login_required`.
- Web code is written against `@/lib/supabase/client` and Tailwind; it has not been compiled
  inside the real Next.js app yet.
