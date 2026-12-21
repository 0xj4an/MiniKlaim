import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runs, users } from "@/lib/db/schema";

// TEST_DATABASE_URL=postgresql://... npx vitest run "app/api/users/[address]/runs/active"
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000b0342";
const RUN = "b0340000-0000-4000-8000-000000000010";
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

let GET: (request: Request, ctx: { params: Promise<{ address: string }> }) => Promise<Response>;
const active = async () => {
  const res = await GET(new Request(`http://test/api/users/${A}/runs/active`), {
    params: Promise.resolve({ address: A }),
  });
  return ((await res.json()) as { active: { id: string } | null }).active;
};

describe.skipIf(!db)("GET /api/users/:address/runs/active (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ GET } = await import("./route"));
  });
  beforeEach(async () => {
    await db!.delete(runs).where(eq(runs.id, RUN));
    await db!.insert(users).values({ address: A }).onConflictDoNothing();
  });
  afterAll(async () => {
    if (db) await db.delete(runs).where(inArray(runs.id, [RUN]));
    await client?.end();
  });

  it("keeps a 3 h run with a block 10 min ago active", async () => {
    await db!.insert(runs).values({ id: RUN, userAddress: A, startedAt: hoursAgo(3), lastClaimAt: hoursAgo(1 / 6) });
    expect((await active())?.id).toBe(RUN);
    const [r] = await db!.select().from(runs).where(eq(runs.id, RUN));
    expect(r.endedAt).toBeNull();
  });

  it("closes it after 2 h with no block, at the last block", async () => {
    const last = hoursAgo(2.2);
    await db!.insert(runs).values({ id: RUN, userAddress: A, startedAt: hoursAgo(4), lastClaimAt: last });
    expect(await active()).toBeNull();
    const [r] = await db!.select().from(runs).where(eq(runs.id, RUN));
    expect(r.endedAt?.getTime()).toBe(last.getTime());
  });
});
