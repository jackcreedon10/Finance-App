import { Fragment, type ReactNode } from "react";
import { Text, View } from "react-native";
import { space, type, usePalette } from "@/lib/theme";

/**
 * The small Markdown subset the assistant is asked to use: paragraphs, bullet and numbered
 * lists, and **bold**. Same rules as apps/web/components/ask/Markdown.tsx, rendered as text.
 */
export function Markdown({ text }: { text: string }) {
  const p = usePalette();
  const base = [type.body, { color: p.text }];
  const blocks = text.trim().split(/\n{2,}/);
  return (
    <View style={{ gap: space[2] }}>
      {blocks.map((block, i) => {
        const lines = block.split("\n").filter((l) => l.trim() !== "");
        const bullets = lines.length > 0 && lines.every((l) => /^\s*[-*•]\s+/.test(l));
        const numbered = lines.length > 0 && lines.every((l) => /^\s*\d+[.)]\s+/.test(l));
        if (bullets || numbered) {
          return (
            <View key={i} style={{ gap: space[1] }}>
              {lines.map((l, j) => (
                <View key={j} style={{ flexDirection: "row", gap: space[2] }}>
                  <Text style={base}>{bullets ? "•" : `${j + 1}.`}</Text>
                  <Text style={[base, { flex: 1 }]}>{inline(l.replace(bullets ? /^\s*[-*•]\s+/ : /^\s*\d+[.)]\s+/, ""))}</Text>
                </View>
              ))}
            </View>
          );
        }
        return (
          <Text key={i} style={base}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && "\n"}
                {inline(l.replace(/^#+\s+/, ""))}
              </Fragment>
            ))}
          </Text>
        );
      })}
    </View>
  );
}

function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <Text key={i} style={{ fontWeight: "700" }}>{part.slice(2, -2)}</Text>
    ) : (
      part
    ),
  );
}
