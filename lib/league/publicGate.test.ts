import { describe, expect, it } from "vitest";
import { LEAGUE_PUBLIC_FROM, leagueVisible, previewAddresses } from "@/lib/league/publicGate";

const A = "0x00000000000000000000000000000000000a1001";
const B = "0x00000000000000000000000000000000000a1002";
const before = new Date("2026-12-20T23:59:59Z");
const at = LEAGUE_PUBLIC_FROM;

describe("leagueVisible", () => {
  it("opens to everyone at 2026-12-21 00:00Z", () => {
    expect(LEAGUE_PUBLIC_FROM.toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(leagueVisible(A, at, "")).toBe(true);
    expect(leagueVisible(null, at, undefined)).toBe(true);
  });

  it("shows nobody before that when the list is empty or unset", () => {
    expect(leagueVisible(A, before, "")).toBe(false);
    expect(leagueVisible(A, before, undefined)).toBe(false);
    expect(leagueVisible(null, before, A)).toBe(false);
  });

  it("shows only the listed wallets before that, in any case", () => {
    const raw = `${A.toUpperCase().replace("0X", "0x")}, junk`;
    expect(leagueVisible(A, before, raw)).toBe(true);
    expect(leagueVisible(B, before, raw)).toBe(false);
  });
});

describe("previewAddresses", () => {
  it("splits on commas and spaces and drops what is not an address", () => {
    expect([...previewAddresses(` ${A},${B}  nope 0x12 `)]).toEqual([A, B]);
  });
});
