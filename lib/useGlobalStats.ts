"use client";

import { LATER_RANK, queuedFetch } from "@/lib/client/apiQueue";
import { useEffect, useState } from "react";
import { createLogger } from "@/lib/logger";

const log = createLogger("globalStats");

export type GlobalStats = {
  totalHexes: number;
  totalRuns: number;
  totalPlayers: number;
};

export function useGlobalStats(): GlobalStats | null {
  const [stats, setStats] = useState<GlobalStats | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await queuedFetch("/api/stats", undefined, {
          priority: "later",
          rank: LATER_RANK.globalStats,
        });
        const data = (await res.json()) as Partial<GlobalStats> | null;
        // An error answer has no numbers: show nothing, never "NaN".
        const ok =
          res.ok &&
          typeof data?.totalHexes === "number" &&
          typeof data.totalRuns === "number" &&
          typeof data.totalPlayers === "number";
        if (!cancelled && ok) setStats(data as GlobalStats);
      } catch (e) {
        log.error("fetch failed", {
          message: e instanceof Error ? e.message : String(e),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return stats;
}
