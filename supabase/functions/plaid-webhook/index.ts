// POST /plaid-webhook   (called by Plaid, not the browser)
// Deploy with --no-verify-jwt: Plaid has no Supabase session. We verify Plaid's own signature.
import { adminClient } from "../_shared/supabase.ts";
import { verifyPlaidWebhook } from "../_shared/webhook-verify.ts";
import { syncItem } from "../_shared/sync.ts";
import { setItemStatus, type ItemStatus } from "../_shared/item-status.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

interface PlaidWebhook {
  webhook_type: string;
  webhook_code: string;
  item_id?: string;
  error?: { error_code?: string } | null;
  initial_update_complete?: boolean;
  historical_update_complete?: boolean;
}

function itemStatusFor(w: PlaidWebhook): { status: ItemStatus; code: string | null } | null {
  if (w.webhook_type !== "ITEM") return null;
  switch (w.webhook_code) {
    case "ERROR": {
      const code = w.error?.error_code ?? null;
      return { status: code === "ITEM_LOGIN_REQUIRED" ? "login_required" : "error", code };
    }
    case "PENDING_EXPIRATION":
    case "PENDING_DISCONNECT":
      return { status: "pending_expiration", code: w.webhook_code };
    case "USER_PERMISSION_REVOKED":
    case "USER_ACCOUNT_REVOKED":
      return { status: "revoked", code: w.webhook_code };
    case "LOGIN_REPAIRED":
      return { status: "active", code: null };
    default:
      return null;
  }
}

async function handle(eventId: string | null, w: PlaidWebhook): Promise<void> {
  const db = adminClient();
  let errorText: string | null = null;
  try {
    if (!w.item_id) return;
    const { data: item } = await db.from("plaid_items").select("id").eq("plaid_item_id", w.item_id).maybeSingle();
    if (!item) return; // Removed already, or not ours.

    const change = itemStatusFor(w);
    if (change) await setItemStatus(item.id, change.status, change.code);

    const shouldSync =
      (w.webhook_type === "TRANSACTIONS" && w.webhook_code === "SYNC_UPDATES_AVAILABLE") ||
      (w.webhook_type === "ITEM" && w.webhook_code === "LOGIN_REPAIRED");
    if (shouldSync) {
      // If another sync holds the lease (often the first sync from the exchange step), wait and
      // retry so this update isn't missed. The daily cron (see README) is the final backstop.
      for (let attempt = 0; attempt < 4; attempt++) {
        const result = await syncItem(item.id);
        if (result.status !== "busy") break;
        await new Promise((r) => setTimeout(r, 15_000));
      }
    }
  } catch (e) {
    errorText = e instanceof Error ? e.message : String(e);
    console.error("plaid-webhook", w.webhook_type, w.webhook_code, errorText);
  } finally {
    if (eventId) await db.rpc("mark_plaid_webhook_processed", { p_event_id: eventId, p_error: errorText });
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const raw = await req.text();
  if (!(await verifyPlaidWebhook(raw, req.headers.get("plaid-verification")))) {
    return new Response("invalid signature", { status: 401 });
  }

  const w = JSON.parse(raw) as PlaidWebhook;
  // Webhook bodies hold ids and codes, never access tokens, so logging them is safe.
  const { data: eventId } = await adminClient().rpc("record_plaid_webhook", { p_payload: w });

  // Answer Plaid fast; do the work after the response.
  const work = handle(eventId ?? null, w);
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
  else await work;
  return new Response("ok");
});
