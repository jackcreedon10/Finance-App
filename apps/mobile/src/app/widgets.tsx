import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { widgetsCopy as w } from "@finance/copy";
import { announceWidgetPrefs, loadWidgetPrefs, saveWidgetPrefs } from "@/lib/widget-prefs";
import { DEFAULT_PREFS, type WidgetId, type WidgetPrefs } from "@/lib/widgets";
import { radius, space, type, usePalette } from "@/lib/theme";
import { Note } from "@/components/ui";

/** Choose which Home widgets show and their order. Every change saves right away. */
export default function EditWidgetsScreen() {
  const p = usePalette();
  const [prefs, setPrefs] = useState<WidgetPrefs | null>(null);
  const [error, setError] = useState(false);
  const saving = useRef(Promise.resolve());

  useEffect(() => {
    loadWidgetPrefs().then(setPrefs, () => setPrefs(DEFAULT_PREFS));
  }, []);

  function update(next: WidgetPrefs) {
    setPrefs(next);
    announceWidgetPrefs(next);
    void Haptics.selectionAsync();
    // Save in order so a quick run of taps can't land out of sequence.
    saving.current = saving.current.then(() =>
      saveWidgetPrefs(next).then(
        () => setError(false),
        () => setError(true),
      ),
    );
  }

  function toggle(id: WidgetId, show: boolean) {
    if (!prefs) return;
    const hidden = show ? prefs.hidden.filter((x) => x !== id) : [...prefs.hidden, id];
    update({ ...prefs, hidden });
  }

  function move(id: WidgetId, by: -1 | 1) {
    if (!prefs) return;
    const order = [...prefs.order];
    const i = order.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j]!, order[i]!];
    update({ ...prefs, order });
  }

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: p.bg }}>
      <ScrollView contentContainerStyle={{ padding: space[4], gap: space[4] }}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[type.title, { color: p.text }]}>{w.editTitle}</Text>
          <Pressable onPress={() => router.back()} accessibilityRole="button" hitSlop={12}>
            <Text style={[type.body, { color: p.accent, fontWeight: "600" }]}>{w.done}</Text>
          </Pressable>
        </View>
        <Text style={[type.body, { color: p.muted }]}>{w.editIntro}</Text>
        {error && <Note tone="warning">{w.saveError}</Note>}

        {prefs && (
          <View style={[styles.list, { backgroundColor: p.surface, borderColor: p.border }]}>
            {prefs.order.map((id, i) => {
              const shown = !prefs.hidden.includes(id);
              const name = w.names[id];
              return (
                <View key={id} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border }]}>
                  <View style={styles.arrows}>
                    <Arrow dir="up" disabled={i === 0} label={w.moveUp(name)} onPress={() => move(id, -1)} />
                    <Arrow dir="down" disabled={i === prefs.order.length - 1} label={w.moveDown(name)} onPress={() => move(id, 1)} />
                  </View>
                  <View style={{ flex: 1, gap: 2, opacity: shown ? 1 : 0.55 }}>
                    <Text style={[type.body, { color: p.text, fontWeight: "600" }]}>{name}</Text>
                    <Text style={[type.small, { color: p.muted }]}>{w.descriptions[id]}</Text>
                  </View>
                  <Switch
                    value={shown}
                    onValueChange={(v) => toggle(id, v)}
                    trackColor={{ true: p.accent }}
                    accessibilityLabel={w.show(name)}
                  />
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Arrow({ dir, disabled, label, onPress }: { dir: "up" | "down"; disabled: boolean; label: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      hitSlop={6}
      style={({ pressed }) => [styles.arrow, { borderColor: p.border, opacity: disabled ? 0.3 : pressed ? 0.6 : 1 }]}
    >
      <Text style={{ color: p.text, fontSize: 14, fontWeight: "700" }}>{dir === "up" ? "↑" : "↓"}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: space[2] },
  list: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], paddingVertical: space[3], paddingHorizontal: space[4] },
  arrows: { gap: 6 },
  arrow: { width: 30, height: 26, borderRadius: 8, borderWidth: 1, alignItems: "center", justifyContent: "center" },
});
