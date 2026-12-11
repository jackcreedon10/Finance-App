import { useState } from "react";
import { LayoutAnimation, Pressable, Text, View } from "react-native";
import { askCopy } from "@finance/copy";
import { formatUsd, fromDecimal } from "@finance/core";
import { supabase } from "@/lib/supabase";
import { formatShortDate } from "@/lib/dates";
import type { Citation } from "@/lib/ask-api";
import { space, type, usePalette } from "@/lib/theme";

const LABELS: Record<Citation["type"], [string, string]> = {
  transaction: ["transaction", "transactions"],
  account: ["account", "accounts"],
  recurring_item: ["bill or subscription", "bills and subscriptions"],
  goal: ["goal", "goals"],
  budget: ["budget", "budgets"],
};

type TxnLine = { id: string; date: string; name: string; merchant_name: string | null; amount: number };

/** "Show the work": what the answer was based on, with the transactions behind it. */
export function ShowWork({ citations }: { citations: Citation[] }) {
  const p = usePalette();
  const [open, setOpen] = useState(false);
  const [txns, setTxns] = useState<TxnLine[] | null>(null);
  if (citations.length === 0) return null;

  const counts = new Map<Citation["type"], number>();
  for (const c of citations) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  const parts = [...counts.entries()].map(([k, n]) => `${n} ${LABELS[k][n === 1 ? 0 : 1]}`);
  const txnIds = citations.filter((c) => c.type === "transaction").map((c) => c.id).slice(0, 20);

  async function toggle() {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    const next = !open;
    setOpen(next);
    if (next && txns === null && txnIds.length > 0) {
      // Read with the user's own session; RLS only returns their rows.
      const { data } = await supabase
        .from("transactions")
        .select("id, date, name, merchant_name, amount")
        .in("id", txnIds)
        .order("date", { ascending: false });
      setTxns((data as TxnLine[] | null) ?? []);
    }
  }

  return (
    <View style={{ gap: space[2], marginTop: space[2] }}>
      <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={6}>
        <Text style={[type.small, { color: p.accent }]}>
          {askCopy.showWork(parts)} · {open ? askCopy.hideWork : askCopy.showWorkLink}
        </Text>
      </Pressable>
      {open &&
        txns?.map((t) => (
          <View key={t.id} style={{ flexDirection: "row", gap: space[2] }}>
            <Text style={[type.small, { color: p.muted, width: 52 }]}>{formatShortDate(t.date)}</Text>
            <Text style={[type.small, { color: p.text, flex: 1 }]} numberOfLines={1}>{t.merchant_name ?? t.name}</Text>
            <Text style={[type.small, { color: p.text, fontVariant: ["tabular-nums"] }]}>
              {t.amount < 0 ? `+${formatUsd(fromDecimal(-t.amount))}` : formatUsd(fromDecimal(t.amount))}
            </Text>
          </View>
        ))}
    </View>
  );
}
