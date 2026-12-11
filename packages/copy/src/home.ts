// Home screen copy. Calm, plain, no shaming. About an 8th-grade reading level.

export const homeCopy = {
  greeting: {
    morning: "Good morning",
    afternoon: "Good afternoon",
    evening: "Good evening",
  },
  safeToSpend: {
    label: "Safe to spend",
    until: (when: string) => `until ${when}`,
    untilPayday: (when: string) => `until payday, ${when}`,
    untilMonthEnd: (when: string) => `until the end of the month, ${when}`,
    perDay: (amount: string) => `About ${amount} a day`,
    shortfall: (amount: string) =>
      `Bills before payday are ${amount} more than what's in your accounts. It may help to move money or check if a bill can wait.`,
    noPayday: "We haven't spotted a paycheck yet, so this runs to the end of the month. You can set your payday in Settings.",
    stale: (n: number) =>
      n === 1
        ? "One account needs to be reconnected, so its balance may be out of date."
        : `${n} accounts need to be reconnected, so their balances may be out of date.`,
    howTitle: "How we got this",
    rows: {
      cash: "In your checking and savings",
      bills: "Bills and subscriptions due",
      goals: "Set aside for your goals",
      buffer: "Your cushion",
      result: "Safe to spend",
    },
    noCashAccounts: "Link or include a checking account to see what's safe to spend. You can choose which accounts count in Settings.",
    note: "We only count accounts you've chosen to include. You can change this in Settings.",
  },
  netWorth: {
    title: "Net worth",
    explain: "What you own minus what you owe.",
    assets: "You own",
    debts: "You owe",
    change: (amount: string, days: number) => `${amount} in the last ${days} days`,
    noHistory: "We'll start showing a trend after a few days.",
    chartLabel: (from: string, to: string, start: string, end: string) =>
      `Net worth from ${from} to ${to}. It went from ${start} to ${end}.`,
  },
  bills: {
    title: "Coming up",
    empty: "No bills or subscriptions due in the next two weeks.",
    today: "Today",
    tomorrow: "Tomorrow",
    inDays: (n: number) => `In ${n} days`,
    seeAll: "See all bills",
  },
  goals: {
    title: "Goals",
    empty: "No goals yet. Want to save for something?",
    add: "Add a goal",
    saved: (saved: string, target: string) => `${saved} of ${target}`,
    perMonth: (amount: string) => `${amount} a month to stay on track`,
    done: "Goal reached. Nice work.",
  },
  activity: {
    title: "Recent activity",
    empty: "No transactions yet. They'll show up here after your accounts sync.",
    pending: "Pending",
    uncategorized: "Uncategorized",
    seeAll: "See all activity",
  },
  alerts: {
    title: "Heads up",
    dismiss: "Dismiss",
  },
  reconnect: {
    title: (name: string) => `${name} needs a quick reconnect`,
    body: "We can't update this account until you sign in again. Your data is safe.",
    action: "Reconnect",
  },
  empty: {
    title: "Let's see where you stand",
    body: "Link a checking account to see what's safe to spend. It takes about two minutes, and we can only look, never move money.",
  },
  loadError: "We couldn't load this right now. Please try again in a moment.",
} as const;
