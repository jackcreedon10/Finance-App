import { adminClient } from "./supabase.ts";
import type { PlaidAccount } from "./plaid.ts";

// The accounts table requires mask to match ^[0-9A-Za-z]{0,4}$.
export function cleanMask(mask: string | null): string | null {
  if (!mask) return null;
  const m = mask.replace(/[^0-9A-Za-z]/g, "").slice(-4);
  return m || null;
}

// New checking and savings accounts count toward "safe to spend" by default. The user can
// change it later, so we only set this on first insert and never overwrite it.
function defaultSafeToSpend(a: PlaidAccount): boolean {
  return a.type === "depository" && (a.subtype === "checking" || a.subtype === "savings");
}

/** Upsert Plaid accounts and their balances for one item. Returns plaid_account_id -> accounts.id. */
export async function upsertAccounts(
  userId: string,
  itemId: string,
  accounts: PlaidAccount[],
): Promise<Map<string, string>> {
  if (accounts.length === 0) return new Map();
  const db = adminClient();
  const { data: existing, error: exErr } = await db
    .from("accounts")
    .select("plaid_account_id")
    .eq("item_id", itemId)
    .eq("user_id", userId);
  if (exErr) throw exErr;
  const known = new Set((existing ?? []).map((r) => r.plaid_account_id as string));

  const now = new Date().toISOString();
  const base = (a: PlaidAccount) => ({
    user_id: userId,
    item_id: itemId,
    plaid_account_id: a.account_id,
    name: a.name,
    official_name: a.official_name,
    mask: cleanMask(a.mask), // Last few characters only. Never full account numbers.
    type: a.type,
    subtype: a.subtype,
    current_balance: a.balances.current,
    available_balance: a.balances.available,
    credit_limit: a.balances.limit,
    iso_currency_code: a.balances.iso_currency_code ?? a.balances.unofficial_currency_code,
    last_balance_at: now,
  });

  const fresh = accounts.filter((a) => !known.has(a.account_id)).map((a) => ({ ...base(a), include_in_safe_to_spend: defaultSafeToSpend(a) }));
  const seen = accounts.filter((a) => known.has(a.account_id)).map(base);

  const out = new Map<string, string>();
  for (const rows of [fresh, seen]) {
    if (rows.length === 0) continue;
    const { data, error } = await db.from("accounts").upsert(rows, { onConflict: "plaid_account_id" }).select("id, plaid_account_id");
    if (error) throw error;
    for (const r of data ?? []) out.set(r.plaid_account_id as string, r.id as string);
  }
  return out;
}
