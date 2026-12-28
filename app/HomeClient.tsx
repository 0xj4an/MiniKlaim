"use client";

import { Icon } from "@/app/Icon";
import { QuietLink } from "@/app/QuietLink";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/analytics";
import { pendingRef } from "@/lib/client/ref";
import {
  REFERRAL_RETRY_MS,
  REFERRAL_TRIES,
  submitReferral,
} from "@/lib/client/referral";
import { groupNumber } from "@/lib/formatNumber";
import { useFirstVisit } from "@/lib/useFirstVisit";
import { useGlobalStats } from "@/lib/useGlobalStats";
import { useRecoveryNotice } from "@/lib/useRecoveryNotice";
import { RecoveryNotice } from "@/app/RecoveryNotice";
import { useLocale } from "@/lib/i18n";
import { useActiveRun } from "@/lib/wallet/useActiveRun";
import {
  type WalletEnvironment,
  useWalletEnvironment,
} from "@/lib/wallet/environment";
import { LinkExisting } from "@/app/LinkExisting";
import { PendingLink, Spinner } from "@/app/PendingLink";
import { BadgeClaimPrompt } from "@/app/BadgeClaimPrompt";
import { ChallengeSkeleton, WeeklyChallenge } from "@/app/WeeklyChallenge";
import { SettleHold } from "@/app/SettleHold";
import {
  LeagueBuildingLine,
  LeagueCard,
  LeagueCardSkeleton,
} from "@/app/LeagueCard";
import { PendingClaimPrompt } from "@/app/PendingClaimPrompt";
import { NeedCeloNote } from "@/app/NeedCeloNote";
import { ReturnNote } from "@/app/ReturnNote";
import { type Losses, useLosses } from "@/app/LossNotice";
import { HexAlert, HexCheck, HexDot, HexMinus } from "@/app/Hex";
import { LogoWordmark } from "@/app/Logo";
import { TerritoryMini } from "@/app/TerritoryMini";
import { StreakCard } from "@/app/StreakCard";
import { NoticeStack } from "@/app/NoticeStack";
import { needsFirstName } from "@/lib/wallet/fetchUser";
import { HomeInviteButton } from "@/app/CrewPieces";
import { showHomeInvite } from "@/lib/crew/view";
import type { UseUser } from "@/lib/wallet/useUser";
import { useUser } from "@/lib/wallet/useUser";
import { type UserStats, useUserStatsState } from "@/lib/wallet/useUserStats";
import { NAMED_COOKIE } from "@/lib/namedCookie";
import { useWallet } from "@/lib/wallet/useWallet";

export function HomeClient({
  namedHint = false,
  leagueBuilding = false,
}: {
  namedHint?: boolean;
  /** This week's leagues are being built (server, same for everyone). */
  leagueBuilding?: boolean;
}) {
  const {
    address,
    isConnected,
    isConnecting,
    isMiniPay,
    isWrongChain,
    isSwitchingChain,
    connect,
    switchToCelo,
  } = useWallet();

  const userInfo = useUser(isConnected ? address : null);
  const { user, status: userStatus } = userInfo;
  const { active: activeRun, isLoading: activeLoading } = useActiveRun(
    isConnected && !isWrongChain ? address : null,
  );
  const globalStats = useGlobalStats();
  const { showOnboarding, dismiss } = useFirstVisit();
  const { showRecovery, dismiss: dismissRecovery } = useRecoveryNotice(
    user ?? null,
  );
  const { t, locale } = useLocale();
  const env = useWalletEnvironment();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setMounted(true));
  }, []);
  const named = mounted && isConnected && !isWrongChain && !!user?.username;
  // Remember that this browser has a named player, so the server renders the
  // returning-player home (small logo, no tagline) on the next open.
  useEffect(() => {
    if (!named) return;
    const had = document.cookie.includes(`${NAMED_COOKIE}=1`);
    document.cookie = `${NAMED_COOKIE}=1; path=/; max-age=31536000; samesite=lax`;
    // First time on this browser: re-render the server part now, so the
    // tagline gives way to the player's card without waiting for a reload.
    if (!had) router.refresh();
  }, [named, router]);

  // A player who came from a shared link: tell the server who sent them,
  // once, after the welcome and as soon as the wallet is connected. Not
  // only once it has a name: a new player gets the name after the first
  // run, often away from Home, and never-named players were never sent
  // (0 of 7 referral landings saved by 12-25, B016-share-2).
  const walletReady = mounted && isConnected && !isWrongChain;
  // A 403 (owner key not issued yet), a 5xx or no network keeps the ref:
  // try again a few times in this open, further apart each time, instead of
  // waiting for the next app load (B113).
  const referralSentRef = useRef(false);
  const referralTriesRef = useRef(0);
  const referralTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [referralRetry, setReferralRetry] = useState(0);
  useEffect(() => {
    if (!walletReady || showOnboarding || !address || referralSentRef.current) return;
    referralSentRef.current = true;
    void submitReferral(address).then((done) => {
      if (done) return;
      referralTriesRef.current += 1;
      if (referralTriesRef.current >= REFERRAL_TRIES) return;
      referralTimerRef.current = setTimeout(() => {
        referralSentRef.current = false;
        setReferralRetry((n) => n + 1);
      }, REFERRAL_RETRY_MS * referralTriesRef.current);
    });
  }, [walletReady, showOnboarding, address, referralRetry]);
  useEffect(
    () => () => {
      if (referralTimerRef.current) clearTimeout(referralTimerRef.current);
    },
    [],
  );

  // Auto-navigate to /run once the wallet is ready after the user tapped the
  // sign-in CTA. Skips the intermediate "Run" button-tap so the whole flow
  // is a single "Sign in to run" action. Only fires when the user explicitly
  // initiated the connect, so returning to home after a run does not bounce
  // them straight back into /run.
  const pendingRunRef = useRef(false);
  const requestSignInAndRun = () => {
    pendingRunRef.current = true;
    connect();
  };
  useEffect(() => {
    if (!pendingRunRef.current) return;
    if (isConnected && !isWrongChain && user?.username) {
      pendingRunRef.current = false;
      router.push("/run");
    }
  }, [isConnected, isWrongChain, user?.username, router]);

  // The band shows the player as soon as the server knows this browser has
  // one (the cookie), so nothing jumps when the wallet connects.
  // The hint holds until the wallet and its profile have answered: dropped at
  // mount, it flashed the newcomer's tagline and start tile for the half
  // second the profile took, then the player's home again (B098, CLS 0.19).
  const holdingHint =
    namedHint &&
    (!mounted ||
      isConnecting ||
      (isConnected &&
        !isWrongChain &&
        (userStatus === "idle" || userStatus === "loading")));
  const showPlayer = named || holdingHint;
  // Read for any signed-in wallet, so a player with no run yet is known as
  // one (B103); everything else on Home still shows them only once named.
  const { stats: walletStats, settled: walletStatsSettled } = useUserStatsState(
    mounted && isConnected && !isWrongChain ? (address ?? null) : null,
  );
  const stats = named ? walletStats : null;
  const statsSettled = named ? walletStatsSettled : false;
  const showChallenge = walletStats ? walletStats.totalRuns > 0 : showPlayer;
  const { losses, clear: clearLosses } = useLosses(
    named ? (address ?? null) : null,
  );

  return (
    <>
      {/* The outage notice comes first: a returning player whose name is
          gone needs that explained before anything else on the screen. */}
      {showRecovery ? (
        <RecoveryNotice onClose={dismissRecovery} />
      ) : (
        showOnboarding && (
          <OnboardingModal
            onClose={dismiss}
            canRun={isMiniPay || (isConnected && !isWrongChain)}
            onRun={() => router.push("/run")}
          />
        )
      )}

      <header className="mk-band w-full">
        <div
          className={`mx-auto w-full max-w-md px-4 pt-4 ${showPlayer ? "pb-14" : "pb-12"}`}
        >
          <div
            className={`flex items-center justify-between gap-3 ${showPlayer ? "min-h-11" : ""}`}
          >
            <LogoWordmark height={20} tone="white" />
            {named && user?.username && (
              <QuietLink
                href="/me"
                className="inline-flex min-h-11 min-w-0 items-center truncate text-sm font-semibold text-white"
              >
                @{user.username}
              </QuietLink>
            )}
          </div>
          {showPlayer ? (
            <>
              <h1 className="sr-only">{t("home.tagline")}</h1>
              <PlayerNumbers stats={stats} />
            </>
          ) : (
            <>
              <h1 className="mk-title mt-5 text-[2.125rem] text-balance text-white">
                {t("home.tagline")}
              </h1>
              <p className="mt-2 min-h-5 text-sm text-white">
                {globalStats && (
                  <>
                    <span className="font-semibold">
                      {groupNumber(globalStats.totalHexes, locale)}
                    </span>{" "}
                    {t("home.stats.blocks")},{" "}
                    <span className="font-semibold">
                      {groupNumber(globalStats.totalPlayers, locale)}
                    </span>{" "}
                    {globalStats.totalPlayers === 1
                      ? t("home.stats.player")
                      : t("home.stats.players")}
                  </>
                )}
              </p>
            </>
          )}
        </div>
      </header>

      {/* `relative` with no z-index: it has to paint over the band it
          overlaps, but a z-index here would trap the sheets and modals that
          open from inside it (the challenge sheet, the claim prompts) under
          the bottom bar. */}
      <div className="relative mx-auto -mt-9 flex w-full max-w-md flex-col items-center gap-3 px-4">
        {showPlayer && (
          <LandCard
            stats={stats}
            losses={losses}
            onGo={() => {
              track("loss_notice_action", { action: "go" });
              clearLosses();
            }}
          />
        )}

        <div
          className={
            showPlayer
              ? "flex w-full flex-col items-center"
              : "mk-tile flex w-full flex-col items-center px-4 py-5 text-center"
          }
        >
          {mounted && !holdingHint ? (
            <PrimaryCTA
              isConnected={isConnected}
              isConnecting={isConnecting}
              isMiniPay={isMiniPay}
              isWrongChain={isWrongChain}
              isSwitchingChain={isSwitchingChain}
              askName={needsFirstName(userStatus, user)}
              userInfo={userInfo}
              offerLink={!!walletStats && walletStats.totalRuns > 0}
              showInvite={showHomeInvite({
                lastRunAt: user?.lastRunAt,
                hasActiveRun: activeRun !== null,
                totalRuns: walletStats?.totalRuns ?? null,
              })}
              reserveName={
                !namedHint &&
                !isWrongChain &&
                (!isConnected ||
                  userStatus === "idle" ||
                  userStatus === "loading")
              }
              lastRunAt={user?.lastRunAt ?? null}
              hasActiveRun={activeRun !== null}
              activeLoading={activeLoading}
              env={env}
              connect={requestSignInAndRun}
              switchToCelo={switchToCelo}
            />
          ) : (
            <CtaWait
              text={
                mounted && isConnecting ? t("home.cta.signingIn") : undefined
              }
              nameLine={!showPlayer}
            />
          )}
        </div>

        <SettleHold
          // A new player is held too while the server says leagues are
          // being built: their league may still answer "none".
          hold={showPlayer || leagueBuilding}
          ready={mounted && !holdingHint && (!named || statsSettled)}
          placeholder={
            <div aria-hidden className="flex w-full flex-col items-center gap-3">
              {leagueBuilding ? <LeagueBuildingLine /> : <LeagueCardSkeleton />}
              {showPlayer && <ChallengeSkeleton />}
              {showPlayer && <PairSkeleton />}
            </div>
          }
        >
          {mounted && (
            <NoticeStack>
              <BadgeClaimPrompt
                address={address ?? null}
                enabled={isConnected && !isWrongChain && !!user?.username}
                variant="card"
                surface="home"
              />
              <NeedCeloNote
                address={address ?? null}
                enabled={isConnected && !isWrongChain}
              />
              <StreakCard
                stats={stats}
                enabled={isConnected && !isWrongChain && !!user?.username}
              />
            </NoticeStack>
          )}

          {mounted ? (
            <LeagueCard
              address={isConnected && !isWrongChain ? (address ?? null) : null}
              showResult={!showOnboarding}
              reserve={showPlayer}
              buildingHint={leagueBuilding}
            />
          ) : leagueBuilding ? (
            <LeagueBuildingLine />
          ) : (
            showPlayer && <LeagueCardSkeleton />
          )}

          {/* A player with no run yet sees no challenge at all (B103): the
              welcome and the CTA send them to the map first, not to a paid
              entry. Unknown stats count as no run, unless this browser had a
              named player, whose card keeps its place. */}
          {showChallenge &&
            (mounted ? <WeeklyChallenge /> : <ChallengeSkeleton />)}

          {named && stats && stats.totalRuns > 0 ? (
            <PlayerPair stats={stats} />
          ) : (named && !statsSettled) || holdingHint ? (
            // Same height as the pair, so Home does not jump when it lands.
            <PairSkeleton />
          ) : null}
        </SettleHold>

        {mounted && (
          <div className="settle-after contents">
            <PendingClaimPrompt
              address={address ?? null}
              enabled={isConnected && !isWrongChain}
            />
          </div>
        )}
      </div>
    </>
  );
}

/**
 * The player's three numbers on the orange band: blocks, world rank and
 * streak. Dashes hold their place until the stats arrive, so the band is its
 * final height from the first paint.
 */
function PlayerNumbers({ stats }: { stats: UserStats | null }) {
  const { t, locale } = useLocale();
  const n = (v: number | undefined) =>
    typeof v === "number" ? groupNumber(v, locale) : "-";
  const cells: [string, string][] = [
    [n(stats?.hexesOwned), t("me.stat.blocks")],
    [stats && stats.rank > 0 ? `#${n(stats.rank)}` : "-", t("home.card.rank")],
    [
      n(stats?.streak),
      stats?.streak === 1 ? t("me.stat.dayStreak") : t("me.stat.daysStreak"),
    ],
  ];
  return (
    <QuietLink href="/me" className="mt-4 flex gap-5 text-left text-white">
      {cells.map(([value, label]) => (
        <span key={label} className="flex min-w-0 flex-col">
          <span className="mk-num text-[2.5rem] leading-[0.95]">{value}</span>
          <span className="mt-0.5 text-[13px] leading-tight">{label}</span>
        </span>
      ))}
    </QuietLink>
  );
}

/**
 * The player's land beside whatever there is to say about it: blocks taken
 * while they were away, with the way to take them back, or how far it
 * reaches. The raid notice used to be a card of its own further down; here
 * it sits next to the thing it is about.
 */
function LandCard({
  stats,
  losses,
  onGo,
}: {
  stats: UserStats | null;
  losses: Losses | null;
  onGo: () => void;
}) {
  const { t, locale } = useLocale();
  const count = (
    key: "home.land.cities" | "home.land.countries",
    value: number,
  ) =>
    t(value === 1 ? `${key}.one` : key).replace(
      "{n}",
      groupNumber(value, locale),
    );
  let title: string;
  let line: string | null;
  let action: { href: string; label: string; onClick?: () => void } | null;
  if (losses) {
    title = "";
    line = null;
    action = {
      href: "/run",
      label: t(losses.captured > 0 ? "home.losses.go" : "home.losses.goDefend"),
      onClick: onGo,
    };
  } else if (stats && stats.hexesOwned === 0) {
    title = t("home.land.empty");
    line = t("home.land.emptyHint");
    action = null;
  } else {
    title = t("home.land.title");
    line = stats
      ? [
          stats.cityCount > 0
            ? count("home.land.cities", stats.cityCount)
            : null,
          stats.countryCount > 0
            ? count("home.land.countries", stats.countryCount)
            : null,
        ]
          .filter(Boolean)
          .join(", ")
      : null;
    action = { href: "/me", label: t("home.land.see") };
  }

  return (
    <div
      role={losses ? "status" : undefined}
      className={`mk-tile flex w-full items-center gap-3 p-2 pr-3 text-left ${losses ? "mk-tile-alert" : ""}`}
    >
      <QuietLink
        href="/me"
        aria-label={t("home.land.title")}
        className="relative shrink-0"
      >
        <TerritoryMini
          cells={stats?.mini?.cells}
          className="mk-well block h-[84px] w-[104px]"
        />
        {/* Blocks gone from the land, on the land they went from. */}
        {losses && losses.captured > 0 && (
          <span className="mk-num border-mk-surface bg-mk-rival absolute -top-1.5 -left-1.5 flex min-h-7 min-w-7 items-center justify-center rounded-full border-2 px-1.5 text-[15px] leading-none text-white">
            -{losses.captured > 999 ? "999+" : losses.captured}
          </span>
        )}
      </QuietLink>
      <div className="min-w-0 flex-1">
        {losses ? (
          <LossLines losses={losses} />
        ) : (
          <>
            <p className="text-mk-text text-[15px] leading-tight font-semibold">
              {title}
            </p>
            <p className="text-mk-sub mt-0.5 line-clamp-2 min-h-4 text-[13px] leading-tight">
              {line}
            </p>
          </>
        )}
        {action && (
          <QuietLink
            href={action.href}
            onClick={action.onClick}
            className="mk-btn mk-btn-sm mk-btn-ghost mt-2 px-4"
          >
            {action.label}
          </QuietLink>
        )}
      </div>
    </div>
  );
}

/**
 * What other players did while the player was away, one line per kind of
 * thing: blocks taken, and levels knocked off blocks the player still
 * holds. Each line names who did it.
 *
 * It was one line, "@a 2, @b 1, 5 attacks": the names went with the blocks
 * only, and "attacks" did not say that a level was lost or to whom
 * (0xj4an, 23 Nov 2026).
 */
function LossLines({ losses }: { losses: Losses }) {
  const { t, locale } = useLocale();
  const plural = (
    key: "home.losses.captured" | "home.losses.levels",
    value: number,
  ) =>
    t(value === 1 ? `${key}.one` : key).replace(
      "{n}",
      groupNumber(value, locale),
    );
  const who = (kind: "captured" | "attacked") => {
    const did = losses.by.filter((p) => p[kind] > 0);
    const named = did.slice(0, 2).map((p) => {
      const name = p.username ? `@${p.username}` : t("common.anonymous");
      return `${name} ${groupNumber(p[kind], locale)}`;
    });
    const others = did.length - named.length;
    return [
      ...named,
      others > 0 ? t("home.losses.more").replace("{n}", String(others)) : null,
    ]
      .filter(Boolean)
      .join(", ");
  };
  const rows = [
    {
      key: "captured",
      n: losses.captured,
      title: plural("home.losses.captured", losses.captured),
      by: who("captured"),
      icon: (
        <HexDot className="text-mk-rival-text mt-[3px] h-3.5 w-3.5 shrink-0" />
      ),
    },
    {
      key: "attacked",
      n: losses.attacked,
      title: plural("home.losses.levels", losses.attacked),
      by: who("attacked"),
      icon: <HexMinus className="text-mk-sub mt-[3px] h-3.5 w-3.5 shrink-0" />,
    },
  ].filter((row) => row.n > 0);
  return (
    <>
      <p className="text-mk-orange-text text-[13px] leading-tight font-semibold">
        {t("home.losses.title")}
      </p>
      <ul className="mt-1 flex flex-col gap-1.5">
        {rows.map((row) => (
          <li key={row.key} className="flex items-start gap-1.5">
            {row.icon}
            <span className="min-w-0 flex-1">
              <span className="text-mk-text block text-[15px] leading-tight font-semibold">
                {row.title}
              </span>
              {row.by && (
                <span className="text-mk-sub mt-0.5 block text-[13px] leading-tight">
                  {row.by}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Two numbers the band has no room for: the best route and how many. */
function PlayerPair({ stats }: { stats: UserStats }) {
  const { t, locale } = useLocale();
  const cells: [string, string][] = [
    [groupNumber(stats.bestRunHexes, locale), t("home.pair.bestRun")],
    [groupNumber(stats.totalRuns, locale), t("home.pair.runs")],
  ];
  return (
    <div className="grid w-full grid-cols-2 gap-3 text-left">
      {cells.map(([value, label]) => (
        <div key={label} className="mk-flat px-3 py-2.5">
          <span className="mk-num text-mk-text block text-2xl leading-none">
            {value}
          </span>
          <span className="text-mk-sub mt-1 block text-[13px] leading-tight">
            {label}
          </span>
        </div>
      ))}
    </div>
  );
}

function MovementModes() {
  const { t } = useLocale();
  return (
    <p
      className="text-mk-sub flex items-center justify-center gap-3"
      aria-label={t("home.modes.label")}
    >
      <Icon name="foot" className="h-6 w-6" />
      <Icon name="bike" className="h-6 w-6" />
      <Icon name="moto" className="h-6 w-6" />
      <Icon name="car" className="h-6 w-6" />
      <Icon name="plane" className="h-6 w-6" />
    </p>
  );
}

/**
 * The start button's place while the wallet connects: the button's own
 * height, with what is happening in it when there is something to say, so
 * the button lands without moving anything (B098).
 */
function CtaWait({
  text,
  nameLine = false,
}: {
  text?: string;
  nameLine?: boolean;
}) {
  return (
    <div className="flex w-full flex-col items-center gap-3">
      <p
        aria-hidden={text ? undefined : true}
        className="bg-mk-well text-mk-sub flex min-h-14 w-full items-center justify-center rounded-[0.875rem] px-4 text-sm"
      >
        {text}
      </p>
      {nameLine && <NameLineSpace />}
    </div>
  );
}

/** The height of the "name later" link under the start button. */
function NameLineSpace() {
  return (
    <span aria-hidden className="invisible py-1 text-sm">
      &nbsp;
    </span>
  );
}

const ONBOARDING_STEPS = [
  {
    icon: "pin",
    title: "onboarding.step1.title",
    body: "onboarding.step1.body",
  },
  {
    icon: "me",
    title: "onboarding.step2.title",
    body: "onboarding.step2.body",
  },
  {
    icon: "crown",
    title: "onboarding.step3.title",
    body: "onboarding.step3.body",
  },
] as const;

function OnboardingModal({
  onClose,
  canRun,
  onRun,
}: {
  onClose: () => void;
  /** A wallet is there (MiniPay or connected): the button opens the map. */
  canRun: boolean;
  onRun: () => void;
}) {
  const { t } = useLocale();
  const closeWith = (via: "cta" | "backdrop") => {
    // Outside MiniPay with no wallet the button only closes: the CTA tile
    // underneath is the sign-in, which is the first step to the map.
    const to = via === "cta" && canRun ? "run" : "home";
    track("onboarding_completed", {
      via,
      to,
      ref: pendingRef() !== null,
    });
    onClose();
    if (to === "run") onRun();
  };
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
      onClick={() => closeWith("backdrop")}
    >
      <div
        className="bg-mk-surface mx-6 flex w-full max-w-sm flex-col gap-5 rounded-2xl p-6 text-left shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-center">
          <h2 className="mk-title text-mk-text text-2xl text-balance">
            {t("onboarding.title")}
          </h2>
          <p className="text-mk-sub mt-1 text-[15px]">{t("home.tagline")}</p>
        </div>
        {/* One row per idea: a tile and two short lines, read top to bottom.
            The old list was centered text beside numbers in another
            typeface, which read as three paragraphs rather than three steps. */}
        <ol className="flex flex-col gap-4">
          {ONBOARDING_STEPS.map((step) => (
            <li key={step.title} className="flex items-start gap-3">
              <span
                aria-hidden
                className="bg-mk-me-tint text-mk-orange-text flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              >
                <Icon name={step.icon} className="h-6 w-6" />
              </span>
              <span className="min-w-0">
                <span className="text-mk-text block text-sm font-semibold">
                  {t(step.title)}
                </span>
                <span className="text-mk-sub block text-[13px] leading-snug">
                  {t(step.body)}
                </span>
              </span>
            </li>
          ))}
        </ol>
        <button onClick={() => closeWith("cta")} className="mk-btn w-full px-6">
          {t("onboarding.start.capture")}
        </button>
      </div>
    </div>
  );
}

function PrimaryCTA({
  isConnected,
  isConnecting,
  isMiniPay,
  isWrongChain,
  isSwitchingChain,
  askName,
  userInfo,
  showInvite,
  offerLink,
  reserveName,
  lastRunAt,
  hasActiveRun,
  activeLoading,
  env,
  connect,
  switchToCelo,
}: {
  isConnected: boolean;
  isConnecting: boolean;
  isMiniPay: boolean;
  isWrongChain: boolean;
  isSwitchingChain: boolean;
  /**
   * The server said this wallet has no name yet. False while loading or
   * when it never answered: a named player must not be offered a first name.
   */
  askName: boolean;
  /** The player's profile, for Invite and its name step (B016-share-3). */
  userInfo: UseUser;
  /** Invite beside Capture: from the first finished run (showHomeInvite). */
  showInvite: boolean;
  /** The "already play on another wallet" link, only once they have run. */
  offerLink: boolean;
  /**
   * The wallet or its profile is still loading on a browser with no named
   * player: most such wallets turn out to have no name, so the waiting
   * states keep the name link's line (B098). Only those states and the
   * start button read it; the sign-in button for a browser wallet does not.
   */
  reserveName: boolean;
  lastRunAt: string | null;
  hasActiveRun: boolean;
  /**
   * The active-run check has not answered: the button keeps its place with
   * no text, so it reads "Capture" or "Keep capturing" once, not one then
   * the other (B098).
   */
  activeLoading: boolean;
  env: WalletEnvironment;
  connect: () => void;
  switchToCelo: () => void;
}) {
  const { t } = useLocale();

  const showAutoSpinner =
    isConnecting && (env === "minipay" || env === "farcaster" || isMiniPay);
  if (showAutoSpinner) {
    return <CtaWait text={t("home.cta.signingIn")} nameLine={reserveName} />;
  }

  if (!isConnected) {
    if (isMiniPay || env === "minipay") {
      return (
        <CtaWait
          text={t("home.env.minipay.connecting")}
          nameLine={reserveName}
        />
      );
    }
    if (env === "telegram-webview") {
      return <TelegramBrowserBlock />;
    }
    if (env === "mobile-no-wallet" || env === "desktop-no-wallet") {
      return <NoWalletBlock isMobile={env === "mobile-no-wallet"} />;
    }
    return (
      <div className="flex w-full flex-col items-center gap-3">
        <button onClick={connect} className="mk-btn mk-btn-ink w-full px-6">
          {t("home.cta.signIn")}
        </button>
        <MovementModes />
      </div>
    );
  }

  if (isWrongChain) {
    return (
      <div className="border-mk-warn-edge bg-mk-warn flex w-full flex-col gap-2 rounded-2xl border px-5 py-4 text-left">
        <p className="text-mk-warn-text flex items-start gap-2 text-sm">
          <HexAlert className="text-mk-warn-text mt-0.5 h-[18px] w-5 shrink-0" />
          {isSwitchingChain
            ? t("home.cta.switching")
            : t("home.cta.wrongNetwork")}
        </p>
        <button
          onClick={switchToCelo}
          disabled={isSwitchingChain}
          className="mk-btn mk-btn-sm w-full px-6 disabled:opacity-60"
        >
          {t("home.cta.switchChain")}
        </button>
      </div>
    );
  }

  if (askName) {
    // Capture first, name after. The name used to be a gate on another
    // screen: of 1,576 players who picked one in 14 days, 720 never opened
    // the map (PostHog, to 23 Nov 2026). The first block is the reason to
    // want a name on it, so the block comes first.
    return (
      <div className="flex w-full flex-col items-center gap-3">
        <CaptureRow label={t("home.cta.start")} userInfo={userInfo} invite={showInvite} />
        <QuietLink
          href="/me"
          className="text-mk-orange-text py-1 text-sm font-semibold underline"
        >
          {t("home.cta.nameLater")}
        </QuietLink>
        {/* Not before the first run (B103): that session is for the map.
            The code path stays on the profile, under "More". */}
        {offerLink && <LinkExisting />}
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <CaptureRow
        label={
          activeLoading
            ? "\u00a0"
            : hasActiveRun
              ? // "Seguir capturando" wraps in a half-width button.
                showInvite && userInfo.user?.username
                ? t("home.cta.continueShort")
                : t("home.cta.continue")
              : t("home.cta.start")
        }
        userInfo={userInfo}
        // A server that never answered may hide a name: no Invite then.
        invite={showInvite && !!userInfo.user?.username}
      />
      <ReturnNote lastRunAt={lastRunAt} hasActiveRun={hasActiveRun} />
      {reserveName && <NameLineSpace />}
    </div>
  );
}

/**
 * Capture, and Invite beside it at the same width (B016-share-3). Capture
 * stays the solid primary; Invite is the secondary. Both branches of
 * PrimaryCTA draw this as their first child, so saving a name in Invite's
 * sheet (which flips askName) keeps the sheet open on to the invite.
 */
function CaptureRow({
  label,
  userInfo,
  invite,
}: {
  label: string;
  userInfo: UseUser;
  invite: boolean;
}) {
  const start = (
    <PendingLink href="/run" className="mk-btn min-h-14 w-full min-w-0 px-3 text-[1.375rem]">
      {(pending) => <StartLabel pending={pending} label={label} />}
    </PendingLink>
  );
  return (
    <div className={invite ? "grid w-full grid-cols-2 gap-3" : "flex w-full"}>
      {start}
      {invite && (
        <HomeInviteButton
          userInfo={userInfo}
          className="mk-btn mk-btn-ghost min-h-14 w-full min-w-0 gap-2 px-3 text-[1.375rem]"
        />
      )}
    </div>
  );
}

/**
 * The start button's text, swapped for "Opening the map" with a spinner from
 * the tap until /run arrives (B097). Same button, same height: nothing moves.
 */
function StartLabel({ pending, label }: { pending: boolean; label: string }) {
  const { t } = useLocale();
  if (!pending) return <>{label}</>;
  return (
    <>
      <Spinner />
      <span>{t("home.cta.opening")}</span>
    </>
  );
}

/** Copies this page's link; shows a tick for 2 s. Primary: it is the one action. */
function CopyLinkButton() {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (typeof window === "undefined") return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      className="mk-btn mk-btn-sm mt-1 w-full gap-2 px-6"
    >
      {copied && <HexCheck className="h-[18px] w-5 text-white" />}
      {copied ? t("home.env.telegram.copied") : t("home.env.telegram.copy")}
    </button>
  );
}

function TelegramBrowserBlock() {
  const { t } = useLocale();

  return (
    <div className="border-mk-warn-edge bg-mk-warn flex w-full flex-col gap-2 rounded-2xl border px-5 py-4 text-left">
      <p className="text-mk-warn-text flex items-start gap-2 mk-title">
        <HexAlert className="text-mk-warn-text mt-1 h-[18px] w-5 shrink-0" />
        {t("home.env.telegram.h")}
      </p>
      <p className="text-mk-warn-text text-sm">{t("home.env.telegram.body")}</p>
      <CopyLinkButton />
    </div>
  );
}

function NoWalletBlock({ isMobile }: { isMobile: boolean }) {
  const { t } = useLocale();
  const host =
    typeof window !== "undefined"
      ? `${window.location.host}${window.location.pathname}`
      : "www.miniklaim.fun";
  const mmDeepLink = `https://metamask.app.link/dapp/${host}`;
  return (
    <div className="flex w-full flex-col items-center gap-3 text-center">
      <p className="text-mk-text mk-title">
        {t(isMobile ? "home.env.noWallet.h" : "home.env.desktop.h")}
      </p>
      <p className="text-mk-sub text-sm">
        {t(isMobile ? "home.env.noWallet.body" : "home.env.desktop.body")}
      </p>
      {!isMobile && <CopyLinkButton />}
      {isMobile && (
        <a href={mmDeepLink} className="mk-btn mk-btn-sm px-6">
          {t("home.env.noWallet.openMm")}
        </a>
      )}
      <a
        href="https://metamask.io/download/"
        target="_blank"
        rel="noopener noreferrer"
        className="text-mk-sub hover:text-mk-text inline-flex min-h-11 items-center text-sm underline"
      >
        {t("home.env.noWallet.installMm")}
      </a>
      {isMobile && (
        <p className="text-mk-sub text-xs">{t("home.env.noWallet.minipay")}</p>
      )}
    </div>
  );
}

/** The pair's frame at its loaded height. */
function PairSkeleton() {
  return (
    <div aria-hidden className="grid w-full grid-cols-2 gap-3">
      <div className="bg-mk-well h-16 animate-pulse rounded-2xl" />
      <div className="bg-mk-well h-16 animate-pulse rounded-2xl" />
    </div>
  );
}
