// POST /plaid-remove-item   Body: { itemId: string }
// Disconnects a bank: revokes access at Plaid, then deletes the item, its encrypted token,
// accounts and transactions (cascade). "Easy disconnect" is a trust requirement in the doc.
import { corsHeaders, fail, json } from "../_shared/cors.ts";
import { adminClient, getUser } from "../_shared/supabase.ts";
import { plaidPost, PlaidError } from "../_shared/plaid.ts";
import { loadAccessToken } from "../_shared/tokens.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "Use POST.");

  const user = await getUser(req);
  if (!user) return fail(req, 401, "unauthorized", "Please sign in again.");

  const { itemId } = await req.json().catch(() => ({}));
  if (!itemId) return fail(req, 400, "bad_request", "Something went wrong. Please try again.");

  const db = adminClient();
  const { data: item } = await db.from("plaid_items").select("id").eq("id", itemId).eq("user_id", user.id).maybeSingle();
  if (!item) return fail(req, 404, "not_found", "We couldn't find that connection.");

  try {
    const accessToken = await loadAccessToken(item.id);
    await plaidPost("/item/remove", { access_token: accessToken });
  } catch (e) {
    // If Plaid already forgot the item, carry on and delete our copy.
    if (!(e instanceof PlaidError && e.errorCode === "ITEM_NOT_FOUND")) {
      console.error("plaid-remove-item", e instanceof Error ? e.message : e);
      return fail(req, 502, "plaid_error", "We couldn't disconnect right now. Please try again in a minute.");
    }
  }

  // GUESS: delete history too. If the product wants to keep past transactions after a
  // disconnect, change this to mark the item revoked instead.
  const { error } = await db.from("plaid_items").delete().eq("id", item.id);
  if (error) return fail(req, 500, "server_error", "Something went wrong. Please try again.");
  return json(req, { ok: true });
});
