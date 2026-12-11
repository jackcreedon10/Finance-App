"use client";

import { useRouter } from "next/navigation";
import { homeCopy } from "@finance/copy";
import { LinkAccountButton } from "@/components/plaid/LinkAccountButton";

/** First run: no accounts yet, so there's no number to show. Never show a made-up $0. */
export function EmptyHome() {
  const router = useRouter();
  return (
    <section className="card hero" aria-labelledby="empty-title">
      <h2 id="empty-title">{homeCopy.empty.title}</h2>
      <p className="muted">{homeCopy.empty.body}</p>
      <LinkAccountButton onLinked={() => router.refresh()} />
    </section>
  );
}
