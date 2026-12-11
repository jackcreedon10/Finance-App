import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { askCopy as copy } from "@finance/copy";
import { supabase } from "@/lib/supabase";
import { ask, AskError, type Citation } from "@/lib/ask-api";
import { radius, space, type, usePalette } from "@/lib/theme";
import { Markdown } from "@/components/Markdown";
import { ShowWork } from "@/components/ShowWork";
import { Note } from "@/components/ui";

// The assistant only reads. It answers from the user's real data through server-side tools
// (supabase/functions/ai-chat) and never changes anything without the user tapping Approve.

// The native tab bar floats over the screen, so the composer sits above it. While the keyboard is
// up the tab bar is covered, and the keyboard avoider handles the spacing instead.
const TAB_BAR_HEIGHT = 49;

function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardWillShow", () => setVisible(true));
    const hide = Keyboard.addListener("keyboardWillHide", () => setVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}

interface ChatLine {
  key: string;
  role: "user" | "assistant";
  text: string;
  citations: Citation[];
  notice?: boolean;
}

type Block = { type: string; text?: string };

/** Text of a stored message: the first text block for questions, the answer text for replies. */
function textOf(role: string, content: unknown): string {
  if (!Array.isArray(content)) return "";
  const blocks = content as Block[];
  if (role === "user") return blocks.find((b) => b.type === "text")?.text ?? "";
  let start = 0;
  blocks.forEach((b, i) => {
    if (b.type === "fallback") start = i + 1;
  });
  return blocks.slice(start).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
}

export default function AskScreen() {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardVisible();
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Pick up the most recent chat, read with the user's own session (RLS).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: convo } = await supabase
        .from("ai_conversations")
        .select("id")
        .is("archived_at", null)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!convo || cancelled) return;
      const { data: rows } = await supabase
        .from("ai_messages")
        .select("id, role, content, citations")
        .eq("conversation_id", convo.id)
        .in("role", ["user", "assistant"])
        .order("created_at");
      if (cancelled) return;
      setConversationId(convo.id as string);
      setLines(
        (rows ?? [])
          .map((r) => ({
            key: r.id as string,
            role: r.role as "user" | "assistant",
            text: textOf(r.role as string, r.content),
            citations: (r.citations as Citation[]) ?? [],
          }))
          .filter((l) => l.text.trim() !== ""),
      );
    })();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, []);

  function newChat() {
    abortRef.current?.abort();
    setLines([]);
    setConversationId(undefined);
    setError(null);
    setStatus(null);
    setBusy(false);
  }

  async function send(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDraft("");
    setError(null);
    setBusy(true);
    setStatus(null);
    const answerKey = `a-${Date.now()}`;
    setLines((prev) => [
      ...prev,
      { key: `q-${Date.now()}`, role: "user", text: q, citations: [] },
      { key: answerKey, role: "assistant", text: "", citations: [] },
    ]);
    const update = (fn: (l: ChatLine) => ChatLine) => setLines((prev) => prev.map((l) => (l.key === answerKey ? fn(l) : l)));

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await ask({
        question: q,
        conversationId,
        signal: controller.signal,
        onEvent(e) {
          switch (e.type) {
            case "conversation":
              setConversationId(e.id);
              break;
            case "status":
              setStatus(e.text);
              break;
            case "text":
              setStatus(null);
              update((l) => ({ ...l, text: l.text + e.delta }));
              break;
            case "final":
              setStatus(null);
              update((l) => ({ ...l, text: e.text || l.text, citations: e.citations }));
              break;
            case "notice":
              setStatus(null);
              update((l) => ({ ...l, text: l.text ? `${l.text}\n\n${e.text}` : e.text, notice: !l.text }));
              break;
            case "error":
              setError(e.message);
              break;
          }
        },
      });
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof AskError ? e.message : copy.errorGeneric);
    } finally {
      if (abortRef.current === controller) {
        setBusy(false);
        setStatus(null);
        setLines((prev) => prev.filter((l) => !(l.key === answerKey && l.text.trim() === "")));
      }
    }
  }

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: p.bg }}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[type.title, { color: p.text }]}>{copy.title}</Text>
        {lines.length > 0 && (
          <Pressable onPress={newChat} accessibilityRole="button" hitSlop={10}>
            <Text style={[type.body, { color: p.accent, fontWeight: "600" }]}>{copy.newChat}</Text>
          </Pressable>
        )}
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={0}>
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: space[4], gap: space[3] }}
          keyboardDismissMode="interactive"
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
        >
          {lines.length === 0 && (
            <View style={{ gap: space[3] }}>
              <Text style={[type.body, { color: p.muted }]}>{copy.intro}</Text>
              {copy.suggestions.map((s) => (
                <Pressable
                  key={s}
                  onPress={() => void send(s)}
                  disabled={busy}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.suggestion, { backgroundColor: p.surface, borderColor: p.border, opacity: pressed ? 0.7 : 1 }]}
                >
                  <Text style={[type.body, { color: p.text }]}>{s}</Text>
                </Pressable>
              ))}
            </View>
          )}

          {lines.map((l) =>
            l.role === "user" ? (
              <View key={l.key} style={[styles.question, { backgroundColor: p.accent }]}>
                <Text style={[type.body, { color: p.accentText }]}>{l.text}</Text>
              </View>
            ) : (
              <View
                key={l.key}
                style={[styles.answer, { backgroundColor: l.notice ? p.infoBg : p.surface, borderColor: p.border }]}
                accessibilityLiveRegion="polite"
              >
                {l.text ? (
                  <Markdown text={l.text} />
                ) : (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
                    <ActivityIndicator size="small" color={p.muted} />
                    <Text style={[type.body, { color: p.muted }]}>{status ? `${status}…` : copy.sending}</Text>
                  </View>
                )}
                {!busy && <ShowWork citations={l.citations} />}
              </View>
            ),
          )}

          {busy && status && lines.at(-1)?.text ? <Text style={[type.small, { color: p.muted }]}>{status}…</Text> : null}
          {error && <Note tone="urgent">{error}</Note>}
        </ScrollView>

        <View style={[styles.composer, { borderTopColor: p.border, backgroundColor: p.bg, paddingBottom: keyboardVisible ? space[3] : insets.bottom + TAB_BAR_HEIGHT + space[2] }]}>
          <View style={styles.inputRow}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={copy.placeholder}
              placeholderTextColor={p.muted}
              accessibilityLabel={copy.placeholder}
              multiline
              maxLength={2000}
              style={[styles.input, type.body, { color: p.text, backgroundColor: p.surface, borderColor: p.border }]}
            />
            <Pressable
              onPress={() => void send(draft)}
              disabled={busy || !draft.trim()}
              accessibilityRole="button"
              accessibilityLabel={copy.send}
              style={[styles.send, { backgroundColor: p.accent, opacity: busy || !draft.trim() ? 0.45 : 1 }]}
            >
              {busy ? <ActivityIndicator color={p.accentText} /> : <Text style={{ color: p.accentText, fontSize: 20, fontWeight: "700" }}>↑</Text>}
            </Pressable>
          </View>
          <Text style={[type.small, { color: p.muted, fontSize: 12, lineHeight: 16 }]}>{copy.readOnlyNote}</Text>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space[4], paddingTop: space[2] },
  suggestion: { borderWidth: 1, borderRadius: radius.md, paddingVertical: space[3], paddingHorizontal: space[4] },
  question: { alignSelf: "flex-end", maxWidth: "85%", borderRadius: radius.lg, paddingVertical: space[2] + 2, paddingHorizontal: space[4] },
  answer: { alignSelf: "stretch", borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, padding: space[4] },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: space[4], paddingTop: space[3], paddingBottom: space[3], gap: space[2] },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: space[2] },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderWidth: 1, borderRadius: 22, paddingHorizontal: space[4], paddingTop: 11, paddingBottom: 11 },
  send: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});
