"use client";

import { LATER_RANK, type ReadPriority, queuedFetch } from "@/lib/client/apiQueue";
import { useEffect, useState } from "react";
import { groupNumber } from "@/lib/formatNumber";
import { type TranslationKey, useLocale } from "@/lib/i18n";
import {
  levelKey,
  type LeagueBoard,
  type LeagueCardData,
  type LeagueGroup,
  type LeagueLevel,
  type LeagueRow,
} from "@/lib/league/view";

type T = (key: TranslationKey) => string;

/** "Plata", "Plata 2", or "Liga" for a single league. */
export function levelName(
  t: T,
  level: LeagueLevel,
  idx: number | null,
): string {
  const base = t(levelKey(level));
  return idx ? `${base} ${idx}` : base;
}

/** "Liga Plata 2" / "Silver 2 league", or "Liga" for a single league. */
export function leagueTitle(t: T, group: LeagueGroup): string {
  return group.level === "single"
    ? t("league.titleSingle")
    : t("league.title").replace("{name}", levelName(t, group.level, group.idx));
}

/** "23 cuadras", "1 cuadra". */
export function blocksLabel(t: T, n: number, locale: string): string {
  return n === 1
    ? t("league.blocks.one")
    : t("league.blocks").replace("{n}", groupNumber(n, locale));
}

/**
 * The level's token: a hex in the level's color with the kit's inner ring.
 * Gold, silver and bronze are the rank-chip tokens; diamond and rookies have
 * their own (--mk-diamond, --mk-novice); a single league is the brand orange.
 * Light: ink edge. Dark: no edge, and diamond drops on its deep shade.
 */
export function TierHex({
  level,
  size = 28,
}: {
  level: LeagueLevel;
  size?: number;
}) {
  const fill =
    level === "gold"
      ? "var(--mk-sun)"
      : level === "silver"
        ? "var(--mk-silver)"
        : level === "bronze"
          ? "var(--mk-bronze)"
          : level === "diamond"
            ? "var(--mk-diamond)"
            : level === "single"
              ? "var(--mk-orange)"
              : "var(--mk-novice)";
  return (
    <svg
      width={size}
      height={(size * 26) / 24}
      viewBox="0 0 24 26"
      aria-hidden
      className="shrink-0"
    >
      {level === "diamond" && (
        <polygon
          points={hex(12, 13.5, 10.5)}
          fill="var(--mk-diamond-deep)"
          style={{ opacity: "var(--mk-tier-drop)" }}
        />
      )}
      <polygon
        points={hex(12, 12, 10.5)}
        fill={fill}
        stroke="var(--mk-tier-edge)"
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <polygon
        points={hex(12, 12, 5)}
        fill="none"
        stroke={level === "novice" ? "var(--mk-text)" : "#1b2140"}
        strokeWidth={2}
        strokeLinejoin="round"
      />
    </svg>
  );
}

function hex(cx: number, cy: number, r: number): string {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 180) * (60 * i - 90);
    return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
  }).join(" ");
}

/** The place: a metal chip for the podium, a plain number below, "-" without a run. */
export function RankCell({ rank }: { rank: number | null }) {
  if (rank !== null && rank <= 3) {
    return <span className={`mk-rank mk-rank-${rank}`}>{rank}</span>;
  }
  return (
    <span className="mk-num text-mk-sub w-7 shrink-0 text-center text-lg leading-none">
      {rank ?? "-"}
    </span>
  );
}

/** One row of a league table: place, name, blocks; the player's own row tinted. */
export function LeagueRowView({
  row,
  rival,
  last,
}: {
  row: LeagueRow;
  /** The player the duel is against, named in the rival color. */
  rival?: boolean;
  last?: boolean;
}) {
  const { t, locale } = useLocale();
  return (
    <div
      className={`flex h-11 items-center gap-3 pr-4 pl-3 ${last ? "" : "border-mk-line border-b"} ${
        row.you ? "bg-mk-me-tint shadow-[inset_4px_0_0_var(--mk-orange)]" : ""
      }`}
    >
      <RankCell rank={row.rank} />
      <span
        className={`min-w-0 flex-1 truncate text-[15px] ${row.you ? "font-semibold" : ""} ${
          rival ? "text-mk-rival-text" : "text-mk-text"
        }`}
      >
        {row.you ? t("league.you") : row.name}
      </span>
      <span className="mk-num text-mk-text text-xl leading-none">
        {row.blocks === null ? "-" : groupNumber(row.blocks, locale)}
      </span>
    </div>
  );
}

/** Time left in the week, refreshed every minute. Null once it ended. */
export function useTimeLeft(endsAt: string | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  if (!endsAt) return null;
  const left = new Date(endsAt).getTime() - now;
  return left > 0 ? left : null;
}

type Loaded<D> =
  { state: "loading" } | { state: "error" } | { state: "ok"; data: D };

class HttpError extends Error {
  constructor(
    url: string,
    readonly status: number,
  ) {
    super(`${url} ${status}`);
  }
}

async function getJson<D>(
  url: string,
  priority: ReadPriority = "first",
): Promise<D> {
  const res = await queuedFetch(
    url,
    { cache: "no-store" },
    { priority, rank: LATER_RANK.leagueResult },
  );
  if (!res.ok) throw new HttpError(url, res.status);
  return (await res.json()) as D;
}

/** The player's league card and, when they are in one, their group's board. */
export function useLeague(address: string | null, reloadKey = 0) {
  const [card, setCard] = useState<Loaded<LeagueCardData | null>>({
    state: "loading",
  });
  const [board, setBoard] = useState<LeagueBoard | null>(null);
  // Leagues are not open to this player yet (404 from /api/league/me, the
  // team-only weeks before the launch): show no card, no board, no result.
  const [hidden, setHidden] = useState(false);
  // This week's groups are being built (Monday, right after 00:00Z, B089):
  // say so and ask again a minute later.
  const [building, setBuilding] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!address) return;
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      try {
        const { league, building: wait } = await getJson<{
          league: LeagueCardData | null;
          building?: boolean;
        }>(`/api/league/me?address=${address}`);
        if (!live) return;
        setBuilding(!!wait);
        if (wait) again = setTimeout(() => setRetry((n) => n + 1), BUILDING_RETRY_MS);
        setCard({ state: "ok", data: league });
        if (!league) return;
        const b = await getJson<LeagueBoard>(
          `/api/league/${league.group.id}?address=${address}`,
        );
        if (live) setBoard(b);
      } catch (e) {
        if (!live) return;
        if (e instanceof HttpError && e.status === 404) {
          setHidden(true);
          setCard({ state: "ok", data: null });
        } else setCard({ state: "error" });
      }
    })();
    return () => {
      live = false;
      if (again) clearTimeout(again);
    };
  }, [address, reloadKey, retry]);
  return { card, board, hidden, building };
}

/** How long the league screens wait before asking again while groups build. */
export const BUILDING_RETRY_MS = 60_000;

export { getJson };
