// POST /plaid-link-token
// Body: { consent: { policyVersion: string }, itemId?: string }
//   - consent is required for a new link. It is recorded before a token is issued.
//   - itemId (optional) creates a token in update mode to repair a broken connection.
// Returns: { linkToken, expiration }
import { corsHeaders, fail, json } from "../_shared/cors.ts";
import { adminClient, getUser } from "../_shared/supabase.ts";
import { plaidPost, PlaidError } from "../_shared/plaid.ts";
import { loadAccessToken } from "../_shared/tokens.ts";
import { requireEnv } from "../_shared/env.ts";

// GUESS: Trial plan is capped at 10 connected items across the whole app. We stop new links at
// this number so the 11th person sees a calm "we're full" message, not a Plaid error.
// Raise or unset PLAID_MAX_ITEMS once production access is approved.
const MAX_ITEMS = Number(Deno.env.get("PLAID_MAX_ITEMS") ?? "10");
// GUESS: 3 per user matches the doc's free tier. Set to 0 to disable.
const MAX_ITEMS_PER_USER = Number(Deno.env.get("PLAID_MAX_ITEMS_PER_USER") ?? "3");
const CURRENT_POLICY_VERSION = Deno.env.get("LINKING_POLICY_VERSION") ?? "2026-12-11";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "Use POST.");

  const user = await getUser(req);
  if (!user) return fail(req, 401, "unauthorized", "Please sign in again.");

  let body: { consent?: { policyVersion?: string }; itemId?: string };
  try {
    body = await req.json();
  } catch {
    return fail(req, 400, "bad_request", "Something went wrong. Please try again.");
  }

  const db = adminClient();
  const baseRequest = {
    client_name: Deno.env.get("PLAID_CLIENT_NAME") ?? "Finance App",
    language: "en",
    country_codes: ["US"],
    user: { client_user_id: user.id }, // Our opaque user id. No email or phone sent to Plaid.
    webhook: requireEnv("PLAID_WEBHOOK_URL"),
    ...(Deno.env.get("PLAID_REDIRECT_URI") ? { redirect_uri: Deno.env.get("PLAID_REDIRECT_URI") } : {}),
  };

  try {
    // ---- Update mode: repair an existing connection (no new consent or cap check) ----
    if (body.itemId) {
      const { data: item } = await db.from("plaid_items").select("id").eq("id", body.itemId).eq("user_id", user.id).maybeSingle();
      if (!item) return fail(req, 404, "not_found", "We couldn't find that connection.");
      const accessToken = await loadAccessToken(item.id);
      const res = await plaidPost<{ link_token: string; expiration: string }>("/link/token/create", {
        ...baseRequest,
        access_token: accessToken,
      });
      return json(req, { linkToken: res.link_token, expiration: res.expiration });
    }

    // ---- New link: consent first ----
    if (body.consent?.policyVersion !== CURRENT_POLICY_VERSION) {
      return fail(req, 400, "consent_required", "Please review and agree to how we use your data before linking.");
    }

    if (MAX_ITEMS > 0) {
      const { count } = await db.from("plaid_items").select("id", { count: "exact", head: true });
      if ((count ?? 0) >= MAX_ITEMS) {
        return fail(req, 409, "capacity_reached", "We're at capacity for new bank connections right now. We'll let you know as soon as a spot opens.");
      }
    }
    if (MAX_ITEMS_PER_USER > 0) {
      const { count } = await db.from("plaid_items").select("id", { count: "exact", head: true }).eq("user_id", user.id);
      if ((count ?? 0) >= MAX_ITEMS_PER_USER) {
        return fail(req, 409, "user_limit_reached", `You can link up to ${MAX_ITEMS_PER_USER} banks for now.`);
      }
    }

    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
    const { data: consent, error: consentErr } = await db
      .from("linking_consents")
      .insert({ user_id: user.id, policy_version: CURRENT_POLICY_VERSION, ip, user_agent: req.headers.get("user-agent") })
      .select("id")
      .single();
    if (consentErr) throw consentErr;

    const res = await plaidPost<{ link_token: string; expiration: string }>("/link/token/create", {
      ...baseRequest,
      products: ["transactions"],
      // GUESS: consent for loans and investments now, billed only when we first call those
      // endpoints (post-MVP debt planner and holdings). Balances for these accounts come from
      // the accounts list we already get, so net worth works without them.
      additional_consented_products: (Deno.env.get("PLAID_ADDITIONAL_PRODUCTS") ?? "liabilities,investments")
        .split(",").map((s) => s.trim()).filter(Boolean),
      // GUESS: 180 days covers the 90-day budget draft and gives recurring detection two
      // cycles of quarterly bills. Plaid allows up to 730.
      transactions: { days_requested: Number(Deno.env.get("PLAID_DAYS_REQUESTED") ?? "180") },
    });

    return json(req, { linkToken: res.link_token, expiration: res.expiration, consentId: consent.id });
  } catch (e) {
    if (e instanceof PlaidError) return fail(req, 502, "plaid_error", "We couldn't reach the bank connection service. Please try again in a minute.");
    console.error("plaid-link-token", e instanceof Error ? e.message : e);
    return fail(req, 500, "server_error", "Something went wrong. Please try again.");
  }
});
