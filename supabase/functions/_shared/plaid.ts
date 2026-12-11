// Minimal Plaid REST client (fetch-based, works in Deno Edge Functions).
// Only the endpoints the linking flow needs. Secrets never leave this module.
import { requireEnv } from "./env.ts";

const HOSTS: Record<string, string> = {
  sandbox: "https://sandbox.plaid.com",
  production: "https://production.plaid.com", // The Trial plan uses the Production host.
};

export class PlaidError extends Error {
  constructor(
    public status: number,
    public errorType: string,
    public errorCode: string,
    public requestId: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

export async function plaidPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const env = Deno.env.get("PLAID_ENV") ?? "sandbox";
  const host = HOSTS[env];
  if (!host) throw new Error(`Unknown PLAID_ENV ${env}`);
  const res = await fetch(`${host}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PLAID-CLIENT-ID": requireEnv("PLAID_CLIENT_ID"),
      "PLAID-SECRET": requireEnv("PLAID_SECRET"),
      "Plaid-Version": "2020-09-14",
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    // Log the code and request id only. Never log bodies: they can hold tokens or account data.
    console.error(`plaid ${path} failed`, res.status, data?.error_code, data?.request_id);
    throw new PlaidError(res.status, data?.error_type ?? "UNKNOWN", data?.error_code ?? "UNKNOWN", data?.request_id, data?.error_message ?? "Plaid request failed");
  }
  return data as T;
}

// ---- Types (only the fields we use) ----

export interface PlaidAccount {
  account_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string; // depository | credit | loan | investment | other
  subtype: string | null;
  balances: {
    current: number | null;
    available: number | null;
    limit: number | null;
    iso_currency_code: string | null;
    unofficial_currency_code: string | null;
  };
}

export interface PlaidTransaction {
  transaction_id: string;
  account_id: string;
  amount: number; // Positive = money out of the account.
  iso_currency_code: string | null;
  unofficial_currency_code: string | null;
  date: string;
  authorized_date: string | null;
  name: string;
  merchant_name: string | null;
  pending: boolean;
  pending_transaction_id: string | null;
  personal_finance_category: { primary: string; detailed: string } | null;
}

export interface SyncResponse {
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removed: { transaction_id: string; account_id: string }[];
  accounts: PlaidAccount[];
  next_cursor: string;
  has_more: boolean;
  transactions_update_status?: string;
}
