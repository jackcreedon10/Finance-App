// Calls to the Plaid Edge Functions. The phone only handles a short-lived link token and the
// Hosted Link page address. Public tokens and access tokens stay on the server.
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { LINKING_POLICY_VERSION, linkingStatusCopy, mobileLinkingCopy } from "@finance/copy";
import { supabase } from "./supabase";

export class LinkApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

async function call<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    // FunctionsHttpError carries the response; our functions return { error: { code, message } }.
    const ctx = (error as { context?: Response }).context;
    const payload = ctx ? await ctx.json().catch(() => null) : null;
    throw new LinkApiError(payload?.error?.code ?? "unknown", payload?.error?.message ?? linkingStatusCopy.genericError);
  }
  return data as T;
}

export type LinkedAccount = { name: string; mask: string | null; type: string; subtype: string | null; currentBalance: number | null };
export type LinkResult = { institutionName: string | null; accounts: LinkedAccount[] };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Plaid Hosted Link in the in-app browser (works in Expo Go and in the App Store build, no
 * native Plaid SDK needed). Returns null if the user closed it without linking.
 */
export async function linkWithHostedLink(onStatus: (text: string) => void): Promise<LinkResult | null> {
  const redirect = Linking.createURL("plaid-complete");
  const token = await call<{ linkToken: string; consentId: string; hostedLinkUrl?: string }>("plaid-link-token", {
    consent: { policyVersion: LINKING_POLICY_VERSION },
    hosted: { completionRedirectUri: redirect },
  });
  if (!token.hostedLinkUrl) throw new LinkApiError("no_hosted_link", linkingStatusCopy.genericError);

  onStatus(mobileLinkingCopy.opening);
  await WebBrowser.openAuthSessionAsync(token.hostedLinkUrl, redirect);

  // The browser closes when the user finishes or exits. Ask the server what happened; Plaid
  // can take a moment to record the result.
  onStatus(mobileLinkingCopy.checking);
  for (let i = 0; i < 6; i++) {
    const res = await call<({ pending: true } & Partial<LinkResult>) | (LinkResult & { pending?: undefined })>("plaid-exchange-token", {
      linkToken: token.linkToken,
      consentId: token.consentId,
    });
    if (!res.pending) return { institutionName: res.institutionName ?? null, accounts: res.accounts ?? [] };
    await sleep(1500);
  }
  return null;
}

/** Testing only: link Plaid Sandbox test banks to this account. The server refuses outside Sandbox. */
export function addSandboxTestBanks(): Promise<{ alreadyLinked?: boolean; linked?: { institutionName: string; accounts: number; sync: string }[] }> {
  return call("plaid-sandbox-seed", {});
}
