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

describe.skipIf(!url)("raid news seen once per player (B094)", () => {
  const A = "0x00000000000000000000000000000000000094a1";
  const B = "0x00000000000000000000000000000000000094a2";
  const R = "0x00000000000000000000000000000000000094e1";
  let player = "";
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  const params = (a: string) => ({ params: Promise.resolve({ address: a }) });

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await client!`delete from hex_losses where victim in (${A}, ${B})`;
    await client!`delete from loss_notice_seen where address in (${A}, ${B})`;
    for (const a of [A, B]) await client!`insert into users (address) values (${a}) on conflict do nothing`;
    [{ id: player }] = await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${A}, 42220, ${player}, true), (${B}, 42220, ${player}, false)`;
    // Taken 10 days ago from A and 30 minutes ago from B.
    await client!`insert into hex_losses (victim, actor, h3_id, kind, created_at) values
      (${A}, ${R}, 'old', 'capture', ${ago(10 * 24 * 60)}),
      (${B}, ${R}, 'new', 'capture', ${ago(30)})`;
  });
  afterAll(async () => {
    if (!client) return;
    await client`delete from hex_losses where victim in (${A}, ${B})`;
    await client`delete from loss_notice_seen where address in (${A}, ${B})`;
    await client`delete from player_wallets where address in (${A}, ${B})`;
    await client`delete from players where id = ${player}`;
    await client`delete from users where address in (${A}, ${B})`;
  });

  it("with no mark anywhere, tells every loss still kept (14 days)", async () => {
    const { GET } = await import("./route");
    const body = await (await GET(new Request(`http://x/api/users/${A}/losses`), params(A))).json();
    expect(body.captured).toBe(2);
  });

  it("a mark from one wallet holds for the other, and only moves forward", async () => {
    const { GET } = await import("./route");
    const { POST } = await import("./seen/route");
    const mark = (at: number) =>
      POST(new Request(`http://x/api/users/${B}/losses/seen`, { method: "POST", body: JSON.stringify({ at }) }), params(B));
    expect((await mark(Date.now() - 60 * 60_000)).status).toBe(204);
    // An older mark later does not move it back.
    await mark(Date.now() - 20 * 24 * 60 * 60_000);
    const body = await (await GET(new Request(`http://x/api/users/${A}/losses`), params(A))).json();
    expect(body.captured).toBe(1);
    expect(body.by[0]).toMatchObject({ address: R, captured: 1 });
  });

  it("keeps no mark for an address that has never played", async () => {
    const { POST } = await import("./seen/route");
    const stranger = "0x00000000000000000000000000000000000094f9";
    const res = await POST(
      new Request(`http://x/api/users/${stranger}/losses/seen`, { method: "POST", body: "{}" }),
      params(stranger),
    );
    expect(res.status).toBe(204);
    const rows = await client!`select 1 from loss_notice_seen where address = ${stranger}`;
    expect(rows).toHaveLength(0);
  });
});

afterAll(async () => {
  await client?.end();
});
