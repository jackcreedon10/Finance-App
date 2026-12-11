import { toCents, type Cents } from "@finance/core";
import { supabase } from "./supabase";
import { addDays, parseDate, todayIn, toIsoDate } from "./dates";

// Dashboard, Spending and Accounts data. Read with the signed-in user's session, so Row Level
// Security limits everything to their own rows. Spending totals come from SQL functions
// (supabase/migrations/*_dashboard.sql) that use the same rules as the AI chat.

const c = (v: unknown): Cents => toCents(v as number | string | null) ?? (0 as Cents);

export type CategorySpend = { categoryId: string | null; name: string; amount: Cents; count: number };
export type SpendingOverview = { from: string; to: string; spending: Cents; income: Cents; count: number; byCategory: CategorySpend[] };
export type MonthFlow = { month: string; spending: Cents; income: Cents };

export type AccountKind = "cash" | "credit" | "loan" | "investment" | "other";
export type Account = {
  id: string;
  name: string;
  institution: string | null;
  mask: string | null;
  kind: AccountKind;
  subtype: string | null;
  balance: Cents;
  available: Cents | null;
  limit: Cents | null;
  inSafeToSpend: boolean;
  updatedAt: string | null;
};
export type AccountGroup = { kind: AccountKind; total: Cents; accounts: Account[] };

export type MonthTransaction = {
  id: string;
  date: string;
  name: string;
  amount: Cents; // Plaid sign: positive = money out
  pending: boolean;
  categoryId: string | null;
  category: string | null;
  categoryKind: "expense" | "income" | "transfer" | null;
  account: string | null;
};

/** The user's own "today" ('YYYY-MM-DD') from their profile time zone. */
export async function userToday(): Promise<string> {
  const { data: auth } = await supabase.auth.getUser();
  const { data } = await supabase.from("profiles").select("timezone").eq("id", auth.user?.id ?? "").maybeSingle();
  return todayIn(data?.timezone ?? "America/New_York");
}

export function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function monthEnd(iso: string): string {
  const d = parseDate(monthStart(iso));
  return toIsoDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
}

export function shiftMonth(iso: string, months: number): string {
  const d = parseDate(monthStart(iso));
  return toIsoDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1)));
}

/** "December" or "December 2025" when not the current year. */
export function monthName(iso: string, today: string): string {
  const d = parseDate(iso);
  const sameYear = iso.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat("en-US", { month: "long", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" }).format(d);
}

export async function loadSpendingOverview(from: string, to: string): Promise<SpendingOverview> {
  const { data, error } = await supabase.rpc("get_spending_overview", { p_from: from, p_to: to });
  if (error) throw new Error(error.message);
  const d = data as Record<string, unknown>;
  return {
    from,
    to,
    spending: c(d.spending),
    income: c(d.income),
    count: Number(d.transaction_count ?? 0),
    byCategory: ((d.by_category as Record<string, unknown>[]) ?? []).map((r) => ({
      categoryId: (r.category_id as string | null) ?? null,
      name: r.name as string,
      amount: c(r.amount),
      count: Number(r.count ?? 0),
    })),
  };
}

export async function loadCashFlow(today: string, months = 6): Promise<MonthFlow[]> {
  const { data, error } = await supabase.rpc("get_monthly_cash_flow", { p_today: today, p_months: months });
  if (error) throw new Error(error.message);
  return ((data as Record<string, unknown>[]) ?? []).map((r) => ({ month: r.month as string, spending: c(r.spending), income: c(r.income) }));
}

const KIND: Record<string, AccountKind> = { depository: "cash", credit: "credit", loan: "loan", investment: "investment" };
const GROUP_ORDER: AccountKind[] = ["cash", "investment", "credit", "loan", "other"];

export async function loadAccounts(): Promise<AccountGroup[]> {
  const { data, error } = await supabase
    .from("accounts")
    .select("id, name, display_name, mask, type, subtype, current_balance, available_balance, credit_limit, include_in_safe_to_spend, last_balance_at, is_hidden, item:plaid_items(institution_name)")
    .order("name");
  if (error) throw new Error(error.message);
  const accounts: Account[] = ((data ?? []) as Record<string, unknown>[])
    .filter((a) => !a.is_hidden)
    .map((a) => {
      const item = (Array.isArray(a.item) ? a.item[0] : a.item) as { institution_name: string | null } | null;
      return {
        id: a.id as string,
        name: ((a.display_name as string | null) ?? (a.name as string)).trim(),
        institution: item?.institution_name ?? null,
        mask: (a.mask as string | null) ?? null,
        kind: KIND[a.type as string] ?? "other",
        subtype: (a.subtype as string | null) ?? null,
        balance: c(a.current_balance),
        available: toCents(a.available_balance as number | null),
        limit: toCents(a.credit_limit as number | null),
        inSafeToSpend: Boolean(a.include_in_safe_to_spend),
        updatedAt: (a.last_balance_at as string | null) ?? null,
      };
    });
  return GROUP_ORDER.map((kind) => {
    const list = accounts.filter((a) => a.kind === kind).sort((x, y) => Math.abs(y.balance) - Math.abs(x.balance));
    return { kind, accounts: list, total: list.reduce((s, a) => s + Math.abs(a.balance), 0) as Cents };
  }).filter((g) => g.accounts.length > 0);
}

export async function loadMonthTransactions(from: string, to: string): Promise<MonthTransaction[]> {
  const { data, error } = await supabase
    .from("transactions")
    .select("id, date, name, merchant_name, amount, pending, category_id, category:categories(name, kind), account:accounts(name, display_name, mask)")
    .is("removed_at", null)
    .eq("is_excluded", false)
    .gte("date", from)
    .lte("date", to)
    .order("date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((t) => {
    const cat = (Array.isArray(t.category) ? t.category[0] : t.category) as { name: string; kind: MonthTransaction["categoryKind"] } | null;
    const acct = (Array.isArray(t.account) ? t.account[0] : t.account) as { name: string; display_name: string | null; mask: string | null } | null;
    return {
      id: t.id as string,
      date: t.date as string,
      name: ((t.merchant_name as string | null) ?? (t.name as string)).trim(),
      amount: c(t.amount),
      pending: Boolean(t.pending),
      categoryId: (t.category_id as string | null) ?? null,
      category: cat?.name ?? null,
      categoryKind: cat?.kind ?? null,
      account: acct ? `${acct.display_name ?? acct.name}${acct.mask ? ` ••${acct.mask}` : ""}` : null,
    };
  });
}

/** Everything the Home dashboard adds on top of loadHome(). */
export async function loadDashboard() {
  const today = await userToday();
  const start = monthStart(today);
  const dayOfMonth = Number(today.slice(8, 10));
  const lastStart = shiftMonth(today, -1);
  // Same point last month, capped at last month's final day (e.g. Mar 31 -> Feb 28).
  const lastToDate = [addDays(lastStart, dayOfMonth - 1), monthEnd(lastStart)].sort()[0]!;
  const [thisMonth, lastMonthToDate, cashFlow, accountGroups] = await Promise.all([
    loadSpendingOverview(start, today),
    loadSpendingOverview(lastStart, lastToDate),
    loadCashFlow(today),
    loadAccounts(),
  ]);
  return { today, thisMonth, lastMonthToDate, cashFlow, accountGroups };
}
export type Dashboard = Awaited<ReturnType<typeof loadDashboard>>;
