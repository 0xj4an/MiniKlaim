import { describe, expect, it } from "vitest";
import { CREW_BADGES_LIVE_AT, crewBadgesLive } from "./crewBadgeGate";

describe("crew badge gate", () => {
  it("is open since the owner's go and T&S's OK (2026-12-22 20:01Z)", () => {
    expect(CREW_BADGES_LIVE_AT?.toISOString()).toBe("2026-12-22T20:01:00.000Z");
    expect(crewBadgesLive(new Date("2026-12-22T20:00:59Z"))).toBe(false);
    expect(crewBadgesLive(new Date("2026-12-22T20:01:00Z"))).toBe(true);
  });

  it("stays closed with no date", () => {
    expect(crewBadgesLive(new Date("2030-01-01T00:00:00Z"), null)).toBe(false);
  });

  it("opens at the date once set", () => {
    const at = new Date("2026-12-29T15:00:00Z");
    expect(crewBadgesLive(new Date("2026-12-29T14:59:59Z"), at)).toBe(false);
    expect(crewBadgesLive(at, at)).toBe(true);
  });
});
