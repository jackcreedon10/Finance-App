import { useColorScheme } from "react-native";
import { color, radius, space } from "@finance/ui-tokens";

export type Palette = { [K in keyof typeof color.light]: string };

/** Colors for the current light or dark setting, from the shared design tokens. */
export function usePalette(): Palette {
  return useColorScheme() === "dark" ? color.dark : color.light;
}

export { radius, space };

export const type = {
  hero: { fontSize: 52, fontWeight: "700" as const, letterSpacing: -1.5 },
  title: { fontSize: 30, fontWeight: "700" as const, letterSpacing: -0.5 },
  heading: { fontSize: 17, fontWeight: "600" as const },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 19 },
  eyebrow: { fontSize: 13, fontWeight: "600" as const, letterSpacing: 0.6, textTransform: "uppercase" as const },
};
