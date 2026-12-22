import { bestCheckedRunsOf } from "@/lib/onchain/checkedRuns";
import { leaguePodiums } from "@/lib/league/read";
import { freeWeeksOf } from "@/lib/freeTrack/store";
import { crewStatsFor } from "@/lib/onchain/crewBadges";
import { NO_CREW } from "@/lib/onchain/crewBadgeGate";
import { cellToParent } from "h3-js";
import { and, count, desc, inArray, isNotNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hexes, runs } from "@/lib/db/schema";
import { getRanking, rankForCount } from "@/lib/leaderboardRanking";
import { bestWeekBigRunDaysOf } from "@/lib/onchain/badgeEligibility";
import { companionCaptures, fairConquestsFrom } from "@/lib/fairConquests";
import { addressesForPlayer } from "@/lib/players";
import { territoryMini } from "@/lib/map/territoryMini";
import { conquestsOf } from "@/lib/playerConquests";
import { streakDays, streaksFrom } from "@/lib/runs/streak";

export const dynamic = "force-dynamic";

// H3 resolution-5 cluster = one "city" (matches the territory map grouping).
const CITY_RESOLUTION = 5;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();

  // Aggregate across every wallet linked to this address's player. Falls back
  // to `[lower]` when the wallet has no player yet, so pre-link behavior is
  // unchanged.
  const linked = await addressesForPlayer(lower);
  // Regular (66) needs it, or the profile shows locked what the claim offers.
  const bestWeekP = bestWeekBigRunDaysOf(linked).catch(() => 0);
  // Vehicle-range badges (74-77, 89, 90, 92, 93) read checked runs only.
  const checkedP = bestCheckedRunsOf(linked).catch(() => ({ hexes: 0, distance: 0 }));
  // League podium badges (100-102).
  const podiumsP = leaguePodiums(lower).catch(() => 0);
  // Free weekly track badges (95-99): reviewed weeks only.
  const freeWeeksP = freeWeeksOf(db, linked, true).catch(() => 0);
  // Crew badges (56-63): zero while they are closed (crewBadgeGate.ts).
  const crewP = crewStatsFor(lower).catch(() => NO_CREW);
  // The gated conquest badges (B055) read it, for the same reason.
  const captureLogP = companionCaptures(linked).catch(() => null);

  const [
    hexResult,
    hexMintedResult,
    runResult,
    bestRun,
    bestRunDist,
    ranking,
    runDays,
    lifetimeRow,
    ownedHexes,
    conquests,
    countryRows,
  ] = await Promise.all([
    db
      .select({ count: count() })
      .from(hexes)
      .where(inArray(hexes.ownerAddress, linked)),
    db
      .select({ count: count() })
      .from(hexes)
      .where(
        and(
          inArray(hexes.ownerAddress, linked),
          isNotNull(hexes.mintedAt),
        ),
      ),
    db
      .select({ count: count() })
      .from(runs)
      .where(inArray(runs.userAddress, linked)),
    db
      .select({ hexesClaimed: runs.hexesClaimed })
      .from(runs)
      .where(inArray(runs.userAddress, linked))
      .orderBy(desc(runs.hexesClaimed))
      .limit(1),
    db
      .select({ distanceMeters: runs.distanceMeters })
      .from(runs)
      .where(inArray(runs.userAddress, linked))
      .orderBy(desc(runs.distanceMeters))
      .limit(1),
    getRanking(),
    streakDays(linked),
    db
      .select({ total: sql<number>`coalesce(sum(${runs.distanceMeters}), 0)` })
      .from(runs)
      .where(inArray(runs.userAddress, linked)),
    db
      .select({ h3Id: hexes.h3Id })
      .from(hexes)
      .where(inArray(hexes.ownerAddress, linked)),
    conquestsOf(linked),
    db
      .selectDistinct({ country: hexes.country })
      .from(hexes)
      .where(
        and(inArray(hexes.ownerAddress, linked), isNotNull(hexes.country)),
      ),
  ]);

  // Live own count against the shared leaderboard snapshot (rankForCount).
  const rank = rankForCount(
    ranking,
    ranking.groupOf.get(lower),
    Number(hexResult[0]?.count ?? 0),
  );
  const {
    current: streak,
    best: bestStreak,
    restDays,
    restDaysCovering,
  } = streaksFrom(runDays);
  const cityCount = new Set(
    ownedHexes.map((h) => cellToParent(h.h3Id, CITY_RESOLUTION)),
  ).size;

  return NextResponse.json({
    hexesOwned: hexResult[0]?.count ?? 0,
    hexesMinted: hexMintedResult[0]?.count ?? 0,
    totalRuns: runResult[0]?.count ?? 0,
    bestRunHexes: bestRun[0]?.hexesClaimed ?? 0,
    bestRunDistanceMeters: bestRunDist[0]?.distanceMeters ?? 0,
    rank,
    streak,
    bestStreak,
    // Rest days held, and missed days one is covering right now (streakMath).
    restDays,
    restDaysCovering,
    lifetimeDistanceMeters: Number(lifetimeRow[0]?.total ?? 0),
    cityCount,
    conquests,
    fairConquests: fairConquestsFrom(conquests, await captureLogP),
    countryCount: countryRows.length,
    bestWeekBigRunDays: await bestWeekP,
    bestCheckedRunHexes: (await checkedP).hexes,
    bestCheckedRunDistanceMeters: (await checkedP).distance,
    leaguePodiums: await podiumsP,
    freeWeeksCompleted: await freeWeeksP,
    ...(await crewP),
    // The home screen's thumbnail of the player's land (lib/map/territoryMini).
    // Built from the block list this route already reads, so it adds no query.
    mini: territoryMini(ownedHexes.map((h) => h.h3Id)),
  });
}
