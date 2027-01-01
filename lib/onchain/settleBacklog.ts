import type postgres from "postgres";
import type { Address } from "viem";
import { createLogger } from "@/lib/logger";
import { getChain } from "@/lib/onchain/chains";
import { captureBatch, hexesPublicClient } from "@/lib/onchain/hexes";
import {
  dailyCapWei,
  hexesFitToday,
  sponsorSpendTodayRaw,
} from "@/lib/onchain/sponsorBudget";
import { receiptFeeWei } from "@/lib/onchain/sponsorRules";

const log = createLogger("onchain:settleBacklog");

/**
 * The retry job settles runs that ended at least this long ago, so a run
 * over the daily allowance is on-chain within about a day without the
 * player doing anything.
 */
export const BACKLOG_MIN_AGE_HOURS = 24;

/** Relayer chunk on Hexes v2 (~3k gas per recorded hex, ~12M gas per tx). */
export const SETTLE_CHUNK = 4000;

export type SettleOptions = {
  /** Only runs that ended at least this long ago (Postgres interval). */
  minAge: string;
  /** Stop after this many hexes in one call. */
  maxHexes: number;
  /** Plan only: count, send nothing. */
  dryRun?: boolean;
};

export type SettleResult = {
  owners: number;
  pending: number;
  settled: number;
  txs: number;
  stopped?: string;
};

/**
 * Settle finished runs' unsettled hexes through the relayer, whatever their
 * mint status (capped, denied, deferred, declined, never reported). Declined
 * used to be skipped, from when players paid their own claims; since claims
 * are on the relayer, "declined" is a player closing the pay-yourself sheet
 * after the daily allowance ran out, and skipping it left those blocks
 * off-chain for good (B030). Hexes v2 only: a recorded hex costs ~3k gas, so
 * this is cents. Rows go to `sponsored_mints` with kind `backlog`; the daily sponsor
 * allowance is not touched. Each tx carries the ERC-8021 attribution tag
 * (captureBatch appends it). Idempotent: every pass re-reads
 * `minted_at IS NULL`.
 *
 * Runs on a Trust and Safety hold (run_holds, B073) are skipped.
 *
 * Runs deferred by the daily ceiling (`sponsor_deferred`) are taken whatever
 * their age. With SPONSOR_DAILY_CELO_CAP set, the backlog spends from the
 * same ceiling: owners go oldest run first, an owner whose share of the day
 * is spent is skipped, and the pass stops when the day's ceiling is reached.
 * Unset, the order and pace are the old ones (largest owner first).
 */
export async function settleBacklog(
  sql: postgres.Sql,
  opts: SettleOptions,
): Promise<SettleResult> {
  if (!getChain("celo").hexesRecords) {
    return { owners: 0, pending: 0, settled: 0, txs: 0, stopped: "not-v2" };
  }
  const capWei = dailyCapWei();
  // Blocks in a sponsor tx already sent are not sent again (B082); the retry
  // job settles those txs before this runs.
  const notInFlight = sql`NOT EXISTS (SELECT 1 FROM sponsor_pending_txs p WHERE h.h3_id = ANY(p.h3_ids))`;
  // Runs Trust and Safety holds are not settled until the hold is lifted (B073).
  const notHeld = sql`NOT EXISTS (SELECT 1 FROM run_holds rh WHERE rh.run_id = r.id)`;
  const ownerOrder =
    capWei === null ? sql`ORDER BY 2 DESC` : sql`ORDER BY MIN(r.ended_at) ASC`;
  const rowOrder =
    capWei === null ? sql`ORDER BY h.h3_id` : sql`ORDER BY r.ended_at, h.h3_id`;
  const owners = await sql<{ owner: string; n: number }[]>`
    SELECT h.owner_address AS owner, COUNT(*)::int AS n
    FROM hexes h JOIN runs r ON r.id = h.run_id
    WHERE h.minted_at IS NULL AND r.ended_at IS NOT NULL
      AND (r.ended_at < now() - ${opts.minAge}::interval OR r.mint_status = 'sponsor_deferred')
      AND ${notInFlight}
      AND ${notHeld}
    GROUP BY 1 ${ownerOrder}`;
  const pending = owners.reduce((a, o) => a + o.n, 0);
  const result: SettleResult = { owners: owners.length, pending, settled: 0, txs: 0 };
  if (opts.dryRun || pending === 0) return result;

  const client = hexesPublicClient("celo");
  // Imported here, not at the top: lib/players opens the app's database at
  // load. Only needed with a ceiling, for the per-player share.
  const addressesForPlayer =
    capWei === null ? null : (await import("@/lib/players")).addressesForPlayer;
  for (const o of owners) {
    const wallets = addressesForPlayer
      ? await addressesForPlayer(o.owner as Address)
      : [o.owner];
    for (;;) {
      const budget = opts.maxHexes - result.settled;
      if (budget <= 0) return { ...result, stopped: "budget" };
      let limit = Math.min(SETTLE_CHUNK, budget);
      if (capWei !== null) {
        const fit = await hexesFitToday({
          capWei,
          recorded: true,
          spend: () => sponsorSpendTodayRaw(sql, wallets),
          gasPrice: () => client.getGasPrice(),
        });
        if (fit.hexes <= 0) {
          if (fit.by === "global") {
            log.warn("daily sponsor ceiling reached; stopping", { owner: o.owner });
            return { ...result, stopped: "budget-cap" };
          }
          log.info("player share of the ceiling spent; next owner", { owner: o.owner });
          break;
        }
        limit = Math.min(limit, fit.hexes);
      }
      const rows = await sql<{ h3_id: string; run_id: string }[]>`
        SELECT h.h3_id, h.run_id FROM hexes h JOIN runs r ON r.id = h.run_id
        WHERE h.owner_address = ${o.owner} AND h.minted_at IS NULL
          AND r.ended_at IS NOT NULL
          AND (r.ended_at < now() - ${opts.minAge}::interval OR r.mint_status = 'sponsor_deferred')
          AND ${notInFlight}
          AND ${notHeld}
        ${rowOrder} LIMIT ${limit}`;
      if (rows.length === 0) break;
      const ids = rows.map((r) => r.h3_id);
      const res = await captureBatch(o.owner as Address, ids, "celo");
      if (res.ok !== true) {
        log.error("captureBatch failed; stopping", { owner: o.owner, reason: res.reason });
        return { ...result, stopped: "capture-failed" };
      }
      const rc = await client.waitForTransactionReceipt({ hash: res.txHash, timeout: 120_000 });
      if (rc.status !== "success") {
        log.error("tx reverted; stopping", { owner: o.owner, txHash: res.txHash });
        return { ...result, stopped: "reverted" };
      }
      const feeWei = receiptFeeWei(rc);
      await sql`UPDATE hexes SET minted_at = now(), mint_tx_hash = ${res.txHash}
        WHERE h3_id = ANY(${ids}) AND minted_at IS NULL`;
      const runIds = [...new Set(rows.map((r) => r.run_id))];
      await sql`UPDATE runs SET mint_status = 'sponsored', mint_status_at = now()
        WHERE id = ANY(${runIds})
          AND NOT EXISTS (SELECT 1 FROM hexes h WHERE h.run_id = runs.id AND h.minted_at IS NULL)`;
      await sql`INSERT INTO sponsored_mints (user_address, run_id, kind, count, tx_hash, fee_wei)
        VALUES (${o.owner}, ${runIds[0]}, 'backlog', ${rows.length}, ${res.txHash}, ${feeWei.toString()})`;
      result.settled += rows.length;
      result.txs += 1;
      log.info("settled", { owner: o.owner, count: rows.length, gas: rc.gasUsed.toString(), txHash: res.txHash });
    }
  }
  return result;
}
