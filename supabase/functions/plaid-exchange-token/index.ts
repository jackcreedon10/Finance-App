// POST /plaid-exchange-token
// Body: { publicToken: string, consentId: string, institution: { id: string, name: string } | null,
//         accounts: { mask: string | null }[] }   (from Plaid Link onSuccess metadata)
// Exchanges the public token, encrypts and stores the access token, saves accounts, and
// starts the first transactions sync in the background.
// Returns: { itemId, institutionName, accounts: [...] }  -- never the access token.
import { corsHeaders, fail, json } from "../_shared/cors.ts";
import { adminClient, getUser } from "../_shared/supabase.ts";
import { plaidPost, PlaidError, type PlaidAccount } from "../_shared/plaid.ts";
import { storeAccessToken } from "../_shared/tokens.ts";
import { upsertAccounts } from "../_shared/accounts.ts";
import { syncItem } from "../_shared/sync.ts";

const CONSENT_MAX_AGE_MS = 60 * 60 * 1000; // Link tokens live 4h; consent must be from this session.

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "Use POST.");

  const user = await getUser(req);
  if (!user) return fail(req, 401, "unauthorized", "Please sign in again.");

  let body: {
    publicToken?: string;
    consentId?: string;
    institution?: { id?: string; name?: string } | null;
    accounts?: { mask?: string | null }[];
  };
  try {
    body = await req.json();
  } catch {
    return fail(req, 400, "bad_request", "Something went wrong. Please try again.");
  }
  if (!body.publicToken || !body.consentId) return fail(req, 400, "bad_request", "Something went wrong. Please try again.");

  const db = adminClient();

  const { data: consent } = await db
    .from("linking_consents")
    .select("id, consented_at")
    .eq("id", body.consentId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!consent || Date.now() - new Date(consent.consented_at).getTime() > CONSENT_MAX_AGE_MS) {
    return fail(req, 400, "consent_required", "Please review and agree to how we use your data before linking.");
  }

  let accessToken: string | null = null;
  let itemRowId: string | null = null;
  try {
    const exchanged = await plaidPost<{ access_token: string; item_id: string }>("/item/public_token/exchange", {
      public_token: body.publicToken,
    });
    accessToken = exchanged.access_token;

    // Duplicate check: same bank and an overlapping account mask means they linked it already.
    const institutionId = body.institution?.id ?? null;
    if (institutionId) {
      const { data: existing } = await db
        .from("plaid_items")
        .select("id, accounts(mask)")
        .eq("user_id", user.id)
        .eq("institution_id", institutionId);
      const newMasks = new Set((body.accounts ?? []).map((a) => a.mask).filter(Boolean));
      const dup = (existing ?? []).some((it: { accounts: { mask: string | null }[] }) =>
        it.accounts.some((a) => a.mask && newMasks.has(a.mask))
      );
      if (dup) {
        await plaidPost("/item/remove", { access_token: accessToken }); // Frees the Trial slot.
        return fail(req, 409, "duplicate_item", `You've already linked ${body.institution?.name ?? "this bank"}. You're all set.`);
      }
    }

    const { data: item, error: itemErr } = await db
      .from("plaid_items")
      .insert({
        user_id: user.id,
        plaid_item_id: exchanged.item_id,
        institution_id: institutionId,
        institution_name: body.institution?.name ?? null,
        status: "active",
        consent_id: consent.id,
      })
      .select("id")
      .single();
    if (itemErr) throw itemErr;
    itemRowId = item.id;

    await storeAccessToken(item.id, accessToken);

    // /accounts/get is free and returns right away, so the user sees their accounts immediately.
    const { accounts } = await plaidPost<{ accounts: PlaidAccount[] }>("/accounts/get", { access_token: accessToken });
    await upsertAccounts(user.id, item.id, accounts);

    // First sync. Usually returns "not_ready" this soon; the SYNC_UPDATES_AVAILABLE webhook
    // finishes the job. Running it anyway picks up data at banks that are already ready.
    const first = syncItem(item.id).catch((e) => console.error("first sync failed", item.id, e instanceof Error ? e.message : e));
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(first);
    else await first;

    return json(req, {
      itemId: item.id,
      institutionName: body.institution?.name ?? null,
      accounts: accounts.map((a) => ({
        name: a.name,
        mask: a.mask,
        type: a.type,
        subtype: a.subtype,
        currentBalance: a.balances.current,
      })),
    });
  } catch (e) {
    // Roll back so we never keep a Plaid connection we can't use (and never leak a Trial slot).
    if (accessToken) await plaidPost("/item/remove", { access_token: accessToken }).catch(() => {});
    if (itemRowId) await db.from("plaid_items").delete().eq("id", itemRowId);
    if (e instanceof PlaidError) return fail(req, 502, "plaid_error", "We couldn't finish linking your bank. Please try again.");
    console.error("plaid-exchange-token", e instanceof Error ? e.message : e);
    return fail(req, 500, "server_error", "Something went wrong. Please try again.");
  }
});
