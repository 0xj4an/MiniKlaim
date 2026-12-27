import { describe, expect, it } from "vitest";
import { capFromRefusal, capWhen } from "./claimCap";

const words = { today: "today", tomorrow: "tomorrow", soon: "soon" };
const TZ = "America/Bogota";

describe("capFromRefusal", () => {
  it("reads a daily_cap 429", () => {
    expect(
      capFromRefusal(429, {
        reason: "daily_cap",
        freesAt: "2026-12-27T20:00:00.000Z",
        autoMintAt: "2026-12-28T10:00:00.000Z",
      }),
    ).toEqual({ freesAt: "2026-12-27T20:00:00.000Z", autoMintAt: "2026-12-28T10:00:00.000Z" });
  });
  it("ignores other refusals", () => {
    expect(capFromRefusal(429, { reason: "budget_cap" })).toBeNull();
    expect(capFromRefusal(402, { reason: "daily_cap" })).toBeNull();
    expect(capFromRefusal(429, null)).toBeNull();
  });
  it("keeps the cap when the times are missing", () => {
    expect(capFromRefusal(429, { reason: "daily_cap" })).toEqual({ freesAt: null, autoMintAt: null });
  });
});

describe("capWhen", () => {
  const now = new Date("2026-12-27T15:00:00.000Z"); // 10:00 in Bogota
  it("says today, tomorrow or the day", () => {
    expect(capWhen("2026-12-27T20:30:00.000Z", "en", now, words, TZ)).toBe("today 3:30 PM");
    expect(capWhen("2026-12-28T14:05:00.000Z", "en", now, words, TZ)).toBe("tomorrow 9:05 AM");
    expect(capWhen("2026-12-30T14:05:00.000Z", "en", now, words, TZ)).toMatch(/^Wed, Dec 30, 9:05 AM$/);
  });
  it("is soon once passed, null when unknown", () => {
    expect(capWhen("2026-12-27T14:00:00.000Z", "en", now, words, TZ)).toBe("soon");
    expect(capWhen(null, "en", now, words, TZ)).toBeNull();
    expect(capWhen("nope", "en", now, words, TZ)).toBeNull();
  });
  it("prints Spanish times", () => {
    expect(capWhen("2026-12-27T20:30:00.000Z", "es", now, words, TZ)).toMatch(/^today 3:30/);
  });
});
