import { describe, expect, it } from "vitest";
import { CREW_BADGES_LIVE_AT, crewBadgesLive } from "./crewBadgeGate";

describe("crew badge gate", () => {
  it("is closed until a sign-off date is set", () => {
    expect(CREW_BADGES_LIVE_AT).toBeNull();
    expect(crewBadgesLive(new Date("2030-01-01T00:00:00Z"))).toBe(false);
  });

  it("opens at the date once set", () => {
    const at = new Date("2026-12-29T15:00:00Z");
    expect(crewBadgesLive(new Date("2026-12-29T14:59:59Z"), at)).toBe(false);
    expect(crewBadgesLive(at, at)).toBe(true);
  });
});
