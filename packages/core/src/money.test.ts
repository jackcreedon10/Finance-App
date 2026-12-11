import { describe, expect, it } from "vitest";
import { add, cents, formatUsd, formatUsdShort, fromDecimal, toCents } from "./money";

describe("money", () => {
  it("converts decimals to cents without float drift", () => {
    expect(fromDecimal(0.1 + 0.2)).toBe(30);
    expect(fromDecimal(-12.34)).toBe(-1234);
  });
  it("adds cents", () => {
    expect(add(cents(150), cents(250))).toBe(400);
  });
  it("rejects non-integers", () => {
    expect(() => cents(1.5)).toThrow(RangeError);
  });
  it("formats USD", () => {
    expect(formatUsd(cents(123456))).toBe("$1,234.56");
  });
  it("reads Postgres numerics", () => {
    expect(toCents(12.34)).toBe(1234);
    expect(toCents("-0.10")).toBe(-10);
    expect(toCents(null)).toBeNull();
    expect(() => toCents("abc")).toThrow(RangeError);
  });
  it("formats short USD", () => {
    expect(formatUsdShort(cents(120000))).toBe("$1,200");
    expect(formatUsdShort(cents(120050))).toBe("$1,200.50");
    expect(formatUsdShort(cents(-5000))).toBe("-$50");
  });
});
