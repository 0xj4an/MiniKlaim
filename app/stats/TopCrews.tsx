"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/app/Icon";
import { track } from "@/lib/analytics";
import { groupNumber } from "@/lib/formatNumber";
import { useLocale } from "@/lib/i18n";
import { type CrewBoard, parseCrewBoard } from "@/lib/crew/view";

/** "21 Dec" / "21 dic" for the Monday a reviewed week starts on. */
export function weekLabel(week: string, locale: string): string {
  const d = new Date(`${week}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return week;
  return d.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/**
 * Top crews on /stats (B016 v1): the last week Trust & Safety reviewed, top
 * 10, crew name (the recruiter's username), size and score. Nothing about
 * recruits and nothing about holds: held crews are not in the list at all.
 * Hidden while crews are closed (404) and until a week has been reviewed.
 */
export function TopCrews() {
  const { t, locale } = useLocale();
  const [board, setBoard] = useState<CrewBoard | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/crews/leaderboard")
      .then((r) => (r.ok ? r.json() : null))
      .then((body: unknown) => {
        if (cancelled || body === null) return;
        const parsed = parseCrewBoard(body);
        setBoard(parsed);
        if (parsed.week && parsed.crews.length > 0) {
          track("crew_board_shown", { crews: parsed.crews.length });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!board?.week || board.crews.length === 0) return null;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex items-center justify-center gap-1.5 text-xs text-mk-sub">
        <Icon name="community" className="h-4 w-4" />
        {t("crew.board.title")}
      </h2>
      <div className="flex flex-col gap-2 mk-flat p-3">
        <p className="text-center text-[12px] text-mk-sub">
          {t("crew.board.week").replace("{date}", weekLabel(board.week, locale))}
        </p>
        {board.crews.map((c) => (
          <Link
            key={c.name}
            href={`/p/${c.name}`}
            className="flex items-center justify-between gap-3 rounded-md border border-mk-line bg-mk-surface p-2.5"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${
                  c.rank === 1
                    ? "bg-mk-sun text-mk-ink"
                    : "bg-mk-well text-mk-text"
                }`}
              >
                {c.rank}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-semibold text-mk-text">
                  @{c.name}
                </span>
                <span className="text-[12px] text-mk-sub">
                  {t("crew.board.size").replace("{n}", groupNumber(c.size, locale))}
                </span>
              </span>
            </span>
            <span className="shrink-0 rounded-full bg-mk-well px-2.5 py-0.5 text-xs font-bold whitespace-nowrap text-mk-text">
              {groupNumber(c.score, locale)} {t("crew.board.points")}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
