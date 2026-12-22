import postgres from "postgres";
import { keccak256, toBytes, type Hex } from "viem";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ChainReader } from "@/lib/ownerKeyRekey";
import { hashOwnerKey } from "@/lib/ownerKeyRules";
import { hashRekeySecret, rekeyPayload, REKEY_MAX_PER_DAY } from "@/lib/ownerKeyRekeyRules";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/ownerKeyRekey
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const WALLET = "0x00000000000000000000000000000000000ee0a1";
const STRANGER = "0x00000000000000000000000000000000000ee0b2";
const SECRET = "s".repeat(43);
const IP = "203.0.113.7";

let n = 0;
const txHash = () => keccak256(toBytes(`rekey-tx-${n++}`));

/** A chain that answers the tx the phone was asked to send. */
function chainSays(over: {
  from?: string;
  input?: Hex;
  status?: "success" | "reverted";
  blockTimeMs?: number;
} = {}): ChainReader {
  return async () => ({
    receiptStatus: over.status ?? "success",
    tx: {
      from: over.from ?? WALLET,
      to: (await import("@/lib/onchain/chains")).getChain("celo").linkVerifier,
      input: over.input ?? "0x",
      value: BigInt(0),
      chainId: 42220,
    },
    blockTimeMs: over.blockTimeMs ?? Date.now(),
  });
}

describe.skipIf(!url)("owner key re-key", () => {
  beforeAll(() => {
    process.env.DATABASE_URL = url;
  });
  beforeEach(async () => {
    await client!`delete from owner_key_challenges where address in (${WALLET}, ${STRANGER}) or ip = ${IP} or ip like 'ip-%'`;
    await client!`delete from users where address in (${WALLET}, ${STRANGER})`;
  });
  afterAll(async () => {
    if (client) {
      await client`delete from owner_key_challenges where address in (${WALLET}, ${STRANGER}) or ip = ${IP} or ip like 'ip-%'`;
      await client`delete from users where address in (${WALLET}, ${STRANGER})`;
      await client.end();
    }
  });

  async function challenge(ip = IP) {
    const { createRekeyChallenge } = await import("./ownerKeyRekey");
    const res = await createRekeyChallenge({
      address: WALLET,
      chainKey: "celo",
      secretHash: hashRekeySecret(SECRET),
      ip,
    });
    if ("reason" in res) throw new Error(res.reason);
    return res;
  }

  it("re-keys a wallet that lost its key and replaces the old one", async () => {
    await client!`insert into users (address, username, owner_key_hash) values (${WALLET}, 'rekeytest', ${hashOwnerKey("old-key")})`;
    const c = await challenge();
    expect(c.payload).toBe(rekeyPayload(42220, WALLET, c.challengeId));
    const { redeemRekey } = await import("./ownerKeyRekey");
    const res = await redeemRekey({
      address: WALLET,
      chainKey: "celo",
      challengeId: c.challengeId,
      secret: SECRET,
      txHash: txHash(),
      readTx: chainSays({ input: c.payload }),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.hadKey).toBe(true);
    const [u] = await client!`select owner_key_hash from users where address = ${WALLET}`;
    expect(u.owner_key_hash).toBe(hashOwnerKey(res.key));
    const [row] = await client!`select used_at, had_key from owner_key_challenges where id = ${c.challengeId}`;
    expect(row.used_at).not.toBeNull();
    expect(row.had_key).toBe(true);
  });

  it("keys a wallet that never had one", async () => {
    const c = await challenge();
    const { redeemRekey } = await import("./ownerKeyRekey");
    const res = await redeemRekey({
      address: WALLET,
      chainKey: "celo",
      challengeId: c.challengeId,
      secret: SECRET,
      txHash: txHash(),
      readTx: chainSays({ input: c.payload }),
    });
    expect(res).toMatchObject({ ok: true, hadKey: false });
  });

  it("works once per challenge", async () => {
    const c = await challenge();
    const { redeemRekey } = await import("./ownerKeyRekey");
    const go = () =>
      redeemRekey({
        address: WALLET,
        chainKey: "celo",
        challengeId: c.challengeId,
        secret: SECRET,
        txHash: txHash(),
        readTx: chainSays({ input: c.payload }),
      });
    const [a, b] = await Promise.all([go(), go()]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect((await go()).ok).toBe(false);
  });

  it("does not hand the key to someone who copied the tx but lacks the secret", async () => {
    const c = await challenge();
    const { redeemRekey } = await import("./ownerKeyRekey");
    const res = await redeemRekey({
      address: WALLET,
      chainKey: "celo",
      challengeId: c.challengeId,
      secret: "x".repeat(43),
      txHash: txHash(),
      readTx: chainSays({ input: c.payload }),
    });
    expect(res).toEqual({ ok: false, reason: "bad-secret" });
  });

  it("refuses a tx from another wallet, a link tx, and a reverted tx", async () => {
    const c = await challenge();
    const { redeemRekey } = await import("./ownerKeyRekey");
    const base = { address: WALLET, chainKey: "celo" as const, challengeId: c.challengeId, secret: SECRET };
    expect(
      await redeemRekey({ ...base, txHash: txHash(), readTx: chainSays({ from: STRANGER, input: c.payload }) }),
    ).toEqual({ ok: false, reason: "tx-wrong-sender" });
    expect(
      await redeemRekey({ ...base, txHash: txHash(), readTx: chainSays({ input: keccak256(toBytes("TESTLNK1")) }) }),
    ).toEqual({ ok: false, reason: "tx-wrong-data" });
    expect(
      await redeemRekey({ ...base, txHash: txHash(), readTx: chainSays({ input: c.payload, status: "reverted" }) }),
    ).toEqual({ ok: false, reason: "tx-failed" });
    // None of those spent the challenge.
    expect(
      (await redeemRekey({ ...base, txHash: txHash(), readTx: chainSays({ input: c.payload }) })).ok,
    ).toBe(true);
  });

  it("answers pending while the chain does not have the tx yet", async () => {
    const c = await challenge();
    const { redeemRekey } = await import("./ownerKeyRekey");
    const res = await redeemRekey({
      address: WALLET,
      chainKey: "celo",
      challengeId: c.challengeId,
      secret: SECRET,
      txHash: txHash(),
      readTx: async () => null,
    });
    expect(res).toEqual({ ok: false, reason: "tx-pending" });
  });

  it("takes a tx mined inside the window for 5 minutes after expiry", async () => {
    const c = await challenge();
    await client!`update owner_key_challenges set created_at = now() - interval '12 minutes',
      expires_at = now() - interval '2 minutes' where id = ${c.challengeId}`;
    const { redeemRekey } = await import("./ownerKeyRekey");
    const res = await redeemRekey({
      address: WALLET,
      chainKey: "celo",
      challengeId: c.challengeId,
      secret: SECRET,
      txHash: txHash(),
      readTx: chainSays({ input: c.payload, blockTimeMs: Date.now() - 5 * 60_000 }),
    });
    expect(res.ok).toBe(true);
  });

  it("refuses a late redeem whose tx was mined after the window", async () => {
    const c = await challenge();
    await client!`update owner_key_challenges set created_at = now() - interval '12 minutes',
      expires_at = now() - interval '2 minutes' where id = ${c.challengeId}`;
    const { redeemRekey } = await import("./ownerKeyRekey");
    const res = await redeemRekey({
      address: WALLET,
      chainKey: "celo",
      challengeId: c.challengeId,
      secret: SECRET,
      txHash: txHash(),
      readTx: chainSays({ input: c.payload, blockTimeMs: Date.now() }),
    });
    expect(res).toEqual({ ok: false, reason: "tx-too-late" });
  });

  it("refuses a challenge more than 5 minutes past expiry", async () => {
    const c = await challenge();
    await client!`update owner_key_challenges set expires_at = now() - interval '5 minutes 1 second' where id = ${c.challengeId}`;
    const { redeemRekey } = await import("./ownerKeyRekey");
    const res = await redeemRekey({
      address: WALLET,
      chainKey: "celo",
      challengeId: c.challengeId,
      secret: SECRET,
      txHash: txHash(),
      readTx: chainSays({ input: c.payload }),
    });
    expect(res).toEqual({ ok: false, reason: "bad-challenge" });
  });

  it(`stops after ${REKEY_MAX_PER_DAY} re-keys a day`, async () => {
    const { redeemRekey } = await import("./ownerKeyRekey");
    for (let i = 0; i <= REKEY_MAX_PER_DAY; i++) {
      const c = await challenge(`ip-${i}`);
      const res = await redeemRekey({
        address: WALLET,
        chainKey: "celo",
        challengeId: c.challengeId,
        secret: SECRET,
        txHash: txHash(),
        readTx: chainSays({ input: c.payload }),
      });
      if (i < REKEY_MAX_PER_DAY) expect(res.ok).toBe(true);
      else expect(res).toEqual({ ok: false, reason: "too-many" });
    }
  });

  it("limits challenges per IP, not only per wallet", async () => {
    const { createRekeyChallenge } = await import("./ownerKeyRekey");
    const results = [];
    for (let i = 0; i < 11; i++) {
      results.push(
        await createRekeyChallenge({
          address: i % 2 ? WALLET : STRANGER,
          chainKey: "celo",
          secretHash: hashRekeySecret(SECRET),
          ip: IP,
        }),
      );
    }
    expect(results.slice(0, 10).every((r) => r.ok)).toBe(true);
    expect(results[10]).toEqual({ ok: false, reason: "rate-limited" });
    // The owner, from their own network, still gets one.
    const own = await createRekeyChallenge({
      address: WALLET,
      chainKey: "celo",
      secretHash: hashRekeySecret(SECRET),
      ip: "ip-owner",
    });
    expect(own.ok).toBe(true);
  });

  it("deletes unused challenges and clears IPs after 30 days, keeps used ones", async () => {
    const old = await challenge();
    const usedOld = await challenge();
    const recent = await challenge();
    await client!`update owner_key_challenges set created_at = now() - interval '31 days',
      expires_at = now() - interval '31 days' where id in (${old.challengeId}, ${usedOld.challengeId})`;
    await client!`update owner_key_challenges set used_at = now() - interval '31 days' where id = ${usedOld.challengeId}`;
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { pruneRekeyChallenges } = await import("./ownerKeyRekeyPrune");
    const res = await pruneRekeyChallenges(drizzle(client!));
    expect(res.deleted).toBeGreaterThanOrEqual(1);
    const rows = await client!`select id, ip from owner_key_challenges
      where id in (${old.challengeId}, ${usedOld.challengeId}, ${recent.challengeId}) order by created_at`;
    expect(rows.map((r) => [r.id, r.ip])).toEqual([
      [usedOld.challengeId, null],
      [recent.challengeId, IP],
    ]);
  });

  it("does not re-key on Soneium", async () => {
    const { createRekeyChallenge } = await import("./ownerKeyRekey");
    const res = await createRekeyChallenge({
      address: WALLET,
      chainKey: "soneium",
      secretHash: hashRekeySecret(SECRET),
      ip: IP,
    });
    expect(res).toEqual({ ok: false, reason: "chain-not-supported" });
  });
});
