"use client";

// OAuth return page. Register this URL as PLAID_REDIRECT_URI and in the Plaid Dashboard
// (Developers > API > Allowed redirect URIs). Banks that use OAuth send the user back here,
// and we resume the same Link session.
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { usePlaidLinkFlow } from "@/components/plaid/usePlaidLinkFlow";
import { linkingStatusCopy as s } from "@/lib/linking-copy";

export default function PlaidOAuthReturn() {
  const router = useRouter();
  const receivedRedirectUri = useMemo(() => (typeof window === "undefined" ? undefined : window.location.href), []);
  const { state } = usePlaidLinkFlow({ receivedRedirectUri });

  return (
    <main className="mx-auto max-w-md p-6" aria-live="polite">
      {state.step === "done" ? (
        <>
          <p>{s.done(state.institutionName)}</p>
          <button type="button" className="mt-4 underline" onClick={() => router.replace("/")}>Go to home</button>
        </>
      ) : state.step === "error" ? (
        <>
          <p>{state.message}</p>
          <button type="button" className="mt-4 underline" onClick={() => router.replace("/")}>Go back</button>
        </>
      ) : (
        <p>{state.step === "saving" ? s.saving : "Finishing up with your bank…"}</p>
      )}
    </main>
  );
}
