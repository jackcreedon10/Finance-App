import { useState } from "react";
import { LayoutAnimation, Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { cents, formatUsd, formatUsdShort, type Cents } from "@finance/core";
import { homeCopy, mobileLinkingCopy } from "@finance/copy";
import { router } from "expo-router";
import type { BrokenConnection, GoalSummary, HomeAlert, RecentTransaction, SafeToSpend, UpcomingBill } from "@/lib/home-data";
import { daysBetween, formatDay, formatShortDate } from "@/lib/dates";
import { radius, space, type, usePalette } from "@/lib/theme";
import { Body, Button, Card, CardHeader, Divider, Note } from "./ui";

// iPhone versions of apps/web/components/home/*. Same copy, same rules: never show a made-up
// number, never rely on color alone, and show the math one tap away.

export function SafeToSpendCard({ data, compact }: { data: SafeToSpend; compact?: boolean }) {
  const p = usePalette();
  const t = homeCopy.safeToSpend;
  const [open, setOpen] = useState(false);
  const amount = data.amount ?? (0 as Cents);
  const shortfall = amount < 0 ? cents(-amount) : null;
  const shown = shortfall ? (0 as Cents) : amount;
  const when = formatDay(data.periodEnd);
  const until =
    data.periodEndSource === "month_end" ? t.untilMonthEnd(when) : data.periodEndSource === "income" ? t.untilPayday(when) : t.until(when);

  function toggle() {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    void Haptics.selectionAsync();
    setOpen((o) => !o);
  }

  return (
    <Card>
      <Text style={[type.eyebrow, { color: p.muted }]}>{t.label}</Text>
      <View accessible accessibilityLabel={`${t.label}: ${formatUsdShort(shown)}, ${until}`}>
        <Text style={[type.hero, { color: p.text }, compact && { fontSize: 34, letterSpacing: -0.8 }]} adjustsFontSizeToFit numberOfLines={1}>
          {formatUsdShort(shown)}
        </Text>
        <Body muted>{until}</Body>
      </View>
      {data.perDay !== null && !shortfall && data.daysLeft > 1 && (
        <Text style={[type.body, { color: p.positive, fontWeight: "600" }]}>{t.perDay(formatUsdShort(data.perDay))}</Text>
      )}
      {shortfall && <Note tone="warning">{t.shortfall(formatUsd(shortfall))}</Note>}
      {data.staleAccounts > 0 && <Note>{t.stale(data.staleAccounts)}</Note>}
      {data.periodEndSource === "month_end" && <Body muted small>{t.noPayday}</Body>}

      <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={8}>
        <Text style={[type.small, { color: p.accent, fontWeight: "600" }]}>
          {t.howTitle} {open ? "▴" : "▾"}
        </Text>
      </Pressable>
      {open && (
        <View style={{ gap: space[2] }}>
          <MathRow label={t.rows.cash} value={formatUsd(data.cash)} />
          <MathRow label={t.rows.bills} value={`−${formatUsd(data.billsDue)}`} />
          {data.goalSetAside > 0 && <MathRow label={t.rows.goals} value={`−${formatUsd(data.goalSetAside)}`} />}
          {data.buffer > 0 && <MathRow label={t.rows.buffer} value={`−${formatUsd(data.buffer)}`} />}
          <Divider />
          <MathRow label={t.rows.result} value={formatUsd(amount)} bold />
          <Body muted small>{t.note}</Body>
        </View>
      )}
    </Card>
  );
}

function MathRow({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  const p = usePalette();
  const weight = bold ? ("700" as const) : ("400" as const);
  return (
    <View style={styles.row}>
      <Text style={[type.small, { color: bold ? p.text : p.muted, fontWeight: weight, flex: 1 }]}>{label}</Text>
      <Text style={[type.small, { color: p.text, fontWeight: weight, fontVariant: ["tabular-nums"] }]}>{value}</Text>
    </View>
  );
}

export function NoCashAccounts() {
  const p = usePalette();
  return (
    <Card>
      <Text style={[type.eyebrow, { color: p.muted }]}>{homeCopy.safeToSpend.label}</Text>
      <Body muted>{homeCopy.safeToSpend.noCashAccounts}</Body>
    </Card>
  );
}

const SEVERITY_LABEL: Record<HomeAlert["severity"], string> = { info: "Note", warning: "Heads up", urgent: "Important" };

export function AlertsList({ alerts, onDismiss }: { alerts: HomeAlert[]; onDismiss: (id: string) => void }) {
  const p = usePalette();
  if (alerts.length === 0) return null;
  return (
    <View style={{ gap: space[2] }}>
      {alerts.map((a) => {
        const bg = a.severity === "urgent" ? p.urgentBg : a.severity === "warning" ? p.warningBg : p.infoBg;
        const fg = a.severity === "urgent" ? p.urgent : a.severity === "warning" ? p.warning : p.text;
        return (
          <View key={a.id} style={[styles.alert, { backgroundColor: bg }]} accessible={false}>
            <View style={{ flex: 1, gap: 2 }} accessible accessibilityLabel={`${SEVERITY_LABEL[a.severity]}: ${a.title}. ${a.body ?? ""}`}>
              <Text style={[type.small, { color: fg, fontWeight: "600" }]}>{a.title}</Text>
              {a.body && <Text style={[type.small, { color: p.text }]}>{a.body}</Text>}
            </View>
            <Pressable
              onPress={() => onDismiss(a.id)}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={`${homeCopy.alerts.dismiss}: ${a.title}`}
            >
              <Text style={{ color: p.muted, fontSize: 20 }}>×</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

export function ReconnectBanner({ item }: { item: BrokenConnection }) {
  const p = usePalette();
  const t = homeCopy.reconnect;
  return (
    <View style={[styles.alert, { backgroundColor: p.warningBg }]} accessible>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type.small, { color: p.warning, fontWeight: "600" }]}>{t.title(item.institutionName)}</Text>
        <Text style={[type.small, { color: p.text }]}>{t.body}</Text>
      </View>
    </View>
  );
}

export function UpcomingBills({ bills, today }: { bills: UpcomingBill[]; today: string }) {
  const t = homeCopy.bills;
  const relative = (due: string) => {
    const n = daysBetween(today, due);
    return n <= 0 ? t.today : n === 1 ? t.tomorrow : t.inDays(n);
  };
  return (
    <Card>
      <CardHeader title={t.title} />
      {bills.length === 0 ? (
        <Body muted>{t.empty}</Body>
      ) : (
        bills.map((b, i) => (
          <View key={b.id} style={{ gap: space[3] }}>
            {i > 0 && <Divider />}
            <ListRow title={b.name} subtitle={`${relative(b.dueDate)} · ${formatDay(b.dueDate)}`} amount={formatUsd(b.amount)} />
          </View>
        ))
      )}
    </Card>
  );
}

export function GoalsList({ goals }: { goals: GoalSummary[] }) {
  const p = usePalette();
  const t = homeCopy.goals;
  return (
    <Card>
      <CardHeader title={t.title} />
      {goals.length === 0 ? (
        <Body muted>{t.empty}</Body>
      ) : (
        goals.map((g) => {
          const pct = Math.round(g.fraction * 100);
          return (
            <View
              key={g.id}
              style={{ gap: space[2] }}
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={g.name}
              accessibilityValue={{ min: 0, max: 100, now: pct, text: `${pct}%` }}
            >
              <View style={styles.row}>
                <Body style={{ fontWeight: "600", flex: 1 }}>{g.name}</Body>
                <Body small>{t.saved(formatUsdShort(g.saved), formatUsdShort(g.target))}</Body>
              </View>
              <View style={[styles.track, { backgroundColor: p.border }]}>
                <View style={[styles.fill, { width: `${Math.min(Math.max(pct, 2), 100)}%`, backgroundColor: p.accent }]} />
              </View>
              <Body muted small>
                {pct >= 100 ? t.done : g.monthlyNeeded !== null ? t.perMonth(formatUsdShort(g.monthlyNeeded)) : `${pct}%`}
              </Body>
            </View>
          );
        })
      )}
    </Card>
  );
}

export function RecentActivity({ transactions, onSeeAll }: { transactions: RecentTransaction[]; onSeeAll?: () => void }) {
  const t = homeCopy.activity;
  return (
    <Card>
      <CardHeader title={t.title} action={onSeeAll ? t.seeAll : undefined} onAction={onSeeAll} />
      {transactions.length === 0 ? (
        <Body muted>{t.empty}</Body>
      ) : (
        transactions.map((x, i) => {
          // Plaid sign: positive = money out. Money in gets a plus sign, never color alone.
          const moneyIn = x.amount < 0;
          const shown = formatUsd(cents(Math.abs(x.amount)));
          const sub = `${formatShortDate(x.date)} · ${x.category ?? t.uncategorized}${x.pending ? ` · ${t.pending}` : ""}`;
          return (
            <View key={x.id} style={{ gap: space[3] }}>
              {i > 0 && <Divider />}
              <ListRow
                title={x.name}
                subtitle={sub}
                amount={moneyIn ? `+${shown}` : shown}
                positive={moneyIn}
                a11yAmount={`${shown} ${moneyIn ? "received" : "spent"}`}
              />
            </View>
          );
        })
      )}
    </Card>
  );
}

export function ListRow({ title, subtitle, amount, positive, a11yAmount }: { title: string; subtitle: string; amount: string; positive?: boolean; a11yAmount?: string }) {
  const p = usePalette();
  return (
    <View style={styles.row} accessible accessibilityLabel={`${title}, ${subtitle}, ${a11yAmount ?? amount}`}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type.body, { color: p.text, fontWeight: "500" }]} numberOfLines={1}>{title}</Text>
        <Text style={[type.small, { color: p.muted }]} numberOfLines={1}>{subtitle}</Text>
      </View>
      <Text style={[type.body, { color: positive ? p.positive : p.text, fontWeight: "600", fontVariant: ["tabular-nums"] }]}>{amount}</Text>
    </View>
  );
}

/** First run: no accounts yet, so there's no number to show. Never show a made-up $0. */
export function EmptyHome() {
  const p = usePalette();
  return (
    <Card style={{ gap: space[4], paddingVertical: space[6] }}>
      <Text accessibilityRole="header" style={[type.title, { color: p.text, fontSize: 24 }]}>{homeCopy.empty.title}</Text>
      <Body muted>{homeCopy.empty.body}</Body>
      <Button title={mobileLinkingCopy.linkAccount} onPress={() => router.push("/link")} />
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space[3] },
  alert: { flexDirection: "row", alignItems: "flex-start", gap: space[3], padding: space[3] + 2, borderRadius: radius.md },
  track: { height: 8, borderRadius: radius.pill, overflow: "hidden" },
  fill: { height: 8, borderRadius: radius.pill },
});
