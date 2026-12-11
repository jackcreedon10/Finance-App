// Design tokens shared by web and mobile. Must meet WCAG 2.2 AA contrast in
// light and dark mode. Web mirrors these as CSS variables in apps/web/app/globals.css.
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 } as const;

export const radius = { sm: 8, md: 14, lg: 20, pill: 999 } as const;

export const color = {
  light: {
    bg: "#f6f7f5",
    surface: "#ffffff",
    text: "#1b1f1d",
    muted: "#5b625e",
    border: "#e2e5e1",
    accent: "#1f6b52",
    accentText: "#ffffff",
    positive: "#1f6b52",
    warning: "#8a5a00",
    warningBg: "#fff6e0",
    urgent: "#a33a2b",
    urgentBg: "#fdeeea",
    infoBg: "#eef3f6",
  },
  dark: {
    bg: "#111413",
    surface: "#1a1e1c",
    text: "#eef1ef",
    muted: "#a5ada8",
    border: "#2c322f",
    accent: "#6fd0a8",
    accentText: "#0d1f17",
    positive: "#6fd0a8",
    warning: "#f2c46b",
    warningBg: "#2b2412",
    urgent: "#f19a8b",
    urgentBg: "#2e1a17",
    infoBg: "#18232a",
  },
} as const;
