import { describe, expect, it } from "vitest";
import { add, cents, formatUsd, fromDecimal } from "./money";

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
});
