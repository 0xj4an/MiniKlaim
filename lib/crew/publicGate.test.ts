import { describe, expect, it } from "vitest";
import { CREW_PUBLIC_FROM, crewVisible } from "@/lib/crew/publicGate";

const A = "0x00000000000000000000000000000000000a2001";
const B = "0x00000000000000000000000000000000000a2002";
const before = new Date("2026-12-20T23:59:59Z");

describe("crewVisible", () => {
  it("opens to everyone at 2026-12-21 00:00Z", () => {
    expect(CREW_PUBLIC_FROM.toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(crewVisible(null, CREW_PUBLIC_FROM, "")).toBe(true);
  });

  it("shows only listed wallets before that", () => {
    expect(crewVisible(A, before, A.toUpperCase().replace("0X", "0x"))).toBe(true);
    expect(crewVisible(B, before, A)).toBe(false);
    expect(crewVisible(A, before, "")).toBe(false);
    expect(crewVisible(null, before, A)).toBe(false);
  });
});
