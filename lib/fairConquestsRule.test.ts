import { describe, expect, it } from "vitest";
import { fairConquests } from "@/lib/fairConquestsRule";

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
    // 10 logged, 1 companion, 5 total: scaling gives 5 (rounded 4.5), the
    // subtraction 4.
    expect(fairConquests(5, 10, 1)).toBe(4);
  });

  it("is never negative", () => {
    expect(fairConquests(3, 10, 10)).toBe(0);
  });
});
