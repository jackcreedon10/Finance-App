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
