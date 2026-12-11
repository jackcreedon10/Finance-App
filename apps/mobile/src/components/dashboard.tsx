import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { router } from "expo-router";
import { cents, formatUsdShort, type Cents } from "@finance/core";
import { dashboardCopy as d } from "@finance/copy";
import type { NetWorth } from "@/lib/home-data";
import type { AccountGroup, CategorySpend, MonthFlow, SpendingOverview } from "@/lib/dashboard-data";
import { daysBetween, parseDate } from "@/lib/dates";
import { radius, space, type, usePalette, type Palette } from "@/lib/theme";
import { Body, Card, CardHeader, Divider } from "./ui";

// Dashboard cards for Home. Numbers come from SQL functions shared with the AI chat; nothing
// here does money math beyond adding up rows it was given. Color is never the only signal:
// every bar has its amount written next to it.

const whole = (v: Cents) => formatUsdShort(cents(Math.round(v / 100) * 100));

// ---------------------------------------------------------------------------------------------
// Net worth

export function NetWorthHero({ data, today }: { data: NetWorth; today: string }) {
  const p = usePalette();
  const t = d.netWorth;
  const points = [...data.history, { asOf: today, netWorth: data.netWorth }];
  const first = data.history[0];
  const change = first ? cents(data.netWorth - first.netWorth) : null;
  const days = first ? Math.max(daysBetween(first.asOf, today), 1) : 0;
  const changeText =
    change === null || data.history.length < 2
      ? null
      : Math.abs(change) < 100
        ? t.flat(days)
        : change > 0
          ? t.up(whole(change), days)
          : t.down(whole(cents(-change)), days);
  const total = data.assets + data.liabilities;
  const ownShare = total > 0 ? data.assets / total : 1;

  return (
    <Card label={`${t.title}: ${formatUsdShort(data.netWorth)}`}>
      <Text style={[type.eyebrow, { color: p.muted }]}>{t.title}</Text>
      <Text style={[type.hero, { color: p.text, fontSize: 44 }]} adjustsFontSizeToFit numberOfLines={1}>
        {whole(data.netWorth)}
      </Text>
      {changeText ? <Body small style={{ color: p.text }}>{changeText}</Body> : <Body muted small>{t.noHistory}</Body>}
      {points.length > 2 && <Sparkline values={points.map((x) => x.netWorth)} color={p.accent} />}

      <View style={[styles.split, { backgroundColor: p.border }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={{ flex: ownShare, backgroundColor: p.accent }} />
        <View style={{ flex: 1 - ownShare, backgroundColor: p.urgent, opacity: 0.55 }} />
      </View>
      <View style={styles.row}>
        <View>
          <Body muted small>{t.own}</Body>
          <Body style={{ fontWeight: "600" }}>{whole(data.assets)}</Body>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Body muted small>{t.owe}</Body>
          <Body style={{ fontWeight: "600" }}>{whole(data.liabilities)}</Body>
        </View>
      </View>
    </Card>
  );
}

function Sparkline({ values, color }: { values: number[]; color: string }) {
  const w = 300;
  const h = 56;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const path = values
    .map((v, i) => `${i === 0 ? "M" : "L"}${((i / (values.length - 1)) * w).toFixed(1)},${(h - 4 - ((v - min) / span) * (h - 8)).toFixed(1)}`)
    .join(" ");
  return (
    <Svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" accessibilityElementsHidden>
      <Path d={path} stroke={color} strokeWidth={2.5} fill="none" strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------------------------
// Spending this month

export function SpendingThisMonthCard({ thisMonth, lastMonthToDate, monthLabel }: { thisMonth: SpendingOverview; lastMonthToDate: SpendingOverview; monthLabel: string }) {
  const p = usePalette();
  const t = d.spending;
  const diff = thisMonth.spending - lastMonthToDate.spending;
  const comparison =
    // Nothing to compare against (or refunds outweighed spending last month), so say nothing.
    lastMonthToDate.spending <= 0
      ? null
      : Math.abs(diff) < Math.max(1000, lastMonthToDate.spending * 0.03)
        ? t.vsLastMonth.same
        : diff < 0
          ? t.vsLastMonth.less(whole(cents(-diff)))
          : t.vsLastMonth.more(whole(cents(diff)));

  return (
    <Card>
      <CardHeader title={t.thisMonth} action={t.seeAll} onAction={() => router.push("/spending")} />
      <View accessible accessibilityLabel={`${t.soFar(monthLabel)}: ${whole(thisMonth.spending)}. ${comparison ?? ""}`}>
        <Text style={[type.title, { color: p.text }]}>{whole(thisMonth.spending)}</Text>
        <Body muted small>{t.soFar(monthLabel)}</Body>
      </View>
      {comparison && <Body small>{comparison}</Body>}
      {thisMonth.byCategory.length === 0 ? (
        <Body muted>{t.empty}</Body>
      ) : (
        <View style={{ gap: space[3], marginTop: space[1] }}>
          {thisMonth.byCategory.slice(0, 4).map((cat) => (
            <CategoryBar key={cat.categoryId ?? cat.name} cat={cat} max={thisMonth.byCategory[0]!.amount} total={thisMonth.spending} />
          ))}
        </View>
      )}
    </Card>
  );
}

export function CategoryBar({
  cat,
  max,
  total,
  selected,
  onPress,
}: {
  cat: CategorySpend;
  max: number;
  total: number;
  selected?: boolean;
  onPress?: () => void;
}) {
  const p = usePalette();
  const pct = total > 0 ? Math.round((cat.amount / total) * 100) : 0;
  const width = max > 0 ? Math.max((cat.amount / max) * 100, 2) : 0;
  const body = (
    <View style={{ gap: 6 }}>
      <View style={styles.row}>
        <Text style={[type.small, { color: p.text, fontWeight: selected ? "700" : "500", flex: 1 }]} numberOfLines={1}>{cat.name}</Text>
        <Text style={[type.small, { color: p.text, fontWeight: "600", fontVariant: ["tabular-nums"] }]}>{whole(cat.amount)}</Text>
      </View>
      <View style={[styles.track, { backgroundColor: p.border }]}>
        <View style={[styles.fill, { width: `${width}%`, backgroundColor: p.accent, opacity: selected === false ? 0.35 : 1 }]} />
      </View>
    </View>
  );
  if (!onPress) return <View accessible accessibilityLabel={`${cat.name}: ${whole(cat.amount)}, ${d.spending.share(pct)}`}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${cat.name}: ${whole(cat.amount)}, ${d.spending.share(pct)}`}
    >
      {body}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------------------------
// Money in and out (last 6 months)

export function CashFlowCard({ months, today }: { months: MonthFlow[]; today: string }) {
  const p = usePalette();
  const t = d.cashFlow;
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.spending]));
  const current = months.at(-1);
  const net = current ? current.income - current.spending : 0;
  const label = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(parseDate(iso));
  const h = 96;

  return (
    <Card>
      <CardHeader title={t.title} />
      {current && (current.income > 0 || current.spending > 0) && (
        <Body small>{net >= 0 ? t.net.saved(whole(cents(net))) : t.net.over(whole(cents(-net)))}</Body>
      )}
      <View style={styles.legend} accessibilityElementsHidden>
        <Legend color={p.accent} text={t.moneyIn} p={p} />
        <Legend color={p.muted} text={t.moneyOut} p={p} />
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" }}>
        {months.map((m) => {
          const isCurrent = m.month === `${today.slice(0, 7)}-01`;
          return (
            <View
              key={m.month}
              style={{ alignItems: "center", gap: 6, flex: 1 }}
              accessible
              accessibilityLabel={`${label(m.month)}: ${t.moneyIn} ${whole(m.income)}, ${t.moneyOut} ${whole(m.spending)}`}
            >
              <Svg width={28} height={h}>
                <Rect x={1} y={h - (m.income / max) * h} width={12} height={Math.max((m.income / max) * h, m.income > 0 ? 2 : 0)} rx={3} fill={p.accent} />
                <Rect x={15} y={h - (m.spending / max) * h} width={12} height={Math.max((m.spending / max) * h, m.spending > 0 ? 2 : 0)} rx={3} fill={p.muted} />
              </Svg>
              <Text style={[type.small, { fontSize: 12, color: isCurrent ? p.text : p.muted, fontWeight: isCurrent ? "700" : "400" }]}>{label(m.month)}</Text>
            </View>
          );
        })}
      </View>
      <Body muted small>{t.explain}</Body>
    </Card>
  );
}

function Legend({ color, text, p }: { color: string; text: string; p: Palette }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
      <Text style={[type.small, { fontSize: 12, color: p.muted }]}>{text}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Accounts summary

export function AccountsSummaryCard({ groups }: { groups: AccountGroup[] }) {
  const p = usePalette();
  const t = d.accounts;
  if (groups.length === 0) return null;
  return (
    <Card>
      <CardHeader title={t.title} action={t.seeAll} onAction={() => router.push("/accounts")} />
      {groups.map((g, i) => (
        <View key={g.kind} style={{ gap: space[3] }}>
          {i > 0 && <Divider />}
          <Pressable
            onPress={() => router.push("/accounts")}
            accessibilityRole="button"
            accessibilityLabel={`${t.groups[g.kind]}: ${whole(g.total)}, ${g.accounts.length} accounts`}
            style={styles.row}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.body, { color: p.text, fontWeight: "500" }]}>{t.groups[g.kind]}</Text>
              <Text style={[type.small, { color: p.muted }]} numberOfLines={1}>{g.accounts.map((a) => a.name).join(", ")}</Text>
            </View>
            <Text style={[type.body, { color: p.text, fontWeight: "600", fontVariant: ["tabular-nums"] }]}>
              {g.kind === "credit" || g.kind === "loan" ? `−${whole(g.total)}` : whole(g.total)}
            </Text>
          </Pressable>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space[3] },
  split: { height: 8, borderRadius: radius.pill, overflow: "hidden", flexDirection: "row", marginTop: space[1] },
  track: { height: 8, borderRadius: radius.pill, overflow: "hidden" },
  fill: { height: 8, borderRadius: radius.pill },
  legend: { flexDirection: "row", gap: space[4] },
});
