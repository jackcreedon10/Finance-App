import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { authCopy as t } from "@finance/copy";
import { isConfigured, supabase } from "@/lib/supabase";
import { radius, space, type, usePalette } from "@/lib/theme";
import { Body, Button, Note } from "@/components/ui";

type Mode = "signIn" | "create";

// Testing only: a demo account with Plaid Sandbox data. Values come from apps/mobile/.env.local
// and the button is compiled out of release builds (__DEV__ is false there).
const DEMO = __DEV__
  ? { email: process.env.EXPO_PUBLIC_DEMO_EMAIL ?? "", password: process.env.EXPO_PUBLIC_DEMO_PASSWORD ?? "" }
  : { email: "", password: "" };

/** Email and password sign-in with Supabase Auth. The session is kept in the iOS Keychain. */
export default function SignInScreen() {
  const p = usePalette();
  const [mode, setMode] = useState<Mode>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function useDemo() {
    setError(null);
    setInfo(null);
    setBusy(true);
    const { error: err } = await supabase.auth.signInWithPassword({ email: DEMO.email, password: DEMO.password });
    if (err) setError(t.generic);
    setBusy(false);
  }

  async function submit() {
    setError(null);
    setInfo(null);
    const e = email.trim().toLowerCase();
    if (!isConfigured) return setError(t.notConfigured);
    if (!e || !password) return setError(t.missingFields);
    if (mode === "create" && password.length < 8) return setError(t.shortPassword);
    setBusy(true);
    try {
      if (mode === "signIn") {
        const { error: err } = await supabase.auth.signInWithPassword({ email: e, password });
        if (err) setError(err.code === "email_not_confirmed" ? t.notConfirmed : err.code === "invalid_credentials" ? t.badLogin : t.generic);
      } else {
        const { data, error: err } = await supabase.auth.signUp({ email: e, password });
        if (err) setError(err.message || t.generic);
        else if (!data.session) {
          setInfo(t.checkEmail(e));
          setMode("signIn");
        }
      }
    } catch {
      setError(t.generic);
    } finally {
      setBusy(false);
    }
  }

  const inputStyle = [styles.input, type.body, { color: p.text, backgroundColor: p.surface, borderColor: p.border }];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <View style={{ gap: space[2], marginBottom: space[6] }}>
            <View style={[styles.mark, { backgroundColor: p.accent }]}>
              <Text style={{ color: p.accentText, fontSize: 28, fontWeight: "800" }}>$</Text>
            </View>
            <Text accessibilityRole="header" style={[type.title, { color: p.text }]}>{t.appName}</Text>
            <Body muted>{t.tagline}</Body>
          </View>

          <View style={{ gap: space[3] }}>
            <TextInput
              style={inputStyle}
              value={email}
              onChangeText={setEmail}
              placeholder={t.email}
              placeholderTextColor={p.muted}
              accessibilityLabel={t.email}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              keyboardType="email-address"
              textContentType="username"
              returnKeyType="next"
            />
            <TextInput
              style={inputStyle}
              value={password}
              onChangeText={setPassword}
              placeholder={t.password}
              placeholderTextColor={p.muted}
              accessibilityLabel={t.password}
              secureTextEntry
              autoComplete={mode === "create" ? "new-password" : "current-password"}
              textContentType={mode === "create" ? "newPassword" : "password"}
              returnKeyType="go"
              onSubmitEditing={submit}
            />
            {mode === "create" && <Body muted small>{t.passwordHint}</Body>}
            {error && <Note tone="urgent">{error}</Note>}
            {info && <Note>{info}</Note>}
            <Button
              title={busy ? (mode === "signIn" ? t.signingIn : t.creating) : mode === "signIn" ? t.signIn : t.createAccount}
              onPress={submit}
              busy={busy}
            />
            <Pressable
              onPress={() => {
                setMode(mode === "signIn" ? "create" : "signIn");
                setError(null);
              }}
              accessibilityRole="button"
              style={{ paddingVertical: space[3], alignItems: "center" }}
            >
              <Text style={[type.small, { color: p.accent, fontWeight: "600" }]}>
                {mode === "signIn" ? t.switchToCreate : t.switchToSignIn}
              </Text>
            </Pressable>
          </View>

          {__DEV__ && DEMO.email !== "" && DEMO.password !== "" && (
            <View style={{ gap: space[2], marginTop: space[4] }}>
              <Button title={t.useDemo} variant="secondary" onPress={useDemo} disabled={busy} />
              <Body muted small style={{ textAlign: "center" }}>{t.demoNote}</Body>
            </View>
          )}

          <Body muted small style={{ textAlign: "center", marginTop: "auto", paddingTop: space[6] }}>{t.readOnly}</Body>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: space[6], paddingTop: space[8] * 2 },
  mark: { width: 56, height: 56, borderRadius: radius.md, alignItems: "center", justifyContent: "center", marginBottom: space[2] },
  input: { minHeight: 52, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space[4] },
});
