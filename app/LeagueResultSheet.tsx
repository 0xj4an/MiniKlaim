"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Sheet } from "@/app/ChallengeBits";
import {
  blocksLabel,
  getJson,
  leagueTitle,
  levelName,
  TierHex,
} from "@/app/league/pieces";
import { track } from "@/lib/analytics";
import { useLocale } from "@/lib/i18n";
import {
  type LeagueBoard,
  type LeagueResultData,
  type LeagueRow,
  leagueVisible,
  podiumBadge,
  resultSeenKey,
  weekRange,
} from "@/lib/league/view";

/**
 * Last week's league result, shown once on the home screen after the week
 * closes (B066 screen 3): the place, the podium, the badge when the player
 * made the top 3, and where they play this week. Only for players who ran
 * that week; a closed dry-run week stays with the team.
 */
export function LeagueResultSheet({
  address,
  preview,
}: {
  address: string;
  preview: boolean;
}) {
  const { t, locale } = useLocale();
  const [result, setResult] = useState<LeagueResultData | null>(null);
  const [podium, setPodium] = useState<LeagueRow[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const { result: r } = await getJson<{
          result: LeagueResultData | null;
        }>(`/api/league/result?address=${address}`, "later");
        if (!live || !r || r.rank === null || !leagueVisible(r.group, preview))
          return;
        const key = resultSeenKey(address, r.week);
        if (window.localStorage.getItem(key)) return;
        const board = await getJson<LeagueBoard>(
          `/api/league/${r.group.id}?address=${address}`,
          "later",
        );
        if (!live) return;
        window.localStorage.setItem(key, "1");
        setResult(r);
        setPodium(
          board.rows.filter((row) => row.rank !== null && row.rank <= 3),
        );
        setOpen(true);
        track("league_result_viewed", {
          level: r.group.level,
          rank: r.rank,
          of: r.group.of,
          podium: r.podium,
        });
      } catch {
        // The result is a bonus on the home screen: no sheet, no error.
      }
    })();
    return () => {
      live = false;
    };
  }, [address, preview]);

  const close = useCallback(() => setOpen(false), []);
  if (!result) return null;
  const { group, next } = result;
  const badge = podiumBadge(result);
  const order = [2, 1, 3]
    .map((rank) => podium.find((r) => r.rank === rank))
    .filter((r): r is LeagueRow => !!r);
  // The podium area is 120 px: name line plus the tallest step (96 px).
  const heights: Record<number, string> = { 1: "h-24", 2: "h-20", 3: "h-16" };

  return (
    <Sheet
      open={open}
      onClose={close}
      closeLabel={t("challenge.close")}
      labelledBy="league-result-title"
      topGap={72}
    >
      <div className="-mt-1 flex flex-col gap-3.5">
        <div className="text-center">
          <h2
            id="league-result-title"
            className="mk-title text-[34px] leading-none"
          >
            {t("league.result.title")
              .replace("{rank}", String(result.rank))
              .replace("{of}", String(group.of))}
          </h2>
          <p className="text-mk-sub mt-1.5 text-sm">
            {t("league.result.week")
              .replace("{name}", leagueTitle(t, group))
              .replace("{range}", weekRange(result.week, locale))}
          </p>
        </div>

        {order.length > 0 && (
          <div className="border-mk-edge flex items-end gap-2 border-b-2">
            {order.map((row) => (
              <div
                key={row.rank}
                className="flex min-w-0 flex-1 flex-col items-center gap-1.5"
              >
                <span
                  className={`max-w-full truncate text-[13px] ${row.you ? "text-mk-text font-semibold" : "text-mk-sub"}`}
                >
                  {row.you ? t("league.you") : row.name}
                </span>
                <div
                  className={`flex w-full flex-col items-center rounded-t-xl border-2 border-b-0 pt-2.5 ${heights[row.rank ?? 3]} ${
                    row.you
                      ? "border-mk-block-edge bg-mk-orange text-white"
                      : row.rank === 1
                        ? "border-mk-block-edge bg-mk-sun text-[#1b2140]"
                        : "border-mk-edge bg-mk-surface text-mk-text"
                  }`}
                >
                  <span className="mk-num text-[34px] leading-none">
                    {row.rank}
                  </span>
                  <span className="mt-0.5 text-[13px] leading-tight">
                    {blocksLabel(t, row.blocks ?? 0, locale)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        {(badge !== "none" || next) && (
          <div className="mk-flat overflow-hidden">
            {badge !== "none" && (
              <div
                className={`flex min-h-14 items-center gap-3 px-3.5 ${next ? "border-mk-line border-b" : ""}`}
              >
                <BadgeToken />
                <span className="text-mk-text text-[15px] leading-snug">
                  {badge === "counts"
                    ? t("league.result.badge")
                    : t("league.result.review")}{" "}
                  <b className="font-semibold whitespace-nowrap">{t("league.badge.name")}</b>
                </span>
              </div>
            )}
            {next && (
              <div className="flex min-h-14 items-center gap-3 px-3.5">
                <TierHex level={next.level} size={32} />
                <span className="text-mk-text text-[15px] leading-snug">
                  {next.promoted || next.level !== group.level
                    ? t("league.result.up")
                    : t("league.result.next")}{" "}
                  <b className="font-semibold">
                    {levelName(t, next.level, next.idx)}
                  </b>
                </span>
              </div>
            )}
          </div>
        )}

        {/* Sticky, so the action is on screen even when the sheet scrolls. */}
        <div className="sticky bottom-0 flex flex-col bg-mk-surface pt-1">
          {badge === "counts" ? (
            <Link
              href="/me#badges"
              onClick={() =>
                track("league_badge_tapped", {
                  level: group.level,
                  rank: result.rank,
                })
              }
              className="mk-btn flex items-center justify-center"
            >
              {t("league.result.cta")}
            </Link>
          ) : (
            <button type="button" onClick={close} className="mk-btn">
              {t("league.result.done")}
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/** The "League podium" badge token: an orange hex with a cup. */
function BadgeToken() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 24 24"
      aria-hidden
      className="shrink-0"
    >
      <polygon
        points="12,1 21.53,6.5 21.53,17.5 12,23 2.47,17.5 2.47,6.5"
        fill="var(--mk-orange)"
        stroke="var(--mk-block-edge)"
        strokeWidth={1.6}
        strokeLinejoin="round"
      />
      <g transform="translate(6.5 6.5) scale(.46)">
        <path
          d="M7 4h10v5a5 5 0 0 1-10 0z M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 14v4M8 20h8"
          fill="none"
          stroke="#fff"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
