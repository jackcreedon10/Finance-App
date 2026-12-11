import { useCallback, useEffect, useState } from "react";
import { router, useFocusEffect } from "expo-router";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { GearIcon } from "@/components/icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { homeCopy, settingsCopy, widgetsCopy } from "@finance/copy";
import { dismissAlert, loadHome, type HomeData } from "@/lib/home-data";
import { loadDashboard, loadMonthTransactions, monthName, monthStart, type Dashboard } from "@/lib/dashboard-data";
import { loadWidgetPrefs, onWidgetPrefsChange } from "@/lib/widget-prefs";
import { DEFAULT_PREFS, moneyMix, nextMilestone, runway, savingsRate, spendingCalendar, spendingPace, type WidgetPrefs } from "@/lib/widgets";
import { WidgetGrid, type WidgetData } from "@/components/widgets";
import { AccountsSummaryCard, CashFlowCard, NetWorthHero, SpendingThisMonthCard } from "@/components/dashboard";
import { space, type, usePalette } from "@/lib/theme";
import { Button, CardHeader, Note } from "@/components/ui";
import {
  AlertsList,
  EmptyHome,
  GoalsList,
  NoCashAccounts,
  RecentActivity,
  ReconnectBanner,
  SafeToSpendCard,
  UpcomingBills,
} from "@/components/home";

function greeting(hour: number, name: string | null): string {
  const g = homeCopy.greeting;
  const base = hour < 12 ? g.morning : hour < 18 ? g.afternoon : g.evening;
  return name ? `${base}, ${name}` : base;
}

export default function HomeScreen() {
  const p = usePalette();
  const [data, setData] = useState<HomeData | null>(null);
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [widgets, setWidgets] = useState<WidgetData | null>(null);
  const [prefs, setPrefs] = useState<WidgetPrefs>(DEFAULT_PREFS);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [home, dashboard, widgetPrefs] = await Promise.all([loadHome(), loadDashboard(), loadWidgetPrefs().catch(() => DEFAULT_PREFS)]);
      setData(home);
      setDash(dashboard);
      setPrefs(widgetPrefs);
      // The calendar needs this month's rows; the other widgets reuse what's already loaded.
      const monthTxns = await loadMonthTransactions(monthStart(dashboard.today), dashboard.today).catch(() => null);
      setWidgets({
        runway: runway(dashboard.accountGroups, dashboard.cashFlow, dashboard.today),
        savingsRate: savingsRate(dashboard.cashFlow, dashboard.today),
        pace: spendingPace(dashboard.thisMonth.spending, dashboard.cashFlow, dashboard.today),
        milestone: nextMilestone(home.netWorth, dashboard.today),
        moneyMix: moneyMix(dashboard.accountGroups),
        calendar: monthTxns ? spendingCalendar(monthTxns, dashboard.today) : null,
      });
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => onWidgetPrefsChange(setPrefs), []);

  // Reload whenever Home comes back on screen, e.g. after linking a bank.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function onDismiss(id: string) {
    setData((d) => (d ? { ...d, alerts: d.alerts.filter((a) => a.id !== id) } : d));
    try {
      await dismissAlert(id);
    } catch {
      void load();
    }
  }

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: p.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: space[4], gap: space[4], paddingBottom: space[8] * 2 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={p.muted} />}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[3], marginTop: space[2] }}>
          <Text accessibilityRole="header" style={[type.title, { color: p.text, flex: 1 }]} numberOfLines={1} adjustsFontSizeToFit>
            {data ? greeting(data.greetingHour, data.displayName) : greeting(new Date().getHours(), null)}
          </Text>
          <Pressable
            onPress={() => router.push("/settings")}
            accessibilityRole="button"
            accessibilityLabel={settingsCopy.open}
            hitSlop={10}
            style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: p.surface, borderWidth: 1, borderColor: p.border, opacity: pressed ? 0.6 : 1 })}
          >
            <GearIcon size={20} color={p.muted} holeColor={p.surface} />
          </Pressable>
        </View>

        {!data && !error && (
          <View style={{ paddingVertical: space[8] }}>
            <ActivityIndicator color={p.muted} />
          </View>
        )}

        {error && (
          <View style={{ gap: space[3] }}>
            <Note tone="warning">{homeCopy.loadError}</Note>
            <Button title="Try again" variant="secondary" onPress={refresh} />
          </View>
        )}

        {data && (
          <>
            {data.brokenConnections.map((item) => (
              <ReconnectBanner key={item.id} item={item} />
            ))}
            {!data.hasAccounts ? (
              <EmptyHome />
            ) : (
              <>
                <AlertsList alerts={data.alerts} onDismiss={onDismiss} />
                {data.netWorth && <NetWorthHero data={data.netWorth} today={data.today} />}
                {widgets && (
                  <View style={{ gap: space[3] }}>
                    <View style={{ paddingHorizontal: space[1] }}>
                      <CardHeader title={widgetsCopy.section} action={widgetsCopy.edit} onAction={() => router.push("/widgets")} />
                    </View>
                    {prefs.order.some((id) => !prefs.hidden.includes(id)) ? (
                      <WidgetGrid order={prefs.order.filter((id) => !prefs.hidden.includes(id))} data={widgets} />
                    ) : (
                      <Note>{widgetsCopy.allHidden}</Note>
                    )}
                  </View>
                )}
                {dash && (
                  <SpendingThisMonthCard
                    thisMonth={dash.thisMonth}
                    lastMonthToDate={dash.lastMonthToDate}
                    monthLabel={monthName(dash.today, dash.today)}
                  />
                )}
                {data.safeToSpend ? <SafeToSpendCard data={data.safeToSpend} compact /> : <NoCashAccounts />}
                {dash && <CashFlowCard months={dash.cashFlow} today={dash.today} />}
                {dash && <AccountsSummaryCard groups={dash.accountGroups} />}
                <UpcomingBills bills={data.bills} today={data.today} />
                <GoalsList goals={data.goals} />
                <RecentActivity transactions={data.transactions} onSeeAll={() => router.push("/spending")} />
              </>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
