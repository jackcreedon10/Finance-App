// Read-only data access for the AI tools.
// Reads run with the signed-in user's JWT, so Row Level Security decides what is visible.
// The tools never see the service-role client.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export interface AccountRow {
  id: string;
  name: string;
  display_name: string | null;
  official_name: string | null;
  type: "depository" | "credit" | "loan" | "investment" | "other" | string;
  subtype: string | null;
  current_balance: number | null;
  available_balance: number | null;
  credit_limit: number | null;
  iso_currency_code: string | null;
  last_balance_at: string | null;
  is_hidden: boolean;
  item: { institution_name: string | null; status: string; last_synced_at: string | null } | null;
}

export interface CategoryRow {
  id: string;
  name: string;
  kind: "expense" | "income" | "transfer";
  parent_id: string | null;
}

export interface TxnRow {
  id: string;
  account_id: string;
  amount: number; // Plaid sign: positive = money out
  date: string;
  name: string;
  merchant_name: string | null;
  pending: boolean;
  category_id: string | null;
  is_excluded: boolean;
}

export interface RecurringRow {
  id: string;
  kind: "bill" | "subscription" | "income";
  name: string;
  merchant_name: string | null;
  frequency: string;
  average_amount: number | null;
  last_amount: number | null;
  last_date: string | null;
  next_due_date: string | null;
  status: string;
  user_confirmed: boolean;
  category_id: string | null;
}

export interface GoalRow {
  goal_id: string;
  name: string;
  target_amount: number;
  target_date: string | null;
  saved_amount: number;
  remaining_amount: number;
  fraction_complete: number;
  months_left: number | null;
  monthly_amount_needed: number | null;
  status: string;
}

export interface BudgetRow {
  id: string;
  period_start: string;
  status: "draft" | "active" | "archived";
  lines: { category_id: string; amount: number }[];
}

/** Shape of public.get_net_worth(p_days) (owned by the home screen migration). */
export interface NetWorthResult {
  assets: number;
  liabilities: number;
  net_worth: number;
  accounts_counted: number;
  history: { as_of: string; net_worth: number }[];
}

/** Shape of public.get_safe_to_spend() (owned by the home screen migration). */
export interface SafeToSpendResult {
  amount: number;
  cash: number;
  bills_due: number;
  goal_set_aside: number;
  buffer: number;
  period_end: string;
  period_end_source: "payday_override" | "income" | "month_end";
  days_left: number;
  per_day: number;
  bills: { recurring_item_id: string; name: string; due_date: string; amount: number }[];
  accounts_counted: number;
  as_of: string;
  stale_accounts: number;
}

export interface TxnQuery {
  start: string;
  end: string;
  accountIds?: string[];
}

export interface Repo {
  accounts(): Promise<AccountRow[]>;
  categories(): Promise<CategoryRow[]>;
  /** Returns rows plus whether the hard cap cut the list short. */
  transactions(q: TxnQuery): Promise<{ rows: TxnRow[]; truncated: boolean }>;
  recurring(): Promise<RecurringRow[]>;
  goals(): Promise<GoalRow[]>;
  budgetFor(periodStart: string): Promise<BudgetRow | null>;
  /** Same RPC the home screen uses, so both show the same number. */
  netWorth(days: number): Promise<NetWorthResult | null>;
  safeToSpend(): Promise<SafeToSpendResult | null>;
}

const PAGE = 1000;
export const MAX_TXNS = 5000;

const n = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const nOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

class RepoError extends Error {}

function check<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new RepoError(`Could not read ${what}`);
  return (res.data ?? ([] as unknown)) as T;
}

/** Repo backed by a Supabase client that carries the user's JWT. */
export function supabaseRepo(db: SupabaseClient): Repo {
  return {
    async accounts() {
      const rows = check(
        await db
          .from("accounts")
          .select(
            "id, name, display_name, official_name, type, subtype, current_balance, available_balance, credit_limit, iso_currency_code, last_balance_at, is_hidden, item:plaid_items(institution_name, status, last_synced_at)",
          )
          .order("type"),
        "accounts",
      ) as Record<string, unknown>[];
      return rows.map((r) => ({
        ...(r as unknown as AccountRow),
        current_balance: nOrNull(r.current_balance),
        available_balance: nOrNull(r.available_balance),
        credit_limit: nOrNull(r.credit_limit),
      }));
    },

    async categories() {
      return check(await db.from("categories").select("id, name, kind, parent_id"), "categories") as CategoryRow[];
    },

    async transactions(q) {
      const rows: TxnRow[] = [];
      for (let from = 0; from < MAX_TXNS; from += PAGE) {
        let query = db
          .from("transactions")
          .select("id, account_id, amount, date, name, merchant_name, pending, category_id, is_excluded")
          .is("removed_at", null)
          .gte("date", q.start)
          .lte("date", q.end)
          .order("date", { ascending: false })
          .order("id")
          .range(from, Math.min(from + PAGE, MAX_TXNS) - 1);
        if (q.accountIds?.length) query = query.in("account_id", q.accountIds);
        const page = check(await query, "transactions") as Record<string, unknown>[];
        rows.push(...page.map((r) => ({ ...(r as unknown as TxnRow), amount: n(r.amount) })));
        if (page.length < PAGE) return { rows, truncated: false };
      }
      return { rows, truncated: true };
    },

    async recurring() {
      const rows = check(
        await db
          .from("recurring_items")
          .select(
            "id, kind, name, merchant_name, frequency, average_amount, last_amount, last_date, next_due_date, status, user_confirmed, category_id",
          )
          .eq("status", "active")
          .order("next_due_date", { ascending: true, nullsFirst: false }),
        "recurring items",
      ) as Record<string, unknown>[];
      return rows.map((r) => ({
        ...(r as unknown as RecurringRow),
        average_amount: nOrNull(r.average_amount),
        last_amount: nOrNull(r.last_amount),
      }));
    },

    async goals() {
      const [progress, goals] = await Promise.all([
        db.from("goal_progress").select("*"),
        db.from("goals").select("id, status"),
      ]);
      const status = new Map(
        (check(goals, "goals") as { id: string; status: string }[]).map((g) => [g.id, g.status]),
      );
      return (check(progress, "goal progress") as Record<string, unknown>[]).map((r) => ({
        goal_id: String(r.goal_id),
        name: String(r.name),
        target_amount: n(r.target_amount),
        target_date: (r.target_date as string) ?? null,
        saved_amount: n(r.saved_amount),
        remaining_amount: n(r.remaining_amount),
        fraction_complete: n(r.fraction_complete),
        months_left: nOrNull(r.months_left),
        monthly_amount_needed: nOrNull(r.monthly_amount_needed),
        status: status.get(String(r.goal_id)) ?? "active",
      }));
    },

    async budgetFor(periodStart) {
      const budgets = check(
        await db
          .from("budgets")
          .select("id, period_start, status, lines:budget_lines(category_id, amount)")
          .eq("period_start", periodStart)
          .in("status", ["active", "draft"])
          .order("status"), // 'active' sorts before 'draft'
        "budget",
      ) as Record<string, unknown>[];
      const b = budgets[0];
      if (!b) return null;
      return {
        id: String(b.id),
        period_start: String(b.period_start),
        status: b.status as BudgetRow["status"],
        lines: ((b.lines as Record<string, unknown>[]) ?? []).map((l) => ({
          category_id: String(l.category_id),
          amount: n(l.amount),
        })),
      };
    },

    async netWorth(days) {
      const { data, error } = await db.rpc("get_net_worth", { p_days: days });
      if (error) throw new RepoError("Could not work out net worth");
      if (!data) return null;
      const d = data as Record<string, unknown>;
      return {
        assets: n(d.assets),
        liabilities: n(d.liabilities),
        net_worth: n(d.net_worth),
        accounts_counted: n(d.accounts_counted),
        history: ((d.history as Record<string, unknown>[]) ?? []).map((h) => ({
          as_of: String(h.as_of),
          net_worth: n(h.net_worth),
        })),
      };
    },

    async safeToSpend() {
      const { data, error } = await db.rpc("get_safe_to_spend");
      if (error) throw new RepoError("Could not work out safe to spend");
      return (data as SafeToSpendResult | null) ?? null;
    },
  };
}
