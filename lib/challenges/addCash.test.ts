import { describe, expect, it } from "vitest";
import {
  ADD_CASH_MEMORY_MS,
  entryShortfall,
  forgetAddCash,
  formatTokenAmount,
  rememberAddCash,
  takeAddCashReturn,
  wentToAddCash,
} from "./addCash";

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("entryShortfall (B095)", () => {
  it("gives what is held and what is missing", () => {
    expect(entryShortfall("400000", "1000000")).toEqual({ balance: 400000n, gap: 600000n });
    expect(entryShortfall("0", "1000000")).toEqual({ balance: 0n, gap: 1000000n });
  });
  it("is null when enough or unknown", () => {
    expect(entryShortfall("1000000", "1000000")).toBeNull();
    expect(entryShortfall("2500000", "1000000")).toBeNull();
    expect(entryShortfall(null, "1000000")).toBeNull();
    expect(entryShortfall(undefined, "1000000")).toBeNull();
    expect(entryShortfall("junk", "1000000")).toBeNull();
  });
});

describe("formatTokenAmount (B095)", () => {
  it("always shows two decimals in the locale's style", () => {
    expect(formatTokenAmount(USDT, 400000n, "es")).toBe("0,40");
    expect(formatTokenAmount(USDT, 400000n, "en")).toBe("0.40");
    expect(formatTokenAmount(USDT, 1000000n, "en")).toBe("1.00");
    expect(formatTokenAmount(USDT, 0n, "es")).toBe("0,00");
  });
  it("rounds what is held down and what is missing up", () => {
    // 0.996 held against a 1 USDT fee: never "have 1, need 0".
    const s = entryShortfall("996000", "1000000");
    expect(s).toEqual({ balance: 996000n, gap: 4000n });
    expect(formatTokenAmount(USDT, s!.balance, "es")).toBe("0,99");
    expect(formatTokenAmount(USDT, s!.gap, "es", "up")).toBe("0,01");
    const t = entryShortfall("999999", "1000000");
    expect(formatTokenAmount(USDT, t!.balance, "en")).toBe("0.99");
    expect(formatTokenAmount(USDT, t!.gap, "en", "up")).toBe("0.01");
    expect(formatTokenAmount(USDT, 1n, "en", "up")).toBe("0.01");
    expect(formatTokenAmount(USDT, 600000n, "en", "up")).toBe("0.60");
    expect(formatTokenAmount(USDT, 1_509_999n, "en")).toBe("1.50");
  });
});

describe("add-cash memory (B095)", () => {
  it("remembers the tap for its challenge only, for an hour", () => {
    const s = memory();
    rememberAddCash("w51", 1_000, s);
    expect(wentToAddCash("w51", 2_000, s)).toBe(true);
    expect(wentToAddCash("w52", 2_000, s)).toBe(false);
    expect(wentToAddCash("w51", 1_000 + ADD_CASH_MEMORY_MS + 1, s)).toBe(false);
    expect(wentToAddCash("w51", 2_000, s)).toBe(false);
  });
  it("forgets after the entry", () => {
    const s = memory();
    rememberAddCash("w51", 1_000, s);
    forgetAddCash(s);
    expect(wentToAddCash("w51", 2_000, s)).toBe(false);
  });
  it("opens the sheet on the first look back only", () => {
    const s = memory();
    expect(takeAddCashReturn("w51", 2_000, s)).toBe(false);
    rememberAddCash("w51", 1_000, s);
    expect(takeAddCashReturn("w52", 2_000, s)).toBe(false);
    expect(takeAddCashReturn("w51", 2_000, s)).toBe(true);
    expect(takeAddCashReturn("w51", 3_000, s)).toBe(false);
    // Still known as "went to add cash", for the entry event.
    expect(wentToAddCash("w51", 3_000, s)).toBe(true);
    // A new tap opens it again.
    rememberAddCash("w51", 4_000, s);
    expect(takeAddCashReturn("w51", 5_000, s)).toBe(true);
  });
});
