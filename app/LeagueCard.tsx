"use client";

import { QuietLink } from "@/app/QuietLink";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/app/Icon";
import { LeagueResultSheet } from "@/app/LeagueResultSheet";
import {
  LeagueRowView,
  levelName,
  TierHex,
  useLeague,
  useTimeLeft,
} from "@/app/league/pieces";
import { shortLeft } from "@/app/ChallengeBits";
import { track } from "@/lib/analytics";
import { useLocale } from "@/lib/i18n";
import {
  type LeagueCardData,
  leaguePreviewOn,
  leagueVisible,
  rowsAround,
} from "@/lib/league/view";

/**
 * "Your league" on the home screen (B066): the player's level, their place
 * with the places right above and below, and how many blocks to the next
 * place. The whole card opens the league screen. Hidden when the player is
 * in no league this week, and during the team's dry-run week.
 *
 * It also shows last week's result sheet once, on the first visit after the
 * week closed.
 */
export function LeagueCard({
  address,
  showResult = true,
  reserve = false,
  buildingHint = false,
}: {
  address: string | null;
  /** False while the welcome is up: one sheet at a time. */
  showResult?: boolean;
  /**
   * Hold the card's place until the league answers, for a home that expects
   * a returning player (B098): the card is the tallest thing that lands late.
   */
  reserve?: boolean;
  /**
   * The server saw this week's leagues still being built. Draw the building
   * line until the league answers, so the slot has its real height from the
   * first paint, for new and returning players alike.
   */
  buildingHint?: boolean;
}) {
  const { t } = useLocale();
  const { card, board, hidden, building } = useLeague(address);
  const [preview] = useState(leaguePreviewOn);
  const left = useTimeLeft(card.state === "ok" ? card.data?.group.week.endsAt : undefined);
  const data = card.state === "ok" ? card.data : null;
  const show = !!data && leagueVisible(data.group, preview);

  const tracked = useRef(false);
  useEffect(() => {
    if (!show || !data || tracked.current) return;
    tracked.current = true;
    track("league_card_viewed", {
      level: data.group.level,
      rank: data.rank,
      of: data.group.of,
      dry_run: data.group.week.dryRun,
    });
  }, [show, data]);

  const waiting = !address || card.state === "loading";
  if (buildingHint && !hidden && waiting) return <LeagueBuildingLine settling />;
  if (reserve && !hidden && waiting) return <LeagueCardSkeleton />;

  return (
    <>
      {/* Only once /api/league/me answered and leagues are open to them. */}
      {address && showResult && card.state === "ok" && !hidden && (
        <LeagueResultSheet address={address} preview={preview} />
      )}
      {building && !hidden && <LeagueBuildingLine />}
      {show && data && (
        <QuietLink
          href="/league?from=card"
          className="mk-tile block w-full overflow-hidden text-left"
        >
          <div className="flex h-13 items-center gap-2.5 border-b border-mk-line px-4">
            <TierHex level={data.group.level} />
            <span className="mk-title min-w-0 flex-1 truncate text-xl">
              {data.group.level === "single"
                ? t("league.card.titleSingle")
                : t("league.card.title").replace(
                    "{name}",
                    levelName(t, data.group.level, data.group.idx),
                  )}
            </span>
            {left !== null && (
              <span className="shrink-0 text-xs text-mk-sub">
                {t("league.left").replace("{t}", shortLeft(left) ?? "")}
              </span>
            )}
          </div>
          {board ? (
            rowsAround(board.rows).map((row) => (
              <LeagueRowView
                key={`${row.rank}-${row.name}`}
                row={row}
                rival={data.duel?.kind === "gap" && row.rank === data.duel.place}
              />
            ))
          ) : (
            <div aria-hidden className="h-33 animate-pulse bg-mk-well" />
          )}
          <p className="flex min-h-11 items-center gap-2 px-4 py-2 text-sm font-semibold text-mk-text">
            <Icon name="cup" className="h-5 w-5 text-mk-text" />
            {duelLine(t, data)}
          </p>
        </QuietLink>
      )}
    </>
  );
}

/** "We are building this week's leagues": the card while the groups are drawn. */
export function LeagueBuildingLine({
  settling = false,
}: {
  /** Drawn from the server's hint, before this player's league answered. */
  settling?: boolean;
}) {
  const { t } = useLocale();
  return (
    <p
      data-settling={settling || undefined}
      className="mk-tile flex min-h-11 items-center gap-2 px-4 py-2 text-sm font-semibold text-mk-sub"
    >
      <Icon name="cup" className="h-5 w-5" />
      {t("league.building")}
    </p>
  );
}

/** The card's frame at its loaded height: header, three rows, the duel line. */
export function LeagueCardSkeleton() {
  return (
    <div aria-hidden className="mk-tile block w-full overflow-hidden">
      <div className="h-13 border-b border-mk-line" />
      <div className="h-33 animate-pulse bg-mk-well" />
      <div className="min-h-11" />
    </div>
  );
}

function duelLine(t: ReturnType<typeof useLocale>["t"], data: LeagueCardData): string {
  if (data.rank === null) return t("league.card.notPlayed");
  const d = data.duel;
  if (!d) {
    return t("league.played")
      .replace("{n}", String(data.group.played))
      .replace("{of}", String(data.group.of));
  }
  if (d.kind === "gap") {
    return (d.blocks === 1 ? t("league.gap.one") : t("league.gap"))
      .replace("{n}", String(d.blocks))
      .replace("{p}", String(d.place));
  }
  return (d.blocks === 1 ? t("league.lead.one") : t("league.lead"))
    .replace("{d}", String(d.blocks))
    .replace("{name}", d.name);
}
