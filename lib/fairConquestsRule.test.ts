import { describe, expect, it } from "vitest";
import { fairConquests, MIN_LOGGED_FOR_SCALING } from "@/lib/fairConquestsRule";

describe("fairConquests", () => {
  it("is the whole count when nothing was logged", () => {
    expect(fairConquests(3491, 0, 0)).toBe(3491);
  });

  it("is the whole count when no logged capture was a companion one", () => {
    expect(fairConquests(3491, 15, 0)).toBe(3491);
  });

  // A farming pair: every logged capture came from the partner.
  it("drops to zero when every logged capture was a companion one", () => {
    expect(fairConquests(8718, 712, 712)).toBe(0);
  });

  // Most logged captures from the partner, so the older count shrinks too.
  it("scales the pre-log count by the companion share", () => {
    expect(fairConquests(6674, 476, 420)).toBe(785);
  });

  it("barely moves a real rival", () => {
    expect(fairConquests(6570, 2277, 24)).toBe(6501);
  });

  it("never gives more than the plain subtraction", () => {
    // 40 logged, 2 companion, 30 total: scaling gives 29 (rounded 28.5), the
    // subtraction 28.
    expect(fairConquests(30, 40, 2)).toBe(28);
  });

  it("only subtracts below MIN_LOGGED_FOR_SCALING logged captures", () => {
    expect(MIN_LOGGED_FOR_SCALING).toBe(50);
    // 1 of 2 logged would halve 3,000 if scaled.
    expect(fairConquests(3000, 2, 1)).toBe(2999);
    expect(fairConquests(3000, 49, 49)).toBe(2951);
    expect(fairConquests(3000, 50, 50)).toBe(0);
  });

  it("is never negative", () => {
    expect(fairConquests(3, 30, 30)).toBe(0);
  });
});
