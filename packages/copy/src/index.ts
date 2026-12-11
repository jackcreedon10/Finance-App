// Plain-language strings shared by web and mobile. Calm, no jargon, no shaming.
export const appCopy = {
  safeToSpendLabel: "Safe to spend",
  safeToSpendHint: "What you can spend until your next paycheck, after bills and goals.",
} as const;

export { homeCopy } from "./home";
// Ask tab (AI chat). Calm and short. The assistant can read, never change or move money.
export const askCopy = {
  title: "Ask",
  intro: "Ask anything about your money. I'll answer from your linked accounts.",
  readOnlyNote: "I can look at your accounts but can't move money or change anything. This is general information, not financial advice.",
  placeholder: "Ask about your spending, bills or goals",
  send: "Ask",
  sending: "Thinking…",
  newChat: "New chat",
  suggestions: [
    "How much can I safely spend this week?",
    "How much did I spend on food last month?",
    "What subscriptions am I paying for?",
    "What bills are due in the next two weeks?",
    "How are my goals going?",
  ],
  showWork: (parts: string[]) => `Based on ${parts.join(", ")}`,
  hideWork: "Hide details",
  showWorkLink: "Show details",
  noAccounts: "Link an account first, and I'll be able to answer questions about your money.",
  errorGeneric: "Something went wrong. Please try again.",
  signedOut: "Please sign in again.",
} as const;

export { authCopy, settingsCopy } from "./auth";
export { LINKING_POLICY_VERSION, linkingCopy, linkingStatusCopy, mobileLinkingCopy } from "./linking";
export { dashboardCopy } from "./dashboard";
export { widgetsCopy } from "./widgets";
