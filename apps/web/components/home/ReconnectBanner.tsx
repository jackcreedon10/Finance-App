"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { usePlaidLink } from "react-plaid-link";
import { homeCopy } from "@finance/copy";
import { createUpdateLinkToken, LinkApiError } from "@/lib/plaid-api";
import type { BrokenConnection } from "@/lib/home/data";

const t = homeCopy.reconnect;

/** Plaid update mode: the user signs in to their bank again. No new access token is issued. */
export function ReconnectBanner({ item }: { item: BrokenConnection }) {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSuccess = useCallback(() => {
    setToken(null);
    setBusy(false);
    router.refresh();
  }, [router]);
  const onExit = useCallback(() => {
    setToken(null);
    setBusy(false);
  }, []);
  const { open, ready } = usePlaidLink({ token, onSuccess, onExit });

  useEffect(() => {
    if (token && ready) open();
  }, [token, ready, open]);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const res = await createUpdateLinkToken(item.id);
      setToken(res.linkToken);
    } catch (e) {
      setBusy(false);
      setError(e instanceof LinkApiError ? e.message : homeCopy.loadError);
    }
  }

  return (
    <div className="alert alert-warning" role="status">
      <span className="alert-icon" aria-hidden="true">!</span>
      <div className="alert-text">
        <p className="row-title">{t.title(item.institutionName)}</p>
        <p className="small">{error ?? t.body}</p>
      </div>
      <button type="button" className="button small" onClick={start} disabled={busy}>
        {t.action}
      </button>
    </div>
  );
}
