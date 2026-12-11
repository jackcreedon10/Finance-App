import type { Cents } from "@finance/core";
import type { AccountGroup, MonthFlow, MonthTransaction } from "./dashboard-data";
import type { NetWorth } from "./home-data";
import { daysBetween, parseDate } from "./dates";

// Pure calculations behind the Home widgets. Inputs are numbers the app already loaded (from the
// same SQL functions the AI chat uses), so every widget agrees with the rest of the app. No
// network calls here, so these are easy to test.

export const WIDGET_IDS = ["runway", "savingsRate", "pace", "milestone", "moneyMix", "calendar"] as const;
export type WidgetId = (typeof WIDGET_IDS)[number];
export type WidgetSize = "small" | "wide";
export const WIDGET_SIZE: Record<WidgetId, WidgetSize> = {
  runway: "small",
  savingsRate: "small",
  pace: "small",
  milestone: "small",
  moneyMix: "wide",
  calendar: "wide",
};

export type WidgetPrefs = { order: WidgetId[]; hidden: WidgetId[] };
export const DEFAULT_PREFS: WidgetPrefs = { order: [...WIDGET_IDS], hidden: [] };

/** Make stored prefs safe: drop unknown ids, add new widgets at the end. */
export function normalizePrefs(raw: unknown): WidgetPrefs {
  const known = new Set<string>(WIDGET_IDS);
  const obj = (raw && typeof raw === "object" ? raw : {}) as { order?: unknown; hidden?: unknown };
  const order = (Array.isArray(obj.order) ? obj.order : []).filter((x): x is WidgetId => typeof x === "string" && known.has(x));
  const seen = new Set(order);
  for (const id of WIDGET_IDS) if (!seen.has(id)) order.push(id);
  const hidden = (Array.isArray(obj.hidden) ? obj.hidden : []).filter((x): x is WidgetId => typeof x === "string" && known.has(x));
  return { order: [...new Set(order)], hidden: [...new Set(hidden)] };
}

/** Full months before the current one, newest last (the current month is still in progress). */
function fullMonths(flows: MonthFlow[], today: string, count = 3): MonthFlow[] {
  const current = `${today.slice(0, 7)}-01`;
  return flows.filter((m) => m.month < current).slice(-count);
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

// ---------------------------------------------------------------------------------------------
// Cash runway: how many months cash would cover typical spending.

export type Runway = { cash: Cents; monthlySpending: Cents; months: number; basedOnMonths: number } | null;

export function runway(groups: AccountGroup[], flows: MonthFlow[], today: string): Runway {
  const cash = groups.find((g) => g.kind === "cash")?.total ?? 0;
  const months = fullMonths(flows, today).filter((m) => m.spending > 0);
  if (cash <= 0 || months.length === 0) return null;
  const monthly = Math.round(avg(months.map((m) => m.spending)));
  if (monthly <= 0) return null;
  return { cash: cash as Cents, monthlySpending: monthly as Cents, months: cash / monthly, basedOnMonths: months.length };
}

// ---------------------------------------------------------------------------------------------
// Savings rate: share of money in that wasn't spent, over the last few full months.

export type SavingsRate = { rate: number; kept: Cents; income: Cents; basedOnMonths: number } | null;

export function savingsRate(flows: MonthFlow[], today: string): SavingsRate {
  const months = fullMonths(flows, today);
  const income = months.reduce((s, m) => s + m.income, 0);
  if (months.length === 0 || income <= 0) return null;
  const kept = income - months.reduce((s, m) => s + m.spending, 0);
  return { rate: kept / income, kept: kept as Cents, income: income as Cents, basedOnMonths: months.length };
}

// ---------------------------------------------------------------------------------------------
// Spending pace: where this month is heading if it keeps going like this.

export type Pace = {
  spentSoFar: Cents;
  projected: Cents;
  typical: Cents | null;
  dayOfMonth: number;
  daysInMonth: number;
} | null;

export function spendingPace(spentSoFar: Cents, flows: MonthFlow[], today: string): Pace {
  const d = parseDate(today);
  const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const dayOfMonth = d.getUTCDate();
  if (spentSoFar <= 0 && fullMonths(flows, today).length === 0) return null;
  const typicalMonths = fullMonths(flows, today).filter((m) => m.spending > 0);
  const typical = typicalMonths.length ? Math.round(avg(typicalMonths.map((m) => m.spending))) : null;
  // With a usual month to go on, assume the rest of the month runs at the usual daily rate. That
  // keeps rent or a big bill early in the month from blowing up the estimate. Without one, scale
  // up what's been spent so far.
  const spent = Math.max(spentSoFar, 0);
  const remaining = daysInMonth - dayOfMonth;
  const projected = typical !== null ? Math.round(spent + (typical / daysInMonth) * remaining) : Math.round((spent / dayOfMonth) * daysInMonth);
  return { spentSoFar, projected: projected as Cents, typical: typical as Cents | null, dayOfMonth, daysInMonth };
}

// ---------------------------------------------------------------------------------------------
// Net worth milestone: the next round number, and roughly when at the current pace.

export type Milestone = {
  netWorth: Cents;
  from: Cents;
  target: Cents;
  progress: number; // 0..1 between the last mark and the next
  perMonth: Cents | null; // recent change per month, when there's enough history
  monthsToGo: number | null;
} | null;

/** Step between milestones grows with the size of the number. */
export function milestoneStep(abs: number): number {
  const dollars = abs / 100;
  const step = dollars < 10_000 ? 1_000 : dollars < 100_000 ? 10_000 : dollars < 500_000 ? 50_000 : dollars < 2_000_000 ? 100_000 : 500_000;
  return step * 100;
}

export function nextMilestone(nw: NetWorth | null, today: string): Milestone {
  if (!nw || nw.accountsCounted === 0) return null;
  const value = nw.netWorth;
  // Below zero the next mark is the next step up toward zero (e.g. -104k -> -100k, ... -> 0).
  const step = milestoneStep(Math.abs(value) || 1);
  const target = Math.floor(value / step) * step + step;
  const from = target - step;
  const progress = Math.min(Math.max((value - from) / step, 0), 1);

  let perMonth: number | null = null;
  const first = nw.history[0];
  if (first) {
    const days = daysBetween(first.asOf, today);
    if (days >= 14) perMonth = Math.round(((value - first.netWorth) / days) * 30.44);
  }
  const monthsToGo = perMonth && perMonth > 0 ? (target - value) / perMonth : null;
  return {
    netWorth: value,
    from: from as Cents,
    target: target as Cents,
    progress,
    perMonth: perMonth as Cents | null,
    monthsToGo,
  };
}

// ---------------------------------------------------------------------------------------------
// Where your money lives: assets by kind, and debt.

export type MoneyMix = {
  parts: { kind: "cash" | "investment" | "other"; amount: Cents }[];
  assets: Cents;
  debt: Cents;
} | null;

export function moneyMix(groups: AccountGroup[]): MoneyMix {
  const total = (k: string) => groups.find((g) => g.kind === k)?.total ?? 0;
  const parts = (["cash", "investment", "other"] as const)
    .map((kind) => ({ kind, amount: total(kind) as Cents }))
    .filter((p) => p.amount > 0);
  const assets = parts.reduce((s, p) => s + p.amount, 0);
  const debt = total("credit") + total("loan");
  if (assets === 0 && debt === 0) return null;
  return { parts, assets: assets as Cents, debt: debt as Cents };
}

// ---------------------------------------------------------------------------------------------
// Spending calendar: spending per day this month.

export type CalendarDay = { date: string; day: number; spent: Cents; future: boolean };
export type SpendingCalendar = { days: CalendarDay[]; leadingBlanks: number; max: Cents; noSpendDays: number; busiest: CalendarDay | null };

/**
 * Same counting rules as the SQL functions: excluded rows are already filtered out by the loader;
 * transfer categories don't count; income categories don't count; expense categories count
 * (refunds lower the day); uncategorized money out counts.
 */
export function spendingCalendar(txns: MonthTransaction[], today: string): SpendingCalendar {
  const d = parseDate(today);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const leadingBlanks = new Date(Date.UTC(y, m, 1)).getUTCDay();
  const byDate = new Map<string, number>();
  for (const t of txns) {
    const kind = t.categoryKind;
    const counts = kind === "expense" || (kind === null && t.amount > 0);
    if (!counts) continue;
    byDate.set(t.date, (byDate.get(t.date) ?? 0) + t.amount);
  }
  const prefix = today.slice(0, 8);
  const days: CalendarDay[] = [];
  for (let i = 1; i <= daysInMonth; i++) {
    const date = `${prefix}${String(i).padStart(2, "0")}`;
    days.push({ date, day: i, spent: Math.max(byDate.get(date) ?? 0, 0) as Cents, future: date > today });
  }
  const past = days.filter((x) => !x.future);
  const max = Math.max(0, ...past.map((x) => x.spent)) as Cents;
  const busiest = past.reduce<CalendarDay | null>((b, x) => (x.spent > (b?.spent ?? 0) ? x : b), null);
  return { days, leadingBlanks, max, noSpendDays: past.filter((x) => x.spent === 0).length, busiest };
}
