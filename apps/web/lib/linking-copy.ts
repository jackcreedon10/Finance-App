// Consent copy shown before Plaid Link opens.
// LINKING_POLICY_VERSION must match the LINKING_POLICY_VERSION secret on the Edge Functions.
// Bump both whenever this text or the privacy policy changes; users then consent again.
// NEEDS LEGAL REVIEW before strangers link accounts (GLBA privacy notice, CCPA/CPRA).

export const LINKING_POLICY_VERSION = "2026-12-11";

export const linkingCopy = {
  title: "Before you link an account",
  intro: "Here's what happens when you connect a bank, card, loan or investment account.",
  points: [
    {
      heading: "We can only look",
      body: "Access is read-only. We can't move money, make payments or open accounts.",
    },
    {
      heading: "Plaid makes the connection",
      body: "You sign in to your bank through Plaid. We never see or store your bank password.",
    },
    {
      heading: "What we get",
      body: "Account names, the last few digits of each account, balances, and transactions. We use them to show your money in one place and to answer your questions.",
    },
    {
      heading: "How the AI uses it",
      body: "To answer your questions, we send the transactions and balances it needs to our AI provider. It never gets account numbers or passwords, and it doesn't train on your data.",
    },
    {
      heading: "You're in control",
      body: "We never sell your data. You can disconnect an account or delete everything at any time in Settings.",
    },
  ],
  agree: "Agree and continue",
  cancel: "Not now",
  legal: "By continuing, you agree to our Privacy Policy and Terms, and to Plaid's End User Privacy Policy.",
  links: {
    privacy: "/privacy",
    terms: "/terms",
    plaidPrivacy: "https://plaid.com/legal/#end-user-privacy-policy",
  },
} as const;

export const linkingStatusCopy = {
  preparing: "Getting things ready…",
  saving: "Saving your accounts…",
  done: (bank: string | null) => `${bank ?? "Your bank"} is linked. We're pulling in your recent transactions now. This can take a minute.`,
  exitedWithError: "The bank connection didn't finish. You can try again whenever you're ready.",
  genericError: "Something went wrong. Please try again.",
} as const;
