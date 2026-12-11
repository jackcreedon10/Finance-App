import { toCents, type Cents } from "@finance/core";
import { supabase } from "./supabase";
import { addDays, hourIn, todayIn } from "./dates";

// Mirrors apps/web/lib/home/data.ts (same queries, same shapes) so iPhone and web show the
// same numbers. Everything the home screen shows, read with the signed-in user's session.
// Row Level Security limits every query to the user's own rows; the money
// math happens in SQL functions (see supabase/migrations/*_home.sql) that the
// AI chat calls too, so both always show the same numbers.

export type SafeToSpend = {
  amount: Cents | null;
  cash: Cents;
  billsDue: Cents;
  goalSetAside: Cents;
  buffer: Cents;
  periodEnd: string;
  periodEndSource: "payday_override" | "income" | "month_end";
  daysLeft: number;
  perDay: Cents | null;
  accountsCounted: number;
  staleAccounts: number;
  asOf: string;
};

export type NetWorth = {
  assets: Cents;
  liabilities: Cents;
  netWorth: Cents;
  accountsCounted: number;
  history: { asOf: string; netWorth: Cents }[];
};

export type UpcomingBill = {
  id: string;
  name: string;
  kind: "bill" | "subscription";
  dueDate: string;
  amount: Cents;
};

export type GoalSummary = {
  id: string;
  name: string;
  target: Cents;
  saved: Cents;
  fraction: number;
  monthlyNeeded: Cents | null;
  targetDate: string | null;
};

export type RecentTransaction = {
  id: string;
  date: string;
  name: string;
  amount: Cents; // Plaid sign: positive = money out
  pending: boolean;
  category: string | null;
  account: string | null;
};

export type HomeAlert = {
  id: string;
  kind: string;
  severity: "info" | "warning" | "urgent";
  title: string;
  body: string | null;
};

export type BrokenConnection = { id: string; institutionName: string; status: string };

export type HomeData = {
  greetingHour: number;
  displayName: string | null;
  today: string;
  hasAccounts: boolean;
  safeToSpend: SafeToSpend | null;
  netWorth: NetWorth | null;
  bills: UpcomingBill[];
  goals: GoalSummary[];
  transactions: RecentTransaction[];
  alerts: HomeAlert[];
  brokenConnections: BrokenConnection[];
};

const BILL_WINDOW_DAYS = 14;

const c = (v: unknown): Cents => toCents(v as number | string | null) ?? (0 as Cents);
const cOrNull = (v: unknown): Cents | null => toCents(v as number | string | null);

export async function loadHome(): Promise<HomeData> {
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) throw new Error("Not signed in");

  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, timezone")
    .eq("id", userId)
    .maybeSingle();
  const timeZone = profile?.timezone ?? "America/New_York";
  const today = todayIn(timeZone);

  const [sts, nw, bills, goals, goalProgress, txns, alerts, items] = await Promise.all([
    supabase.rpc("get_safe_to_spend"),
    supabase.rpc("get_net_worth", { p_days: 90 }),
    supabase.rpc("get_upcoming_bills", { p_from: today, p_to: addDays(today, BILL_WINDOW_DAYS) }),
    supabase.from("goals").select("id").eq("status", "active"),
    supabase.from("goal_progress").select("goal_id, name, target_amount, saved_amount, fraction_complete, monthly_amount_needed, target_date"),
    supabase
      .from("transactions")
      .select("id, date, name, merchant_name, amount, pending, category:categories(name), account:accounts(name, display_name, mask)")
      .is("removed_at", null)
      .eq("is_excluded", false)
      .order("date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(6),
    supabase
      .from("alerts")
      .select("id, kind, severity, title, body, expires_at")
      .is("dismissed_at", null)
      .order("created_at", { ascending: false })
      .limit(5),
    supabase.from("plaid_items").select("id, institution_name, status").neq("status", "active"),
  ]);

  for (const r of [sts, nw, bills, goals, goalProgress, txns, alerts, items]) {
    if (r.error) throw new Error(r.error.message);
  }

  const s = sts.data as Record<string, unknown>;
  const safeToSpend: SafeToSpend = {
    amount: cOrNull(s.amount),
    cash: c(s.cash),
    billsDue: c(s.bills_due),
    goalSetAside: c(s.goal_set_aside),
    buffer: c(s.buffer),
    periodEnd: s.period_end as string,
    periodEndSource: s.period_end_source as SafeToSpend["periodEndSource"],
    daysLeft: s.days_left as number,
    perDay: cOrNull(s.per_day),
    accountsCounted: s.accounts_counted as number,
    staleAccounts: s.stale_accounts as number,
    asOf: s.as_of as string,
  };

  const n = nw.data as Record<string, unknown>;
  const netWorth: NetWorth = {
    assets: c(n.assets),
    liabilities: c(n.liabilities),
    netWorth: c(n.net_worth),
    accountsCounted: n.accounts_counted as number,
    history: ((n.history as { as_of: string; net_worth: number }[]) ?? []).map((p) => ({
      asOf: p.as_of,
      netWorth: c(p.net_worth),
    })),
  };

  const activeGoalIds = new Set((goals.data ?? []).map((g) => g.id as string));
  const goalList: GoalSummary[] = (goalProgress.data ?? [])
    .filter((g) => activeGoalIds.has(g.goal_id as string))
    .map((g) => ({
      id: g.goal_id as string,
      name: g.name as string,
      target: c(g.target_amount),
      saved: c(g.saved_amount),
      fraction: Number(g.fraction_complete ?? 0),
      monthlyNeeded: cOrNull(g.monthly_amount_needed),
      targetDate: (g.target_date as string | null) ?? null,
    }))
    .sort((a, b) => b.fraction - a.fraction)
    .slice(0, 3);

  const now = Date.now();

  return {
    greetingHour: hourIn(timeZone),
    displayName: profile?.display_name ?? null,
    today,
    hasAccounts: netWorth.accountsCounted > 0,
    safeToSpend: safeToSpend.accountsCounted > 0 ? safeToSpend : null,
    netWorth: netWorth.accountsCounted > 0 ? netWorth : null,
    bills: ((bills.data ?? []) as Record<string, unknown>[]).slice(0, 5).map((b) => ({
      id: `${b.recurring_item_id as string}-${b.due_date as string}`,
      name: b.name as string,
      kind: b.kind as UpcomingBill["kind"],
      dueDate: b.due_date as string,
      amount: c(b.amount),
    })),
    goals: goalList,
    transactions: ((txns.data ?? []) as Record<string, unknown>[]).map((t) => {
      const cat = one(t.category) as { name: string } | null;
      const acct = one(t.account) as { name: string; display_name: string | null; mask: string | null } | null;
      return {
        id: t.id as string,
        date: t.date as string,
        name: ((t.merchant_name as string | null) ?? (t.name as string)).trim(),
        amount: c(t.amount),
        pending: Boolean(t.pending),
        category: cat?.name ?? null,
        account: acct ? `${acct.display_name ?? acct.name}${acct.mask ? ` ••${acct.mask}` : ""}` : null,
      };
    }),
    alerts: ((alerts.data ?? []) as Record<string, unknown>[])
      .filter((a) => !a.expires_at || new Date(a.expires_at as string).getTime() > now)
      .slice(0, 3)
      .map((a) => ({
        id: a.id as string,
        kind: a.kind as string,
        severity: a.severity as HomeAlert["severity"],
        title: a.title as string,
        body: (a.body as string | null) ?? null,
      })),
    brokenConnections: ((items.data ?? []) as Record<string, unknown>[])
      .filter((i) => i.status !== "revoked")
      .map((i) => ({
        id: i.id as string,
        institutionName: (i.institution_name as string | null) ?? "A bank",
        status: i.status as string,
      })),
  };
}

/** PostgREST returns a to-one embed as an object, but types it loosely. */
function one(v: unknown): unknown {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
}

/** Hide an alert. RLS and column grants only let users set dismissed_at on their own alerts. */
export async function dismissAlert(id: string): Promise<void> {
  const { error } = await supabase.from("alerts").update({ dismissed_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
}
