import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { playerWallets } from "@/lib/db/schema";
import { crewBadgeStats } from "@/lib/crew/stats";
import { type CrewBadgeStats, crewBadgesLive, NO_CREW } from "@/lib/onchain/crewBadgeGate";

/**
 * Crew stats for badges 56-63 of the player behind `address`, from
 * crewBadgeStats (lib/crew, held crews give nothing). Zero while the crew
 * badges are closed (crewBadgeGate.ts) and for a wallet with no player.
 * One call per evaluation: it runs several queries.
 */
export async function crewStatsFor(address: string, now: Date = new Date()): Promise<CrewBadgeStats> {
  if (!crewBadgesLive(now)) return NO_CREW;
  const [w] = await db
    .select({ playerId: playerWallets.playerId })
    .from(playerWallets)
    .where(eq(playerWallets.address, address.toLowerCase()))
    .limit(1);
  if (!w) return NO_CREW;
  const s = await crewBadgeStats(w.playerId, now);
  return {
    countedRecruits: s.countedRecruits,
    crewBlocks: s.crewBlocks,
    crewMember: s.crewMember ? 1 : 0,
  };
}
