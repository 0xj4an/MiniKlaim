"use client";

import { useEffect, useState } from "react";
import { createLogger } from "@/lib/logger";
import { heldOwnerKeyHeaders } from "@/lib/wallet/ownerKey";

const log = createLogger("leaderboard");

export type LeaderboardEntry = {
  address: string;
  username: string | null;
  hexCount: number;
  runCount: number;
  countries: string[];
  badges: string[];
  /** On-chain ids of the badges earned (missing on an older cached page). */
  badgeIds?: number[];
  /** Other wallets of a top-10 player (lowercase); empty from rank 11 on. */
  linked?: string[];
};

export type MyRank = {
  rank: number;
  address: string;
  username: string | null;
  hexCount: number;
};

export type LeaderboardData = {
  entries: LeaderboardEntry[];
  me: MyRank | null;
};

/**
 * Top players, plus the connected player's own rank when `me` is given.
 * Raising `limit` refetches but keeps the previous list on screen meanwhile.
 */
export function useLeaderboard(
  limit = 10,
  me: string | null = null,
): LeaderboardData | null {
  const [data, setData] = useState<LeaderboardData | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const qs = new URLSearchParams({ limit: String(limit) });
        if (me) qs.set("me", me);
        // A wallet that is not its player's shown wallet gets its pinned row
        // only with its owner key (held here, never requested on load).
        const res = await fetch(`/api/leaderboard?${qs}`, {
          headers: me ? heldOwnerKeyHeaders(me) : {},
        });
        // Same as useActivity: an error answer must settle, not crash or
        // leave the list loading for ever.
        if (!res.ok) throw new Error(`status ${res.status}`);
        const json = (await res.json()) as {
          leaderboard?: unknown;
          me?: MyRank | null;
        };
        if (!cancelled) {
          setData({
            entries: Array.isArray(json.leaderboard)
              ? (json.leaderboard as LeaderboardEntry[])
              : [],
            me: json.me ?? null,
          });
        }
      } catch (e) {
        log.error("fetch failed", {
          message: e instanceof Error ? e.message : String(e),
        });
        if (!cancelled) setData((prev) => prev ?? { entries: [], me: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [limit, me]);

  return data;
}
