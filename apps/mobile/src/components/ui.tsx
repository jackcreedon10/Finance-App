import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { radius, space, type, usePalette } from "@/lib/theme";

export function Card({ children, style, label }: { children: ReactNode; style?: StyleProp<ViewStyle>; label?: string }) {
  const p = usePalette();
  return (
    <View
      accessibilityLabel={label}
      style={[styles.card, { backgroundColor: p.surface, borderColor: p.border }, style]}
    >
      {children}
    </View>
  );
}

export function CardHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const p = usePalette();
  return (
    <View style={styles.cardHeader}>
      <Text accessibilityRole="header" style={[type.heading, { color: p.text }]}>{title}</Text>
      {action && onAction && (
        <Pressable onPress={onAction} hitSlop={10} accessibilityRole="button">
          <Text style={[type.small, { color: p.accent, fontWeight: "600" }]}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function Body({ children, muted, small, style }: { children: ReactNode; muted?: boolean; small?: boolean; style?: StyleProp<TextStyle> }) {
  const p = usePalette();
  return <Text style={[small ? type.small : type.body, { color: muted ? p.muted : p.text }, style]}>{children}</Text>;
}

export function Note({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warning" | "urgent" }) {
  const p = usePalette();
  const bg = tone === "warning" ? p.warningBg : tone === "urgent" ? p.urgentBg : p.infoBg;
  const fg = tone === "warning" ? p.warning : tone === "urgent" ? p.urgent : p.text;
  return (
    <View style={[styles.note, { backgroundColor: bg }]}>
      <Text style={[type.small, { color: fg }]}>{children}</Text>
    </View>
  );
}

export function Button({
  title,
  onPress,
  busy,
  disabled,
  variant = "primary",
}: {
  title: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  variant?: "primary" | "secondary";
}) {
  const p = usePalette();
  const primary = variant === "primary";
  const off = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      style={({ pressed }) => [
        styles.button,
        primary ? { backgroundColor: p.accent } : { backgroundColor: "transparent", borderColor: p.border, borderWidth: 1 },
        { opacity: off ? 0.55 : pressed ? 0.85 : 1 },
      ]}
    >
      {busy && <ActivityIndicator color={primary ? p.accentText : p.text} style={{ marginRight: space[2] }} />}
      <Text style={[type.body, { fontWeight: "600", color: primary ? p.accentText : p.text }]}>{title}</Text>
    </Pressable>
  );
}

export function Divider() {
  const p = usePalette();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: p.border }} />;
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space[4] + 2,
    gap: space[3],
  },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  note: { borderRadius: radius.sm, paddingVertical: space[2] + 2, paddingHorizontal: space[3] },
  button: {
    minHeight: 50,
    borderRadius: radius.md,
    paddingHorizontal: space[4],
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
});
