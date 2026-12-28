import { describe, expect, it } from "vitest";
import { tooLate } from "@/lib/referralCode";

const at = (iso: string, timeZone: string | null = null) => ({ startedAt: new Date(iso), timeZone });

describe("tooLate", () => {
  it("is false with no runs or one run day, however old", () => {
    expect(tooLate([], new Date())).toBe(false);
    expect(tooLate([at("2026-11-01T10:00:00Z"), at("2026-11-01T18:00:00Z")], new Date("2026-12-28T00:00:00Z"))).toBe(false);
  });

  it("allows the whole 2nd run day and refuses after it", () => {
    const list = [at("2026-12-27T10:00:00Z"), at("2026-12-28T08:00:00Z")];
    expect(tooLate(list, new Date("2026-12-28T23:59:00Z"))).toBe(false);
    expect(tooLate(list, new Date("2026-12-29T00:01:00Z"))).toBe(true);
  });

  it("refuses a 3rd run day", () => {
    const list = [at("2026-12-26T10:00:00Z"), at("2026-12-27T10:00:00Z"), at("2026-12-28T10:00:00Z")];
    expect(tooLate(list, new Date("2026-12-28T11:00:00Z"))).toBe(true);
  });

  it("uses each run's zone, and the latest run's zone for today", () => {
    const list = [at("2026-12-27T23:30:00Z", "America/Bogota"), at("2026-12-28T15:00:00Z", "America/Bogota")];
    // 12-27 and 12-28 in Bogota; at 04:00Z on 12-29 it is still 12-28 there.
    expect(tooLate(list, new Date("2026-12-29T04:00:00Z"))).toBe(false);
    expect(tooLate(list, new Date("2026-12-29T06:00:00Z"))).toBe(true);
  });
});
