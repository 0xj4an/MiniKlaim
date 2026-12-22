"use client";

import { useEffect, useState } from "react";
import { createLogger } from "@/lib/logger";

const log = createLogger("activity");

export type ActivityEntry = {
  id: string;
  address: string;
  username: string | null;
  startedAt: string;
  endedAt: string;
  hexesClaimed: number;
  distanceMeters: number;
  moveMode: string | null;
  country: string | null;
  city: string | null;
};

export function useActivity(limit = 10): ActivityEntry[] | null {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/activity?limit=${limit}`);
        // A 429 or 500 answers JSON without `activity`, a 502 answers HTML:
        // both used to leave the list undefined or loading for ever.
        if (!res.ok) throw new Error(`status ${res.status}`);
        const data = (await res.json()) as { activity?: unknown };
        if (!cancelled)
          setEntries(
            Array.isArray(data.activity) ? (data.activity as ActivityEntry[]) : [],
          );
      } catch (e) {
        log.error("fetch failed", {
          message: e instanceof Error ? e.message : String(e),
        });
        // Settle: keep the list on screen, or an empty one that hides itself.
        if (!cancelled) setEntries((prev) => prev ?? []);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [limit]);

  return entries;
}
