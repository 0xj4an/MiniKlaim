import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { latLngToCell } from "h3-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hexes, runHolds, runs, sponsoredMints, users } from "@/lib/db/schema";

// The pending-claim list tells the client whether a claim tap can be free
// today, and when the backlog pass mints the run by itself. CI has no
// database, so it is skipped there:
// TEST_DATABASE_URL=postgresql://... npx vitest run "app/api/users/[address]/runs/pending-claim"
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000b0300";
const RUN = "b0300000-0000-4000-8000-000000000001";
const OLDER = "b0300000-0000-4000-8000-000000000002";
const TX = `0x${"cd".repeat(32)}`;
const cells = [0, 1, 2].map((i) => latLngToCell(6.25, -75.57 + i * 0.0002, 12));
const olderCells = [3, 4].map((i) => latLngToCell(6.25, -75.57 + i * 0.0002, 12));
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

let GET: (request: Request, ctx: { params: Promise<{ address: string }> }) => Promise<Response>;

type Body = {
  runs: Array<{ id: string; pendingHexes: number; mintStatus: string | null; autoMintAt: string | null }>;
  pendingRuns: number;
  pendingBlocks: number;
  freeLeft: number;
  freesAt: string | null;
};
const list = async () =>
  (await (
    await GET(new Request(`http://test/api/users/${A}/runs/pending-claim`), {
      params: Promise.resolve({ address: A }),
    })
  ).json()) as Body;

describe.skipIf(!db)("GET /api/users/:address/runs/pending-claim (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    delete process.env.SPONSOR_DAILY_HEX_CAP;
    ({ GET } = await import("./route"));
  });

  const clean = async () => {
    await db!.delete(hexes).where(inArray(hexes.h3Id, [...cells, ...olderCells]));
    await db!.delete(sponsoredMints).where(eq(sponsoredMints.userAddress, A));
    await db!.delete(runHolds).where(inArray(runHolds.runId, [RUN, OLDER]));
    await db!.delete(runs).where(inArray(runs.id, [RUN, OLDER]));
  };
  beforeEach(async () => {
    await clean();
    await db!.insert(users).values({ address: A }).onConflictDoNothing();
    await db!.insert(runs).values({
      id: RUN,
      userAddress: A,
      startedAt: hoursAgo(3),
      endedAt: hoursAgo(2),
      mintStatus: "declined",
    });
    await db!.insert(hexes).values(cells.map((h3Id) => ({ h3Id, ownerAddress: A, runId: RUN })));
  });
  afterAll(async () => {
    await clean();
    await client!.end();
  });

  it("a capped player: nothing free left, when it frees, and when the run mints by itself", async () => {
    await db!.insert(sponsoredMints).values({ userAddress: A, kind: "hexes", count: 1000, txHash: TX, createdAt: hoursAgo(3) });
    const body = await list();
    expect(body.freeLeft).toBe(0);
    expect(Math.abs(new Date(body.freesAt!).getTime() - (hoursAgo(3).getTime() + 24 * 3_600_000))).toBeLessThan(5000);
    const [run] = body.runs;
    expect(run).toMatchObject({ id: RUN, pendingHexes: 3, mintStatus: "declined" });
    expect(Math.abs(new Date(run.autoMintAt).getTime() - (hoursAgo(2).getTime() + 24 * 3_600_000))).toBeLessThan(5000);
  });

  it("a player with the whole allowance: everything free, nothing to wait for", async () => {
    const body = await list();
    expect(body.freeLeft).toBe(1000);
    expect(body.freesAt).toBeNull();
  });

  it("keeps a run on a Trust and Safety hold, the player can still pay, but promises no auto mint (B073)", async () => {
    expect((await list()).runs[0].autoMintAt).not.toBeNull();
    await db!.insert(runHolds).values({ runId: RUN, reason: "test case", heldBy: "test" });
    const body = await list();
    expect(body.runs.map((r) => r.id)).toEqual([RUN]);
    expect(body.runs[0].autoMintAt).toBeNull();
  });

  it("puts a held run last and leaves it out of the counts, with no held flag in the answer", async () => {
    // The shape QA found on 895: the held run is the newest, an older run
    // of the same player waits too.
    await db!.insert(runs).values({
      id: OLDER,
      userAddress: A,
      startedAt: hoursAgo(6),
      endedAt: hoursAgo(5),
      mintStatus: "declined",
    });
    await db!.insert(hexes).values(olderCells.map((h3Id) => ({ h3Id, ownerAddress: A, runId: OLDER })));

    const before = await list();
    expect(before.runs.map((r) => r.id)).toEqual([RUN, OLDER]);
    expect([before.pendingRuns, before.pendingBlocks]).toEqual([2, 5]);

    await db!.insert(runHolds).values({ runId: RUN, reason: "test case", heldBy: "test" });
    const body = await list();
    expect(body.runs.map((r) => r.id)).toEqual([OLDER, RUN]);
    expect([body.pendingRuns, body.pendingBlocks]).toEqual([1, 2]);
    for (const run of body.runs) expect(Object.keys(run)).not.toContain("held");
  });
});
