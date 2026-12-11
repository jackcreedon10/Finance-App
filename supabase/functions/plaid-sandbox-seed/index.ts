// POST /plaid-sandbox-seed   (testing only)
// Links Plaid Sandbox test banks to the signed-in user without opening Plaid Link, so a demo
// account has realistic fake accounts and transactions right away. It runs the same code as a
// real link (encrypted access token, accounts, first sync).
// Refuses unless PLAID_ENV is "sandbox", so it can never touch real bank data.
// Returns: { linked: [{ institutionName, accounts, sync }] } or { alreadyLinked: true }
import { corsHeaders, fail, json } from "../_shared/cors.ts";
import { adminClient, getUser } from "../_shared/supabase.ts";
import { plaidPost, PlaidError } from "../_shared/plaid.ts";
import { linkItem } from "../_shared/link-item.ts";
import { syncItem, type SyncResult } from "../_shared/sync.ts";

// Plaid's published Sandbox institutions and test users.
// user_transactions_dynamic: checking, savings and a credit card with realistic recurring
// transactions (paychecks, rent, subscriptions). user_good: adds loans and investments.
const TEST_BANKS = [
  { institutionId: "ins_109508", name: "First Platypus Bank", username: "user_transactions_dynamic" },
  { institutionId: "ins_109511", name: "Tartan Bank", username: "user_good" },
];
const POLICY_VERSION = Deno.env.get("LINKING_POLICY_VERSION") ?? "2026-12-11";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "Use POST.");
  if ((Deno.env.get("PLAID_ENV") ?? "sandbox") !== "sandbox") return fail(req, 404, "not_found", "Not available.");

  const user = await getUser(req);
  if (!user) return fail(req, 401, "unauthorized", "Please sign in again.");

  const db = adminClient();
  const { count } = await db.from("plaid_items").select("id", { count: "exact", head: true }).eq("user_id", user.id);
  if ((count ?? 0) > 0) return json(req, { alreadyLinked: true });

  try {
    const { data: consent, error: consentErr } = await db
      .from("linking_consents")
      .insert({ user_id: user.id, policy_version: POLICY_VERSION, user_agent: "plaid-sandbox-seed" })
      .select("id")
      .single();
    if (consentErr) throw consentErr;

    const linked = [];
    for (const bank of TEST_BANKS) {
      const { public_token } = await plaidPost<{ public_token: string }>("/sandbox/public_token/create", {
        institution_id: bank.institutionId,
        initial_products: ["transactions"],
        options: {
          webhook: Deno.env.get("PLAID_WEBHOOK_URL") ?? undefined,
          override_username: bank.username,
          override_password: "pass_good",
          transactions: { days_requested: 180 },
        },
      });
      const item = await linkItem({
        userId: user.id,
        consentId: consent.id,
        publicToken: public_token,
        institution: { id: bank.institutionId, name: bank.name },
        accounts: [],
      });
      await item.firstSync;

      // Sandbox usually has transactions within a few seconds. Try a few times so the demo
      // account is full when this returns; the webhook catches anything later.
      let sync: SyncResult | void = undefined;
      for (let i = 0; i < 8; i++) {
        sync = await syncItem(item.itemId).catch(() => undefined);
        if (sync?.status === "synced" && sync.added > 0) break;
        await sleep(2500);
      }
      linked.push({ institutionName: item.institutionName, accounts: item.accounts.length, sync: sync?.status ?? "unknown" });
    }
    return json(req, { linked });
  } catch (e) {
    if (e instanceof PlaidError) {
      console.error("plaid-sandbox-seed plaid", e.errorCode, e.requestId);
      return fail(req, 502, "plaid_error", "Plaid Sandbox didn't respond. Check the Sandbox keys in Supabase.");
    }
    console.error("plaid-sandbox-seed", e instanceof Error ? e.message : e);
    return fail(req, 500, "server_error", "Something went wrong. Please try again.");
  }
});
