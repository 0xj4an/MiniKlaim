import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run app/api/users/[address]/losses
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const V = "0x00000000000000000000000000000000000000d1";
const X = "0x00000000000000000000000000000000000000e1";
const Y = "0x00000000000000000000000000000000000000e2";

async function seed() {
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  const rows: Array<[string, string, string, Date]> = [
    // h1: knocked down by X, then taken by X: only "taken".
    [X, "h1", "attack", ago(50)],
    [X, "h1", "capture", ago(40)],
    // h2: knocked down twice by X (two days): one block.
    [X, "h2", "attack", ago(30)],
    [X, "h2", "attack", ago(20)],
    // h3: knocked down by X and by Y: one block in the total, one each.
    [X, "h3", "attack", ago(15)],
    [Y, "h3", "attack", ago(10)],
    // h4: taken by Y.
    [Y, "h4", "capture", ago(5)],
  ];
  for (const [actor, h3, kind, at] of rows) {
    await client!`insert into hex_losses (victim, actor, h3_id, kind, created_at)
      values (${V}, ${actor}, ${h3}, ${kind}, ${at})`;
  }
}

describe.skipIf(!url)("GET /api/users/:address/losses", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await client!`delete from hex_losses where victim = ${V}`;
    await seed();
  });
  afterAll(async () => {
    if (client) await client`delete from hex_losses where victim = ${V}`;
    await client?.end();
  });

  it("counts blocks, not passes, and leaves taken blocks out of the levels", async () => {
    const { GET } = await import("./route");
    const res = await GET(new Request(`http://x/api/users/${V}/losses`), {
      params: Promise.resolve({ address: V }),
    });
    const body = await res.json();
    expect(body.captured).toBe(2);
    expect(body.attacked).toBe(2);
    const by = Object.fromEntries(
      body.by.map((p: { address: string; captured: number; attacked: number }) => [
        p.address,
        [p.captured, p.attacked],
      ]),
    );
    expect(by[X]).toEqual([1, 2]);
    expect(by[Y]).toEqual([1, 1]);
  });
});
