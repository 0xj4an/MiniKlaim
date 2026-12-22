import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { latLngToCell } from "h3-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hexes, runs, sponsorPendingTxs, users } from "@/lib/db/schema";

// B084: the voucher answers within its budget even when a dependency is slow.
// CI has no database, so it is skipped there:
// TEST_DATABASE_URL=postgresql://... npx vitest run "app/api/runs/[id]/claim-all/voucher"
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000b0840";
const RUN = "b0840000-0000-4000-8000-000000000001";
const cells = [0, 1].map((i) => latLngToCell(6.22, -75.57 + i * 0.0002, 12));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const slow = { eligible: 0, sign: 0 };
const eligible = vi.fn(async () => {
  await sleep(slow.eligible);
  return [BigInt(1), BigInt(2)];
});
const sign = vi.fn(async (_p: string, h3Ids: string[], badgeIds: bigint[]) => {
  await sleep(slow.sign);
  return {
    ok: true as const,
    voucher: { hexCount: h3Ids.length, badgeIds: badgeIds.map(String), nonce: "1" },
  };
});
vi.mock("@/lib/onchain/badgeEligibility", () => ({ computeEligibleBadgeIds: () => eligible() }));
vi.mock("@/lib/onchain/playerHeldBadges", () => ({ badgeIdsHeldByPlayerAnyChain: async () => [2] }));
vi.mock("@/lib/onchain/claimAllVoucher", () => ({
  signClaimAllVoucher: (p: string, h: string[], b: bigint[]) => sign(p, h, b),
}));

type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
let POST: Handler;
const ask = () =>
  POST(new Request(`http://test/api/runs/${RUN}/claim-all/voucher?chain=celo`, { method: "POST" }), {
    params: Promise.resolve({ id: RUN }),
  });

describe.skipIf(!db)("POST /api/runs/:id/claim-all/voucher, deadlines (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.VOUCHER_ROUTE_BUDGET_MS = "300";
    process.env.VOUCHER_BADGE_BUDGET_MS = "60";
    process.env.VOUCHER_JOB_MAX_AGE_MS = "1500";
    ({ POST } = await import("./route"));
  });
  const clean = async () => {
    await db!.delete(sponsorPendingTxs).where(eq(sponsorPendingTxs.runId, RUN));
    await db!.delete(hexes).where(inArray(hexes.h3Id, cells));
    await db!.delete(runs).where(eq(runs.id, RUN));
  };
  beforeEach(async () => {
    await clean();
    slow.eligible = 0;
    slow.sign = 0;
    eligible.mockClear();
    sign.mockClear();
    await db!.insert(users).values({ address: A }).onConflictDoNothing();
    await db!.insert(runs).values({
      id: RUN,
      userAddress: A,
      startedAt: new Date(Date.now() - 3_600_000),
      endedAt: new Date(Date.now() - 600_000),
    });
    await db!.insert(hexes).values(cells.map((h3Id) => ({ h3Id, ownerAddress: A, runId: RUN })));
  });
  afterAll(async () => {
    await clean();
    await db!.delete(users).where(eq(users.address, A));
    delete process.env.VOUCHER_ROUTE_BUDGET_MS;
    delete process.env.VOUCHER_BADGE_BUDGET_MS;
    delete process.env.VOUCHER_JOB_MAX_AGE_MS;
    await client!.end();
  });

  it("offers the earned badges the player does not hold, when in time", async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hexCount: 2, badgeIds: ["1"], nonce: "1" });
  });

  it("settles the blocks without badges when the badge read is slow, within the budget", async () => {
    slow.eligible = 2_000;
    const t = Date.now();
    const res = await ask();
    expect(Date.now() - t).toBeLessThan(300);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hexCount: 2, badgeIds: [], nonce: "1" });
  });

  it("answers 202 pending past the route budget, and the retry gets the same work's voucher", async () => {
    slow.sign = 500;
    const t = Date.now();
    const first = await ask();
    expect(Date.now() - t).toBeLessThan(450);
    expect(first.status).toBe(202);
    expect(first.headers.get("Retry-After")).toBe("3");
    expect(await first.json()).toEqual({ status: "pending", retryAfter: 3 });
    await sleep(300);
    const retry = await ask();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ hexCount: 2, badgeIds: ["1"], nonce: "1" });
    expect(sign).toHaveBeenCalledTimes(1);
    // Handed out: the next ask builds afresh.
    slow.sign = 0;
    expect((await ask()).status).toBe(200);
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it("rebuilds a late voucher when some of its blocks were minted meanwhile", async () => {
    slow.sign = 500;
    expect((await ask()).status).toBe(202);
    // The phone gave up and the sponsor minted one block.
    await db!.update(hexes).set({ mintedAt: new Date() }).where(eq(hexes.h3Id, cells[0]));
    await sleep(300);
    slow.sign = 0;
    const retry = await ask();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ hexCount: 1, badgeIds: ["1"], nonce: "1" });
    expect(sign).toHaveBeenCalledTimes(2);
    expect(sign.mock.calls[1][1]).toEqual([cells[1]]);
  });

  it("drops a job that never finishes once it is too old", async () => {
    slow.sign = 60_000;
    expect((await ask()).status).toBe(202);
    expect((await ask()).status).toBe(202);
    expect(sign).toHaveBeenCalledTimes(1);
    await sleep(1_300);
    slow.sign = 0;
    const fresh = await ask();
    expect(fresh.status).toBe(200);
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it("leaves out the blocks of a sponsor tx still in flight (B082)", async () => {
    await db!.insert(sponsorPendingTxs).values({
      txHash: `0x${"84".repeat(32)}`,
      runId: RUN,
      userAddress: A,
      chainKey: "celo",
      h3Ids: [cells[0]],
    });
    const res = await ask();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hexCount: 1, badgeIds: ["1"], nonce: "1" });
    expect(sign.mock.calls[0][1]).toEqual([cells[1]]);
  });

  it("answers 409 when there is nothing to claim", async () => {
    await db!.delete(hexes).where(inArray(hexes.h3Id, cells));
    eligible.mockResolvedValueOnce([]);
    const res = await ask();
    expect(res.status).toBe(409);
  });
});
