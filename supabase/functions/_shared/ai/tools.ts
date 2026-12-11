// Read-only tools the assistant uses to answer from the user's real data.
// Rules:
//   - Numbers come from code. Every amount is computed here in integer cents and handed to the
//     model as a formatted string it can quote as-is.
//   - Nothing here writes data. AI changes would go through ai_proposals + Approve (post-MVP).
//   - No account numbers, masks, Plaid ids, names or emails reach the model. Bank-supplied text
//     goes through cleanLabel() first.
import type Anthropic from "npm:@anthropic-ai/sdk@1";
import { cleanLabel, transactionLabel } from "./privacy.ts";
import { CalcError, evaluate } from "./calc.ts";
import type { AccountRow, CategoryRow, Repo, TxnRow } from "./repo.ts";

// ---------------------------------------------------------------------------------------------
// Money helpers (integer cents)
// ---------------------------------------------------------------------------------------------

export const toCents = (v: number | null | undefined): number => Math.round(Number(v ?? 0) * 100);

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const fmt = (cents: number): string => usd.format(cents / 100);

// ---------------------------------------------------------------------------------------------
// Context passed to every tool call
// ---------------------------------------------------------------------------------------------

export type Citation =
  | { type: "transaction"; id: string }
  | { type: "account"; id: string }
  | { type: "recurring_item"; id: string }
  | { type: "goal"; id: string }
  | { type: "budget"; id: string };

export interface ToolContext {
  repo: Repo;
  /** Today in the user's time zone, YYYY-MM-DD. */
  today: string;
  cite(c: Citation): void;
}

export class ToolInputError extends Error {}

// ---------------------------------------------------------------------------------------------
// Definitions sent to the model
// ---------------------------------------------------------------------------------------------

const dateProp = (what: string) => ({
  type: "string",
  description: `${what} as YYYY-MM-DD, in the user's time zone.`,
});

export const TOOL_DEFINITIONS: Anthropic.Tool[] = [
  {
    name: "get_safe_to_spend",
    description:
      "The user's 'safe to spend' number: cash they can spend until their next payday after upcoming bills, goal set-asides and a buffer. This is the same number shown on the home screen. Use it for 'how much can I spend' and 'can I afford' questions.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_accounts",
    description:
      "Lists linked accounts with current balances, account type, institution and connection status, plus totals for cash, investments, credit card balances and loans. Use it for balance questions and to check whether any account needs reconnecting.",
    input_schema: {
      type: "object",
      properties: {
        include_hidden: { type: "boolean", description: "Include accounts the user hid. Default false." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_spending_summary",
    description:
      "Totals for spending or income over a date range, grouped by category, merchant or month, with exact totals and counts. Transfers and credit card payments are left out. Refunds lower spending. Use this for any 'how much did I spend/earn' question instead of adding up transactions yourself.",
    input_schema: {
      type: "object",
      properties: {
        start_date: dateProp("First day of the range"),
        end_date: dateProp("Last day of the range (inclusive)"),
        group_by: { type: "string", enum: ["category", "merchant", "month", "none"] },
        direction: { type: "string", enum: ["spending", "income"], description: "Default spending." },
        category: { type: "string", description: "Optional category name to limit to, e.g. 'Groceries' or 'Food'. Includes subcategories." },
        merchant: { type: "string", description: "Optional merchant name text to limit to, e.g. 'Netflix'." },
        account: { type: "string", description: "Optional account name or type (checking, credit, ...) to limit to." },
      },
      required: ["start_date", "end_date", "group_by"],
      additionalProperties: false,
    },
  },
  {
    name: "get_transactions",
    description:
      "Finds individual transactions in a date range with optional filters, and returns the matching count and exact totals along with the rows. Use it to list or look up specific transactions. Rows show money out as positive 'out' and money in as 'in'.",
    input_schema: {
      type: "object",
      properties: {
        start_date: dateProp("First day of the range"),
        end_date: dateProp("Last day of the range (inclusive)"),
        direction: { type: "string", enum: ["spending", "income", "transfers", "all"], description: "Default all." },
        category: { type: "string", description: "Optional category name. Includes subcategories." },
        merchant: { type: "string", description: "Optional text to match in the merchant or description." },
        account: { type: "string", description: "Optional account name or type." },
        min_amount: { type: "number", description: "Optional minimum absolute amount in dollars." },
        max_amount: { type: "number", description: "Optional maximum absolute amount in dollars." },
        sort: { type: "string", enum: ["newest", "largest"], description: "Default newest." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Rows to return. Default 20, max 50." },
      },
      required: ["start_date", "end_date"],
      additionalProperties: false,
    },
  },
  {
    name: "get_recurring",
    description:
      "Lists active recurring bills, subscriptions and income with how often they repeat, typical amount, last charge and next due date, plus monthly totals. Use it for subscription, bill and 'what's coming up' questions.",
    input_schema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["bill", "subscription", "income", "all"], description: "Default all." },
        due_within_days: { type: "integer", minimum: 1, maximum: 366, description: "Only items due within this many days." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_goals",
    description:
      "Lists the user's savings goals with target, amount saved, amount left, percent complete, target date and the monthly amount needed to get there on time.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_budget",
    description:
      "The user's budget for a month: each category's budgeted amount, how much has been spent so far, and what's left, with totals. Says if no budget exists or it is still a draft.",
    input_schema: {
      type: "object",
      properties: {
        month: { type: "string", description: "Month as YYYY-MM. Default the current month." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_net_worth",
    description:
      "Net worth (assets minus debts) now, computed from current balances, and its change since a start date when history exists.",
    input_schema: {
      type: "object",
      properties: {
        since: dateProp("Optional date to compare against"),
      },
      additionalProperties: false,
    },
  },
  {
    name: "calculate",
    description:
      "Exact arithmetic. Use it for every sum, difference, average, percentage or 'what if' figure you state that a tool did not already return. Accepts numbers like 1234.56, $1,234.56 or 15%, with + - * / and parentheses.",
    input_schema: {
      type: "object",
      properties: {
        expression: { type: "string", description: "e.g. '(1250.00 - 400) / 3'" },
      },
      required: ["expression"],
      additionalProperties: false,
    },
  },
];

// ---------------------------------------------------------------------------------------------
// Input validation (the model's tool input is untrusted)
// ---------------------------------------------------------------------------------------------

type Input = Record<string, unknown>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 731;

function str(input: Input, key: string, required = false): string | undefined {
  const v = input[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new ToolInputError(`${key} is required.`);
    return undefined;
  }
  if (typeof v !== "string") throw new ToolInputError(`${key} must be text.`);
  return v.trim().slice(0, 100);
}

function oneOf<T extends string>(input: Input, key: string, allowed: readonly T[], dflt: T): T {
  const v = str(input, key);
  if (v === undefined) return dflt;
  if (!(allowed as readonly string[]).includes(v)) throw new ToolInputError(`${key} must be one of ${allowed.join(", ")}.`);
  return v as T;
}

function num(input: Input, key: string): number | undefined {
  const v = input[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ToolInputError(`${key} must be a number.`);
  return v;
}

function date(input: Input, key: string, required: boolean): string | undefined {
  const v = str(input, key, required);
  if (v === undefined) return undefined;
  if (!DATE_RE.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) {
    throw new ToolInputError(`${key} must be a date like 2026-01-31.`);
  }
  return v;
}

function dateRange(input: Input): { start: string; end: string } {
  const start = date(input, "start_date", true)!;
  const end = date(input, "end_date", true)!;
  if (start > end) throw new ToolInputError("start_date must be on or before end_date.");
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000;
  if (days > MAX_RANGE_DAYS) throw new ToolInputError("Date range can be at most 2 years.");
  return { start, end };
}

const addDays = (d: string, days: number): string =>
  new Date(Date.parse(`${d}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------------------------
// Shared lookups
// ---------------------------------------------------------------------------------------------

const NEEDS_RECONNECT = new Set(["login_required", "pending_expiration", "error", "revoked"]);

function accountLabel(a: AccountRow): string {
  return cleanLabel(a.display_name) || cleanLabel(a.name) || cleanLabel(a.subtype) || a.type;
}

function accountMatcher(accounts: AccountRow[], query: string | undefined): AccountRow[] | undefined {
  if (!query) return undefined;
  const q = query.toLowerCase();
  const matches = accounts.filter(
    (a) =>
      accountLabel(a).toLowerCase().includes(q) ||
      a.type.toLowerCase() === q ||
      (a.subtype ?? "").toLowerCase() === q ||
      (cleanLabel(a.item?.institution_name) || "").toLowerCase().includes(q),
  );
  if (matches.length === 0) {
    const names = accounts.map(accountLabel).join(", ");
    throw new ToolInputError(`No account matches "${cleanLabel(query)}". Accounts: ${names || "none linked"}.`);
  }
  return matches;
}

function categoryIndex(categories: CategoryRow[]) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const nameOf = (id: string | null) => (id ? byId.get(id)?.name ?? "Uncategorized" : "Uncategorized");
  const kindOf = (id: string | null) => (id ? byId.get(id)?.kind ?? null : null);

  /** Category ids matching a name, plus all their subcategories. */
  function resolve(query: string | undefined): Set<string> | undefined {
    if (!query) return undefined;
    const q = query.toLowerCase();
    let hits = categories.filter((c) => c.name.toLowerCase() === q);
    if (hits.length === 0) hits = categories.filter((c) => c.name.toLowerCase().includes(q));
    if (hits.length === 0) {
      const names = [...new Set(categories.filter((c) => c.kind !== "transfer").map((c) => c.name))].sort();
      throw new ToolInputError(`No category matches "${cleanLabel(query)}". Categories: ${names.join(", ")}.`);
    }
    const ids = new Set(hits.map((c) => c.id));
    let grew = true;
    while (grew) {
      grew = false;
      for (const c of categories) {
        if (c.parent_id && ids.has(c.parent_id) && !ids.has(c.id)) {
          ids.add(c.id);
          grew = true;
        }
      }
    }
    return ids;
  }

  return { nameOf, kindOf, resolve };
}

type Flow = "spending" | "income" | "transfer" | "excluded";

/**
 * How a transaction counts. Category kind decides; uncategorized money out is spending and
 * uncategorized money in is income. Refunds in a spending category stay spending (negative).
 */
function flowOf(t: TxnRow, kind: CategoryRow["kind"] | null): Flow {
  if (t.is_excluded) return "excluded";
  if (kind === "transfer") return "transfer";
  if (kind === "income") return "income";
  if (kind === "expense") return "spending";
  return t.amount >= 0 ? "spending" : "income";
}

/** Signed cents in the direction asked: spending counts money out as +, income counts money in as +. */
function directed(t: TxnRow, flow: Flow): number {
  const c = toCents(t.amount);
  return flow === "income" ? -c : c;
}

interface Filtered {
  rows: { t: TxnRow; flow: Flow }[];
  truncated: boolean;
  nameOf: (id: string | null) => string;
  accountsById: Map<string, AccountRow>;
}

async function loadFiltered(ctx: ToolContext, input: Input): Promise<Filtered> {
  const { start, end } = dateRange(input);
  const [accounts, categories] = await Promise.all([ctx.repo.accounts(), ctx.repo.categories()]);
  const acctMatches = accountMatcher(accounts, str(input, "account"));
  const cats = categoryIndex(categories);
  const catIds = cats.resolve(str(input, "category"));
  const merchant = str(input, "merchant")?.toLowerCase();

  const { rows, truncated } = await ctx.repo.transactions({
    start,
    end,
    accountIds: acctMatches?.map((a) => a.id),
  });

  const out = rows
    .filter((t) => !catIds || (t.category_id !== null && catIds.has(t.category_id)))
    .filter(
      (t) =>
        !merchant ||
        (t.merchant_name ?? "").toLowerCase().includes(merchant) ||
        t.name.toLowerCase().includes(merchant),
    )
    .map((t) => ({ t, flow: flowOf(t, cats.kindOf(t.category_id)) }));

  return { rows: out, truncated, nameOf: cats.nameOf, accountsById: new Map(accounts.map((a) => [a.id, a])) };
}

// ---------------------------------------------------------------------------------------------
// Tool implementations
// ---------------------------------------------------------------------------------------------

async function getSafeToSpend(ctx: ToolContext) {
  const s = await ctx.repo.safeToSpend();
  if (!s || s.accounts_counted === 0) {
    return {
      available: false,
      reason: "No spending accounts are linked yet, so there is no safe-to-spend number. Offer to link an account.",
    };
  }
  for (const b of s.bills) ctx.cite({ type: "recurring_item", id: b.recurring_item_id });
  return {
    available: true,
    safe_to_spend: fmt(toCents(s.amount)),
    is_negative: s.amount < 0,
    per_day: fmt(toCents(s.per_day)),
    until: s.period_end,
    until_means:
      s.period_end_source === "payday_override"
        ? "the payday the user set"
        : s.period_end_source === "income"
          ? "the next expected paycheck"
          : "the end of the month (no paycheck pattern found)",
    days_left: s.days_left,
    how_it_was_worked_out: {
      cash_in_spending_accounts: fmt(toCents(s.cash)),
      bills_due_before_then: fmt(toCents(s.bills_due)),
      set_aside_for_goals: fmt(toCents(s.goal_set_aside)),
      buffer: fmt(toCents(s.buffer)),
    },
    bills_counted: s.bills.map((b) => ({ name: cleanLabel(b.name), due: b.due_date, amount: fmt(toCents(b.amount)) })),
    accounts_counted: s.accounts_counted,
    accounts_needing_reconnect: s.stale_accounts,
    as_of: s.as_of,
  };
}

async function getAccounts(ctx: ToolContext, input: Input) {
  const includeHidden = input.include_hidden === true;
  const all = await ctx.repo.accounts();
  const accounts = all.filter((a) => includeHidden || !a.is_hidden);
  const totals = { cash: 0, investments: 0, credit_card_balances: 0, loans: 0, other: 0 };
  const rows = accounts.map((a) => {
    ctx.cite({ type: "account", id: a.id });
    const bal = toCents(a.current_balance);
    if (a.type === "depository") totals.cash += bal;
    else if (a.type === "investment") totals.investments += bal;
    else if (a.type === "credit") totals.credit_card_balances += bal;
    else if (a.type === "loan") totals.loans += bal;
    else totals.other += bal;
    const owed = a.type === "credit" || a.type === "loan";
    return {
      name: accountLabel(a),
      institution: cleanLabel(a.item?.institution_name) || null,
      type: a.type,
      subtype: a.subtype,
      [owed ? "amount_owed" : "balance"]: a.current_balance === null ? "unknown" : fmt(bal),
      ...(a.type === "depository" && a.available_balance !== null
        ? { available: fmt(toCents(a.available_balance)) }
        : {}),
      ...(a.type === "credit" && a.credit_limit !== null ? { credit_limit: fmt(toCents(a.credit_limit)) } : {}),
      balance_as_of: a.last_balance_at,
      needs_reconnect: a.item ? NEEDS_RECONNECT.has(a.item.status) : false,
      hidden: a.is_hidden || undefined,
    };
  });
  return {
    accounts: rows,
    totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, fmt(v)])),
    accounts_needing_reconnect: rows.filter((r) => r.needs_reconnect).map((r) => r.name),
    hidden_accounts_left_out: includeHidden ? 0 : all.length - accounts.length,
  };
}

async function getSpendingSummary(ctx: ToolContext, input: Input) {
  const groupBy = oneOf(input, "group_by", ["category", "merchant", "month", "none"] as const, "category");
  const direction = oneOf(input, "direction", ["spending", "income"] as const, "spending");
  const f = await loadFiltered(ctx, input);
  const rows = f.rows.filter((r) => r.flow === direction);

  const groups = new Map<string, { total: number; count: number }>();
  let total = 0;
  let pending = 0;
  for (const { t, flow } of rows) {
    const c = directed(t, flow);
    total += c;
    if (t.pending) pending += c;
    const key =
      groupBy === "category"
        ? f.nameOf(t.category_id)
        : groupBy === "merchant"
          ? transactionLabel(t)
          : groupBy === "month"
            ? t.date.slice(0, 7)
            : "All";
    const g = groups.get(key) ?? { total: 0, count: 0 };
    g.total += c;
    g.count++;
    groups.set(key, g);
  }
  // Cite the biggest transactions behind the answer (capped by the caller).
  [...rows]
    .sort((a, b) => Math.abs(directed(b.t, b.flow)) - Math.abs(directed(a.t, a.flow)))
    .slice(0, 50)
    .forEach(({ t }) => ctx.cite({ type: "transaction", id: t.id }));

  const sorted = [...groups.entries()].sort((a, b) =>
    groupBy === "month" ? a[0].localeCompare(b[0]) : b[1].total - a[1].total,
  );
  const MAX_GROUPS = 25;
  const shown = sorted.slice(0, MAX_GROUPS);
  const rest = sorted.slice(MAX_GROUPS);
  return {
    direction,
    range: { start: str(input, "start_date"), end: str(input, "end_date") },
    total: fmt(total),
    transaction_count: rows.length,
    includes_pending: pending !== 0 ? fmt(pending) : undefined,
    groups: shown.map(([key, g]) => ({ [groupBy === "none" ? "group" : groupBy]: key, total: fmt(g.total), count: g.count })),
    other_groups:
      rest.length > 0
        ? { groups: rest.length, total: fmt(rest.reduce((s, [, g]) => s + g.total, 0)) }
        : undefined,
    note: f.truncated ? "Only the most recent 5,000 transactions in this range were counted. Suggest a shorter range." : undefined,
  };
}

async function getTransactions(ctx: ToolContext, input: Input) {
  const direction = oneOf(input, "direction", ["spending", "income", "transfers", "all"] as const, "all");
  const sort = oneOf(input, "sort", ["newest", "largest"] as const, "newest");
  const min = num(input, "min_amount");
  const max = num(input, "max_amount");
  const limitRaw = num(input, "limit") ?? 20;
  const limit = Math.max(1, Math.min(50, Math.floor(limitRaw)));
  const f = await loadFiltered(ctx, input);

  const wanted = f.rows.filter(({ t, flow }) => {
    if (flow === "excluded") return false;
    if (direction === "spending" && flow !== "spending") return false;
    if (direction === "income" && flow !== "income") return false;
    if (direction === "transfers" && flow !== "transfer") return false;
    const abs = Math.abs(toCents(t.amount));
    if (min !== undefined && abs < toCents(min)) return false;
    if (max !== undefined && abs > toCents(max)) return false;
    return true;
  });

  let out = 0;
  let inn = 0;
  for (const { t } of wanted) {
    const c = toCents(t.amount);
    if (c >= 0) out += c;
    else inn += -c;
  }

  const ordered =
    sort === "largest"
      ? [...wanted].sort((a, b) => Math.abs(b.t.amount) - Math.abs(a.t.amount))
      : wanted; // repo returns newest first
  const shown = ordered.slice(0, limit);
  for (const { t } of shown) ctx.cite({ type: "transaction", id: t.id });

  return {
    matching_count: wanted.length,
    total_money_out: fmt(out),
    total_money_in: fmt(inn),
    showing: shown.length,
    transactions: shown.map(({ t, flow }) => {
      const c = toCents(t.amount);
      const acct = f.accountsById.get(t.account_id);
      return {
        date: t.date,
        description: transactionLabel(t),
        ...(c >= 0 ? { out: fmt(c) } : { in: fmt(-c) }),
        category: f.nameOf(t.category_id),
        counts_as: flow,
        account: acct ? accountLabel(acct) : undefined,
        pending: t.pending || undefined,
      };
    }),
    note: f.truncated ? "Only the most recent 5,000 transactions in this range were searched." : undefined,
  };
}

const PER_MONTH: Record<string, number> = {
  weekly: 52 / 12,
  biweekly: 26 / 12,
  semimonthly: 2,
  monthly: 1,
  quarterly: 1 / 3,
  annual: 1 / 12,
};

async function getRecurring(ctx: ToolContext, input: Input) {
  const kind = oneOf(input, "kind", ["bill", "subscription", "income", "all"] as const, "all");
  const within = num(input, "due_within_days");
  const horizon = within !== undefined ? addDays(ctx.today, Math.floor(within)) : undefined;
  const items = (await ctx.repo.recurring())
    .filter((r) => kind === "all" || r.kind === kind)
    .filter((r) => !horizon || (r.next_due_date !== null && r.next_due_date <= horizon));

  const monthly: Record<string, number> = { bill: 0, subscription: 0, income: 0 };
  const rows = items.map((r) => {
    ctx.cite({ type: "recurring_item", id: r.id });
    const typical = Math.abs(toCents(r.average_amount ?? r.last_amount));
    const perMonth = PER_MONTH[r.frequency];
    if (perMonth !== undefined) monthly[r.kind] += Math.round(typical * perMonth);
    return {
      name: cleanLabel(r.merchant_name) || cleanLabel(r.name),
      kind: r.kind,
      how_often: r.frequency,
      typical_amount: fmt(typical),
      last_amount: r.last_amount !== null ? fmt(Math.abs(toCents(r.last_amount))) : undefined,
      last_date: r.last_date,
      next_due: r.next_due_date,
      confirmed_by_user: r.user_confirmed,
    };
  });
  return {
    count: rows.length,
    items: rows,
    about_per_month: {
      bills: fmt(monthly.bill),
      subscriptions: fmt(monthly.subscription),
      income: fmt(monthly.income),
      note: "Irregular items are left out of these monthly figures.",
    },
  };
}

async function getGoals(ctx: ToolContext) {
  const goals = (await ctx.repo.goals()).filter((g) => g.status !== "archived");
  return {
    count: goals.length,
    goals: goals.map((g) => {
      ctx.cite({ type: "goal", id: g.goal_id });
      return {
        name: cleanLabel(g.name),
        status: g.status,
        target: fmt(toCents(g.target_amount)),
        saved: fmt(toCents(g.saved_amount)),
        left_to_save: fmt(toCents(g.remaining_amount)),
        percent_complete: Math.round(g.fraction_complete * 1000) / 10,
        target_date: g.target_date,
        months_left: g.months_left,
        monthly_amount_needed: g.monthly_amount_needed !== null ? fmt(toCents(g.monthly_amount_needed)) : undefined,
      };
    }),
  };
}

function monthBounds(month: string): { start: string; end: string } {
  const [y, m] = month.split("-").map(Number);
  const start = `${month}-01`;
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { start, end };
}

async function getBudget(ctx: ToolContext, input: Input) {
  const month = str(input, "month") ?? ctx.today.slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ToolInputError("month must look like 2026-12.");
  const { start, end } = monthBounds(month);
  const budget = await ctx.repo.budgetFor(start);
  if (!budget) {
    return { month, has_budget: false, note: "There is no budget for this month yet." };
  }
  ctx.cite({ type: "budget", id: budget.id });

  const [categories, txns] = await Promise.all([
    ctx.repo.categories(),
    ctx.repo.transactions({ start, end: end < ctx.today ? end : ctx.today }),
  ]);
  const cats = categoryIndex(categories);
  const byId = new Map(categories.map((c) => [c.id, c]));
  // Roll each transaction up to every budgeted ancestor so a "Food" line counts "Groceries".
  const budgeted = new Set(budget.lines.map((l) => l.category_id));
  const spent = new Map<string, number>();
  for (const t of txns.rows) {
    if (flowOf(t, cats.kindOf(t.category_id)) !== "spending") continue;
    let id = t.category_id;
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      seen.add(id);
      if (budgeted.has(id)) spent.set(id, (spent.get(id) ?? 0) + toCents(t.amount));
      id = byId.get(id)?.parent_id ?? null;
    }
  }

  let totalBudget = 0;
  let totalSpent = 0;
  const lines = budget.lines.map((l) => {
    const b = toCents(l.amount);
    const s = spent.get(l.category_id) ?? 0;
    totalBudget += b;
    totalSpent += s;
    return {
      category: cats.nameOf(l.category_id),
      budgeted: fmt(b),
      spent: fmt(s),
      left: fmt(b - s),
      over: s > b || undefined,
    };
  });
  return {
    month,
    has_budget: true,
    status: budget.status === "draft" ? "draft (not approved yet)" : "active",
    lines,
    totals: { budgeted: fmt(totalBudget), spent: fmt(totalSpent), left: fmt(totalBudget - totalSpent) },
    spent_counted_through: end < ctx.today ? end : ctx.today,
  };
}

async function getNetWorth(ctx: ToolContext, input: Input) {
  const since = date(input, "since", false);
  const days = since ? Math.max(1, Math.ceil((Date.parse(ctx.today) - Date.parse(since)) / 86_400_000) + 7) : 1;
  const nw = await ctx.repo.netWorth(Math.min(days, 3650));
  if (!nw || nw.accounts_counted === 0) {
    return { available: false, reason: "No accounts are linked yet, so there is no net worth to show. Offer to link an account." };
  }
  const now = toCents(nw.net_worth);
  const result: Record<string, unknown> = {
    available: true,
    as_of: ctx.today,
    assets: fmt(toCents(nw.assets)),
    debts: fmt(toCents(nw.liabilities)),
    net_worth: fmt(now),
    accounts_counted: nw.accounts_counted,
    note: "Uses current balances of all linked accounts (hidden ones too). Things the user hasn't linked, like a home or car, aren't included.",
  };
  if (since) {
    const then = nw.history.filter((h) => h.as_of <= since).at(-1);
    result.compared_to = then
      ? { date: then.as_of, net_worth: fmt(toCents(then.net_worth)), change: fmt(now - toCents(then.net_worth)) }
      : { date: since, note: "No net worth history saved for that date yet." };
  }
  return result;
}

function calculate(input: Input) {
  const expr = str(input, "expression", true)!;
  try {
    const v = evaluate(expr);
    const rounded = Math.round(v * 100) / 100;
    return { expression: expr, result: rounded, as_money: fmt(Math.round(v * 100)) };
  } catch (e) {
    if (e instanceof CalcError) throw new ToolInputError(e.message);
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------------------------

export const TOOL_STATUS: Record<string, string> = {
  get_safe_to_spend: "Checking what's safe to spend",
  get_accounts: "Looking at your accounts",
  get_spending_summary: "Adding up your spending",
  get_transactions: "Looking through your transactions",
  get_recurring: "Checking your bills and subscriptions",
  get_goals: "Looking at your goals",
  get_budget: "Checking your budget",
  get_net_worth: "Working out your net worth",
  calculate: "Doing the math",
};

export interface ToolOutcome {
  content: string;
  isError: boolean;
}

/** Run one tool call. Errors come back as text the model can act on, never as a stack trace. */
export async function runTool(name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const input: Input = rawInput && typeof rawInput === "object" && !Array.isArray(rawInput) ? (rawInput as Input) : {};
  try {
    let result: unknown;
    switch (name) {
      case "get_safe_to_spend":
        result = await getSafeToSpend(ctx);
        break;
      case "get_accounts":
        result = await getAccounts(ctx, input);
        break;
      case "get_spending_summary":
        result = await getSpendingSummary(ctx, input);
        break;
      case "get_transactions":
        result = await getTransactions(ctx, input);
        break;
      case "get_recurring":
        result = await getRecurring(ctx, input);
        break;
      case "get_goals":
        result = await getGoals(ctx);
        break;
      case "get_budget":
        result = await getBudget(ctx, input);
        break;
      case "get_net_worth":
        result = await getNetWorth(ctx, input);
        break;
      case "calculate":
        result = calculate(input);
        break;
      default:
        return { content: `Unknown tool "${cleanLabel(name)}".`, isError: true };
    }
    return { content: JSON.stringify(result), isError: false };
  } catch (e) {
    if (e instanceof ToolInputError) return { content: e.message, isError: true };
    // Data errors: say so plainly so the assistant can tell the user it couldn't check.
    return { content: "Couldn't read this data right now. Tell the user you couldn't check and to try again shortly.", isError: true };
  }
}
