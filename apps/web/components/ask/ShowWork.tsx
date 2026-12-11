"use client";

import { useState } from "react";
import { askCopy } from "@finance/copy";
import { formatUsd, fromDecimal } from "@finance/core";
import { createClient } from "@/lib/supabase/client";
import type { Citation } from "@/lib/ask-api";
import styles from "./ask.module.css";

const LABELS: Record<Citation["type"], [string, string]> = {
  transaction: ["transaction", "transactions"],
  account: ["account", "accounts"],
  recurring_item: ["bill or subscription", "bills and subscriptions"],
  goal: ["goal", "goals"],
  budget: ["budget", "budgets"],
};

interface TxnLine {
  id: string;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
}

/** "Show the work": what the answer was based on, with the transactions behind it. */
export function ShowWork({ citations }: { citations: Citation[] }) {
  const [open, setOpen] = useState(false);
  const [txns, setTxns] = useState<TxnLine[] | null>(null);

  if (citations.length === 0) return null;

  const counts = new Map<Citation["type"], number>();
  for (const c of citations) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  const parts = [...counts.entries()].map(([type, n]) => `${n} ${LABELS[type][n === 1 ? 0 : 1]}`);
  const txnIds = citations.filter((c) => c.type === "transaction").map((c) => c.id).slice(0, 20);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && txns === null && txnIds.length > 0) {
      // Read with the user's own session; RLS only returns their rows.
      const { data } = await createClient()
        .from("transactions")
        .select("id, date, name, merchant_name, amount")
        .in("id", txnIds)
        .order("date", { ascending: false });
      setTxns((data as TxnLine[] | null) ?? []);
    }
  }

  return (
    <div className={styles.work}>
      <button type="button" className={styles.linkButton} onClick={toggle} aria-expanded={open}>
        {askCopy.showWork(parts)} · {open ? askCopy.hideWork : askCopy.showWorkLink}
      </button>
      {open && txns && txns.length > 0 && (
        <ul className={styles.workList}>
          {txns.map((t) => (
            <li key={t.id}>
              <span>{t.date}</span>
              <span className={styles.workName}>{t.merchant_name ?? t.name}</span>
              <span>{t.amount < 0 ? `+${formatUsd(fromDecimal(-t.amount))}` : formatUsd(fromDecimal(t.amount))}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
