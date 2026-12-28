import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { latLngToCell } from "h3-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hexes, runHolds, runs, users } from "@/lib/db/schema";

// B073: the backlog pass skips runs on a Trust and Safety hold. Dry run only,
// so no chain is touched. CI has no database, so it is skipped there:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/onchain/settleBacklog
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000b0730";
const FREE = "b0730000-0000-4000-8000-000000000001";
const HELD = "b0730000-0000-4000-8000-000000000002";
const cells = [0, 1, 2, 3, 4].map((i) => latLngToCell(6.27, -75.57 + i * 0.0002, 12));
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

let settleBacklog: typeof import("./settleBacklog").settleBacklog;

describe.skipIf(!db)("settleBacklog and Trust and Safety holds (database)", () => {
  beforeAll(async () => {
    process.env.NEXT_PUBLIC_CELO_HEXES_RECORDS = "1";
    delete process.env.SPONSOR_DAILY_CELO_CAP;
    ({ settleBacklog } = await import("./settleBacklog"));
  });

  const clean = async () => {
    await db!.delete(hexes).where(inArray(hexes.h3Id, cells));
    await db!.delete(runHolds).where(inArray(runHolds.runId, [FREE, HELD]));
    await db!.delete(runs).where(inArray(runs.id, [FREE, HELD]));
  };
  beforeEach(async () => {
    await clean();
    await db!.insert(users).values({ address: A }).onConflictDoNothing();
    await db!.insert(runs).values([
      { id: FREE, userAddress: A, startedAt: hoursAgo(50), endedAt: hoursAgo(49) },
      { id: HELD, userAddress: A, startedAt: hoursAgo(48), endedAt: hoursAgo(47), mintStatus: "sponsor_deferred" },
    ]);
    await db!.insert(hexes).values([
      ...cells.slice(0, 2).map((h3Id) => ({ h3Id, ownerAddress: A, runId: FREE })),
      ...cells.slice(2).map((h3Id) => ({ h3Id, ownerAddress: A, runId: HELD })),
    ]);
  });
  afterAll(async () => {
    await clean();
    delete process.env.NEXT_PUBLIC_CELO_HEXES_RECORDS;
    await client!.end();
  });

  const plan = () => settleBacklog(client!, { minAge: "24 hours", maxHexes: 1_000_000, dryRun: true });

  it("counts both runs with no hold, and only the free one while the other is held", async () => {
    const before = await plan();
    const mine = (r: Awaited<ReturnType<typeof plan>>) => r.pending;
    const all = mine(before);
    await db!.insert(runHolds).values({ runId: HELD, reason: "test case", heldBy: "test" });
    const held = await plan();
    expect(all - mine(held)).toBe(3);
    await db!.delete(runHolds).where(inArray(runHolds.runId, [HELD]));
    expect(mine(await plan())).toBe(all);
  });
});
