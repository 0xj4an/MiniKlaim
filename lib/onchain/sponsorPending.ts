import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { Hash, TransactionReceipt } from "viem";
import { hexes, runs, sponsoredMints, sponsorPendingTxs } from "@/lib/db/schema";
import { createLogger } from "@/lib/logger";
import { type ChainKey, getChain, parseChainKey } from "@/lib/onchain/chains";
import { hexesPublicClient } from "@/lib/onchain/hexes";
import { receiptFeeWei } from "@/lib/onchain/sponsorRules";

const log = createLogger("onchain:sponsorPending");

type Db = PostgresJsDatabase<Record<string, never>>;

/**
 * Sponsor txs in flight (B082).
 *
 * The relayer sends a tx for a run's blocks and then waits for its receipt.
 * Until now nothing about the tx was stored before the receipt, so a deploy
 * or a crash in that wait left a tx that may well be mined with nothing in
 * the database: the blocks still looked unminted, the next claim (a voucher
 * the player pays, or a second sponsor tx) sent them again and they counted
 * twice onchain, and the relayer's spend for the day was never recorded.
 *
 * Now the tx is recorded the moment it is sent, with the blocks it carries.
 * While that row exists those blocks are in flight and nothing sends them
 * again. The row goes once the outcome is known: by the sender itself when
 * its wait ends, or by settlePendingSponsorTxs from the receipt.
 */

/**
 * How long a sent tx with no receipt is still waited for. Celo includes a tx
 * in seconds; one not found after this was dropped (replaced, or never
 * propagated), and its blocks may be sent again.
 */
export const PENDING_GIVE_UP_MS = 30 * 60_000;
/**
 * The sender waits up to 60 s for its receipt and then settles the row
 * itself; only rows older than this are settled by someone else, so the two
 * never both record the same tx.
 */
export const PENDING_SETTLE_AFTER_MS = 90_000;

export async function recordPendingSponsorTx(
  db: Db,
  tx: { txHash: string; runId: string; player: string; chainKey: ChainKey; h3Ids: string[] },
): Promise<void> {
  await db
    .insert(sponsorPendingTxs)
    .values({
      txHash: tx.txHash,
      runId: tx.runId,
      userAddress: tx.player.toLowerCase(),
      chainKey: tx.chainKey,
      h3Ids: tx.h3Ids,
    })
    .onConflictDoNothing();
}

export async function clearPendingSponsorTx(db: Db, txHash: string): Promise<void> {
  await db.delete(sponsorPendingTxs).where(eq(sponsorPendingTxs.txHash, txHash));
}

/** The run's blocks carried by a sent tx with no outcome yet. */
export async function inFlightH3Ids(db: Db, runId: string): Promise<{ ids: Set<string>; txHash: string | null }> {
  const rows = await db
    .select({ txHash: sponsorPendingTxs.txHash, h3Ids: sponsorPendingTxs.h3Ids })
    .from(sponsorPendingTxs)
    .where(eq(sponsorPendingTxs.runId, runId))
    .orderBy(sql`${sponsorPendingTxs.sentAt} DESC`);
  return { ids: new Set(rows.flatMap((r) => r.h3Ids)), txHash: rows[0]?.txHash ?? null };
}

/** "gone": another settler took the row first and recorded it. */
export type SettleOutcome = "mined" | "reverted" | "dropped" | "waiting" | "gone";

type PendingRow = typeof sponsorPendingTxs.$inferSelect;
/** The receipt, or null while the tx is not mined. Throws when unreadable. */
export type GetReceipt = (chainKey: ChainKey, hash: Hash) => Promise<TransactionReceipt | null>;

/**
 * Settle one row from its receipt. Mined: its blocks are marked minted and
 * the spend recorded, once (skipped if the sender already recorded it).
 * Reverted, or not found after PENDING_GIVE_UP_MS: the row goes and the
 * blocks are free to send again. Otherwise, and on a read error, it stays.
 *
 * Two settlers can hold the same row at once (the retry job and a claim on
 * the same run): the mined path first deletes the row and goes on only if
 * that delete returned it. The other waits on the row lock, gets nothing
 * back and stops, so the spend is never recorded twice.
 */
async function settleOne(
  db: Db,
  row: PendingRow,
  getReceipt: GetReceipt,
  now: number,
): Promise<SettleOutcome> {
  const chainKey = parseChainKey(row.chainKey);
  let receipt;
  try {
    receipt = await getReceipt(chainKey, row.txHash as Hash);
  } catch (e) {
    log.warn("pending sponsor tx: receipt unreadable, keeping it", {
      txHash: row.txHash,
      error: e instanceof Error ? e.message.slice(0, 160) : String(e),
    });
    return "waiting";
  }
  if (!receipt) {
    if (now - row.sentAt.getTime() < PENDING_GIVE_UP_MS) return "waiting";
    await clearPendingSponsorTx(db, row.txHash);
    log.warn("pending sponsor tx dropped: no receipt", { txHash: row.txHash, runId: row.runId });
    return "dropped";
  }
  if (receipt.status !== "success") {
    await clearPendingSponsorTx(db, row.txHash);
    log.warn("pending sponsor tx reverted", { txHash: row.txHash, runId: row.runId });
    return "reverted";
  }
  const took = await db.transaction(async (tx) => {
    const [mine] = await tx
      .delete(sponsorPendingTxs)
      .where(eq(sponsorPendingTxs.txHash, row.txHash))
      .returning({ txHash: sponsorPendingTxs.txHash });
    if (!mine) return false;
    await tx
      .update(hexes)
      .set({
        mintedAt: sql`now()`,
        mintTxHash: row.txHash,
        ...(getChain(chainKey).hexesRecords ? {} : { tokenAt: sql`now()` }),
      })
      .where(and(inArray(hexes.h3Id, row.h3Ids), isNull(hexes.mintedAt)));
    const [seen] = await tx
      .select({ txHash: sponsoredMints.txHash })
      .from(sponsoredMints)
      .where(eq(sponsoredMints.txHash, row.txHash))
      .limit(1);
    if (!seen) {
      await tx.insert(sponsoredMints).values({
        userAddress: row.userAddress,
        runId: row.runId,
        kind: "hexes",
        count: row.h3Ids.length,
        txHash: row.txHash,
        feeWei: receiptFeeWei(receipt).toString(),
      });
    }
    // The run is claimed once none of its blocks is left.
    await tx
      .update(runs)
      .set({ mintStatus: "sponsored", mintStatusAt: sql`now()` })
      .where(
        and(
          eq(runs.id, row.runId),
          sql`NOT EXISTS (SELECT 1 FROM hexes h WHERE h.run_id = ${runs.id} AND h.minted_at IS NULL)`,
        ),
      );
    return true;
  });
  if (!took) {
    log.info("pending sponsor tx already settled elsewhere", { txHash: row.txHash, runId: row.runId });
    return "gone";
  }
  log.info("pending sponsor tx settled: mined", { txHash: row.txHash, runId: row.runId, hexes: row.h3Ids.length });
  return "mined";
}

const defaultGetReceipt: GetReceipt = (chainKey, hash) =>
  hexesPublicClient(chainKey)
    .getTransactionReceipt({ hash })
    .catch((e: unknown) => {
      // viem throws TransactionReceiptNotFoundError while the tx is not mined.
      if (e instanceof Error && e.name === "TransactionReceiptNotFoundError") return null;
      throw e;
    });

/**
 * Settle the rows nobody is waiting on any more (older than
 * PENDING_SETTLE_AFTER_MS): all of them, or one run's. Called before a run's
 * blocks are sent again and by the retry job.
 */
export async function settlePendingSponsorTxs(
  db: Db,
  opts: { runId?: string; now?: number; getReceipt?: GetReceipt } = {},
): Promise<Record<SettleOutcome, number>> {
  const now = opts.now ?? Date.now();
  const cutoff = new Date(now - PENDING_SETTLE_AFTER_MS);
  const rows = await db
    .select()
    .from(sponsorPendingTxs)
    .where(
      opts.runId
        ? and(eq(sponsorPendingTxs.runId, opts.runId), lt(sponsorPendingTxs.sentAt, cutoff))
        : lt(sponsorPendingTxs.sentAt, cutoff),
    );
  const out: Record<SettleOutcome, number> = { mined: 0, reverted: 0, dropped: 0, waiting: 0, gone: 0 };
  for (const row of rows) {
    out[await settleOne(db, row, opts.getReceipt ?? defaultGetReceipt, now)] += 1;
  }
  return out;
}
