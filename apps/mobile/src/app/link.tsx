import { useState } from "react";
import { ActivityIndicator, Linking, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import { formatUsd, fromDecimal } from "@finance/core";
import { linkingCopy as c, linkingStatusCopy as s, mobileLinkingCopy as m } from "@finance/copy";
import { linkWithHostedLink, LinkApiError, type LinkResult } from "@/lib/plaid-api";
import { space, type, usePalette } from "@/lib/theme";
import { Body, Button, Card, Divider, Note } from "@/components/ui";

type State =
  | { step: "consent" }
  | { step: "working"; text: string }
  | { step: "done"; result: LinkResult }
  | { step: "error"; message: string };

/** Consent first, then Plaid Hosted Link in the in-app browser. Required on every new link. */
export default function LinkScreen() {
  const p = usePalette();
  const [state, setState] = useState<State>({ step: "consent" });

  async function agree() {
    setState({ step: "working", text: s.preparing });
    try {
      const result = await linkWithHostedLink((text) => setState({ step: "working", text }));
      if (!result) return setState({ step: "error", message: m.notFinished });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setState({ step: "done", result });
    } catch (e) {
      setState({ step: "error", message: e instanceof LinkApiError ? e.message : s.genericError });
    }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: space[6], gap: space[4], paddingBottom: space[8] * 2 }}>
      {state.step === "consent" || state.step === "error" ? (
        <>
          <Text accessibilityRole="header" style={[type.title, { color: p.text, fontSize: 26 }]}>{c.title}</Text>
          <Body muted>{c.intro}</Body>
          <Card style={{ gap: space[4] }}>
            {c.points.map((pt, i) => (
              <View key={pt.heading} style={{ gap: space[1] }}>
                {i > 0 && <View style={{ marginBottom: space[3] }}><Divider /></View>}
                <Body style={{ fontWeight: "600" }}>{pt.heading}</Body>
                <Body muted small>{pt.body}</Body>
              </View>
            ))}
          </Card>
          <Text style={[type.small, { color: p.muted }]}>
            By continuing, you agree to our Privacy Policy and Terms, and to{" "}
            <Text style={{ color: p.accent }} onPress={() => void Linking.openURL(c.links.plaidPrivacy)} accessibilityRole="link">
              Plaid's End User Privacy Policy
            </Text>
            .
          </Text>
          {state.step === "error" && <Note tone="warning">{state.message}</Note>}
          {__DEV__ && <Note>{m.sandboxHint}</Note>}
          <Button title={c.agree} onPress={agree} />
          <Button title={c.cancel} variant="secondary" onPress={() => router.back()} />
        </>
      ) : state.step === "working" ? (
        <View style={{ paddingVertical: space[8] * 2, alignItems: "center", gap: space[4] }}>
          <ActivityIndicator color={p.accent} size="large" />
          <Body muted>{state.text}</Body>
        </View>
      ) : (
        <>
          <Text accessibilityRole="header" style={[type.title, { color: p.text, fontSize: 26 }]}>{m.linkedTitle}</Text>
          <Body muted>{s.done(state.result.institutionName)}</Body>
          <Card>
            {state.result.accounts.map((a, i) => (
              <View key={`${a.name}-${a.mask}-${i}`} style={{ gap: space[3] }}>
                {i > 0 && <Divider />}
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space[3] }}>
                  <Body style={{ flex: 1 }}>{a.name}{a.mask ? ` ••${a.mask}` : ""}</Body>
                  {a.currentBalance !== null && <Body style={{ fontWeight: "600" }}>{formatUsd(fromDecimal(a.currentBalance))}</Body>}
                </View>
              </View>
            ))}
          </Card>
          <Button title={m.done} onPress={() => router.back()} />
        </>
      )}
    </ScrollView>
  );
}
