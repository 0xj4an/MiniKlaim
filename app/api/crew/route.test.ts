import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/crew/read", () => ({
  playerIdOf: vi.fn(async (a: string) => (a.endsWith("1") ? "player-1" : null)),
  crewFor: vi.fn(async () => ({ crew: null, memberOf: { recruiter: "x", counted: false, memberDays: 1 } })),
  crewLeaderboard: vi.fn(async () => ({ week: "2027-01-04", crews: [] })),
}));
vi.mock("@/lib/crew/autoWeek", () => ({ ensureCrewWeek: vi.fn(async () => {}) }));
vi.mock("@/lib/installRecord", () => ({ recordInstall: vi.fn(async () => {}) }));
const hasKey = vi.fn(async () => true);
vi.mock("@/lib/ownerKey", () => ({ requestHasOwnerKey: (...a: unknown[]) => hasKey(...(a as [])) }));

const A = "0x00000000000000000000000000000000000a2001";
const B = "0x00000000000000000000000000000000000a2002";

async function crew(address: string) {
  const { GET } = await import("@/app/api/crew/route");
  return GET(new Request(`http://x/api/crew?address=${address}`));
}
async function board(address?: string) {
  const { GET } = await import("@/app/api/crews/leaderboard/route");
  return GET(new Request(`http://x/api/crews/leaderboard${address ? `?address=${address}` : ""}`));
}

describe("/api/crew and /api/crews/leaderboard", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-30T12:00:00Z"));
    vi.stubEnv("CREW_PREVIEW_ADDRESSES", A);
    hasKey.mockResolvedValue(true);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("answers 400 to a bad address", async () => {
    expect((await crew("nope")).status).toBe(400);
  });

  it("answers 404 before the launch outside the preview list", async () => {
    expect((await crew(B)).status).toBe(404);
    expect((await board()).status).toBe(404);
    expect((await board(B)).status).toBe(404);
    expect((await board(A)).status).toBe(200);
  });

  it("needs the owner key for the wallet", async () => {
    hasKey.mockResolvedValue(false);
    const res = await crew(A);
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("proof-needed");
  });

  it("answers the crew, and nulls for a wallet with no player", async () => {
    expect(await (await crew(A)).json()).toEqual({
      crew: null,
      memberOf: { recruiter: "x", counted: false, memberDays: 1 },
    });
    vi.setSystemTime(new Date("2027-01-04T00:00:00Z"));
    expect(await (await crew(B)).json()).toEqual({ crew: null, memberOf: null });
    expect((await board()).status).toBe(200);
  });
});
