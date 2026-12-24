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

describe.skipIf(!client)("hex art store (hex_art)", () => {
  beforeAll(async () => {
    await client!`delete from hex_art where h3_id in (${H}, ${H2})`;
    await client!`delete from hexes where h3_id in (${H}, ${H2})`;
    await client!`insert into users (address) values (${OWNER}) on conflict do nothing`;
    await client!`insert into hexes (h3_id, owner_address, city, country)
      values (${H}, ${OWNER}, 'Lagos', 'Nigeria'), (${H2}, ${OWNER}, null, null)`;
  });
  afterAll(async () => {
    if (client) {
      await client`delete from hex_art where h3_id in (${H}, ${H2})`;
      await client`delete from hexes where h3_id in (${H}, ${H2})`;
      await client`delete from users where address = ${OWNER}`;
      await client.end();
    }
  });

  it("writes a card with a city, reads it back in a new process, and never stores one without", async () => {
    const mod = await import("./hexArtCache");
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 42]);
    let renders = 0;
    const render = async () => {
      renders++;
      return png;
    };
    expect((await mod.blockArtPng(H, render))?.png).toEqual(png);
    expect((await mod.blockArtPng(H2, render))?.city).toBeNull();
    // The write is fire and forget: wait for it.
    for (let i = 0; i < 50; i++) {
      const [r] =
        await client!`select count(*)::int n from hex_art where h3_id = ${H}`;
      if (r.n === 1) break;
      await new Promise((res) => setTimeout(res, 20));
    }
    const rows =
      await client!`select h3_id, version, city, country, png from hex_art where h3_id in (${H}, ${H2})`;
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
});
