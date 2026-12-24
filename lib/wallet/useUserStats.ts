"use client";

import { LATER_RANK, queuedFetch } from "@/lib/client/apiQueue";
import { useEffect, useState } from "react";
import { createLogger } from "@/lib/logger";

const log = createLogger("wallet:userStats");

export type UserStats = {
  hexesOwned: number;
  hexesMinted: number;
  totalRuns: number;
  bestRunHexes: number;
  bestRunDistanceMeters: number;
  rank: number;
  streak: number;
  /** Longest streak ever (days with at least one block). */
  bestStreak: number;
  /** Rest days held: each covers one missed day. Absent on old servers. */
  restDays?: number;
  /** Missed days a rest day is covering right now. */
  restDaysCovering?: number;
  lifetimeDistanceMeters: number;
  cityCount: number;
  conquests: number;
  /** Conquests for the gated conquest badges (B055). Absent on old servers. */
  fairConquests?: number;
  countryCount: number;
  /** Most days in one week with a 10+ block run (Regular, 66). Absent on old servers. */
  bestWeekBigRunDays?: number;
  /** Best run that went through today's speed ceilings (badges 74-77, 89, 90, 92, 93). Absent on old servers. */
  bestCheckedRunHexes?: number;
  bestCheckedRunDistanceMeters?: number;
  leaguePodiums?: number;
  freeWeeksCompleted?: number;
  countedRecruits?: number;
  crewBlocks?: number;
  crewMember?: number;
  /** Thumbnail of the player's land. Absent on old servers, null with no blocks. */
  mini?: { cells: Array<[number, number]>; blocks: number } | null;
};

export function useUserStats(address: string | null): UserStats | null {
  return useUserStatsState(address).stats;
}

/**
 * The stats plus whether the request for this address has answered (with
 * stats or with a failure), so a placeholder can hold the space until then
 * and collapse once, not pulse for ever after an error.
 */
export function useUserStatsState(address: string | null): {
  stats: UserStats | null;
  settled: boolean;
} {
  const [state, setState] = useState<{
    key: string | null;
    stats: UserStats | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!address) {
        if (!cancelled) setState({ key: null, stats: null });
        return;
      }
      const key = address.toLowerCase();
      try {
        const res = await queuedFetch(`/api/users/${key}/stats`, undefined, {
          priority: "later",
          rank: LATER_RANK.playerStats,
        });
        if (!res.ok) throw new Error(`status ${res.status}`);
        const data = (await res.json()) as UserStats;
        if (!cancelled) setState({ key, stats: data });
      } catch (e) {
        log.error("fetch stats failed", {
          message: e instanceof Error ? e.message : String(e),
        });
        // Keep what was shown for this same address; never another wallet's
        // numbers after a switch. Mark this address as answered either way.
        if (!cancelled)
          setState((s) => ({ key, stats: s?.key === key ? s.stats : null }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address]);

  return {
    stats: state?.stats ?? null,
    settled: state !== null && state.key === (address?.toLowerCase() ?? null),
  };
}
