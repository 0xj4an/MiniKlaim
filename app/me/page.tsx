"use client";

import { MkMore } from "@/app/MkMore";
import { fetchRetrying503 } from "@/lib/http/fetchRetry";
import { HomeLink } from "@/app/HomeLink";
import { ThemeSettings } from "./ThemeSettings";
import Link from "next/link";
import { MoveModeIcon } from "@/app/MoveModeIcon";
import { BadgeGroups } from "@/app/BadgeGroups";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import countries from "i18n-iso-countries";
import en from "i18n-iso-countries/langs/en.json";
import es from "i18n-iso-countries/langs/es.json";
import { useLocale } from "@/lib/i18n";
import { isMoveMode, moveMode } from "@/lib/runs/moveMode";

countries.registerLocale(en);
countries.registerLocale(es);
import { BadgeClaimPrompt } from "@/app/BadgeClaimPrompt";
import { LinkWallet } from "@/app/LinkWallet";
import { NftSection } from "@/app/me/NftSection";
import { RewardsSection } from "@/app/me/RewardsSection";
import { CrewSection } from "@/app/me/CrewSection";
import { TreasuresSection } from "@/app/me/TreasuresSection";
import {
  evaluateBadges,
  type EvaluatedBadge,
} from "@/lib/onchain/badgeCatalog";
import { type Balance, useBalances } from "@/lib/wallet/useBalances";
import { inviteCodeOpen, needsFirstName } from "@/lib/wallet/fetchUser";
import { useUser } from "@/lib/wallet/useUser";
import { useUserRuns } from "@/lib/wallet/useUserRuns";
import {
  type UserStats,
  useUserStatsState,
} from "@/lib/wallet/useUserStats";
import { fixedNumber, groupNumber } from "@/lib/formatNumber";
import { useWallet } from "@/lib/wallet/useWallet";
import { type TokenSymbol } from "@/lib/tokens";
import { useGeoSummary } from "@/lib/wallet/useGeoSummary";
import { LegalFooter } from "@/app/LegalFooter";
import { InviteCodeField } from "@/app/me/InviteCodeField";
import { UsernameBlock } from "@/app/me/UsernameBlock";

// The card's own shape while the chunk loads, so the badges below do not
// drop 300 px when the map arrives (B043 M1).
const TerritoryMap = dynamic(
  () => import("./TerritoryMap").then((m) => m.TerritoryMap),
  { ssr: false, loading: () => <MapCardSkeleton /> },
);

function MapCardSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-1 mk-flat px-4 py-3">
      <div className="mx-auto h-4 w-32 rounded bg-mk-well" />
      <div className="h-60 w-full animate-pulse rounded-2xl bg-mk-well" />
    </div>
  );
}

/**
 * The page's final shape while stats load: stat row, map, badges. Nothing
 * else renders below the name until stats answer, so the wallet link, More
 * and the footer no longer flash at the top and fall away (B043 M1, CLS 0.9).
 */
function MeSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="h-16 w-full animate-pulse rounded-2xl bg-mk-well" />
      <div className="h-[284px] w-full animate-pulse rounded-2xl bg-mk-well" />
      <div className="h-48 w-full animate-pulse rounded-2xl bg-mk-well" />
    </div>
  );
}

export default function MePage() {
  const { address, isConnected, isWrongChain, disconnect, isMiniPay } =
    useWallet();
  // The wallet is only known in the browser. The server has no connection of
  // its own, and wagmi's config lives at module scope, so one visitor's
  // connected state could be rendered into another visitor's HTML: /me came
  // back with the "pick a name" form for anonymous requests and React threw
  // a hydration error (#418) on every load, 14 players on 26-27 Oct. Nothing
  // wallet-dependent renders until mount, the same gate the home screen uses.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setMounted(true));
  }, []);
  const { t } = useLocale();
  const userInfo = useUser(isConnected ? address : null);
  const { stats, settled: statsSettled } = useUserStatsState(
    isConnected && !isWrongChain ? address : null,
  );
  // Wrong chain asks nothing, so it has nothing to wait for.
  const statsReady = statsSettled || isWrongChain;
  // No run yet, or not known yet: the first session is about the first run.
  const firstRunPending = !stats || stats.totalRuns === 0;
  const [moreOpen, setMoreOpen] = useState(false);
  // A player with no name yet sees only the name field: zeros, an empty map
  // and 55 locked badges are noise before the one step that matters.
  const naming = isConnected && needsFirstName(userInfo.status, userInfo.user);
  // B093: a player who already holds blocks sees them first, and the name is
  // the next step under the map. With no blocks the name is all there is.
  // Backend says while "who invited you?" can still be answered (through
  // the player's 2nd run day, once, not in a crew).
  const inviteOpen = inviteCodeOpen(userInfo.status, userInfo.user);
  // No invite field while the name is being picked: two name fields at once
  // read as one (0 of 42 saves, 2027-01-01). Once the name is saved on this
  // visit, "Did a friend invite you?" shows as a link under it.
  const [justNamed, setJustNamed] = useState(false);
  if (naming && !justNamed) setJustNamed(true);
  const namingWithBlocks =
    naming && !!stats && !isWrongChain && stats.hexesOwned > 0;
  const recentRuns = useUserRuns(
    isConnected && !isWrongChain ? address : null,
    50,
  );
  const geoSummary = useGeoSummary(
    isConnected && !isWrongChain ? address : null,
  );
  const balances = useBalances(address, isConnected && !isWrongChain);

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-5 px-4 py-6 pb-24">
      <header className="flex items-center justify-between">
        <HomeLink />
        <h1 className="mk-title text-2xl">{t("me.title")}</h1>
        <button
          onClick={() => window.location.reload()}
          aria-label={t("me.refresh")}
          className="flex h-11 w-16 items-center justify-end rounded-md text-mk-sub"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 12a9 9 0 1 1-9-9" />
            <polyline points="21 3 21 9 15 9" />
          </svg>
        </button>
      </header>

      {mounted && !isConnected && (
        <p className="text-center text-sm text-mk-sub">
          {t("me.signInPrompt.before")}{" "}
          <Link href="/" className="text-mk-orange-text underline">
            {t("me.signInPrompt.link")}
          </Link>{" "}
          {t("me.signInPrompt.after")}
        </p>
      )}

      {mounted && isConnected && (
        <>
          {/* While stats load, a nameless player waits for them, so the name
          field does not jump down under the map once they come in. */}
          {naming && statsReady && !namingWithBlocks ? (
            // The name step, then who invited them: one left-aligned column,
            // same field sizes (Design on #874).
            <section className="flex w-full flex-col gap-1">
              <p className="text-sm text-mk-sub">{t("me.username.pick")}</p>
              <UsernameBlock userInfo={userInfo} inCard />
              <p className="text-[13px] text-mk-sub">{t("me.naming.hint")}</p>
            </section>
          ) : (
            !naming && (
              <div className="flex flex-col items-center gap-1">
                <UsernameBlock userInfo={userInfo} />
                {/* A new player names who invited them, when the link did not make it. */}
                {inviteOpen && address && (
                  <div className={`w-full max-w-sm ${justNamed ? "mt-1" : "mt-4"}`}>
                    <InviteCodeField address={address} collapsed={justNamed} />
                  </div>
                )}
              </div>
            )
          )}

          {naming && !namingWithBlocks && !statsReady ? (
            <MeSkeleton />
          ) : namingWithBlocks && stats ? (
            <>
              <MeStatsRow stats={stats} />
              {address && <TerritoryMap address={address} />}
              <section className="mk-tile flex flex-col gap-1 p-4">
                <h2 className="mk-title text-[1.25rem] leading-tight text-mk-text">
                  {t("me.naming.cardTitle")}
                </h2>
                <p className="mb-2 text-sm text-pretty text-mk-sub">
                  {t("me.naming.cardBody")}
                </p>
                <UsernameBlock userInfo={userInfo} inCard />
              </section>
            </>
          ) : naming ? null : !statsReady ? (
            <MeSkeleton />
          ) : (
            <>
              {stats && !isWrongChain && <MeStatsRow stats={stats} />}

              {stats && !isWrongChain && stats.totalRuns === 0 && (
                <Link
                  href="/run"
                  className="mk-btn self-center px-8"
                >
                  {t("me.firstRoute")}
                </Link>
              )}

              {/* Decided from stats before paint: no blocks, no map card. */}
              {address && stats && !isWrongChain && stats.hexesOwned > 0 && (
                <TerritoryMap address={address} />
              )}

              {stats && !isWrongChain && (
                <>
                  <Achievements stats={stats} />
                  <BadgeClaimPrompt
                    address={address ?? null}
                    surface="me"
                    enabled={isConnected && !isWrongChain}
                  />
                  <TreasuresSection address={address ?? null} />
                  <RewardsSection address={address ?? null} />
                  <CrewSection
                    address={address ?? null}
                    username={userInfo.user?.username ?? null}
                  />
                </>
              )}

              {recentRuns && recentRuns.length > 0 && (
                <RunsList runs={recentRuns} />
              )}

              {/* Countries and cities are part of what the player has, not
              a setting: they stay in the open, where they were before the
              profile was shortened (0xj4an, 23 Nov 2026). */}
              {!isWrongChain &&
                geoSummary &&
                (geoSummary.byCountry.length > 0 ||
                  geoSummary.byCity.length > 0) && (
                  <GeoSummarySection summary={geoSummary} />
                )}

              {/* Before the first run the link panel is not offered up front
              (B103): it waits in "More", for a player moving to this phone. */}
              {!firstRunPending && <LinkWallet address={address ?? null} />}

              {/* The rarely needed sections sit behind one row, so the profile
              does not run two more screens past the wallet link. They open
              inside the same card as the row, not as cards of their own. */}
              {!isWrongChain && (
                <details
                  className="group flex flex-col mk-flat"
                  onToggle={(e) => setMoreOpen(e.currentTarget.open)}
                >
                  <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-medium text-mk-text [&::-webkit-details-marker]:hidden">
                    {t("me.more")}
                    <svg
                      aria-hidden
                      viewBox="0 0 24 24"
                      className="h-4 w-4 text-mk-sub transition-transform group-open:rotate-180"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    >
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </summary>
                  <div className="flex flex-col divide-y divide-mk-line border-t border-mk-line">
                    {firstRunPending && (
                      <LinkWallet address={address ?? null} inList open={moreOpen} />
                    )}
                    {stats && <NftSection address={address ?? null} />}
                    {balances && <BalancesCard balances={balances} />}
                  </div>
                </details>
              )}
            </>
          )}

          {(naming || statsReady) && <ThemeSettings />}

          {!isMiniPay && (naming || statsReady) && (
            <button
              onClick={disconnect}
              className="mt-2 self-center text-xs text-mk-sub underline hover:text-mk-sub"
            >
              {t("me.signOut")}
            </button>
          )}
        </>
      )}
      {mounted && (!isConnected || naming || statsReady) && <LegalFooter />}
    </main>
  );
}

function BigStat({ label, value }: { label: string; value: number }) {
  // Grouped like the home card's numbers: "25,637", not "25637".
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

/** Blocks, runs and streak, with best run and rank under them. */
function MeStatsRow({ stats }: { stats: UserStats }) {
  const { t, locale } = useLocale();
  return (
    <>
      <div className="flex justify-center gap-8 text-center">
        <BigStat
          label={t(stats.hexesOwned === 1 ? "me.stat.block" : "me.stat.blocks")}
          value={stats.hexesOwned}
        />
        <BigStat
          label={t(stats.totalRuns === 1 ? "me.stat.run" : "me.stat.runs")}
          value={stats.totalRuns}
        />
        <BigStat
          label={
            stats.streak === 1
              ? t("me.stat.dayStreak")
              : t("me.stat.daysStreak")
          }
          value={stats.streak}
        />
      </div>

      {(stats.bestRunHexes > 0 || stats.hexesOwned > 0) && (
        <div className="flex flex-wrap justify-center gap-x-6 gap-y-1 text-xs text-mk-sub">
          {stats.bestRunHexes > 0 && (
            <span>
              {t("me.bestRun.label")}{" "}
              <span className="font-semibold text-mk-text">
                {groupNumber(stats.bestRunHexes, locale)}{" "}
                {t(
                  stats.bestRunHexes === 1
                    ? "me.bestRun.suffix.one"
                    : "me.bestRun.suffix",
                )}
              </span>
            </span>
          )}
          {stats.hexesOwned > 0 && (
            <span>
              {t("me.rank.before")}{" "}
              <span className="font-semibold text-mk-text">
                #{stats.rank}
              </span>{" "}
              {t("me.rank.after")}
            </span>
          )}
        </div>
      )}
    </>
  );
}

const ACHIEVEMENTS_CACHE_KEY = "miniklaim.unlockedBadges";

function Achievements({ stats }: { stats: UserStats }) {
  const { t, locale } = useLocale();
  const achievements = evaluateBadges(stats, locale);
  const unlockedCount = achievements.filter((a) => a.unlocked).length;
  const [newlyUnlocked, setNewlyUnlocked] = useState<EvaluatedBadge | null>(
    null,
  );
  // Which badges this week's challenge asks for, to tag their groups. An
  // extra; on any failure the badges simply show without the tag.
  const [challengeIds, setChallengeIds] = useState<number[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetchRetrying503("/api/challenges/current", { cancelled: () => cancelled })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          body: {
            challenge?: { badgeIds?: number[]; status?: string } | null;
            entriesPaused?: boolean;
          } | null,
        ) => {
          if (cancelled || !body?.challenge) return;
          if (body.challenge.status !== "open" || body.entriesPaused) return;
          setChallengeIds(body.challenge.badgeIds ?? []);
        },
      )
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const unlockedNow = achievements
      .filter((a) => a.unlocked)
      .map((a) => String(a.onchainId));
    let prev: string[] = [];
    try {
      const raw = window.localStorage.getItem(ACHIEVEMENTS_CACHE_KEY);
      if (raw) prev = JSON.parse(raw) as string[];
    } catch {
      // ignore corrupted cache
    }
    const fresh = unlockedNow.filter((k) => !prev.includes(k));
    if (fresh.length > 0) {
      const first = achievements.find((a) => String(a.onchainId) === fresh[0]);
      if (first) {
        queueMicrotask(() => setNewlyUnlocked(first));
        window.setTimeout(() => setNewlyUnlocked(null), 4000);
      }
    }
    try {
      window.localStorage.setItem(
        ACHIEVEMENTS_CACHE_KEY,
        JSON.stringify(unlockedNow),
      );
    } catch {
      // ignore quota
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlockedCount]);

  return (
    <>
      <div id="badges" className="flex scroll-mt-4 flex-col gap-1 mk-flat px-4 py-3 text-sm">
        <p className="mb-1 text-center text-xs text-mk-sub">
          {t("me.badges.header")} {unlockedCount} {t("me.badges.of")}{" "}
          {achievements.length}
        </p>
        <BadgeGroups
          badges={achievements}
          locale={locale}
          challengeIds={challengeIds}
          challengeLabel={t("badge.inChallenge")}
        />
      </div>
      {newlyUnlocked && (
        <div className="fixed top-4 left-1/2 z-50 -translate-x-1/2 rounded-full bg-mk-ink px-5 py-3 text-sm text-mk-on-ink shadow-2xl">
          <span className="text-mk-orange-text">{t("me.badges.toast")}</span>{" "}
          <span className="font-semibold">{newlyUnlocked.name}</span>
        </div>
      )}
    </>
  );
}

function GeoSummarySection({
  summary,
}: {
  summary: {
    byCountry: Array<{ country: string; count: number }>;
    byCity: Array<{ country: string; city: string; count: number }>;
  };
}) {
  const { t, locale } = useLocale();
  const [expandedCountries, setExpandedCountries] = useState<Set<string>>(
    new Set(),
  );

  const citiesMap = new Map<string, Array<{ city: string; count: number }>>();
  for (const item of summary.byCity) {
    if (!citiesMap.has(item.country)) {
      citiesMap.set(item.country, []);
    }
    citiesMap.get(item.country)!.push({ city: item.city, count: item.count });
  }

  const toggleCountry = (countryCode: string) => {
    const newSet = new Set(expandedCountries);
    if (newSet.has(countryCode)) {
      newSet.delete(countryCode);
    } else {
      newSet.add(countryCode);
    }
    setExpandedCountries(newSet);
  };

  return (
    <div className="flex flex-col gap-2 mk-flat px-4 py-3 text-sm">
      <p className="mb-1 text-center text-xs text-mk-sub">
        {t("me.geo.header")}
      </p>
      <div className="flex flex-col gap-2">
        {summary.byCountry.map((country) => {
          const cities = citiesMap.get(country.country) ?? [];
          const isExpanded = expandedCountries.has(country.country);
          return (
            <div key={country.country} className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-base">
                    {getCountryFlag(country.country)}
                  </span>
                  <span className="text-xs font-semibold text-mk-text">
                    {getCountryNameSimple(country.country, locale)}
                  </span>
                  {cities.length > 0 && (
                    <button
                      onClick={() => toggleCountry(country.country)}
                      className="text-mk-sub hover:text-mk-sub"
                      aria-label={
                        isExpanded
                          ? t("me.geo.hideCities")
                          : t("me.geo.showCities")
                      }
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        className={`transition-transform ${isExpanded ? "rotate-180" : ""}`}
                      >
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>
                  )}
                </div>
                <span className="font-mono text-xs font-semibold text-mk-text">
                  {groupNumber(country.count, locale)}
                </span>
              </div>
              {isExpanded && cities.length > 0 && (
                <div className="ml-6 flex flex-col gap-0.5">
                  {cities.map((city) => (
                    <div
                      key={city.city}
                      className="flex items-center justify-between text-[13px]"
                    >
                      <span className="text-mk-sub">{city.city}</span>
                      <span className="font-mono text-mk-text">
                        {groupNumber(city.count, locale)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RunsList({
  runs,
}: {
  runs: Array<{
    id: string;
    startedAt: string;
    endedAt: string | null;
    hexesClaimed: number;
    distanceMeters: number;
    moveMode?: string | null;
    topCity: string | null;
    topCountry: string | null;
  }>;
}) {
  const { t, locale } = useLocale();
  const [visibleCount, setVisibleCount] = useState(5);
  const visible = runs.slice(0, visibleCount);
  const hasMore = visibleCount < runs.length;
  return (
    <div className="flex flex-col gap-1 mk-flat px-4 py-3 text-sm">
      <p className="mb-2 text-center text-xs text-mk-sub">
        {t("me.runs.header")}
      </p>
      {visible.map((run) => {
        const start = new Date(run.startedAt);
        // The app's language, not the phone's: ES chosen on an English
        // phone read "Dec 22, 04:04 AM" (QA, PR 595).
        const dateLabel = start.toLocaleString(locale, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
        const durationSec = run.endedAt
          ? (new Date(run.endedAt).getTime() - start.getTime()) / 1000
          : 0;
        const duration = run.endedAt
          ? formatDuration(durationSec * 1000)
          : t("me.runs.running");
        const mode = isMoveMode(run.moveMode)
          ? run.moveMode
          : moveMode(run.distanceMeters, durationSec);
        const distLabel =
          run.distanceMeters >= 1000
            ? `${fixedNumber(run.distanceMeters / 1000, locale, 2)} km`
            : `${groupNumber(run.distanceMeters, locale)} m`;

        const hasLocation = run.topCity || run.topCountry;
        const cityName = run.topCity || null;
        const countryName = run.topCountry
          ? getCountryNameSimple(run.topCountry, locale)
          : null;
        const flag = run.topCountry ? getCountryFlag(run.topCountry) : null;

        return (
          <div
            key={run.id}
            className={`flex flex-col gap-0.5 border-b border-mk-line pb-2 ${hasMore ? "" : "last:border-0 last:pb-0"}`}
          >
            {/* Date on its own line, then the run on a right-aligned line,
                the same on every row so a long run never crosses the edge. */}
            <div className="flex flex-col gap-0.5 text-xs">
              <span className="whitespace-nowrap text-mk-sub">{dateLabel}</span>
              <div className="flex items-center justify-end gap-x-2 whitespace-nowrap">
                <span className="font-mono text-mk-sub">{duration}</span>
                <span className="font-mono text-mk-sub">{distLabel}</span>
                {mode && (
                  <MoveModeIcon mode={mode} className="text-mk-sub" />
                )}
                <span className="font-mono font-semibold text-mk-text">
                  {groupNumber(run.hexesClaimed, locale)}{" "}
                  {run.hexesClaimed === 1
                    ? t("me.runs.block")
                    : t("me.runs.blocks")}
                </span>
              </div>
            </div>
            {hasLocation && (
              <div className="flex items-center gap-1 text-[13px] text-mk-sub">
                {flag && <span className="text-sm">{flag}</span>}
                <span>
                  {cityName && countryName && `${cityName}, ${countryName}`}
                  {cityName && !countryName && cityName}
                  {!cityName && countryName && countryName}
                </span>
              </div>
            )}
          </div>
        );
      })}
      {hasMore && (
        <button
          type="button"
          data-runs-more="5"
          onClick={() =>
            setVisibleCount((count) => Math.min(count + 5, runs.length))
          }
          className="mt-2 flex min-h-11 w-full items-center justify-center gap-1 rounded-lg border border-mk-line bg-mk-surface text-xs font-medium text-mk-sub"
        >
          {t("stats.countries.showMore")}
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      )}
    </div>
  );
}

function BalancesCard({
  balances,
}: {
  balances: {
    USDm: Balance | null;
    USDC: Balance | null;
    USDT: Balance | null;
  };
}) {
  const { t } = useLocale();
  return (
    <div className="flex flex-col gap-1 px-4 py-3 text-sm">
      <p className="text-center text-xs text-mk-sub">
        {t("me.wallet.header")}
      </p>
      <MkMore
        variant="note"
        className="mb-1"
        line={t("me.wallet.subtitleShort")}
        more={t("me.wallet.subtitle")}
      />
      <BalanceRow symbol="USDm" balance={balances.USDm} />
      <BalanceRow symbol="USDC" balance={balances.USDC} />
      <BalanceRow symbol="USDT" balance={balances.USDT} />
    </div>
  );
}

function BalanceRow({
  symbol,
  balance,
}: {
  symbol: TokenSymbol;
  balance: Balance | null;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-0.5 font-mono text-xs">
      <span className="text-mk-sub">{symbol}</span>
      <span className="text-mk-text">
        {balance ? formatAmount(balance.formatted) : "..."}
      </span>
    </div>
  );
}

/** "6 h 19 min", "36 min" or "45 s": a length of time, never a clock time. */
function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec} s`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin} min`;
  return `${Math.floor(totalMin / 60)} h ${totalMin % 60} min`;
}

function formatAmount(formatted: string): string {
  const n = Number(formatted);
  if (!Number.isFinite(n)) return formatted;
  if (n === 0) return "0.00";
  if (n < 0.01) return "<0.01";
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getCountryFlag(code: string): string {
  if (code.length === 3) {
    const iso2 = countries.alpha3ToAlpha2(code);
    if (iso2) {
      const codePoints = [...iso2].map((char) => 127397 + char.charCodeAt(0));
      return String.fromCodePoint(...codePoints);
    }
  }
  return "";
}

function getCountryNameSimple(
  code: string,
  locale: "en" | "es" = "en",
): string {
  const name = countries.getName(code, locale, { select: "official" });
  return name || code;
}
