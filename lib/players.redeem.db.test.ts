import postgres from "postgres";
import { keccak256, toBytes } from "viem";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/players.redeem
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const W1 = "0x00000000000000000000000000000000000000f1";
const W2 = "0x00000000000000000000000000000000000000f2";
const CODE = "TESTLNK1";

// The chain answer: a successful 0-value tx to the verifier from `from`.
const chainTx = vi.hoisted(() => ({ from: "" }));
vi.mock("viem", async (orig) => {
  const real = await orig<typeof import("viem")>();
  return {
    ...real,
    createPublicClient: () => ({
      getTransactionReceipt: async () => ({ status: "success" }),
      getTransaction: async () => ({
        from: chainTx.from,
        to: (await import("@/lib/onchain/chains")).getChain("celo").linkVerifier,
        input: real.keccak256(real.toBytes("TESTLNK1")),
      }),
    }),
  };
});

describe.skipIf(!url)("redeemLinkCode", () => {
  let player = "";
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await client!`delete from link_codes where code = ${CODE}`;
    await client!`delete from player_wallets where address in (${W1}, ${W2})`;
    [{ id: player }] = await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${W1}, 42220, ${player}, true)`;
    await client!`insert into link_codes (code, player_id, expires_at)
      values (${CODE}, ${player}, now() + interval '10 minutes')`;
  });
  afterAll(async () => {
    if (client) {
      await client`delete from link_codes where code = ${CODE}`;
      await client`delete from player_wallets where address in (${W1}, ${W2})`;
      await client`delete from players where id = ${player}`;
      await client.end();
    }
  });

  it("refuses a code redeemed in the wallet that made it, and keeps the code", async () => {
    const { redeemLinkCode } = await import("./players");
    chainTx.from = W1;
    const res = await redeemLinkCode(CODE, "celo", keccak256(toBytes("tx1")));
    expect(res).toEqual({ ok: false, reason: "same-player" });
    const [code] = await client!`select code from link_codes where code = ${CODE}`;
    expect(code?.code).toBe(CODE);
  });

  it("links the other wallet with the same code", async () => {
    const { redeemLinkCode } = await import("./players");
    chainTx.from = W2;
    const res = await redeemLinkCode(CODE, "celo", keccak256(toBytes("tx2")));
    expect(res.ok).toBe(true);
    const rows = await client!`select address from player_wallets where player_id = ${player} order by address`;
    expect(rows.map((r) => r.address)).toEqual([W1, W2]);
  });
});
