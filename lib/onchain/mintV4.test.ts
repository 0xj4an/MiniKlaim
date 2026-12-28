import { afterEach, describe, expect, it, vi } from "vitest";
import { stealHoldDays, stealMovesOn } from "./mintV4";

describe("stealMovesOn", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is off unless set to on (MiniPay refused the v4 mintTokens, 28 Dec 2026)", () => {
    vi.stubEnv("NFT_STEAL_MOVES", "");
    expect(stealMovesOn()).toBe(false);
    vi.stubEnv("NFT_STEAL_MOVES", "off");
    expect(stealMovesOn()).toBe(false);
    vi.stubEnv("NFT_STEAL_MOVES", " ON ");
    expect(stealMovesOn()).toBe(true);
  });
});

describe("stealHoldDays", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is 15 days unless set (0xj4an, 27 Dec 2026)", () => {
    vi.stubEnv("NFT_STEAL_HOLD_DAYS", "");
    expect(stealHoldDays()).toBe(15);
  });

  it("takes a whole number of days, and 0 turns the wait off", () => {
    vi.stubEnv("NFT_STEAL_HOLD_DAYS", "7");
    expect(stealHoldDays()).toBe(7);
    vi.stubEnv("NFT_STEAL_HOLD_DAYS", "0");
    expect(stealHoldDays()).toBe(0);
  });

  it("falls back to 15 on a bad value", () => {
    for (const bad of ["-1", "2.5", "abc", "1000"]) {
      vi.stubEnv("NFT_STEAL_HOLD_DAYS", bad);
      expect(stealHoldDays()).toBe(15);
    }
  });
});
