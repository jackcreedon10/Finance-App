import { useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { mobileLinkingCopy as m, settingsCopy as t } from "@finance/copy";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { addSandboxTestBanks, LinkApiError } from "@/lib/plaid-api";
import { space, type, usePalette } from "@/lib/theme";
import { Body, Button, Card, CardHeader, Note } from "@/components/ui";

export default function SettingsScreen() {
  const p = usePalette();
  const { session } = useAuth();
  const [seeding, setSeeding] = useState(false);
  const [seedNote, setSeedNote] = useState<{ tone: "info" | "warning"; text: string } | null>(null);

  function signOut() {
    Alert.alert(t.signOutConfirm, undefined, [
      { text: t.cancel, style: "cancel" },
      { text: t.signOut, style: "destructive", onPress: () => void supabase.auth.signOut() },
    ]);
  }

  async function seed() {
    setSeeding(true);
    setSeedNote({ tone: "info", text: m.testDataBusy });
    try {
      const res = await addSandboxTestBanks();
      setSeedNote({ tone: "info", text: res.alreadyLinked ? m.testDataAlready : m.testDataDone(res.linked?.length ?? 0) });
    } catch (e) {
      setSeedNote({ tone: "warning", text: e instanceof LinkApiError ? e.message : "Something went wrong. Please try again." });
    } finally {
      setSeeding(false);
    }
  }

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: p.bg }}>
      <ScrollView contentContainerStyle={{ padding: space[4], gap: space[4], paddingBottom: space[8] * 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: space[2] }}>
          <Text accessibilityRole="header" style={[type.title, { color: p.text }]}>{t.title}</Text>
          <Pressable onPress={() => router.back()} accessibilityRole="button" hitSlop={12}>
            <Text style={[type.body, { color: p.accent, fontWeight: "600" }]}>{t.done}</Text>
          </Pressable>
        </View>
        {session?.user.email && <Body muted>{t.signedInAs(session.user.email)}</Body>}

        <Button title={m.linkAccount} onPress={() => router.push("/link")} />

        <Card>
          <CardHeader title={t.privacyTitle} />
          <Body muted small>{t.privacyBody}</Body>
        </Card>

        {__DEV__ && (
          <Card>
            <CardHeader title={m.testDataTitle} />
            <Body muted small>{m.testDataBody}</Body>
            {seedNote && <Note tone={seedNote.tone}>{seedNote.text}</Note>}
            <Button title={m.testDataButton} variant="secondary" onPress={seed} busy={seeding} />
          </Card>
        )}

        <Button title={t.signOut} variant="secondary" onPress={signOut} />
      </ScrollView>
    </SafeAreaView>
  );
}
