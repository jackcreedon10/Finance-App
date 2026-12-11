import { useCallback, useState } from "react";
import { router, useFocusEffect } from "expo-router";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { GearIcon } from "@/components/icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { homeCopy, settingsCopy } from "@finance/copy";
import { dismissAlert, loadHome, type HomeData } from "@/lib/home-data";
import { loadDashboard, monthName, type Dashboard } from "@/lib/dashboard-data";
import { AccountsSummaryCard, CashFlowCard, NetWorthHero, SpendingThisMonthCard } from "@/components/dashboard";
import { space, type, usePalette } from "@/lib/theme";
import { Button, Note } from "@/components/ui";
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
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [home, dashboard] = await Promise.all([loadHome(), loadDashboard()]);
      setData(home);
      setDash(dashboard);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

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
