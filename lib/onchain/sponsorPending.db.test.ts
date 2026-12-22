import { eq, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hexes, runs, sponsoredMints, sponsorPendingTxs, users } from "@/lib/db/schema";

// B082: a sponsor tx is recorded the moment it is sent, its blocks are not
// sent again while it is in flight, and a tx whose wait was cut short is
// settled from its receipt. The chain is mocked. CI has no database:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/onchain/sponsorPending.db.test.ts

const chain = vi.hoisted(() => ({
  sent: [] as string[][],
  n: 0,
  /** What waitForTransactionReceipt does: answer success, or time out. */
  wait: "success" as "success" | "timeout" | "reverted",
}));

vi.mock("@/lib/onchain/hexes", async (orig) => {
  const actual = await orig<typeof import("@/lib/onchain/hexes")>();
  return {
    ...actual,
    captureBatch: vi.fn(async (_player: string, ids: string[]) => {
      chain.sent.push(ids);
      chain.n += 1;
      return { ok: true, txHash: `0x${chain.n.toString(16).padStart(64, "0")}` };
    }),
    hexesPublicClient: () => ({
      getGasPrice: async () => 25_000_000_000n,
      getBalance: async () => 10n ** 21n,
      waitForTransactionReceipt: async () => {
        if (chain.wait === "timeout") throw new Error("Timed out while waiting for transaction");
        return { status: chain.wait, gasUsed: 100_000n, effectiveGasPrice: 25_000_000_000n };
      },
    }),
  };
});
vi.mock("@/lib/players", () => ({ addressesForPlayer: async (a: string) => [a.toLowerCase()] }));

const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000b0820";
const RUN = "b0820000-0000-4000-8000-000000000001";
const ids = ["b082-0", "b082-1", "b082-2"];
const success = { status: "success", gasUsed: 100_000n, effectiveGasPrice: 25_000_000_000n } as never;
const later = (ms: number) => Date.now() + ms;

let sponsorRunHexes: typeof import("./sponsor").sponsorRunHexes;
let sponsorClaimState: typeof import("./sponsor").sponsorClaimState;
let settlePendingSponsorTxs: typeof import("./sponsorPending").settlePendingSponsorTxs;

const unminted = async () =>
  (await db!.select({ m: hexes.mintedAt }).from(hexes).where(eq(hexes.runId, RUN))).filter((r) => r.m === null).length;
const pendingRows = () => db!.select().from(sponsorPendingTxs).where(eq(sponsorPendingTxs.runId, RUN));
const spendRows = () => db!.select().from(sponsoredMints).where(eq(sponsoredMints.runId, RUN));
const status = async () => (await db!.select().from(runs).where(eq(runs.id, RUN)))[0]?.mintStatus;
const sponsor = () => sponsorRunHexes(db as never, { runId: RUN, player: A as never, chainKey: "celo" });

describe.skipIf(!db)("sponsor txs in flight (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ sponsorRunHexes, sponsorClaimState } = await import("./sponsor"));
    ({ settlePendingSponsorTxs } = await import("./sponsorPending"));
  });
  const clean = async () => {
    await db!.delete(sponsorPendingTxs).where(eq(sponsorPendingTxs.runId, RUN));
    await db!.delete(sponsoredMints).where(eq(sponsoredMints.userAddress, A));
    await db!.delete(hexes).where(like(hexes.h3Id, "b082-%"));
    await db!.delete(runs).where(eq(runs.id, RUN));
  };
  beforeEach(async () => {
    await clean();
    chain.sent = [];
    chain.wait = "success";
    await db!.insert(users).values({ address: A }).onConflictDoNothing();
    await db!.insert(runs).values({
      id: RUN,
      userAddress: A,
      startedAt: new Date(Date.now() - 2 * 3_600_000),
      endedAt: new Date(Date.now() - 3_600_000),
    });
    await db!.insert(hexes).values(ids.map((h3Id) => ({ h3Id, ownerAddress: A, runId: RUN })));
  });
  afterAll(async () => {
    await clean();
    await db!.delete(users).where(eq(users.address, A));
    await client!.end();
  });

  it("a mined tx is recorded once and leaves no pending row", async () => {
    const r = await sponsor();
    expect(r).toMatchObject({ status: "sponsored", minted: 3 });
    expect(await pendingRows()).toEqual([]);
    expect(await spendRows()).toHaveLength(1);
    expect(await unminted()).toBe(0);
  });

  it("a wait cut short keeps the tx in flight: its blocks are not sent again", async () => {
    chain.wait = "timeout";
    const first = await sponsor();
    expect(first.status).toBe("sponsor_failed");
    const [row] = await pendingRows();
    expect(row.h3Ids.sort()).toEqual([...ids].sort());
    expect(await unminted()).toBe(3);
    expect((await sponsorClaimState(db as never, RUN)).pendingTx).toBe(row.txHash);

    // A second claim right after: nothing sent, the answer says in flight.
    chain.wait = "success";
    const second = await sponsor();
    expect(second).toMatchObject({ inFlight: true, minted: 0, left: 3, txHash: row.txHash });
    expect(chain.sent).toHaveLength(1);
  });

  it("settles a cut-short tx from its receipt: mined blocks, one spend row, run claimed", async () => {
    chain.wait = "timeout";
    await sponsor();
    const [row] = await pendingRows();
    // Too young: the sender may still be waiting on it.
    expect(await settlePendingSponsorTxs(db as never, { getReceipt: async () => success })).toMatchObject({ mined: 0 });
    const out = await settlePendingSponsorTxs(db as never, { now: later(120_000), getReceipt: async () => success });
    expect(out).toMatchObject({ mined: 1 });
    expect(await unminted()).toBe(0);
    expect(await pendingRows()).toEqual([]);
    const spend = await spendRows();
    expect(spend).toHaveLength(1);
    expect(spend[0]).toMatchObject({ txHash: row.txHash, count: 3, kind: "hexes" });
    expect(await status()).toBe("sponsored");
    // Settling again changes nothing.
    await settlePendingSponsorTxs(db as never, { now: later(120_000), getReceipt: async () => success });
    expect(await spendRows()).toHaveLength(1);
  });

  it("two settlers on the same mined tx record its spend once", async () => {
    chain.wait = "timeout";
    await sponsor();
    // Both read the row before either settles it: each answers the receipt
    // only once the other has asked for it too.
    let asked = 0;
    let release!: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    const getReceipt = async () => {
      asked += 1;
      if (asked === 2) release();
      await both;
      return success;
    };
    const settle = () => settlePendingSponsorTxs(db as never, { now: later(120_000), getReceipt });
    const [a, b] = await Promise.all([settle(), settle()]);
    expect(a.mined + b.mined).toBe(1);
    expect(a.gone + b.gone).toBe(1);
    expect(await spendRows()).toHaveLength(1);
    expect(await pendingRows()).toEqual([]);
    expect(await unminted()).toBe(0);
  });

  it("waits for a tx with no receipt, then frees its blocks once it is given up", async () => {
    chain.wait = "timeout";
    await sponsor();
    expect(await settlePendingSponsorTxs(db as never, { now: later(5 * 60_000), getReceipt: async () => null })).toMatchObject({ waiting: 1 });
    expect(await pendingRows()).toHaveLength(1);
    expect(await settlePendingSponsorTxs(db as never, { now: later(31 * 60_000), getReceipt: async () => null })).toMatchObject({ dropped: 1 });
    expect(await pendingRows()).toEqual([]);
    expect(await unminted()).toBe(3);
    // Free again: the next claim sends them.
    chain.wait = "success";
    expect(await sponsor()).toMatchObject({ status: "sponsored", minted: 3 });
    expect(chain.sent).toHaveLength(2);
  });

  it("keeps the row when the receipt cannot be read", async () => {
    chain.wait = "timeout";
    await sponsor();
    const out = await settlePendingSponsorTxs(db as never, {
      now: later(120_000),
      getReceipt: async () => {
        throw new Error("rpc down");
      },
    });
    expect(out).toMatchObject({ waiting: 1 });
    expect(await pendingRows()).toHaveLength(1);
  });

  it("a reverted tx frees its blocks at once", async () => {
    chain.wait = "reverted";
    const r = await sponsor();
    expect(r.status).toBe("sponsor_failed");
    expect(await pendingRows()).toEqual([]);
    expect(await unminted()).toBe(3);
  });

  it("only the blocks not in flight are sent", async () => {
    await db!.insert(sponsorPendingTxs).values({
      txHash: `0x${"82".repeat(32)}`,
      runId: RUN,
      userAddress: A,
      chainKey: "celo",
      h3Ids: [ids[0]],
    });
    const r = await sponsor();
    expect(r).toMatchObject({ minted: 2 });
    expect(chain.sent).toEqual([[ids[1], ids[2]]]);
    expect(await unminted()).toBe(1);
  });
});
