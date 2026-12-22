"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { HomeLink } from "@/app/HomeLink";
import { Icon } from "@/app/Icon";
import { shortLeft } from "@/app/ChallengeBits";
import {
  blocksLabel,
  leagueTitle,
  LeagueRowView,
  levelName,
  TierHex,
  useLeague,
  useTimeLeft,
} from "@/app/league/pieces";
import { track } from "@/lib/analytics";
import { groupNumber } from "@/lib/formatNumber";
import { useLocale } from "@/lib/i18n";
import {
  duelShare,
  leaguePreviewOn,
  leagueVisible,
  levelAbove,
  rivalBlocks,
} from "@/lib/league/view";
import { useWallet } from "@/lib/wallet/useWallet";

/**
 * The player's league this week (B066 screen 2): their place and the duel
 * with the place above, then the whole group with the podium marked and the
 * players who have not run yet at the bottom.
 */
export default function LeaguePage() {
  const { t, locale } = useLocale();
  const { address } = useWallet();
  const [reload, setReload] = useState(0);
  const { card, board, hidden, building } = useLeague(address ?? null, reload);
  const router = useRouter();
  // Leagues not open to this player yet: there is no screen to show.
  useEffect(() => {
    if (hidden) router.replace("/");
  }, [hidden, router]);
  const [preview] = useState(leaguePreviewOn);
  const data = card.state === "ok" ? card.data : null;
  const left = useTimeLeft(data?.group.week.endsAt);
  const visible = !!data && leagueVisible(data.group, preview);

  const tracked = useRef(false);
  useEffect(() => {
    if (!visible || !data || tracked.current) return;
    tracked.current = true;
    const from = new URLSearchParams(window.location.search).get("from") === "card" ? "card" : "direct";
    track("league_board_opened", { level: data.group.level, rank: data.rank, of: data.group.of, from });
  }, [visible, data]);

  const group = data?.group;
  const duel = data?.duel ?? null;
  const rival = data && duel ? rivalBlocks(data.blocks, duel) : 0;
  const above = group ? levelAbove(group.level) : null;
  const rows = board?.rows ?? [];
  const firstUnplayed = rows.findIndex((r) => r.rank === null);

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-4 px-4 py-6 pb-24">
      <header className="flex items-center gap-2.5">
        <HomeLink />
        {group && visible && (
          <h1 className="mk-title flex min-w-0 items-center gap-2 text-[26px] leading-none">
            <TierHex level={group.level} size={26} />
            <span className="truncate">{leagueTitle(t, group)}</span>
          </h1>
        )}
      </header>

      {card.state === "loading" && address && (
        <div aria-hidden className="h-40 animate-pulse rounded-2xl bg-mk-well" />
      )}

      {card.state === "error" && (
        <div className="mk-flat flex flex-col items-center gap-3 px-4 py-5 text-center text-sm text-mk-sub">
          {t("league.error")}
          <button type="button" onClick={() => setReload((n) => n + 1)} className="mk-btn-ghost px-4">
            {t("league.retry")}
          </button>
        </div>
      )}

      {building && !hidden && (
        <p className="mk-flat px-4 py-5 text-center text-sm text-mk-sub">{t("league.building")}</p>
      )}

      {(!address || (card.state === "ok" && !visible && !hidden && !building)) && (
        <p className="mk-flat px-4 py-5 text-center text-sm text-mk-sub">{t("league.empty")}</p>
      )}

      {data && group && visible && (
        <>
          {group.week.dryRun && (
            <p className="rounded-xl bg-mk-well px-3 py-2 text-center text-xs text-mk-sub">
              {t("league.dryRun")}
            </p>
          )}

          <section className="mk-tile px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="flex items-baseline gap-1.5">
                <span className="mk-num text-[40px] leading-none text-mk-text">{data.rank ?? "-"}</span>
                <span className="text-[15px] text-mk-sub">
                  {t("league.of").replace("{n}", String(group.of))}
                </span>
              </span>
              <span className="text-right text-xs text-mk-sub">
                {left !== null ? t("league.ends").replace("{t}", shortLeft(left) ?? "") : t("league.ended")}
              </span>
            </div>
            {data.rank === null ? (
              <p className="mt-2.5 text-sm font-semibold text-mk-text">{t("league.card.notPlayed")}</p>
            ) : duel ? (
              <>
                <div className="mt-3 flex justify-between gap-2 text-sm font-semibold">
                  <span className="text-mk-orange-text">
                    {t("league.you")} {groupNumber(data.blocks, locale)}
                  </span>
                  <span className="min-w-0 truncate text-mk-rival-text">
                    {duel.name} {groupNumber(rival, locale)}
                  </span>
                </div>
                <div className="mt-1.5 flex h-3.5 overflow-hidden rounded-[7px] border-2 border-mk-block-edge">
                  <i className="bg-mk-orange" style={{ width: `${duelShare(data.blocks, rival) * 100}%` }} />
                  <i className="flex-1 bg-mk-rival" />
                </div>
                <p className="mt-2.5 text-sm leading-snug font-semibold text-mk-text">
                  {duel.kind === "gap"
                    ? (duel.blocks === 1 ? t("league.duel.gap.one") : t("league.duel.gap")).replace(
                        "{n}",
                        String(duel.blocks),
                      )
                    : (duel.blocks === 1 ? t("league.lead.one") : t("league.lead"))
                        .replace("{d}", String(duel.blocks))
                        .replace("{name}", duel.name)}
                </p>
              </>
            ) : null}
          </section>

          <section className="mk-tile overflow-hidden">
            <p className="flex h-8 items-center gap-1.5 bg-mk-guard-tint px-4 text-[13px] font-semibold text-mk-guard-text">
              <Icon name="shield" className="h-4 w-4" />
              {group.podiumMovesUp && above
                ? t("league.podium.up").replace("{next}", levelName(t, above, null))
                : t("league.podium.badge")}
            </p>
            {board ? (
              rows.map((row, i) => (
                <Fragment key={`${row.rank}-${row.name}-${i}`}>
                  {i === 3 && row.rank !== null && (
                    <div aria-hidden className="border-t-2 border-dashed border-mk-sun" />
                  )}
                  {i === firstUnplayed && (
                    <p className="border-b border-mk-line bg-mk-well px-4 py-1.5 text-xs font-semibold text-mk-sub">
                      {t("league.notPlayed")}
                    </p>
                  )}
                  <LeagueRowView
                    row={row}
                    rival={duel?.kind === "gap" && row.rank === duel.place}
                    last={i === rows.length - 1}
                  />
                </Fragment>
              ))
            ) : (
              <div aria-hidden className="h-80 animate-pulse bg-mk-well" />
            )}
          </section>

          <p className="text-center text-xs text-mk-sub">
            {t("league.played")
              .replace("{n}", String(group.played))
              .replace("{of}", String(group.of))}
            {data.rank !== null && ` · ${t("league.you")}: ${blocksLabel(t, data.blocks, locale)}`}
          </p>
        </>
      )}
    </main>
  );
}
