import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// B084: the challenge card's read answers within its budget when a part of it
// (badge stats, onchain holdings) or the whole of it is slow.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const slow = { challenge: 0, stats: 0, held: 0, linked: 0 };
let challengeReads = 0;
// How far from now the mocked challenge closes, measured when it is read.
let closesInMs = 86_400_000;
const A = "0x00000000000000000000000000000000000b0841";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/challenges/server", () => ({
  currentChallenge: async () => {
    challengeReads++;
    await sleep(slow.challenge);
    return {
      id: "w52",
      closesAt: new Date(Date.now() + closesInMs),
      badgeIds: [3],
      token: "0x0000000000000000000000000000000000000001",
      missions: null,
      result: null,
      dropId: null,
      status: "open",
    };
  },
  previousChallenge: async () => null,
  viewOf: async (_db: unknown, c: { id: string }) => ({ id: c.id }),
  challengeDepositAddress: () => "0x0000000000000000000000000000000000000002",
  hasEntered: async () => false,
  enteredAnyOther: async () => false,
}));
vi.mock("@/lib/challenges/qualifiedCount", () => ({ qualifiedCount: async () => 0 }));
vi.mock("@/lib/challenges/paused", () => ({ challengeEntriesPaused: () => false }));
vi.mock("@/lib/challenges/allowance", () => ({ approveAmount: () => BigInt(1), readEntryFunds: async () => null }));
vi.mock("@/lib/drops/config", () => ({ DROP_TOKENS: {}, dropsAddress: () => null, dropTokenByAddress: () => null }));
vi.mock("@/lib/challenges/missionRuns", () => ({ missionRunsOf: async () => [] }));
vi.mock("@/lib/challenges/missions", () => ({
  missionProgress: () => [],
  missionsDone: () => [],
  missionsReachable: () => ({ ok: true }),
  parseMissions: () => null,
}));
vi.mock("@/lib/freeTrack/rules", () => ({ completedWeek: () => false, countsForFreeTrack: () => false, nextFreeTier: () => null }));
vi.mock("@/lib/freeTrack/store", () => ({ freeWeeksOf: async () => [] }));
vi.mock("@/lib/challenges/timeZone", () => ({ playerTimeZone: async () => "UTC" }));
vi.mock("@/lib/onchain/displayBadgeStats", () => ({
  displayBadgeStats: async () => {
    await sleep(slow.stats);
    return { freeWeeksCompleted: 0 };
  },
}));
vi.mock("@/lib/onchain/badgeEligibility", () => ({
  eligibleFromStats: () => [BigInt(3)],
  badgeProgress: () => [{ id: 3, have: 1, need: 1 }],
}));
vi.mock("@/lib/onchain/badges", () => ({
  onchainBadgeIdsHeldOrThrow: async () => {
    await sleep(slow.held);
    return [];
  },
}));
vi.mock("@/lib/ownerNames", () => ({ ownerNameMap: async () => new Map() }));
vi.mock("@/lib/players", () => ({
  addressesForPlayer: async (a: string) => {
    await sleep(slow.linked);
    return [a];
  },
}));

let GET: (request: Request) => Promise<Response>;
let clearPublicPart: () => void;
let clearHeldBadges: () => void;
let publicStaleUsable: typeof import("./route").publicStaleUsable;
const ask = () => GET(new Request(`http://test/api/challenges/current?address=${A}`));

describe("GET /api/challenges/current, deadlines", () => {
  beforeAll(async () => {
    process.env.CHALLENGE_ROUTE_BUDGET_MS = "400";
    process.env.CHALLENGE_PART_BUDGET_MS = "100";
    process.env.CHALLENGE_PLAYER_BUDGET_MS = "250";
    ({ GET, clearPublicPart, publicStaleUsable } = await import("./route"));
    ({ clearHeldBadges } = await import("@/lib/onchain/heldBadgesCache"));
  });
  afterAll(() => {
    delete process.env.CHALLENGE_ROUTE_BUDGET_MS;
    delete process.env.CHALLENGE_PART_BUDGET_MS;
    delete process.env.CHALLENGE_PLAYER_BUDGET_MS;
  });
  beforeEach(() => {
    slow.challenge = 0;
    slow.stats = 0;
    slow.held = 0;
    slow.linked = 0;
    challengeReads = 0;
    closesInMs = 86_400_000;
    clearPublicPart();
    clearHeldBadges();
    vi.restoreAllMocks();
  });

  it("answers the player's standing when every part is in time", async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.challenge.id).toBe("w52");
    expect(body.player.claimable).toEqual([3]);
    expect(body.player.heldKnown).toBe(true);
  });

  it("drops a slow part to unknown and still answers within the budget", async () => {
    slow.stats = 2_000;
    slow.held = 2_000;
    const t = Date.now();
    const res = await ask();
    expect(Date.now() - t).toBeLessThan(400);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.player.heldKnown).toBe(false);
    expect(body.player.progress).toEqual([]);
    expect(body.player.claimable).toEqual([]);
  });

  it("answers 503 with no challenge when the whole read is past the budget", async () => {
    slow.challenge = 2_000;
    const t = Date.now();
    const res = await ask();
    expect(Date.now() - t).toBeLessThan(600);
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("5");
    expect(await res.json()).toEqual({ challenge: null });
  });

  it("answers the challenge with player null when the player half is past its budget", async () => {
    slow.linked = 2_000;
    const t = Date.now();
    const res = await ask();
    expect(Date.now() - t).toBeLessThan(400);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.challenge.id).toBe("w52");
    expect(body.player).toBeNull();
  });

  it("reads the public half once for players arriving together", async () => {
    const [a, b, c] = await Promise.all([ask(), ask(), ask()]);
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
    expect(challengeReads).toBe(1);
    await ask();
    expect(challengeReads).toBe(1);
  });

  // Host-load spikes (p95 22 s, 23 Dec 2026): an expired public half is
  // served at once while one rebuild runs, instead of every card waiting.
  it("serves the expired public half while a slow rebuild runs", async () => {
    expect((await ask()).status).toBe(200);
    expect(challengeReads).toBe(1);
    const t0 = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(t0 + 20_000);
    slow.challenge = 2_000;
    const t = performance.now();
    const res = await ask();
    expect(performance.now() - t).toBeLessThan(400);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.challenge.id).toBe("w52");
    // The player half is still built for this request, not shared.
    expect(body.player.claimable).toEqual([3]);
    expect(challengeReads).toBe(2);
  });

  it("does not serve a stale copy across the challenge's close", async () => {
    closesInMs = 10_000;
    expect((await ask()).status).toBe(200);
    const t0 = Date.now();
    // 20 s later the copy is expired and the challenge it shows has closed.
    vi.spyOn(Date, "now").mockReturnValue(t0 + 20_000);
    slow.challenge = 2_000;
    const res = await ask();
    // Waits for the rebuild instead, which is past the budget here.
    expect(res.status).toBe(503);
  });
});

describe("publicStaleUsable", () => {
  const pub = (live: boolean, closesInMs: number) =>
    ({ live, c: { closesAt: new Date(1_000_000 + closesInMs) } }) as Parameters<
      typeof publicStaleUsable
    >[0];

  it("serves a live challenge that is still open", () => {
    expect(publicStaleUsable(pub(true, 60_000), 20_000, 1_000_000)).toBe(true);
  });
  it("never serves a missing, closed or since-closed copy", () => {
    expect(publicStaleUsable(null, 20_000, 1_000_000)).toBe(false);
    expect(publicStaleUsable(pub(false, -60_000), 20_000, 1_000_000)).toBe(false);
    expect(publicStaleUsable(pub(true, -1), 20_000, 1_000_000)).toBe(false);
  });
  it("stops serving a copy older than the cap", () => {
    expect(publicStaleUsable(pub(true, 600_000), 2 * 60_000 + 1, 1_000_000)).toBe(false);
  });
});
