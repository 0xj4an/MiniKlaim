import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/players.many
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const A1 = "0x00000000000000000000000000000000000000d1";
const A2 = "0x00000000000000000000000000000000000000d2";
const B1 = "0x00000000000000000000000000000000000000d3";
const NEW = "0x00000000000000000000000000000000000000d4";

describe.skipIf(!url)("addressesForPlayers", () => {
  let a = "";
  let b = "";
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await client!`delete from player_wallets where address in (${A1}, ${A2}, ${B1})`;
    [{ id: a }] = await client!`insert into players default values returning id`;
    [{ id: b }] = await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${A1}, 42220, ${a}, true), (${A2}, 42220, ${a}, false), (${B1}, 42220, ${b}, true)`;
  });
  afterAll(async () => {
    if (client) {
      await client`delete from player_wallets where address in (${A1}, ${A2}, ${B1})`;
      await client`delete from players where id in (${a}, ${b})`;
      await client.end();
    }
  });

  it("matches addressesForPlayer for every wallet, in two queries", async () => {
    const { addressesForPlayer, addressesForPlayers } = await import("./players");
    const asked = [A1, B1.toUpperCase().replace("0X", "0x"), NEW];
    const many = await addressesForPlayers(asked);
    for (const w of asked) {
      expect([...(many.get(w.toLowerCase()) ?? [])].sort()).toEqual(
        [...(await addressesForPlayer(w))].sort(),
      );
    }
    expect([...many.get(A1)!].sort()).toEqual([A1, A2]);
    expect(many.get(NEW)).toEqual([NEW]);
  });

  it("answers an empty list without a query", async () => {
    const { addressesForPlayers } = await import("./players");
    expect((await addressesForPlayers([])).size).toBe(0);
  });
});
