import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/onchain/hexArtStore.db.test.ts
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const OWNER = "0x00000000000000000000000000000000000a7701";
const H = "8c754e64992d3ff"; // any h3 text; the store does not check it
const H2 = "8c754e64992d1ff";
const H3 = "8c754e64992d7ff"; // has its city, no token
const P = "test-prune-"; // h3 prefix of the prune rows

describe.skipIf(!client)("hex art store (hex_art)", () => {
  beforeAll(async () => {
    await client!`delete from hex_art where h3_id in (${H}, ${H2}, ${H3})`;
    await client!`delete from hexes where h3_id in (${H}, ${H2}, ${H3})`;
    await client!`insert into users (address) values (${OWNER}) on conflict do nothing`;
    await client!`insert into hexes (h3_id, owner_address, city, country)
      values (${H}, ${OWNER}, 'Lagos', 'Nigeria'), (${H2}, ${OWNER}, null, null),
        (${H3}, ${OWNER}, 'Lagos', 'Nigeria')`;
    await client!`update hexes set token_at = now() where h3_id in (${H}, ${H2})`;
  });
  afterAll(async () => {
    if (client) {
      await client`delete from hex_art where h3_id in (${H}, ${H2}, ${H3})`;
      await client`delete from hexes where h3_id in (${H}, ${H2}, ${H3})`;
      await client`delete from hex_art where h3_id like ${P + "%"}`;
      await client`delete from users where address = ${OWNER}`;
      await client.end();
    }
  });

  it("writes a minted card with a city, reads it back in a new process, and never stores one without a city or a token", async () => {
    const mod = await import("./hexArtCache");
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 42]);
    let renders = 0;
    const render = async () => {
      renders++;
      return png;
    };
    expect((await mod.blockArtPng(H, render))?.png).toEqual(png);
    expect((await mod.blockArtPng(H2, render))?.city).toBeNull();
    // No token: not rendered at all (B106d).
    expect(await mod.blockArtPng(H3, render)).toBeNull();
    // The write is fire and forget: wait for it.
    for (let i = 0; i < 50; i++) {
      const [r] =
        await client!`select count(*)::int n from hex_art where h3_id = ${H}`;
      if (r.n === 1) break;
      await new Promise((res) => setTimeout(res, 20));
    }
    const rows =
      await client!`select h3_id, version, city, country, png from hex_art where h3_id in (${H}, ${H2}, ${H3})`;
    expect(rows.map((r) => [r.h3_id, r.city, r.country])).toEqual([
      [H, "Lagos", "Nigeria"],
    ]);
    expect(new Uint8Array(rows[0].png)).toEqual(png);

    mod.resetHexArtCache(); // a new process
    const again = await mod.blockArtPng(H, async () => {
      throw new Error("must come from the store");
    });
    expect(again?.png).toEqual(png);
    expect(renders).toBe(2);
  });

  // Throwaway DB only: the prune cuts the whole table to 3 rows.
  it("prune keeps only the newest rows", async () => {
    for (let i = 0; i < 5; i++) {
      await client!`insert into hex_art (h3_id, version, png, created_at)
        values (${P + i}, 1, ${new Uint8Array([i])}, now() + ${i + 1} * interval '1 hour')`;
    }
    const mod = await import("./hexArtCache");
    await mod.pruneStored(3);
    const rows =
      await client!`select h3_id from hex_art order by created_at desc`;
    expect(rows.map((r) => r.h3_id)).toEqual([P + 4, P + 3, P + 2]);
  });
});
