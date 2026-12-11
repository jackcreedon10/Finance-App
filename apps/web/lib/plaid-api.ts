// Browser-side calls to the Plaid Edge Functions. The browser only ever handles the short-lived
// link_token and public_token. The access token stays on the server.
import { createClient } from "@/lib/supabase/client";
import { LINKING_POLICY_VERSION } from "./linking-copy";

export class LinkApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

async function call<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    // FunctionsHttpError carries the response; our functions return { error: { code, message } }.
    const ctx = (error as { context?: Response }).context;
    const payload = ctx ? await ctx.json().catch(() => null) : null;
    throw new LinkApiError(payload?.error?.code ?? "unknown", payload?.error?.message ?? "Something went wrong. Please try again.");
  }
  return data as T;
}

export interface LinkTokenResult {
  linkToken: string;
  expiration: string;
  consentId?: string;
}

export function createLinkToken(): Promise<LinkTokenResult> {
  return call("plaid-link-token", { consent: { policyVersion: LINKING_POLICY_VERSION } });
}

export function createUpdateLinkToken(itemId: string): Promise<LinkTokenResult> {
  return call("plaid-link-token", { itemId });
}

export interface LinkedAccount {
  name: string;
  mask: string | null;
  type: string;
  subtype: string | null;
  currentBalance: number | null;
}

export function exchangePublicToken(args: {
  publicToken: string;
  consentId: string;
  institution: { id: string; name: string } | null;
  accounts: { mask: string | null }[];
}): Promise<{ itemId: string; institutionName: string | null; accounts: LinkedAccount[] }> {
  return call("plaid-exchange-token", args);
}

export function removeItem(itemId: string): Promise<{ ok: true }> {
  return call("plaid-remove-item", { itemId });
}
