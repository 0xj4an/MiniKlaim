import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { gridDisk, latLngToCell } from "h3-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hexes, users } from "@/lib/db/schema";

// The run map's `near=` list: since the p95 work it sends the disk as one
// array parameter (= ANY) instead of one bind parameter per cell. It must
// return exactly the rows the old IN list did. CI has no database, so it is
// skipped there:
// TEST_DATABASE_URL=postgresql://... npx vitest run app/api/hexes
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000c0100";
const B = "0x00000000000000000000000000000000000c0200";
const center = latLngToCell(6.2442, -75.5812, 12);
// k=20 is what the run map asks for most: 1,261 cells.
const disk = gridDisk(center, 20);
const inside = [disk[0], disk[7], disk[300], disk[1260]];
// Just outside the disk: ring 21 and 25.
const outside = gridDisk(center, 25).filter((h) => !disk.includes(h)).slice(0, 3);

let GET: (request: Request) => Promise<Response>;

describe.skipIf(!db)("GET /api/hexes?near= (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ GET } = await import("./route"));
    await db!.delete(hexes).where(inArray(hexes.h3Id, [...inside, ...outside]));
    await db!.insert(users).values([{ address: A }, { address: B }]).onConflictDoNothing();
    await db!.insert(hexes).values([
      ...inside.map((h3Id, i) => ({ h3Id, ownerAddress: i % 2 ? B : A })),
      ...outside.map((h3Id) => ({ h3Id, ownerAddress: A })),
    ]);
  });
  afterAll(async () => {
    await db!.delete(hexes).where(inArray(hexes.h3Id, [...inside, ...outside]));
    await client!.end();
  });

  it("returns the same cells and owners as the old IN list, and none outside the disk", async () => {
    const res = await GET(new Request(`http://test/api/hexes?near=${center}&k=20`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { hexes: Array<{ h3: string; owner: string }> };
    const got = body.hexes.map((h) => `${h.h3}:${h.owner}`).sort();

    const before = await db!
      .select({ h3: hexes.h3Id, owner: hexes.ownerAddress })
      .from(hexes)
      .where(inArray(hexes.h3Id, disk));
    expect(got).toEqual(before.map((h) => `${h.h3}:${h.owner}`).sort());
    expect(got).toHaveLength(inside.length);
    for (const h of outside) expect(body.hexes.map((x) => x.h3)).not.toContain(h);
  });

  it("answers an empty list for a disk with no claims", async () => {
    const empty = latLngToCell(-33.9, 18.4, 12);
    const res = await GET(new Request(`http://test/api/hexes?near=${empty}&k=5`));
    expect(((await res.json()) as { hexes: unknown[] }).hexes).toEqual([]);
  });
});
