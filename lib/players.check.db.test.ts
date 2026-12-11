import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/players.check
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const W1 = "0x00000000000000000000000000000000000000c1";
const W2 = "0x00000000000000000000000000000000000000c2";
const W3 = "0x00000000000000000000000000000000000000c3";
const CODE = "TESTCHK1";
const OLD = "TESTCHK2";

describe.skipIf(!url)("checkLinkCode", () => {
  let player = "";
  let other = "";
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await client!`delete from link_codes where code in (${CODE}, ${OLD})`;
    await client!`delete from player_wallets where address in (${W1}, ${W2}, ${W3})`;
    [{ id: player }] = await client!`insert into players default values returning id`;
    [{ id: other }] = await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${W1}, 42220, ${player}, true), (${W2}, 42220, ${other}, true)`;
    await client!`insert into link_codes (code, player_id, expires_at)
      values (${CODE}, ${player}, now() + interval '10 minutes'),
             (${OLD}, ${player}, now() - interval '1 minute')`;
  });
  afterAll(async () => {
    if (client) {
      await client`delete from link_codes where code in (${CODE}, ${OLD})`;
      await client`delete from player_wallets where address in (${W1}, ${W2}, ${W3})`;
      await client`delete from players where id in (${player}, ${other})`;
      await client.end();
    }
  });

  it("accepts a wallet of another player", async () => {
    const { checkLinkCode } = await import("./players");
    expect(await checkLinkCode(CODE, "celo", W2)).toEqual({ ok: true });
  });

  it("accepts a wallet the app has never seen", async () => {
    const { checkLinkCode } = await import("./players");
    expect(await checkLinkCode(CODE, "celo", W3)).toEqual({ ok: true });
  });

  it("refuses the wallet of the player who made the code, in any case", async () => {
    const { checkLinkCode } = await import("./players");
    expect(await checkLinkCode(CODE, "celo", W1.toUpperCase().replace("0X", "0x"))).toEqual({
      ok: false,
      reason: "same-player",
    });
  });

  it("refuses an expired code", async () => {
    const { checkLinkCode } = await import("./players");
    expect(await checkLinkCode(OLD, "celo", W2)).toEqual({ ok: false, reason: "bad-code" });
  });

  it("refuses a code that does not exist", async () => {
    const { checkLinkCode } = await import("./players");
    expect(await checkLinkCode("NOSUCH99", "celo", W2)).toEqual({
      ok: false,
      reason: "bad-code",
    });
  });

  it("writes nothing", async () => {
    const [{ n }] = await client!`select count(*)::int as n from link_codes where code = ${CODE}`;
    expect(n).toBe(1);
    const rows = await client!`select address from player_wallets where address = ${W3}`;
    expect(rows).toHaveLength(0);
  });
});
