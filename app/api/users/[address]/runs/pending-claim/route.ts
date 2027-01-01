import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createLogger } from "@/lib/logger";
import { BACKLOG_MIN_AGE_HOURS } from "@/lib/onchain/settleBacklog";
import { hexAllowanceFreesAt, sponsoredLast24h } from "@/lib/onchain/sponsor";
import { claimFeeRate, claimFeeWei } from "@/lib/onchain/mintFee";
import { dailyHexCap, remainingHexAllowance } from "@/lib/onchain/sponsorRules";
import { addressesForPlayer } from "@/lib/players";
import { withServerTiming } from "@/lib/server/serverTiming";

const log = createLogger("api:runs:pendingClaim");

export const dynamic = "force-dynamic";

/**
 * Finished runs whose hexes were never minted on-chain. Server is the source
 * of truth via `hexes.minted_at`; the client uses this to surface a claim
 * retry when a run was interrupted between Finish and the mint tx (typically
 * poor signal at end of run). Voucher endpoint is idempotent per run so
 * retries are safe.
 *
 * `freeLeft` is what the relayer will still mint for the player today and
 * `freesAt` when the oldest of today's sponsored blocks leave the 24 h
 * window. With `freeLeft` 0 a claim tap only gets 429 daily_cap, so the
 * client can show `autoMintAt` (the backlog pass, a day after the run ended)
 * instead of the claim button.
 *
 * Past the limit the card offers the player to record the rest themselves
 * (owner, 2026-12-27), so the answer also carries `dailyCap` (the live
 * SPONSOR_DAILY_HEX_CAP, never a number in the client) and, per run,
 * `feeWei`: what that claim costs in CELO wei, with `feeRate` to turn it into
 * a stablecoin amount. The chain is read only when the limit is spent.
 *
 * A run on a Trust and Safety hold (B073) stays in the list, so the player
 * can still pay for it, but it goes last and is left out of `pendingRuns`
 * and `pendingBlocks`: the home card offered it first on every visit (it is
 * often the newest) and counted it. Nothing in the answer says a run is
 * held (T&S wants the hold silent); the client reads the two counts.
 */
async function getPendingClaim(
  _request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();

  // `minted_at IS NULL` is the unminted marker. The previous filter also
  // required `mint_tx_hash NOT LIKE ...`, which is NULL for every unminted
  // row, so this endpoint never returned anything.
  const rows = await db.execute(sql`
    SELECT
      r.id,
      r.started_at AS "startedAt",
      r.ended_at AS "endedAt",
      r.hexes_claimed AS "hexesClaimed",
      r.distance_meters AS "distanceMeters",
      r.move_mode AS "moveMode",
      (
        SELECT COUNT(*)::int FROM hexes h
        WHERE h.run_id = r.id AND h.minted_at IS NULL
      ) AS "pendingHexes",
      r.pending_offers AS "offers",
      r.mint_status AS "mintStatus",
      -- A run on a Trust and Safety hold is not minted by the backlog pass
      -- (B073): no time is promised. The player can still pay their own claim.
      CASE WHEN EXISTS (SELECT 1 FROM run_holds rh WHERE rh.run_id = r.id) THEN NULL
        ELSE r.ended_at + make_interval(hours => ${BACKLOG_MIN_AGE_HOURS}) END AS "autoMintAt",
      EXISTS (SELECT 1 FROM run_holds rh WHERE rh.run_id = r.id) AS "held"
    FROM runs r
    WHERE r.user_address = ${lower}
      AND r.ended_at IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM hexes h
        WHERE h.run_id = r.id AND h.minted_at IS NULL
      )
    ORDER BY "held", r.ended_at DESC
    LIMIT 20
  `);
  // `held` only orders and counts here; it never leaves the server.
  const listed = (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>;
  const counted = listed.filter((r) => !r.held);
  const pendingRuns = counted.length;
  const pendingBlocks = counted.reduce((sum, r) => sum + Number(r.pendingHexes ?? 0), 0);
  const visible = listed.map((row) => {
    const r = { ...row };
    delete r.held;
    return r;
  });

  log.debug("pending claim runs", {
    address: lower,
    count: visible.length,
  });
  const wallets = await addressesForPlayer(lower);
  const [used, freesAt] = await Promise.all([
    sponsoredLast24h(db, wallets, "hexes"),
    hexAllowanceFreesAt(db, wallets),
  ]);
  const freeLeft = remainingHexAllowance(used);
  const rate = freeLeft === 0 ? await claimFeeRate("celo") : null;
  const runs = rate
    ? visible.map((r) => ({
        ...r,
        feeWei: claimFeeWei(Number(r.pendingHexes ?? 0), rate.gasPrice).toString(),
      }))
    : visible;
  return NextResponse.json({
    runs,
    pendingRuns,
    pendingBlocks,
    freeLeft,
    freesAt: freesAt?.toISOString() ?? null,
    dailyCap: dailyHexCap(),
    feeRate: rate
      ? { numerator: rate.numerator.toString(), denominator: rate.denominator.toString() }
      : null,
  });
}

// Server time for the phone's slow-call split (lib/server/serverTiming).
export const GET = withServerTiming(getPendingClaim);
