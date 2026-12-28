import { and, eq, gt, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { gridDiskDistances } from "h3-js";
import { db } from "@/lib/db";
import { firstCaptureGrants, hexes, runs } from "@/lib/db/schema";
import { cityForHex } from "@/lib/geo/city";
import { countryForHex } from "@/lib/geo/country";
import { createLogger } from "@/lib/logger";
import { addressesForPlayer } from "@/lib/players";
import {
  FIRST_CAPTURE,
  type SkipReason,
  type StartCell,
  checkStartCells,
} from "@/lib/runs/firstCaptureRules";

const log = createLogger("runs:first-capture");

export type FirstCapture =
  | { granted: true; h3: string; reason: "start_hex" | "nearest_free"; accuracyM: number }
  | { granted: false; reason: SkipReason };

type EndedRun = {
  id: string;
  userAddress: string;
  startedAt: Date;
  endedAt: Date;
  hexesClaimed: number;
  declaredMode: string | null;
};

/**
 * B104: a player's first finished run that captured nothing gets one block,
 * the block it started in, or the nearest free one within 2 rings. Taken
 * from nobody, level 1, a normal block from then on. Called by /finish
 * before it answers, so the phone sees the block and settles it like any
 * other. Returns null when the run captured something, or when it is not
 * the player's first finished run: nothing to do, and the finish answer then
 * carries no firstCapture, so the phone's first_capture event counts first
 * runs only (it read 99 of 106 "not_first" from players' later empty runs).
 *
 * Never throws: on any failure the run stays as it is.
 */
export async function grantFirstCapture(
  run: EndedRun,
  cells: StartCell[] | null,
  now = new Date(),
): Promise<FirstCapture | null> {
  if (run.hexesClaimed > 0) return null;
  try {
    const result = await decide(run, cells, now);
    if (result.granted === false && result.reason === "not_first") return null;
    // warn, not info: production drops info (lib/logger.ts), and without
    // these lines nobody can tell why a first run got no block. Only the
    // outcome and the reason, no run, wallet or block: it is one line per
    // new player's first empty run, so the volume stays small.
    if (result.granted) {
      log.warn("first_capture_granted", { reason: result.reason, accuracyM: result.accuracyM });
    } else {
      log.warn("first_capture_skipped", { reason: result.reason });
    }
    return result;
  } catch (err) {
    log.warn("first capture failed", { runId: run.id, error: String(err) });
    return null;
  }
}

async function decide(run: EndedRun, cells: StartCell[] | null, now: Date): Promise<FirstCapture> {
  const mine = await addressesForPlayer(run.userAddress);

  // First finished run of the player, across linked wallets.
  const [other] = await db
    .select({ id: runs.id })
    .from(runs)
    .where(and(inArray(runs.userAddress, mine), isNotNull(runs.endedAt), ne(runs.id, run.id)))
    .limit(1);
  if (other) return { granted: false, reason: "not_first" };

  // Any existing guard that refused or flagged this run.
  const [flags] = await db
    .select({ airborne: runs.airborne, footTooFast: runs.footTooFast, rejected: runs.rejectedHexes })
    .from(runs)
    .where(eq(runs.id, run.id))
    .limit(1);
  if (!flags || flags.airborne || flags.footTooFast || flags.rejected > 0) {
    return { granted: false, reason: "fair_play" };
  }

  const checked = checkStartCells(cells, run);
  if (checked.ok === false) return { granted: false, reason: checked.reason };

  // The start block, then ring 1, then ring 2; the first nobody owns.
  const candidates = gridDiskDistances(checked.start, FIRST_CAPTURE.rings).flat();
  const owned = new Set(
    (
      await db
        .select({ h3: hexes.h3Id })
        .from(hexes)
        .where(inArray(hexes.h3Id, candidates))
    ).map((r) => r.h3),
  );
  const pick = candidates.find((h) => !owned.has(h));
  if (!pick) return { granted: false, reason: "owned_no_free" };

  // One grant per block and its 1-ring every 7 days.
  const near = gridDiskDistances(pick, 1).flat();
  const since = new Date(now.getTime() - FIRST_CAPTURE.recentDays * 86_400_000);
  const [recent] = await db
    .select({ runId: firstCaptureGrants.runId })
    .from(firstCaptureGrants)
    .where(and(inArray(firstCaptureGrants.h3Id, near), gt(firstCaptureGrants.createdAt, since)))
    .limit(1);
  if (recent) return { granted: false, reason: "hex_recent" };

  const reason = pick === checked.start ? "start_hex" : "nearest_free";
  const country = countryForHex(pick);
  const city = country ? cityForHex(pick, country) : null;

  const done = await db.transaction(async (tx) => {
    const [grant] = await tx
      .insert(firstCaptureGrants)
      .values({
        runId: run.id,
        userAddress: run.userAddress,
        playerKey: [...mine].sort()[0],
        h3Id: pick,
        // The kind and the start fix's accuracy, for T&S's 50-100 m review:
        // "start_hex:73m". No new column on an existing table.
        reason: `${reason}:${Math.round(checked.accuracyM)}m`,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ runId: firstCaptureGrants.runId });
    // This run, or another run of the player, already has the grant.
    if (!grant) return false;
    // Free means no row: someone who took it a moment ago keeps it.
    const [hex] = await tx
      .insert(hexes)
      .values({ h3Id: pick, ownerAddress: run.userAddress, runId: run.id, country, city })
      .onConflictDoNothing()
      .returning({ h3: hexes.h3Id });
    if (!hex) {
      tx.rollback();
      return false;
    }
    await tx
      .update(runs)
      .set({ hexesClaimed: sql`${runs.hexesClaimed} + 1` })
      .where(eq(runs.id, run.id));
    return true;
  }).catch((err: unknown) => {
    // tx.rollback() throws to unwind; that is a lost race, not a failure.
    if (err instanceof Error && err.message.toLowerCase().includes("rollback")) return false;
    throw err;
  });
  if (!done) return { granted: false, reason: "lost_race" };
  return { granted: true, h3: pick, reason, accuracyM: Math.round(checked.accuracyM) };
}
