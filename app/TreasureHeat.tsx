"use client";

import { useEffect, useState } from "react";
import { originFromHeaders } from "@/lib/net/responseOrigin";
import { Icon, type IconName } from "@/app/Icon";
import { track } from "@/lib/analytics";
import { reportServerError } from "@/lib/client/sentryReport";
import { isTreasuresEnabled } from "@/lib/drops/config";
import { useLocale } from "@/lib/i18n";

type Heat = {
  level: 0 | 1 | 2 | 3;
  label?: string | null;
  clue?: string | null;
  /** The server ran out of time: keep the last level. */
  stale?: boolean;
};

const POLL_MS = 15_000;
const STYLE: Record<1 | 2 | 3, string> = {
  1: "border-mk-line bg-mk-well text-mk-sub",
  2: "border-mk-warn-edge bg-mk-warn text-mk-warn-text",
  3: "border-mk-rival bg-mk-rival-tint text-mk-danger",
};
const ICON: Record<1 | 2 | 3, IconName> = { 1: "locate", 2: "locate", 3: "fire" };

/**
 * Hot/cold chip during a run: how close the nearest open treasure is, as a
 * level. The phone sends its current cell so re-walking blocks already sent
 * still moves the signal; the server only uses it near the run's last
 * accepted block. The phone never learns where the treasure is.
 */
export function TreasureHeat({
  runId,
  currentCell,
}: {
  runId: string | null;
  /** The phone's current res-12 cell, read at each poll. */
  currentCell: () => string | null;
}) {
  const { t } = useLocale();
  const [heat, setHeat] = useState<Heat>({ level: 0 });

  useEffect(() => {
    if (!runId || !isTreasuresEnabled()) return;
    let cancelled = false;
    let last = 0;
    const poll = async () => {
      try {
        const cell = currentCell();
        const res = await fetch(
          `/api/drops/heat?runId=${runId}${cell ? `&at=${cell}` : ""}`,
          { cache: "no-store" },
        );
        if (!res.ok) {
          // Via tells a proxy-made 504 (no "Caddy") from one of ours.
          reportServerError("/api/drops/heat", res.status, res.headers.get("via"), originFromHeaders(res.headers));
          return;
        }
        const body = (await res.json()) as Heat;
        if (cancelled || body.stale) return;
        setHeat(body);
        if (body.level > last) track("drop_heat", { level: body.level });
        last = body.level;
      } catch {
        // Keep the last level; the next poll retries.
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      setHeat({ level: 0 });
    };
    // currentCell reads a ref; it does not need to restart the poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  if (!runId || heat.level === 0) return null;
  const level = heat.level;
  return (
    <div
      role="status"
      className={`absolute top-28 left-1/2 z-20 max-w-[90%] -translate-x-1/2 rounded-full border px-4 py-1.5 text-center text-xs font-semibold shadow ${STYLE[level]}`}
    >
      <Icon name={ICON[level]} className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />
      {t(`treasure.heat.${level}`)}
      {heat.label ? ` · ${heat.label}` : ""}
      {level >= 2 && heat.clue ? <span className="block font-normal">{heat.clue}</span> : null}
    </div>
  );
}
