import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { dropFinds, drops } from "@/lib/db/schema";
import { type ReceiptReader, reconcilePendingClaims } from "@/lib/drops/claim";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/drops/reconcile.db.test.ts
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 4 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000000e1";
const B = "0x00000000000000000000000000000000000000e2";
const C = "0x00000000000000000000000000000000000000e3";
const DROP = "eeeeeeee-0000-0000-0000-0000000000aa";
const RUN = (n: number) => `eeeeeeee-0000-0000-0000-00000000000${n}`;
const TX_OK = `0x${"a1".repeat(32)}`;
const TX_REVERT = `0x${"b2".repeat(32)}`;
const TX_PENDING = `0x${"c3".repeat(32)}`;
const T0 = new Date("2026-12-14T10:00:00Z");

// Receipts as the chain would answer: landed, reverted, not mined yet.
const chain: ReceiptReader = {
  async getTransactionReceipt({ hash }) {
    if (hash === TX_OK) return { status: "success" };
    if (hash === TX_REVERT) return { status: "reverted" };
    throw new Error("TransactionReceiptNotFoundError");
  },
};

const rows = () => db!.select().from(dropFinds).where(inArray(dropFinds.dropId, [DROP]));

describe.skipIf(!db)("reconcilePendingClaims (database, B031)", () => {
  beforeEach(async () => {
    await db!.delete(dropFinds).where(inArray(dropFinds.dropId, [DROP]));
    await db!.delete(drops).where(inArray(drops.id, [DROP]));
    await db!.insert(drops).values({
      id: DROP,
      h3: "8c66183699a1bff",
      hintH3: "88661836d1fffff",
      label: "Week test",
      token: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
      amount: "2100000",
      maxWinners: 2,
      startsAt: new Date(T0.getTime() - 86_400_000),
      endsAt: new Date(T0.getTime() + 86_400_000),
      salt: `0x${"22".repeat(32)}`,
      commitment: `0x${"33".repeat(32)}`,
      status: "found",
    });
    const base = { dropId: DROP, firstNearAt: T0, lastNearAt: T0, review: "ok", foundAt: T0, claimRequestedAt: T0 };
    await db!.insert(dropFinds).values([
      { ...base, player: A, runId: RUN(1), nonce: "1", claimTx: TX_OK },
      { ...base, player: B, runId: RUN(2), nonce: "2", claimTx: TX_REVERT },
      { ...base, player: C, runId: RUN(3), nonce: "3", claimTx: TX_PENDING },
    ]);
  });

  afterAll(async () => {
    if (db) {
      await db.delete(dropFinds).where(inArray(dropFinds.dropId, [DROP]));
      await db.delete(drops).where(inArray(drops.id, [DROP]));
    }
    await client?.end();
  });

  it("settles every winner's claim without the winner reading their treasures", async () => {
    expect(await reconcilePendingClaims(db!, chain)).toBe(3);
    const byPlayer = Object.fromEntries((await rows()).map((r) => [r.player, r]));
    // Landed: marked paid.
    expect(byPlayer[A].claimedAt).not.toBeNull();
    // Reverted: released so the winner can claim again.
    expect(byPlayer[B]).toMatchObject({ claimTx: null, claimRequestedAt: null, nonce: null, claimedAt: null });
    // No receipt yet: left as it was, for the next pass.
    expect(byPlayer[C]).toMatchObject({ claimTx: TX_PENDING, claimedAt: null });
    // One of two slots paid: the drop stays open.
    const [d] = await db!.select().from(drops).where(inArray(drops.id, [DROP]));
    expect(d.status).toBe("found");
  });

  it("looks at a fresh claim before old ones the chain may have dropped", async () => {
    // A, B, C were sent on T0, over a week ago. D is sent now.
    const D = "0x00000000000000000000000000000000000000e4";
    await db!.insert(dropFinds).values({
      dropId: DROP,
      player: D,
      runId: RUN(4),
      firstNearAt: T0,
      lastNearAt: T0,
      review: "ok",
      foundAt: T0,
      claimRequestedAt: new Date(),
      nonce: "4",
      claimTx: TX_OK,
    });
    // One player per pass: D, the fresh one, goes first.
    expect(await reconcilePendingClaims(db!, chain, 1)).toBe(1);
    const byPlayer = Object.fromEntries((await rows()).map((r) => [r.player, r]));
    expect(byPlayer[D].claimedAt).not.toBeNull();
    expect(byPlayer[A].claimedAt).toBeNull();
  });

  it("closes the drop once every slot is paid, and then has nothing to do", async () => {
    await db!.update(dropFinds).set({ claimTx: TX_OK }).where(inArray(dropFinds.player, [B]));
    await reconcilePendingClaims(db!, chain);
    const [d] = await db!.select().from(drops).where(inArray(drops.id, [DROP]));
    expect(d.status).toBe("claimed");
    await db!.update(dropFinds).set({ claimTx: TX_OK }).where(inArray(dropFinds.player, [C]));
    await reconcilePendingClaims(db!, chain);
    expect(await reconcilePendingClaims(db!, chain)).toBe(0);
  });
});
