import { adminClient } from "./supabase.ts";
import { PlaidError } from "./plaid.ts";

// Matches the check constraint on plaid_items.status.
export type ItemStatus = "active" | "login_required" | "pending_expiration" | "revoked" | "error";

export async function setItemStatus(itemId: string, status: ItemStatus, errorCode: string | null = null) {
  const { error } = await adminClient()
    .from("plaid_items")
    .update({ status, error_code: errorCode, updated_at: new Date().toISOString() })
    .eq("id", itemId);
  if (error) throw error;
}

/** Map a Plaid error to an item status, or null if it is not item-level. */
export function statusForPlaidError(e: unknown): ItemStatus | null {
  if (!(e instanceof PlaidError) || e.errorType !== "ITEM_ERROR") return null;
  switch (e.errorCode) {
    case "ITEM_LOGIN_REQUIRED":
    case "PENDING_EXPIRATION":
      return "login_required";
    case "ACCESS_NOT_GRANTED":
    case "USER_PERMISSION_REVOKED":
    case "ITEM_NOT_FOUND":
      return "revoked";
    default:
      return "error";
  }
}
