import { describe, expect, it } from "vitest";
import { referralClickedAt, referralSource } from "@/lib/referralInput";

const NOW = new Date("2026-12-11T22:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const DAY = 24 * 3_600_000;

describe("referralSource", () => {
  it("keeps the known sources and calls anything else other", () => {
    expect(referralSource("x")).toBe("x");
    expect(referralSource(" WA ")).toBe("wa");
    expect(referralSource("fb")).toBe("fb");
    expect(referralSource("tg")).toBe("tg");
    expect(referralSource(" TG ")).toBe("tg");
    expect(referralSource("copy")).toBe("copy");
    expect(referralSource("other")).toBe("other");
    expect(referralSource("tiktok")).toBe("other");
    expect(referralSource(42)).toBe("other");
  });

  it("missing is unknown", () => {
    expect(referralSource(undefined)).toBeNull();
    expect(referralSource(null)).toBeNull();
    expect(referralSource("")).toBeNull();
  });
});

describe("referralClickedAt", () => {
  it("takes an ISO time or epoch ms from the last 7 days", () => {
    expect(referralClickedAt(ago(60_000).toISOString(), NOW)).toEqual(ago(60_000));
    expect(referralClickedAt(ago(6 * DAY).getTime(), NOW)).toEqual(ago(6 * DAY));
  });

  it("drops a click older than 7 days, in the future, or unreadable", () => {
    expect(referralClickedAt(ago(8 * DAY).toISOString(), NOW)).toBeNull();
    expect(referralClickedAt(new Date(NOW.getTime() + 10 * 60_000).toISOString(), NOW)).toBeNull();
    expect(referralClickedAt("yesterday", NOW)).toBeNull();
    expect(referralClickedAt({}, NOW)).toBeNull();
    expect(referralClickedAt(undefined, NOW)).toBeNull();
  });

  it("allows a phone clock a little ahead", () => {
    const ahead = new Date(NOW.getTime() + 2 * 60_000);
    expect(referralClickedAt(ahead.toISOString(), NOW)).toEqual(ahead);
  });
});
