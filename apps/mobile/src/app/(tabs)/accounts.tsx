import { useCallback, useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { formatUsd, formatUsdShort } from "@finance/core";
import { dashboardCopy as d, homeCopy, mobileLinkingCopy } from "@finance/copy";
import { loadAccounts, type Account, type AccountGroup } from "@/lib/dashboard-data";
import { loadHome, type NetWorth } from "@/lib/home-data";
import { space, type, usePalette } from "@/lib/theme";
import { Body, Button, Card, CardHeader, Divider, Note } from "@/components/ui";
import { NetWorthHero } from "@/components/dashboard";

/** Everything you own and owe, grouped, with net worth on top. */
export default function AccountsScreen() {
  const p = usePalette();
  const [groups, setGroups] = useState<AccountGroup[] | null>(null);
  const [netWorth, setNetWorth] = useState<{ data: NetWorth; today: string } | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [g, home] = await Promise.all([loadAccounts(), loadHome()]);
      setGroups(g);
      setNetWorth(home.netWorth ? { data: home.netWorth, today: home.today } : null);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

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
        <Text accessibilityRole="header" style={[type.title, { color: p.text, marginTop: space[2] }]}>{d.accounts.title}</Text>
        {error && <Note tone="warning">{homeCopy.loadError}</Note>}
        {!groups && !error && <ActivityIndicator color={p.muted} style={{ paddingVertical: space[8] }} />}

        {netWorth && <NetWorthHero data={netWorth.data} today={netWorth.today} />}

        {groups?.length === 0 && (
          <Card>
            <Body muted>{d.accounts.empty}</Body>
          </Card>
        )}

        {groups?.map((g) => {
          const debt = g.kind === "credit" || g.kind === "loan";
          return (
            <Card key={g.kind}>
              <CardHeader title={d.accounts.groups[g.kind]} />
              <Text style={[type.title, { color: p.text, fontSize: 24, marginTop: -space[2] }]}>
                {debt ? `−${formatUsdShort(g.total)}` : formatUsdShort(g.total)}
              </Text>
              {g.accounts.map((a, i) => (
                <View key={a.id} style={{ gap: space[3] }}>
                  <Divider />
                  <AccountRow account={a} debt={debt} />
                </View>
              ))}
            </Card>
          );
        })}

        <Button title={mobileLinkingCopy.linkAccount} variant="secondary" onPress={() => router.push("/link")} />
      </ScrollView>
    </SafeAreaView>
  );
}

function AccountRow({ account: a, debt }: { account: Account; debt: boolean }) {
  const p = usePalette();
  const t = d.accounts;
  const sub = [a.institution, a.mask ? `••${a.mask}` : null].filter(Boolean).join(" ");
  const extra =
    a.kind === "credit" && a.limit !== null
      ? t.limit(formatUsdShort(a.limit))
      : a.kind === "cash" && a.available !== null && a.available !== a.balance
        ? t.available(formatUsd(a.available))
        : null;
  const balance = debt ? `−${formatUsd(Math.abs(a.balance) as typeof a.balance)}` : formatUsd(a.balance);
  return (
    <View
      style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}
      accessible
      accessibilityLabel={`${a.name}, ${sub}, ${balance}${extra ? `, ${extra}` : ""}`}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type.body, { color: p.text, fontWeight: "500" }]} numberOfLines={1}>{a.name}</Text>
        {sub !== "" && <Text style={[type.small, { color: p.muted }]} numberOfLines={1}>{sub}</Text>}
        {a.inSafeToSpend && <Text style={[type.small, { color: p.positive, fontSize: 12 }]}>{t.countsInSafeToSpend}</Text>}
      </View>
      <View style={{ alignItems: "flex-end", gap: 2 }}>
        <Text style={[type.body, { color: p.text, fontWeight: "600", fontVariant: ["tabular-nums"] }]}>{balance}</Text>
        {extra && <Text style={[type.small, { color: p.muted, fontSize: 12 }]}>{extra}</Text>}
      </View>
    </View>
  );
}
