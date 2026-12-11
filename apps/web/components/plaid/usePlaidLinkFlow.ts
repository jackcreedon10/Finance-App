"use client";

import { useCallback, useEffect, useState } from "react";
import { usePlaidLink, type PlaidLinkOnSuccessMetadata, type PlaidLinkOnExit } from "react-plaid-link";
import { createLinkToken, exchangePublicToken, LinkApiError, type LinkedAccount } from "@/lib/plaid-api";
import { linkingStatusCopy as s } from "@/lib/linking-copy";

// Saved so the OAuth redirect page can resume the same Link session (some banks, like Chase,
// send the user to their site and back). Link tokens are short-lived and single-user.
export const LINK_SESSION_KEY = "plaid_link_session";

export type FlowState =
  | { step: "idle" }
  | { step: "consent" }
  | { step: "preparing" }
  | { step: "linking" }
  | { step: "saving" }
  | { step: "done"; institutionName: string | null; accounts: LinkedAccount[] }
  | { step: "error"; message: string };

export function usePlaidLinkFlow(opts: { receivedRedirectUri?: string } = {}) {
  const [state, setState] = useState<FlowState>({ step: "idle" });
  const [session, setSession] = useState<{ linkToken: string; consentId: string } | null>(() => {
    if (!opts.receivedRedirectUri || typeof window === "undefined") return null;
    const saved = window.localStorage.getItem(LINK_SESSION_KEY);
    return saved ? JSON.parse(saved) : null;
  });

  const onSuccess = useCallback(
    async (publicToken: string | null, metadata: PlaidLinkOnSuccessMetadata) => {
      if (!session || !publicToken) return;
      setState({ step: "saving" });
      try {
        const res = await exchangePublicToken({
          publicToken,
          consentId: session.consentId,
          institution: metadata.institution ? { id: metadata.institution.institution_id, name: metadata.institution.name } : null,
          accounts: metadata.accounts.map((a) => ({ mask: a.mask ?? null })),
        });
        setState({ step: "done", institutionName: res.institutionName, accounts: res.accounts });
      } catch (e) {
        setState({ step: "error", message: e instanceof LinkApiError ? e.message : s.genericError });
      } finally {
        window.localStorage.removeItem(LINK_SESSION_KEY);
        setSession(null);
      }
    },
    [session],
  );

  const onExit = useCallback<PlaidLinkOnExit>((err) => {
    window.localStorage.removeItem(LINK_SESSION_KEY);
    setSession(null);
    setState(err ? { step: "error", message: s.exitedWithError } : { step: "idle" });
  }, []);

  const { open, ready } = usePlaidLink({
    token: session?.linkToken ?? null,
    onSuccess,
    onExit,
    ...(opts.receivedRedirectUri ? { receivedRedirectUri: opts.receivedRedirectUri } : {}),
  });

  // Open Link as soon as a token is loaded (fresh start, or resuming after an OAuth redirect).
  useEffect(() => {
    if (session && ready && state.step !== "saving" && state.step !== "done") {
      setState({ step: "linking" });
      open();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, ready]);

  const start = useCallback(() => setState({ step: "consent" }), []);
  const cancel = useCallback(() => setState({ step: "idle" }), []);

  const agree = useCallback(async () => {
    setState({ step: "preparing" });
    try {
      const res = await createLinkToken();
      const next = { linkToken: res.linkToken, consentId: res.consentId! };
      window.localStorage.setItem(LINK_SESSION_KEY, JSON.stringify(next));
      setSession(next);
    } catch (e) {
      setState({ step: "error", message: e instanceof LinkApiError ? e.message : s.genericError });
    }
  }, []);

  return { state, start, cancel, agree };
}
