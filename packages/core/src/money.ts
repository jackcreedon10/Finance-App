/**
 * Money is stored and computed as integer cents. Never use floats for amounts.
 */
export type Cents = number & { readonly __brand: "Cents" };

export function cents(value: number): Cents {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`Cents must be a safe integer, got ${value}`);
  }
  return value as Cents;
}

/** Convert a decimal amount from an API (e.g. Plaid's 12.34) to cents. */
export function fromDecimal(amount: number): Cents {
  return cents(Math.round(amount * 100));
}

export function add(...values: Cents[]): Cents {
  return cents(values.reduce<number>((sum, v) => sum + v, 0));
}

export function formatUsd(value: Cents): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value / 100);
}

/**
 * Convert a money value from Postgres/PostgREST (numeric arrives as a number,
 * or a string in some drivers) to cents. null stays null.
 */
export function toCents(value: number | string | null | undefined): Cents | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) throw new RangeError(`Not a money value: ${String(value)}`);
  return fromDecimal(n);
}

/** Format whole dollars when there are no cents ("$1,200"), else with cents. */
export function formatUsdShort(value: Cents): string {
  const whole = value % 100 === 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(value / 100);
}
