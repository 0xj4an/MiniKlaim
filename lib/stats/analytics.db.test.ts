import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/stats/analytics.db
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const A = "0x00000000000000000000000000000000000000f1";
const B = "0x00000000000000000000000000000000000000f2";

describe.skipIf(!url)("stats_snapshot round trip", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await client!`delete from stats_snapshot`;
    await client!`delete from hexes where h3_id like 'st-%'`;
    await client!`delete from runs where user_address in ${client!([A, B])}`;
    await client!`delete from users where address in ${client!([A, B])}`;
    await client!`insert into users (address) values (${A}), (${B})`;
    await client!`insert into runs (user_address, started_at, ended_at, hexes_claimed, distance_meters)
      values (${A}, now() - interval '2 hours', now() - interval '1 hour', 5, 1200),
             (${B}, now() - interval '3 days', now() - interval '3 days' + interval '20 minutes', 2, 400)`;
    await client!`insert into hexes (h3_id, owner_address, country, city) values
      ('st-1', ${A}, 'NGA', 'Lagos'), ('st-2', ${A}, 'NGA', 'Lagos'), ('st-3', ${B}, 'KEN', 'Nairobi')`;
  });
  afterAll(async () => {
    if (client) {
      await client`delete from stats_snapshot`;
      await client`delete from hexes where h3_id like 'st-%'`;
      await client`delete from runs where user_address in ${client([A, B])}`;
      await client`delete from users where address in ${client([A, B])}`;
      await client.end();
    }
  });

  it("serves from the row exactly what a live build returns", async () => {
    const { computeAnalytics, readAnalyticsSnapshot, writeAnalyticsSnapshot } = await import("./analytics");
    const jobDb = drizzle(client!);
    expect(await readAnalyticsSnapshot(jobDb)).toBeNull();
    expect(await writeAnalyticsSnapshot(jobDb)).toBe(true);
    // Fresh: the next pass does not build again.
    expect(await writeAnalyticsSnapshot(jobDb)).toBe(false);

    const live = await computeAnalytics(jobDb);
    const row = await readAnalyticsSnapshot(jobDb);
    expect(row).not.toBeNull();
    const { computedAt, ...fromRow } = row!;
    expect(fromRow).toEqual(JSON.parse(JSON.stringify(live)));
    expect(Math.abs(Date.now() - Date.parse(computedAt))).toBeLessThan(60_000);
    expect(live.totalBlocks).toBeGreaterThanOrEqual(3);
  });

  it("the app builds live once the row is 45 minutes old", async () => {
    await client!`update stats_snapshot set built_at = now() - interval '50 minutes'`;
    delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for("miniklaim.statsAnalytics")];
    const { getAnalytics } = await import("./analytics");
    const a = await getAnalytics();
    expect(Date.now() - Date.parse(a.computedAt)).toBeLessThan(60_000);
    expect(a.totalBlocks).toBeGreaterThanOrEqual(3);
  });

  it("rebuilds a row past its age", async () => {
    const { writeAnalyticsSnapshot } = await import("./analytics");
    await client!`update stats_snapshot set built_at = now() - interval '16 minutes'`;
    expect(await writeAnalyticsSnapshot(drizzle(client!))).toBe(true);
    const [{ n }] = await client!`select count(*)::int as n from stats_snapshot where built_at > now() - interval '1 minute'`;
    expect(n).toBe(1);
  });
});
