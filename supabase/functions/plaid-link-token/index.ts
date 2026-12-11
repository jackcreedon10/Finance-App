// POST /plaid-link-token
// Body: { consent: { policyVersion: string }, itemId?: string, hosted?: { completionRedirectUri: string } }
//   - consent is required for a new link. It is recorded before a token is issued.
//   - itemId (optional) creates a token in update mode to repair a broken connection.
//   - hosted (optional, iPhone) asks Plaid for a Hosted Link page to open in the in-app browser.
// Returns: { linkToken, expiration, consentId?, hostedLinkUrl? }
import { corsHeaders, fail, json } from "../_shared/cors.ts";
import { adminClient, getUser } from "../_shared/supabase.ts";
import { plaidPost, PlaidError } from "../_shared/plaid.ts";
import { loadAccessToken } from "../_shared/tokens.ts";
import { requireEnv } from "../_shared/env.ts";
import { sha256Hex } from "../_shared/link-item.ts";

// GUESS: Trial plan is capped at 10 connected items across the whole app. We stop new links at
// this number so the 11th person sees a calm "we're full" message, not a Plaid error.
// Raise or unset PLAID_MAX_ITEMS once production access is approved.
const MAX_ITEMS = Number(Deno.env.get("PLAID_MAX_ITEMS") ?? "10");
// GUESS: 3 per user matches the doc's free tier. Set to 0 to disable.
const MAX_ITEMS_PER_USER = Number(Deno.env.get("PLAID_MAX_ITEMS_PER_USER") ?? "3");
const CURRENT_POLICY_VERSION = Deno.env.get("LINKING_POLICY_VERSION") ?? "2026-12-11";
// The app's own scheme (financeapp://) or Expo Go during development (exp://).
const HOSTED_REDIRECT = /^(financeapp|exp):\/\/[\w.:/?=&%-]*$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "Use POST.");

  const user = await getUser(req);
  if (!user) return fail(req, 401, "unauthorized", "Please sign in again.");

  let body: { consent?: { policyVersion?: string }; itemId?: string; hosted?: { completionRedirectUri?: string } };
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

  // Hosted Link for the iPhone app. Plaid sends the browser to completionRedirectUri when the
  // user finishes or exits; the app then asks plaid-exchange-token for the result.
  const hostedRedirect = body.hosted?.completionRedirectUri;
  if (hostedRedirect !== undefined && !HOSTED_REDIRECT.test(hostedRedirect)) {
    return fail(req, 400, "bad_request", "Something went wrong. Please try again.");
  }
  const hostedLink = hostedRedirect
    ? {
      hosted_link: {
        completion_redirect_uri: hostedRedirect,
        // App-to-app OAuth (e.g. Chase) needs a registered universal link in PLAID_REDIRECT_URI.
        ...(Deno.env.get("PLAID_REDIRECT_URI") ? { is_mobile_app: true } : {}),
      },
    }
    : {};

  try {
    // ---- Update mode: repair an existing connection (no new consent or cap check) ----
    if (body.itemId) {
      const { data: item } = await db.from("plaid_items").select("id").eq("id", body.itemId).eq("user_id", user.id).maybeSingle();
      if (!item) return fail(req, 404, "not_found", "We couldn't find that connection.");
      const accessToken = await loadAccessToken(item.id);
      const res = await plaidPost<{ link_token: string; expiration: string; hosted_link_url?: string }>("/link/token/create", {
        ...baseRequest,
        ...hostedLink,
        access_token: accessToken,
      });
      return json(req, { linkToken: res.link_token, expiration: res.expiration, hostedLinkUrl: res.hosted_link_url });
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

    const res = await plaidPost<{ link_token: string; expiration: string; hosted_link_url?: string }>("/link/token/create", {
      ...baseRequest,
      ...hostedLink,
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

    // Remember which link token this consent belongs to, so only this user can redeem it.
    await db.from("linking_consents").update({ link_token_sha256: await sha256Hex(res.link_token) }).eq("id", consent.id);

    return json(req, { linkToken: res.link_token, expiration: res.expiration, consentId: consent.id, hostedLinkUrl: res.hosted_link_url });
  } catch (e) {
    if (e instanceof PlaidError) return fail(req, 502, "plaid_error", "We couldn't reach the bank connection service. Please try again in a minute.");
    console.error("plaid-link-token", e instanceof Error ? e.message : e);
    return fail(req, 500, "server_error", "Something went wrong. Please try again.");
  }
});
