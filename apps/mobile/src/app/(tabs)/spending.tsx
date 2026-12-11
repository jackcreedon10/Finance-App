import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { cents, formatUsd, formatUsdShort } from "@finance/core";
import { dashboardCopy as d, homeCopy } from "@finance/copy";
import {
  loadMonthTransactions,
  loadSpendingOverview,
  monthEnd,
  monthName,
  shiftMonth,
  userToday,
  type MonthTransaction,
  type SpendingOverview,
} from "@/lib/dashboard-data";
import { formatDay } from "@/lib/dates";
import { space, type, usePalette } from "@/lib/theme";
import { Body, Card, CardHeader, Divider, Note } from "@/components/ui";
import { CategoryBar } from "@/components/dashboard";
import { ListRow } from "@/components/home";

type Data = { overview: SpendingOverview; transactions: MonthTransaction[] };

/** Spending for one month: total, categories (tap to filter) and every transaction by day. */
export default function SpendingScreen() {
  const p = usePalette();
  const [today, setToday] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [category, setCategory] = useState<string | null | undefined>(undefined); // undefined = all

  useEffect(() => {
    userToday().then((t) => {
      setToday(t);
      setMonth(`${t.slice(0, 7)}-01`);
    }, () => setError(true));
  }, []);

  const load = useCallback(async () => {
    if (!month || !today) return;
    try {
      const end = month.slice(0, 7) === today.slice(0, 7) ? today : monthEnd(month);
      const [overview, transactions] = await Promise.all([loadSpendingOverview(month, end), loadMonthTransactions(month, end)]);
      setData({ overview, transactions });
      setError(false);
    } catch {
      setError(true);
    }
  }, [month, today]);

  // Switching months starts fresh; coming back to the tab refreshes quietly (new sync, new link).
  useEffect(() => {
    setData(null);
    setCategory(undefined);
  }, [month]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const shown = useMemo(
    () => (data ? (category === undefined ? data.transactions : data.transactions.filter((t) => t.categoryId === category)) : []),
    [data, category],
  );
  const byDay = useMemo(() => {
    const groups: { date: string; rows: MonthTransaction[] }[] = [];
    for (const t of shown) {
      const last = groups.at(-1);
      if (last && last.date === t.date) last.rows.push(t);
      else groups.push({ date: t.date, rows: [t] });
    }
    return groups;
  }, [shown]);

  const isCurrent = !!month && !!today && month.slice(0, 7) === today.slice(0, 7);
  const label = month && today ? monthName(month, today) : "";

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: p.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: space[4], gap: space[4], paddingBottom: space[8] * 2 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
            tintColor={p.muted}
          />
        }
      >
        <Text accessibilityRole="header" style={[type.title, { color: p.text, marginTop: space[2] }]}>{d.spending.title}</Text>

        {month && (
          <View style={styles.switcher}>
            <Pressable onPress={() => setMonth(shiftMonth(month, -1))} hitSlop={12} accessibilityRole="button" accessibilityLabel={d.spending.previousMonth}>
              <Text style={[styles.chev, { color: p.accent }]}>‹</Text>
            </Pressable>
            <Text style={[type.heading, { color: p.text }]}>{label}</Text>
            <Pressable
              onPress={() => !isCurrent && setMonth(shiftMonth(month, 1))}
              disabled={isCurrent}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={d.spending.nextMonth}
              accessibilityState={{ disabled: isCurrent }}
            >
              <Text style={[styles.chev, { color: isCurrent ? p.border : p.accent }]}>›</Text>
            </Pressable>
          </View>
        )}

        {error && <Note tone="warning">{homeCopy.loadError}</Note>}
        {!data && !error && <ActivityIndicator color={p.muted} style={{ paddingVertical: space[8] }} />}

        {data && (
          <>
            <Card>
              <View style={{ flexDirection: "row", gap: space[4] }}>
                <View style={{ flex: 1 }} accessible accessibilityLabel={`${d.spending.monthTotal}: ${formatUsd(data.overview.spending)}`}>
                  <Body muted small>{d.spending.monthTotal}</Body>
                  <Text style={[type.title, { color: p.text }]} adjustsFontSizeToFit numberOfLines={1}>{formatUsdShort(cents(Math.round(data.overview.spending / 100) * 100))}</Text>
                </View>
                <View style={{ flex: 1 }} accessible accessibilityLabel={`${d.spending.income}: ${formatUsd(data.overview.income)}`}>
                  <Body muted small>{d.spending.income}</Body>
                  <Text style={[type.title, { color: p.positive }]} adjustsFontSizeToFit numberOfLines={1}>{formatUsdShort(cents(Math.round(data.overview.income / 100) * 100))}</Text>
                </View>
              </View>
            </Card>

            <Card>
              <CardHeader
                title={d.spending.topCategories}
                action={category !== undefined ? d.spending.showAll : undefined}
                onAction={() => setCategory(undefined)}
              />
              {data.overview.byCategory.length === 0 ? (
                <Body muted>{d.spending.empty}</Body>
              ) : (
                data.overview.byCategory.map((cat) => (
                  <CategoryBar
                    key={cat.categoryId ?? cat.name}
                    cat={cat}
                    max={data.overview.byCategory[0]!.amount}
                    total={data.overview.spending}
                    selected={category === undefined ? undefined : category === cat.categoryId}
                    onPress={() => setCategory(category === cat.categoryId ? undefined : cat.categoryId)}
                  />
                ))
              )}
            </Card>

            <Card>
              <CardHeader title={d.spending.transactions} />
              {byDay.length === 0 ? (
                <Body muted>{d.spending.noTransactions}</Body>
              ) : (
                byDay.map((g) => (
                  <View key={g.date} style={{ gap: space[3] }}>
                    <Text style={[type.small, { color: p.muted, fontWeight: "600", marginTop: space[2] }]}>{formatDay(g.date)}</Text>
                    {g.rows.map((x, i) => {
                      const moneyIn = x.amount < 0;
                      const amount = formatUsd(cents(Math.abs(x.amount)));
                      return (
                        <View key={x.id} style={{ gap: space[3] }}>
                          {i > 0 && <Divider />}
                          <ListRow
                            title={x.name}
                            subtitle={`${x.category ?? homeCopy.activity.uncategorized}${x.pending ? ` · ${homeCopy.activity.pending}` : ""}${x.account ? ` · ${x.account}` : ""}`}
                            amount={moneyIn ? `+${amount}` : amount}
                            positive={moneyIn}
                            a11yAmount={`${amount} ${moneyIn ? "received" : "spent"}`}
                          />
                        </View>
                      );
                    })}
                  </View>
                ))
              )}
            </Card>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  switcher: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space[2] },
  chev: { fontSize: 30, fontWeight: "500", paddingHorizontal: space[2] },
});
