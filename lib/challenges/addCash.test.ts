import { describe, expect, it } from "vitest";
import {
  ADD_CASH_MEMORY_MS,
  entryShortfall,
  forgetAddCash,
  formatTokenAmount,
  rememberAddCash,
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
});
