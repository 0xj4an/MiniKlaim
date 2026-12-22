"use client";

import { Icon } from "@/app/Icon";
import { groupNumber } from "@/lib/formatNumber";
import countries from "i18n-iso-countries";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { type TranslationKey, useLocale } from "@/lib/i18n";
import { type ActivityEntry, useActivity } from "@/lib/useActivity";
import { useGlobalStats } from "@/lib/useGlobalStats";
import {
  type LeaderboardEntry,
  type MyRank,
  useLeaderboard,
} from "@/lib/useLeaderboard";
import { useWallet } from "@/lib/wallet/useWallet";
import { ActiveTreasures } from "@/app/ActiveTreasures";
import { CompactBadgeGroups } from "@/app/BadgeGroups";
import { WeeklyChallenge } from "@/app/WeeklyChallenge";
import { LegalFooter } from "@/app/LegalFooter";
import { MoveModeIcon } from "@/app/MoveModeIcon";
import { runMoveMode } from "@/lib/runs/moveMode";
import { topColorForRank, topColorMap } from "@/lib/map/topColors";

// The card's own shape while the chunk loads (B043 K1).
const WorldMap = dynamic(() => import("./WorldMap").then((m) => m.WorldMap), {
  ssr: false,
  loading: () => (
    <div aria-hidden className="flex flex-col gap-1 mk-flat px-4 py-3">
      <div className="mx-auto h-4 w-40 rounded bg-mk-well" />
      <div className="h-80 w-full animate-pulse rounded-2xl bg-mk-well" />
    </div>
  ),
});

/** Five rows in the list's own card while it loads (B043 K1). */
function ListSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-1 mk-flat px-4 py-3">
      <div className="mx-auto mb-1 h-4 w-32 rounded bg-mk-well" />
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="h-11 w-full animate-pulse rounded-xl bg-mk-well" />
      ))}
    </div>
  );
}

export default function CommunityPage() {
  const { address, isConnected } = useWallet();
  const { t } = useLocale();
  const globalStats = useGlobalStats();
  const myAddress = isConnected && address ? address : null;
  const [leaderboardLimit, setLeaderboardLimit] = useState(PAGE_SIZE);
  const [activityLimit, setActivityLimit] = useState(PAGE_SIZE);
  const leaderboard = useLeaderboard(leaderboardLimit, myAddress);
  // Same colors on the map and next to each top-10 name below.
  const topColors = useMemo(
    () => topColorMap(leaderboard?.entries),
    [leaderboard?.entries],
  );
  const activity = useActivity(activityLimit);

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-5 px-4 py-6 pb-24">
      <header className="flex items-center justify-between">
        <Link
          href="/"
          className="mk-tile px-3 py-1.5 text-sm font-semibold text-mk-text"
        >
          ← {t("common.home")}
        </Link>
        <h1 className="mk-title text-2xl">{t("community.title")}</h1>
        <span className="w-16" />
      </header>

      <WeeklyChallenge />

      {!globalStats && (
        <div aria-hidden className="h-14 w-full animate-pulse rounded-2xl bg-mk-well" />
      )}
      {globalStats && (
        <div className="flex justify-center gap-8 text-center">
          <BigStat
            label={t("community.stat.blocksCaptured")}
            value={globalStats.totalHexes}
          />
          <BigStat
            label={
              globalStats.totalPlayers === 1
                ? t("community.stat.player")
                : t("community.stat.players")
            }
            value={globalStats.totalPlayers}
          />
        </div>
      )}

      <WorldMap myAddress={isConnected ? address : null} topColors={topColors} />

      <ActiveTreasures />

      <Leaderboard
        entries={leaderboard?.entries ?? null}
        mine={leaderboard?.me ?? null}
        myAddress={myAddress}
        hasMore={hasMore(leaderboard?.entries, leaderboardLimit)}
        onShowMore={() => setLeaderboardLimit((n) => n + PAGE_SIZE)}
      />

      <ActivityFeed
        entries={activity}
        myAddress={myAddress}
        hasMore={hasMore(activity, activityLimit)}
        onShowMore={() => setActivityLimit((n) => n + PAGE_SIZE)}
      />
      <LegalFooter />
    </main>
  );
}

const PAGE_SIZE = 10;
/** Flags on a leaderboard row. The rest wait in the opened player. */
const FLAG_PREVIEW = 3;
/** Both APIs cap the list at 100 rows. */
const MAX_ROWS = 100;

function hasMore(entries: unknown[] | null | undefined, limit: number) {
  return !!entries && entries.length >= limit && limit < MAX_ROWS;
}

function ShowMoreButton({ onClick }: { onClick: () => void }) {
  const { t } = useLocale();
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-2 self-center rounded-md px-3 py-1 text-xs font-medium text-mk-orange-text hover:bg-mk-well"
    >
      {t("community.showMore")}
    </button>
  );
}

function BigStat({ label, value }: { label: string; value: number }) {
  const { locale } = useLocale();
  return (
    <div className="flex flex-col items-center">
      <span className="mk-num text-[2.25rem] leading-none text-mk-text">
        {groupNumber(value, locale)}
      </span>
      <span className="mt-1 text-xs text-mk-sub">{label}</span>
    </div>
  );
}

function Leaderboard({
  entries,
  mine,
  myAddress,
  hasMore,
  onShowMore,
}: {
  entries: LeaderboardEntry[] | null;
  mine: MyRank | null;
  myAddress: string | null;
  hasMore: boolean;
  onShowMore: () => void;
}) {
  const { t, locale } = useLocale();
  const badgeLocale = locale === "es" ? "es" : "en";
  const [expandedPlayer, setExpandedPlayer] = useState<string | null>(null);

  if (entries === null) return <ListSkeleton />;
  if (!Array.isArray(entries) || entries.length === 0) return null;
  // A linked player shows under their primary wallet, which may not be the
  // one connected right now.
  const meKeys = new Set(
    [myAddress, mine?.address]
      .filter((a): a is string => !!a)
      .map((a) => a.toLowerCase()),
  );
  const showPinned = mine !== null && mine.rank > entries.length;

  return (
    <div className="flex flex-col gap-1 mk-flat px-4 py-3 text-sm">
      <p className="text-center text-xs font-semibold text-mk-sub">
        {t("community.leaderboard.header")}
      </p>
      <p className="mb-1 text-center text-[12px] text-mk-sub">
        {t("community.leaderboard.colors")}
      </p>
      {showPinned && (
        <div className="mb-1 flex flex-col gap-0.5 rounded-md border border-mk-line bg-mk-me-tint px-2 py-1.5">
          <span className="text-[12px] font-semibold uppercase tracking-wide text-mk-orange-text">
            {t("community.myRank")}
          </span>
          <div className="flex items-center gap-2 font-semibold text-mk-text">
            <span className="w-8 text-xs text-mk-orange-text">#{mine.rank}</span>
            <span className="min-w-0 flex-1 truncate">
              {mine.username ? (
                <Link href={`/p/${mine.username}`} className="hover:underline">
                  @{mine.username}
                </Link>
              ) : (
                t("common.anonymous")
              )}
            </span>
            <span className="font-mono text-xs">{mine.hexCount}</span>
          </div>
        </div>
      )}
      {entries.map((e, i) => {
        const fallback = t("common.anonymous");
        const isMe = meKeys.has(e.address.toLowerCase());
        const isExpanded = expandedPlayer === e.address;
        const profileUrl = e.username ? `/p/${e.username}` : null;

        return (
          <div key={e.address} className="flex flex-col gap-1">
            <div
              className={`flex items-center gap-2 ${isMe ? "font-semibold text-mk-text" : "text-mk-sub"}`}
            >
              {i < 3 ? (
                <span className={`mk-rank mk-rank-${i + 1} mr-1`}>{i + 1}</span>
              ) : (
                <span className="w-8 text-xs text-mk-sub">#{i + 1}</span>
              )}
              <TopColorDot rank={i + 1} />

              {/* Player name - clickable */}
              <button
                onClick={() => setExpandedPlayer(isExpanded ? null : e.address)}
                className="flex flex-1 items-center gap-1.5 text-left hover:text-mk-orange-text"
              >
                {e.username ? `@${e.username}` : fallback}
              </button>

              {e.countries.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setExpandedPlayer(isExpanded ? null : e.address)
                  }
                  className="flex items-center gap-0.5"
                  aria-expanded={isExpanded}
                >
                  {e.countries.slice(0, FLAG_PREVIEW).map((country) => (
                    <span key={country} className="text-sm">
                      {getCountryFlag(country)}
                    </span>
                  ))}
                  {e.countries.length > FLAG_PREVIEW && (
                    <span className="text-xs font-semibold text-mk-sub">+</span>
                  )}
                </button>
              )}

              {/* Badges count */}
              {e.badges.length > 0 && (
                <span className="flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-mk-warn px-1.5 py-0.5 text-[12px] font-semibold text-mk-warn-text">
                  <Icon name="badge" className="h-3 w-3" />
                  {e.badges.length}
                </span>
              )}

              {/* Hexes count */}
              <span className="font-mono text-xs font-semibold">
                {e.hexCount}
              </span>
            </div>

            {/* Expanded details */}
            {isExpanded && (
              <div className="ml-8 flex flex-col gap-1.5 rounded-md bg-mk-surface p-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-mk-sub">Blocks:</span>
                  <span className="font-semibold">{e.hexCount}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-mk-sub">Runs:</span>
                  <span className="font-semibold">{e.runCount}</span>
                </div>
                {e.countries.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <span className="text-mk-sub">Countries:</span>
                    <div className="flex flex-wrap gap-1">
                      {e.countries.map((country) => (
                        <span
                          key={country}
                          className="rounded bg-mk-well px-1.5 py-0.5"
                        >
                          {getCountryFlag(country)} {country}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {e.badgeIds && e.badgeIds.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <span className="text-mk-sub">Badges:</span>
                    <CompactBadgeGroups
                      earnedIds={e.badgeIds}
                      locale={badgeLocale}
                    />
                  </div>
                )}
                {profileUrl && (
                  <Link
                    href={profileUrl}
                    className="mt-1 text-center text-mk-orange-text hover:underline"
                  >
                    View full profile →
                  </Link>
                )}
              </div>
            )}
          </div>
        );
      })}
      {hasMore && <ShowMoreButton onClick={onShowMore} />}
    </div>
  );
}

// Helper: Get country flag emoji from ISO3 code
function getCountryFlag(iso3: string): string {
  const iso2 = countries.alpha3ToAlpha2(iso3);
  if (!iso2) return "";
  const codePoints = [...iso2].map((char) => 127397 + char.charCodeAt(0));
  return String.fromCodePoint(...codePoints);
}


function ActivityFeed({
  entries,
  myAddress,
  hasMore,
  onShowMore,
}: {
  entries: ActivityEntry[] | null;
  myAddress: string | null;
  hasMore: boolean;
  onShowMore: () => void;
}) {
  const { t } = useLocale();
  if (entries === null) return <ListSkeleton />;
  if (!Array.isArray(entries) || entries.length === 0) return null;
  const me = myAddress?.toLowerCase() ?? null;
  return (
    <div className="flex flex-col gap-1 mk-flat px-4 py-3 text-sm">
      <p className="mb-1 text-center text-xs text-mk-sub">
        {t("community.activity.header")}
      </p>
      {entries.map((e) => {
        const fallback = t("common.anonymous");
        const isMe = me !== null && e.address.toLowerCase() === me;
        const when = relativeTime(new Date(e.endedAt).getTime(), t);
        return (
          <div
            key={e.id}
            className={`flex items-center gap-2 ${isMe ? "font-medium text-mk-text" : "text-mk-sub"}`}
          >
            <MoveModeIcon mode={runMoveMode(e)} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {e.username ? (
                <Link href={`/p/${e.username}`} className="hover:underline">
                  @{e.username}
                </Link>
              ) : (
                fallback
              )}
            </span>
            {(e.city || e.country) && (
              <span className="flex min-w-0 max-w-[46%] items-center gap-1">
                {e.city && (
                  <span className="min-w-0 truncate text-xs text-mk-sub">
                    {e.city}
                  </span>
                )}
                {e.country && (
                  <span className="shrink-0 text-base leading-none">
                    {getCountryFlag(e.country)}
                  </span>
                )}
              </span>
            )}
            <span className="font-mono text-xs text-mk-sub">
              {e.hexesClaimed}{" "}
              {e.hexesClaimed === 1
                ? t("community.block")
                : t("community.blocks")}
            </span>
            <span className="text-xs text-mk-sub">{when}</span>
          </div>
        );
      })}
      {hasMore && <ShowMoreButton onClick={onShowMore} />}
    </div>
  );
}

function relativeTime(
  timestamp: number,
  t: (key: TranslationKey) => string,
): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  const prefix = t("time.agoPrefix");
  const suffix = t("time.agoSuffix");
  let value: string;
  if (diffSec < 60) {
    value = `${diffSec}${t("time.unit.seconds")}`;
  } else if (diffSec < 3600) {
    value = `${Math.floor(diffSec / 60)}${t("time.unit.minutes")}`;
  } else if (diffSec < 86400) {
    value = `${Math.floor(diffSec / 3600)}${t("time.unit.hours")}`;
  } else {
    value = `${Math.floor(diffSec / 86400)}${t("time.unit.days")}`;
  }
  return `${prefix}${value}${suffix}`;
}

/** The player's map color, for the top 10 only (lib/map/topColors.ts). */
function TopColorDot({ rank }: { rank: number }) {
  const color = topColorForRank(rank);
  if (!color) return <span aria-hidden className="h-2.5 w-2.5 shrink-0" />;
  return (
    <span
      aria-hidden
      className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-mk-surface"
      style={{ backgroundColor: `var(--mk-top-${rank})` }}
    />
  );
}
