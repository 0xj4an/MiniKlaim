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
const chainTx = vi.hoisted(() => ({ from: "", input: "", blockMs: 0 }));
vi.mock("viem", async (orig) => {
  const real = await orig<typeof import("viem")>();
  return {
    ...real,
    createPublicClient: () => ({
      getTransactionReceipt: async () => ({ status: "success", blockNumber: 1n }),
      getBlock: async () => ({ timestamp: BigInt(Math.floor((chainTx.blockMs || Date.now()) / 1000)) }),
      getTransaction: async () => ({
        from: chainTx.from,
        to: (await import("@/lib/onchain/chains")).getChain("celo").linkVerifier,
        input: chainTx.input || real.keccak256(real.toBytes("TESTLNK1")),
      }),
    }),
  };
});

describe.skipIf(!url)("redeemLinkCode", () => {
  let player = "";
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await client!`delete from link_codes where code in (${CODE}, 'TESTLNK2', 'TESTLNK3')`;
    await client!`delete from player_wallets where address in (${W1}, ${W2})`;
    [{ id: player }] = await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${W1}, 42220, ${player}, true)`;
    await client!`insert into link_codes (code, player_id, expires_at)
      values (${CODE}, ${player}, now() + interval '10 minutes')`;
  });
  afterAll(async () => {
    if (client) {
      await client`delete from link_codes where code in (${CODE}, 'TESTLNK2', 'TESTLNK3')`;
      await client`delete from player_wallets where address in (${W1}, ${W2})`;
      await client`delete from players where id = ${player}`;
      await client.end();
    }
  });

  it("does not take a re-key tx as a link", async () => {
    const { redeemLinkCode } = await import("./players");
    const { rekeyPayload } = await import("./ownerKeyRekeyRules");
    chainTx.from = W2;
    chainTx.input = rekeyPayload(42220, W2, "5b0f6f7e-4a2b-4c1d-9e8f-0123456789ab");
    const res = await redeemLinkCode(CODE, "celo", keccak256(toBytes("tx0")));
    chainTx.input = "";
    expect(res).toEqual({ ok: false, reason: "tx-wrong-data" });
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

  it("takes an expired code when the tx was mined before it expired", async () => {
    const { redeemLinkCode } = await import("./players");
    const W3 = "0x00000000000000000000000000000000000000f3";
    await client!`delete from player_wallets where address = ${W3}`;
    // Made 25 minutes ago, expired 15 minutes ago; the tx landed 20 minutes
    // ago, and the redeem only comes now (a long 429 wait).
    await client!`insert into link_codes (code, player_id, expires_at)
      values ('TESTLNK2', ${player}, now() - interval '15 minutes')`;
    chainTx.from = W3;
    chainTx.input = keccak256(toBytes("TESTLNK2"));
    chainTx.blockMs = Date.now() - 20 * 60_000;
    const res = await redeemLinkCode("TESTLNK2", "celo", keccak256(toBytes("tx3")));
    expect(res.ok).toBe(true);
    const [w] = await client!`select player_id from player_wallets where address = ${W3}`;
    expect(w.player_id).toBe(player);
    await client!`delete from player_wallets where address = ${W3}`;
  });

  it("answers expired, not bad-code, when the tx came after the expiry", async () => {
    const { redeemLinkCode } = await import("./players");
    await client!`insert into link_codes (code, player_id, expires_at)
      values ('TESTLNK3', ${player}, now() - interval '15 minutes')`;
    chainTx.from = "0x00000000000000000000000000000000000000f4";
    chainTx.input = keccak256(toBytes("TESTLNK3"));
    chainTx.blockMs = Date.now() - 5 * 60_000;
    const res = await redeemLinkCode("TESTLNK3", "celo", keccak256(toBytes("tx4")));
    chainTx.input = "";
    chainTx.blockMs = 0;
    expect(res).toEqual({ ok: false, reason: "expired" });
    await client!`delete from link_codes where code = 'TESTLNK3'`;
  });
});
