// Turning a Plaid public token into a saved connection. Shared by plaid-exchange-token (web
// Link and iPhone Hosted Link) and plaid-sandbox-seed (test data). The access token is
// encrypted before it is stored and is never returned to a client.
import { adminClient } from "./supabase.ts";
import { plaidPost, type PlaidAccount } from "./plaid.ts";
import { storeAccessToken } from "./tokens.ts";
import { upsertAccounts } from "./accounts.ts";
import { syncItem, type SyncResult } from "./sync.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

export class DuplicateItemError extends Error {}

export interface LinkInput {
  userId: string;
  consentId: string;
  publicToken: string;
  institution: { id: string | null; name: string | null } | null;
  accounts: { mask: string | null }[];
}

export interface LinkOutput {
  itemId: string;
  institutionName: string | null;
  accounts: { name: string; mask: string | null; type: string; subtype: string | null; currentBalance: number | null }[];
  firstSync: Promise<SyncResult | void>;
}

export async function linkItem(input: LinkInput): Promise<LinkOutput> {
  const db = adminClient();
  let accessToken: string | null = null;
  let itemRowId: string | null = null;
  try {
    const exchanged = await plaidPost<{ access_token: string; item_id: string }>("/item/public_token/exchange", {
      public_token: input.publicToken,
    });
    accessToken = exchanged.access_token;

    // Duplicate check: same bank and an overlapping account mask means they linked it already.
    const institutionId = input.institution?.id ?? null;
    if (institutionId) {
      const { data: existing } = await db
        .from("plaid_items")
        .select("id, accounts(mask)")
        .eq("user_id", input.userId)
        .eq("institution_id", institutionId);
      const newMasks = new Set(input.accounts.map((a) => a.mask).filter(Boolean));
      const dup = (existing ?? []).some((it: { accounts: { mask: string | null }[] }) =>
        it.accounts.some((a) => a.mask && newMasks.has(a.mask))
      );
      if (dup) throw new DuplicateItemError(input.institution?.name ?? "this bank");
    }

    const { data: item, error: itemErr } = await db
      .from("plaid_items")
      .insert({
        user_id: input.userId,
        plaid_item_id: exchanged.item_id,
        institution_id: institutionId,
        institution_name: input.institution?.name ?? null,
        status: "active",
        consent_id: input.consentId,
      })
      .select("id")
      .single();
    if (itemErr) throw itemErr;
    itemRowId = item.id;

    await storeAccessToken(item.id, accessToken);

    // /accounts/get is free and returns right away, so the user sees their accounts immediately.
    const { accounts } = await plaidPost<{ accounts: PlaidAccount[] }>("/accounts/get", { access_token: accessToken });
    await upsertAccounts(input.userId, item.id, accounts);

    // First sync. Usually returns "not_ready" this soon; the SYNC_UPDATES_AVAILABLE webhook
    // finishes the job. Running it anyway picks up data at banks that are already ready.
    const firstSync = syncItem(item.id).catch((e) => console.error("first sync failed", item.id, e instanceof Error ? e.message : e));

    return {
      itemId: item.id,
      institutionName: input.institution?.name ?? null,
      accounts: accounts.map((a) => ({
        name: a.name,
        mask: a.mask,
        type: a.type,
        subtype: a.subtype,
        currentBalance: a.balances.current,
      })),
      firstSync,
    };
  } catch (e) {
    // Roll back so we never keep a Plaid connection we can't use (and never leak a Trial slot).
    if (accessToken) await plaidPost("/item/remove", { access_token: accessToken }).catch(() => {});
    if (itemRowId) await db.from("plaid_items").delete().eq("id", itemRowId);
    throw e;
  }
}

/** Keep a background promise alive after the response is sent (Edge Runtime), or await it. */
export async function runInBackground(p: Promise<unknown>): Promise<void> {
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(p);
  else await p;
}

// ---- Hosted Link (iPhone) ----

export interface HostedLinkResult {
  publicToken: string;
  institution: { id: string | null; name: string | null } | null;
  accounts: { mask: string | null }[];
}

type LinkTokenGet = {
  link_sessions?: {
    finished_at?: string | null;
    results?: {
      item_add_results?: {
        public_token: string;
        accounts?: { mask?: string | null }[];
        institution?: { name?: string | null; institution_id?: string | null } | null;
      }[];
    } | null;
    on_success?: {
      public_token: string;
      metadata?: {
        accounts?: { mask?: string | null }[];
        institution?: { name?: string | null; institution_id?: string | null } | null;
      };
    } | null;
  }[];
};

/**
 * Read the result of a finished Hosted Link session with /link/token/get.
 * Returns null while the user hasn't finished (or exited without linking).
 */
export function parseHostedLinkResult(res: LinkTokenGet): HostedLinkResult | null {
  for (const s of [...(res.link_sessions ?? [])].reverse()) {
    const add = s.results?.item_add_results?.[0];
    if (add?.public_token) {
      return {
        publicToken: add.public_token,
        institution: add.institution ? { id: add.institution.institution_id ?? null, name: add.institution.name ?? null } : null,
        accounts: (add.accounts ?? []).map((a) => ({ mask: a.mask ?? null })),
      };
    }
    const legacy = s.on_success;
    if (legacy?.public_token) {
      const inst = legacy.metadata?.institution;
      return {
        publicToken: legacy.public_token,
        institution: inst ? { id: inst.institution_id ?? null, name: inst.name ?? null } : null,
        accounts: (legacy.metadata?.accounts ?? []).map((a) => ({ mask: a.mask ?? null })),
      };
    }
  }
  return null;
}

export async function getHostedLinkResult(linkToken: string): Promise<HostedLinkResult | null> {
  return parseHostedLinkResult(await plaidPost<LinkTokenGet>("/link/token/get", { link_token: linkToken }));
}

export async function sha256Hex(s: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
