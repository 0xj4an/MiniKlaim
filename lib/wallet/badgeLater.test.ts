import { describe, expect, it } from "vitest";
import {
  failureHidesClaim,
  isLater,
  laterStorageKey,
  markLater,
} from "@/lib/wallet/badgeLater";

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

const KEY = laterStorageKey("0xABC", [3, 1, 2]);

describe("badge later mark (B107)", () => {
  it("keys by lowercased wallet and sorted ids", () => {
    expect(KEY).toBe("mk:badgeLater:0xabc:1,2,3");
  });

  it("hides only the card after the player's own Later", () => {
    const s = memory();
    markLater(KEY, "later", s);
    expect(isLater(KEY, "card", s)).toBe(true);
    expect(isLater(KEY, "modal", s)).toBe(false);
  });

  it("hides the card and the pop-up after a daily cap", () => {
    const s = memory();
    markLater(KEY, "cap", s);
    expect(isLater(KEY, "card", s)).toBe(true);
    expect(isLater(KEY, "modal", s)).toBe(true);
  });

  it("keeps the cap when Later is tapped on the cap error", () => {
    const s = memory();
    markLater(KEY, "cap", s);
    markLater(KEY, "later", s);
    expect(isLater(KEY, "modal", s)).toBe(true);
    expect(isLater(KEY, "card", s)).toBe(true);
  });

  it("shows both when nothing is marked or storage is missing", () => {
    expect(isLater(KEY, "card", memory())).toBe(false);
    expect(isLater(KEY, "modal", null)).toBe(false);
  });

  it("does not throw when storage refuses", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => markLater(KEY, "cap", broken)).not.toThrow();
    expect(isLater(KEY, "card", broken)).toBe(false);
  });

  it("only the daily cap stops the offer", () => {
    expect(failureHidesClaim("daily_cap")).toBe(true);
    expect(failureHidesClaim("budget_cap")).toBe(false);
    expect(failureHidesClaim("no_run_token")).toBe(false);
    expect(failureHidesClaim("network")).toBe(false);
    expect(failureHidesClaim("sponsor_500")).toBe(false);
  });
});
