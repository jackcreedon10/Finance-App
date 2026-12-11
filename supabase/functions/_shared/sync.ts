// Transactions sync for one Plaid item, using /transactions/sync.
// Called right after linking (first sync) and from the SYNC_UPDATES_AVAILABLE webhook.
import { adminClient } from "./supabase.ts";
import { plaidPost, PlaidError, type PlaidAccount, type PlaidTransaction, type SyncResponse } from "./plaid.ts";
import { loadAccessToken } from "./tokens.ts";
import { upsertAccounts } from "./accounts.ts";
import { setItemStatus, statusForPlaidError } from "./item-status.ts";

const PAGE_SIZE = 500;
const MAX_RESTARTS = 3;
const DB_BATCH = 500;

export type SyncResult =
  | { status: "synced"; added: number; modified: number; removed: number }
  | { status: "not_ready" } // Plaid is still pulling history. The webhook will call us again.
  | { status: "busy" } // Another sync holds the lease.
  | { status: "item_error"; itemStatus: string };

interface Collected {
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removed: string[];
  accounts: PlaidAccount[];
  nextCursor: string;
}

export async function pullAll(accessToken: string, startCursor: string | undefined): Promise<Collected> {
  for (let attempt = 0; ; attempt++) {
    const out: Collected = { added: [], modified: [], removed: [], accounts: [], nextCursor: "" };
    let cursor = startCursor;
    try {
      let hasMore = true;
      while (hasMore) {
        const page = await plaidPost<SyncResponse>("/transactions/sync", {
          access_token: accessToken,
          ...(cursor ? { cursor } : {}),
          count: PAGE_SIZE,
          options: { include_original_description: false, personal_finance_category_version: "v2" },
        });
        out.added.push(...page.added);
        out.modified.push(...page.modified);
        out.removed.push(...page.removed.map((r) => r.transaction_id));
        out.accounts = page.accounts;
        out.nextCursor = page.next_cursor;
        cursor = page.next_cursor;
        hasMore = page.has_more;
      }
      return out;
    } catch (e) {
      // Plaid's rule: on this error, restart the whole update from the first page's cursor.
      if (e instanceof PlaidError && e.errorCode === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" && attempt < MAX_RESTARTS) {
        continue;
      }
      throw e;
    }
  }
}

function toRow(t: PlaidTransaction, userId: string, accountId: string) {
  // Category fields (category_id, category_source) are left to the categorizer so a
  // modified transaction from Plaid never overwrites a user's correction.
  return {
    user_id: userId,
    account_id: accountId,
    plaid_transaction_id: t.transaction_id,
    amount: t.amount,
    iso_currency_code: t.iso_currency_code ?? t.unofficial_currency_code,
    date: t.date,
    authorized_date: t.authorized_date,
    name: t.name,
    merchant_name: t.merchant_name,
    pending: t.pending,
    pending_transaction_id: t.pending_transaction_id,
    plaid_category_primary: t.personal_finance_category?.primary ?? null,
    plaid_category_detailed: t.personal_finance_category?.detailed ?? null,
    removed_at: null,
  };
}

export async function syncItem(itemId: string): Promise<SyncResult> {
  const db = adminClient();
  const { data: claimed, error: claimErr } = await db.rpc("claim_plaid_sync", { p_item_id: itemId, p_lease_seconds: 300 });
  if (claimErr) throw claimErr;
  if (!claimed) return { status: "busy" };

  try {
    const { data: item, error } = await db
      .from("plaid_items")
      .select("id, user_id, transactions_cursor")
      .eq("id", itemId)
      .single();
    if (error) throw error;

    const accessToken = await loadAccessToken(itemId);
    let pulled: Collected;
    try {
      pulled = await pullAll(accessToken, item.transactions_cursor ?? undefined);
    } catch (e) {
      const itemStatus = statusForPlaidError(e);
      if (itemStatus) {
        await setItemStatus(itemId, itemStatus, (e as PlaidError).errorCode);
        return { status: "item_error", itemStatus };
      }
      throw e;
    }

    if (!pulled.nextCursor) return { status: "not_ready" };

    // Balances come back with every sync, so the home screen stays fresh without extra calls.
    const accountMap = await upsertAccounts(item.user_id, itemId, pulled.accounts);
    if (accountMap.size === 0) {
      const { data: accs } = await db.from("accounts").select("id, plaid_account_id").eq("item_id", itemId);
      for (const a of accs ?? []) accountMap.set(a.plaid_account_id, a.id);
    }

    const rows = [...pulled.added, ...pulled.modified]
      .filter((t) => accountMap.has(t.account_id))
      .map((t) => toRow(t, item.user_id, accountMap.get(t.account_id)!));
    for (let i = 0; i < rows.length; i += DB_BATCH) {
      const { error: upErr } = await db.from("transactions").upsert(rows.slice(i, i + DB_BATCH), { onConflict: "plaid_transaction_id" });
      if (upErr) throw upErr;
    }

    const now = new Date().toISOString();
    for (let i = 0; i < pulled.removed.length; i += DB_BATCH) {
      const { error: rmErr } = await db
        .from("transactions")
        .update({ removed_at: now })
        .eq("user_id", item.user_id)
        .in("plaid_transaction_id", pulled.removed.slice(i, i + DB_BATCH));
      if (rmErr) throw rmErr;
    }

    // Save the cursor last: if anything above failed, the next run replays the same changes.
    const { error: curErr } = await db
      .from("plaid_items")
      .update({ transactions_cursor: pulled.nextCursor, last_synced_at: now, status: "active", error_code: null, updated_at: now })
      .eq("id", itemId);
    if (curErr) throw curErr;

    return { status: "synced", added: pulled.added.length, modified: pulled.modified.length, removed: pulled.removed.length };
  } finally {
    await db.rpc("release_plaid_sync", { p_item_id: itemId });
  }
}
