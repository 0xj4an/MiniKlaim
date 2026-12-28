"use client";

import { MkMore } from "@/app/MkMore";
import { LATER_RANK, queuedFetch } from "@/lib/client/apiQueue";
import { Icon } from "@/app/Icon";
import { fetchRetrying503 } from "@/lib/http/fetchRetry";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { track } from "@/lib/analytics";
import { deviceTimeZone, useEnterChallenge } from "@/lib/challenges/useEnterChallenge";
import { useClaimTreasures } from "@/lib/drops/useClaimTreasures";
import { formatPrize } from "@/lib/drops/format";
import { ChallengeComeback } from "@/app/ChallengeComeback";
import { PrizeClaim, type PrizeStatus } from "@/app/ChallengePrize";
import { BadgeClaimPrompt } from "@/app/BadgeClaimPrompt";
import { WinnerCrewOffer } from "@/app/CrewPieces";
import { type FreeTrack, FreeTrackLine } from "@/app/FreeTrackLine";
import { ChallengeReminder } from "@/app/ChallengeReminder";
import { HexAlert, HexRing, Pips } from "@/app/Hex";
import {
  ADD_CASH_URL,
  entryShortfall,
  forgetAddCash,
  formatTokenAmount,
  rememberAddCash,
  takeAddCashReturn,
  wentToAddCash,
} from "@/lib/challenges/addCash";
import { comebackDue } from "@/lib/challenges/comeback";
import { entryStanding } from "@/lib/challenges/standing";
import { useLocale } from "@/lib/i18n";
import { badgeCopy } from "@/lib/onchain/badgeArt";
import { useWallet } from "@/lib/wallet/useWallet";
import {
  Chest,
  Confetti,
  MissionRows,
  Sheet,
  shortLeft,
  useRevealed,
  type HexMissionData,
} from "@/app/ChallengeBits";

type View = {
  id: string;
  title: { en: string; es: string };
  badgeIds: number[];
  /** Conditions counted from the runs of the week. Empty or absent: badges only. */
  missions?: MissionDef[];
  token: Address;
  entryAmount: string;
  winners: number;
  entryClosesAt: string;
  closesAt: string;
  status: string;
  entrants: number;
  /** Entrants holding every badge right now; null or absent when unknown. */
  qualified?: number | null;
  pool: string;
  result: { winners?: string[]; perWinner?: string } | null;
};

type Progress = { id: number; have: number; need: number; metric: string };

type MissionDef =
  | { kind: "runs"; count: number; minBlocks: number }
  | { kind: "bestRun"; blocks: number }
  | { kind: "days"; count: number; minBlocks?: number }
  | { kind: "blocks"; total: number };

/** Shown for a count the server could not give (B101). */
const UNKNOWN_COUNT = "-";
/** Re-reads for a missing player half: 5 s, 10 s, 15 s. */
const PLAYER_RETRY_MS = 5_000;
const PLAYER_RETRY_MAX = 3;

type MissionState = { kind: string; have: number; need: number; done: boolean };

type Previous = View & {
  winnerNames?: { address: string; name: string | null }[];
};


type Payload = {
  challenge: View | null;
  /** Last week's challenge, shown beside a live one. */
  previous?: Previous | null;
  spender?: Address | null;
  approveAmount?: string | null;
  /** Server-side pause on entering. See lib/challenges/paused. */
  entriesPaused?: boolean;
  player?: {
    entered: boolean;
    /** Entered any earlier challenge, from any linked wallet. */
    enteredBefore?: boolean;
    /**
     * Before entering: can the player still meet every mission before the
     * close? `need` days still to play, `left` days remaining. Null: unknown.
     */
    reach?: { ok: boolean; need: number; left: number } | null;
    held: number[];
    /** False when the chain could not be read: `held` is then not a fact. */
    heldKnown?: boolean;
    claimable: number[];
    progress?: Progress[];
    /** Where the player stands on each mission, in order. Null: could not be read. */
    missions?: MissionState[] | null;
    /** B060 free weekly track. Null or absent: this week does not count. */
    free?: FreeTrack | null;
    previous?: {
      entered: boolean;
      won: boolean;
      prize: PrizeStatus | null;
      /** False between the close and the draw: no result to show yet. */
      drawn?: boolean;
    } | null;
    /**
     * This challenge's own prize for the connected wallet, once it is closed
     * and that wallet is among its winners. Null otherwise.
     */
    prize?: PrizeStatus | null;
    allowance: string | null;
    balance: string | null;
  };
};

/**
 * The weekly challenge card: pool, entrants, the badges that qualify and where
 * the player stands on each, and the paid entry. Hidden when no challenge is
 * running or recently closed.
 */
export function WeeklyChallenge({
  compact = false,
}: {
  /** One row (title, pool, chevron) for players with no run yet. */
  compact?: boolean;
} = {}) {
  const { t, locale } = useLocale();
  const { address, isConnecting } = useWallet();
  const [data, setData] = useState<Payload | null>(null);
  const [refresh, setRefresh] = useState(0);
  // Ticks once a minute so the countdown moves and the card flips to
  // "closed" on its own when the deadline passes.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const load = useCallback(() => setRefresh((n) => n + 1), []);
  const [claimAsk, setClaimAsk] = useState<{
    surface: "card" | "sheet";
    n: number;
  } | null>(null);

  // Set by the B101 re-read: that read is not a new view of the card.
  const rereadRef = useRef(false);
  useEffect(() => {
    // Still reconnecting the wallet: the address is a moment away, and the
    // read without it would be thrown away (it went out twice on every Home
    // open, B108).
    if (isConnecting && !address) return;
    let cancelled = false;
    const reread = rereadRef.current;
    rereadRef.current = false;
    const tz = deviceTimeZone();
    const q = address
      ? `?address=${address}${tz ? `&tz=${encodeURIComponent(tz)}` : ""}`
      : "";
    // A deploy's switchover answers 503 for a moment: ask again (MINIKLAIM-3F).
    void fetchRetrying503(`/api/challenges/current${q}`, {
      init: { cache: "no-store" },
      // Below the fold on Home: after the first paint (B108).
      fetchImpl: (u, i) =>
        queuedFetch(String(u), i, {
          priority: "later",
          rank: LATER_RANK.challenge,
        }),
      cancelled: () => cancelled,
    })
      .then((r) => (r.ok ? (r.json() as Promise<Payload>) : null))
      .then((body: Payload | null) => {
        if (cancelled) return;
        // A failed re-read keeps the card already shown: a 503 under load
        // must not make it vanish mid-session (Reviewer on #692). Any other
        // failed read settles as "no challenge", as before.
        if (!body) {
          setData((d) => (reread && d ? d : { challenge: null }));
          return;
        }
        setData(body);
        if (reread) return;
        // Only count a view the player can actually see. This fires from the
        // fetch, which knows a challenge exists but not that the render below
        // hides the card while entries are paused, so from 07:13 UTC on 8 Nov
        // 2026 every home-page load recorded a view of a card nobody was
        // shown: 822 of them before this was caught. The render's condition
        // has to be mirrored here, not assumed.
        if (body.challenge && body.entriesPaused !== true) {
          track("challenge_viewed", {
            challenge: body.challenge.id,
            entered: !!body.player?.entered,
          });
        }
      })
      .catch(() => {
        // Settle as "no challenge" so the placeholder below collapses once
        // instead of pulsing for ever.
        if (!cancelled) setData((d) => d ?? { challenge: null });
      });
    return () => {
      cancelled = true;
    };
  }, [address, isConnecting, refresh]);

  const c = data?.challenge ?? null;
  const allowance = data?.player?.allowance
    ? BigInt(data.player.allowance)
    : null;
  const approveTotal = data?.approveAmount ? BigInt(data.approveAmount) : null;
  const { enter, state, refreshFunds, walletUsdt } = useEnterChallenge({
    address: (address as Address) ?? null,
    challengeId: c?.id ?? null,
    token: c?.token ?? null,
    amount: c ? BigInt(c.entryAmount) : null,
    spender: data?.spender ?? null,
    approveAmount: approveTotal,
    allowance,
    onEntered: load,
  });
  const prize = useClaimTreasures(address ?? null, "challenge");
  // Last week's result sits in a chest until the player opens it, once.
  const [revealed, reveal] = useRevealed(
    data?.previous && data.player?.previous?.entered ? data.previous.id : null,
  );
  const [burst, setBurst] = useState(false);
  const [open, setOpen] = useState(false);
  const closeSheet = useCallback(() => setOpen(false), []);

  // B095: a wallet short of the entry fee gets "you have X, Y more" and
  // MiniPay's add-cash screen instead of an Enter that fails in red.
  const challengeId = c?.id ?? null;
  // The API's read first; after a tap that failed with no funds, the
  // phone's own read can fill in a balance the API did not have.
  const serverShort = c ? entryShortfall(data?.player?.balance, c.entryAmount) : null;
  const shortfall = c
    ? (serverShort ??
      (state === "no-funds" && walletUsdt !== null
        ? entryShortfall(walletUsdt.toString(), c.entryAmount)
        : null))
    : null;
  // Set by the add-cash tap (or found in sessionStorage after MiniPay
  // reloaded the app), cleared once the player enters.
  const afterAddCash = useRef(false);
  // The sheet was opened by a return from add cash (see takeAddCashReturn).
  const [backFromCash, setBackFromCash] = useState(false);
  // The next card read after coming back decides the toast.
  const checkOnBack = useRef(false);
  const [backBalance, setBackBalance] = useState<bigint | null>(null);
  const refreshFundsRef = useRef(refreshFunds);
  useEffect(() => {
    refreshFundsRef.current = refreshFunds;
  });
  useEffect(() => {
    if (!challengeId) return;
    if (wentToAddCash(challengeId)) {
      afterAddCash.current = true;
      checkOnBack.current = true;
    }
    // Back from MiniPay's add cash after a reload: open the sheet, so the
    // player lands on Enter instead of the home screen (17 taps, 2 entries,
    // 12-28). Once per tap.
    if (takeAddCashReturn(challengeId)) {
      track("add_cash_returned", { challenge: challengeId, reload: true });
      queueMicrotask(() => {
        setOpen(true);
        setBackFromCash(true);
      });
    }
    // Any return while the card says "short" reads again, not only after
    // our add-cash link: USDT can arrive by a transfer or a deposit made
    // elsewhere, and a no-funds tap can be RPC lag (Reviewer on #679).
    const onBack = () => {
      if (document.visibilityState !== "visible") return;
      // Back from add cash without a reload: the same landing.
      if (afterAddCash.current && takeAddCashReturn(challengeId)) {
        track("add_cash_returned", { challenge: challengeId, reload: false });
        setOpen(true);
        setBackFromCash(true);
      }
      if (!shortRef.current) return;
      checkOnBack.current = true;
      refreshFundsRef.current();
      load();
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [challengeId, load]);
  const balanceRaw = data?.player?.balance ?? null;
  // Whether the card shows the short state now, for the listeners above.
  const shortRef = useRef(false);
  useEffect(() => {
    shortRef.current = shortfall !== null || state === "no-funds";
  });
  // Opening the sheet on a short card reads again too: Enter must never
  // stay hidden behind an old balance.
  useEffect(() => {
    if (!open || !shortRef.current) return;
    checkOnBack.current = true;
    refreshFundsRef.current();
    load();
  }, [open, load]);
  // A tap that failed with no funds while the balance was unknown: read the
  // card again, so the short state can say how much is there.
  useEffect(() => {
    if (state === "no-funds") load();
  }, [state, load]);
  useEffect(() => {
    if (!checkOnBack.current || !c || balanceRaw === null) return;
    checkOnBack.current = false;
    // Still short: the same state stays, nothing to say.
    if (entryShortfall(balanceRaw, c.entryAmount)) return;
    const have = BigInt(balanceRaw);
    setBackBalance(have);
    refreshFundsRef.current();
  }, [balanceRaw, c]);
  // The cash arrived: bring Enter into view (the sheet can open scrolled
  // above it), so the next tap is the entry.
  const enterRef = useRef<HTMLButtonElement>(null);
  // Still short on the way back: show "X more" with the deposit button
  // whole, instead of the top of the sheet (Design on #875).
  const shortBlockRef = useRef<HTMLDivElement>(null);
  const shortNow = shortfall !== null || state === "no-funds";
  useEffect(() => {
    if (!backFromCash || !open || !shortNow) return;
    const id = window.requestAnimationFrame(() =>
      shortBlockRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
    return () => window.cancelAnimationFrame(id);
  }, [backFromCash, open, shortNow]);
  useEffect(() => {
    if (backBalance === null || !open) return;
    const id = window.requestAnimationFrame(() =>
      enterRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
    return () => window.cancelAnimationFrame(id);
  }, [backBalance, open]);
  // The toast lives 6 s once the sheet shows it: after a reload on the way
  // back the sheet starts closed, and the toast waits for it.
  useEffect(() => {
    if (backBalance === null || !open) return;
    const id = window.setTimeout(() => setBackBalance(null), 6_000);
    return () => window.clearTimeout(id);
  }, [backBalance, open]);
  useEffect(() => {
    if (state !== "entered" || !afterAddCash.current || !challengeId) return;
    afterAddCash.current = false;
    forgetAddCash();
    track("entered_after_add_cash", { challenge: challengeId });
  }, [state, challengeId]);
  const blockedReason: "balance" | "no-funds" | null =
    !c || data?.player?.entered || state === "entered"
      ? null
      : serverShort
        ? "balance"
        : state === "no-funds"
          ? "no-funds"
          : null;
  // B101: the challenge came back without the player's half (the server
  // was slow). Ask again a few times, a little later each time.
  const playerRetries = useRef(0);
  // After the last re-read Enter comes back even without the player's
  // half: the server refuses a second entry, so nobody pays twice.
  const [playerGaveUp, setPlayerGaveUp] = useState(false);
  const needsPlayer = !!address && !!data?.challenge && !data.player;
  useEffect(() => {
    if (!needsPlayer) {
      playerRetries.current = 0;
      return;
    }
    if (playerRetries.current >= PLAYER_RETRY_MAX) return;
    const wait = PLAYER_RETRY_MS * (playerRetries.current + 1);
    const id = window.setTimeout(() => {
      playerRetries.current += 1;
      if (playerRetries.current >= PLAYER_RETRY_MAX) setPlayerGaveUp(true);
      rereadRef.current = true;
      load();
    }, wait);
    return () => window.clearTimeout(id);
    // `refresh`, not `data`: a read that throws leaves data as it was, and
    // the next attempt must still be scheduled (Reviewer on #692).
  }, [needsPlayer, refresh, load]);
  const blockedSeen = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !blockedReason || !challengeId) return;
    const key = `${challengeId}:${blockedReason}`;
    if (blockedSeen.current === key) return;
    blockedSeen.current = key;
    track("challenge_enter_blocked", {
      challenge: challengeId,
      reason: blockedReason,
      balance: balanceRaw ?? "",
    });
  }, [open, blockedReason, challengeId, balanceRaw]);

  // Hold the tile's place until the first answer, so Home does not jump
  // when it lands (B042 H2). No challenge: it collapses once, after that.
  if (!data) return <ChallengeSkeleton compact={compact} />;
  if (!c) return null;
  // Paused: the whole card goes, not just its button. Entering is the only
  // thing it is for, and a challenge you cannot enter is an advert for a
  // disappointment. Nothing is lost by hiding it: `challenge_entered` has
  // never fired, so no one has an entry to come back and check on. The
  // server refuses entry independently, so this is presentation only. See
  // lib/challenges/paused.
  if (data?.entriesPaused === true) return null;
  const entriesOpen =
    now < new Date(c.entryClosesAt).getTime() &&
    now < new Date(c.closesAt).getTime();
  const closed = now >= new Date(c.closesAt).getTime();
  const entered = data?.player?.entered || state === "entered";
  const price = formatPrize(c.token, c.entryAmount, locale);
  // Unknown (read failed) shows the one-tap copy; the hook asks for the approval if it turns out missing.
  const needsApproval = allowance !== null && allowance < BigInt(c.entryAmount);
  const approveLabel = approveTotal
    ? formatPrize(c.token, approveTotal.toString(), locale)
    : price;
  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleString(locale === "es" ? "es-CO" : "en-US", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  const held = new Set(data?.player?.held ?? []);
  const claimable = new Set(data?.player?.claimable ?? []);
  const won =
    !!address && (c.result?.winners ?? []).includes(address.toLowerCase());
  // Paid is not in the draw. Only said when the server told us where the
  // player stands (`data.player`), never from an entry made this second.
  const missionDefs = c.missions ?? [];
  const hasMissions = missionDefs.length > 0;
  const missionState = data?.player?.missions ?? null;
  const missionsLeft = missionState
    ? missionState.filter((m) => !m.done).length
    : missionDefs.length;
  const totalMissions = c.badgeIds.length + missionDefs.length;
  // B101: under load the route can answer the challenge with player null.
  // Then progress is unknown, not zero: someone who paid must never read
  // "0 of 3" as their progress lost.
  const playerMissing = !!address && !data?.player;
  const badgesUnknown = playerMissing || data?.player?.heldKnown === false;
  const missionsUnknown = playerMissing || (hasMissions && missionState === null);
  const progressUnknown = badgesUnknown || missionsUnknown;
  const standing =
    entered &&
    data?.player &&
    data.player.heldKnown !== false &&
    (!hasMissions || missionState !== null)
      ? entryStanding({ badgeIds: c.badgeIds, held, claimable, missionsLeft })
      : null;
  const perWinner = c.result?.perWinner
    ? formatPrize(c.token, c.result.perWinner, locale)
    : null;
  const progress = new Map(
    (data?.player?.progress ?? []).map((p) => [p.id, p]),
  );
  // Distances are kept in meters; show km.
  const amount = (p: Progress, v: number) =>
    p.metric === "bestRunDistance" || p.metric === "lifetimeDistance"
      ? `${Math.floor(v / 100) / 10} km`
      : String(v);
  const prev = data?.previous ?? null;
  const prevMine = data?.player?.previous ?? null;
  const prevPerWinner = prev?.result?.perWinner
    ? formatPrize(prev.token, prev.result.perWinner, locale)
    : null;
  const prevNamed = (prev?.winnerNames ?? [])
    .map((w) => w.name)
    .filter((n): n is string => !!n);
  const prevCount = prev?.result?.winners?.length ?? 0;

  // Only qualified players can win, and the draw stops when they run out
  // (drawWinners), so the line never promises more winners than players.
  const jarLine = t(
    c.entrants <= c.winners
      ? c.entrants === 1
        ? "challenge.jar.all.one"
        : "challenge.jar.all"
      : "challenge.jar",
  )
    .replace("{n}", String(c.entrants))
    .replace("{w}", String(Math.min(c.entrants, c.winners)));

  // B050: a badge the challenge needs that the player has earned but not
  // minted on any linked wallet. One tap opens the usual claim flow.
  const nudgeBadge = closed
    ? undefined
    : c.badgeIds.find((id) => !held.has(id) && claimable.has(id));
  const askClaim = (surface: "card" | "sheet", badgeId: number) => {
    track("challenge_badge_nudge_tapped", { badgeId, surface });
    // One modal at a time: the claim prompt replaces the sheet.
    setOpen(false);
    setClaimAsk((prev) => ({ surface, n: (prev?.n ?? 0) + 1 }));
  };

  const missions: HexMissionData[] = c.badgeIds.map((id) => {
    const status: HexMissionData["status"] = held.has(id)
      ? "held"
      : claimable.has(id)
        ? "claim"
        : "missing";
    const p = status === "missing" ? progress.get(id) : undefined;
    const copy = badgeCopy(id, locale === "es" ? "es" : "en");
    if (badgesUnknown && status === "missing") {
      return {
        id,
        name: copy.name,
        desc: copy.description || undefined,
        status,
        fraction: 0,
        short: UNKNOWN_COUNT,
        unknown: true,
      };
    }
    return {
      id,
      name: copy.name,
      desc: copy.description || undefined,
      status,
      fraction: p ? p.have / p.need : 0,
      short:
        status === "held"
          ? t("challenge.mission.done")
          : status === "claim"
            ? t("challenge.mission.claim")
            : p
              ? `${amount(p, p.have)}/${amount(p, p.need)}`
              : "0",
    };
  });
  const runMissions: HexMissionData[] = missionDefs.map((m, i) => {
    const p = missionState?.[i];
    const need =
      m.kind === "runs" || m.kind === "days"
        ? m.count
        : m.kind === "bestRun"
          ? m.blocks
          : m.total;
    const name =
      m.kind === "runs"
        ? t(m.count === 1 ? "challenge.m.bestRun" : "challenge.m.runs")
            .replace("{n}", String(m.count))
            .replace("{b}", String(m.minBlocks))
        : m.kind === "bestRun"
          ? t("challenge.m.bestRun").replace("{b}", String(m.blocks))
          : m.kind === "days"
            ? m.minBlocks
              ? t(
                  m.count === 1
                    ? "challenge.m.daysMin.one"
                    : "challenge.m.daysMin",
                )
                  .replace("{n}", String(m.count))
                  .replace("{b}", String(m.minBlocks))
              : t(
                  m.count === 1 ? "challenge.m.days.one" : "challenge.m.days",
                ).replace("{n}", String(m.count))
            : t("challenge.m.blocks").replace("{n}", String(m.total));
    return {
      // Negative: never a badge id, so the row key cannot clash with one.
      id: -(i + 1),
      icon: "run" as const,
      name,
      status: p?.done ? ("held" as const) : ("missing" as const),
      fraction: p ? p.have / need : 0,
      short: p?.done
        ? t("challenge.mission.done")
        : missionsUnknown
          ? UNKNOWN_COUNT
          : `${p?.have ?? 0}/${need}`,
      ...(missionsUnknown && !p?.done ? { unknown: true } : {}),
    };
  });
  const heldCount =
    c.badgeIds.filter((id) => held.has(id)).length +
    (missionState?.filter((m) => m.done).length ?? 0);
  // Between the close and the draw there is nothing to open yet.
  const prevDrawn = prevMine?.drawn !== false;
  const resultPending =
    !!prev &&
    !!prevMine?.entered &&
    prevDrawn &&
    ((!revealed && prevMine.prize !== "claimed") ||
      (prevMine.won && prevMine.prize === "claimable"));

  const comeback = comebackDue({
    address: address ?? null,
    entriesOpen,
    entered: !!entered,
    enteredBefore: data?.player?.enteredBefore,
    reachOk: data?.player?.reach?.ok,
    outOfTime: state === "out-of-time",
  });

  return (
    <>
      {comeback && (
        <ChallengeComeback
          challengeId={c.id}
          poolLabel={formatPrize(c.token, c.pool, locale)}
          closesLabel={fmtDate(c.entryClosesAt)}
          onEnter={() => {
            setOpen(true);
            track("challenge_opened", {
              challenge: c.id,
              pending_result: resultPending,
            });
          }}
        />
      )}
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          track("challenge_opened", {
            challenge: c.id,
            pending_result: resultPending,
          });
        }}
        className="mk-tile relative flex w-full items-center gap-3 px-3 py-3 text-left"
      >
        {compact ? (
          <>
            <span
              aria-hidden
              className="-mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-mk-reto-tint"
            >
              <HexRing className="h-[18px] w-4 text-mk-reto-text" />
            </span>
            <span className="min-w-0 flex-1 truncate text-[15px] leading-tight font-semibold whitespace-nowrap text-mk-text">
              {t("challenge.compact.title")}
            </span>
            {c.pool !== "0" && (
              <span className="shrink-0 text-[13px] leading-none whitespace-nowrap text-mk-sub">
                {t("challenge.compact.pool").replace(
                  "{pool}",
                  formatPrize(c.token, c.pool, locale),
                )}
              </span>
            )}
            <svg
              aria-hidden
              viewBox="0 0 20 20"
              className="h-4 w-4 shrink-0 text-mk-sub"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                d="M7.5 4.5 13 10l-5.5 5.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </>
        ) : (
          <>
            <HexRing className="h-7 w-[26px] shrink-0 text-mk-reto-text" />
            <span className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="truncate text-base leading-tight font-semibold text-mk-text">
                {resultPending
                  ? t("challenge.teaser.result")
                  : t("challenge.kicker")}
              </span>
              <span className="flex items-center gap-2">
                {!progressUnknown && (
                  <Pips
                    n={totalMissions}
                    on={heldCount}
                    className="text-mk-reto-text"
                  />
                )}
                <span className="truncate text-[13px] leading-none text-mk-sub">
                  {t("challenge.teaser.count")
                    .replace("{n}", progressUnknown ? UNKNOWN_COUNT : String(heldCount))
                    .replace("{m}", String(totalMissions))}
                </span>
              </span>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1">
              <span className="mk-num text-2xl leading-none text-mk-text">
                {formatPrize(c.token, c.pool, locale)}
              </span>
              <span className="text-[13px] leading-none text-mk-sub">
                {closed
                  ? t("challenge.teaser.closedShort")
                  : entered
                    ? t("challenge.teaser.inShort")
                    : (shortLeft(new Date(c.entryClosesAt).getTime() - now) ?? "")}
              </span>
            </span>
          </>
        )}
        {resultPending && (
          <span
            aria-hidden
            className="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-mk-surface bg-mk-stop"
          />
        )}
      </button>
      {nudgeBadge !== undefined && (
        <div className="mt-2 flex items-center justify-between gap-3 rounded-2xl border border-violet-200 bg-violet-50 py-1 pr-1 pl-3">
          <span className="text-[13px] leading-snug text-zinc-800">
            {t("challenge.nudge.claimBadge").replace(
              "{badge}",
              badgeCopy(nudgeBadge, locale === "es" ? "es" : "en").name,
            )}
          </span>
          <button
            type="button"
            onClick={() => askClaim("card", nudgeBadge)}
            className="inline-flex min-h-11 shrink-0 items-center px-1"
          >
            <span className="rounded-full bg-violet-100 px-2.5 py-1 text-[13px] font-semibold text-reto">
              {t("challenge.mission.claim")}
            </span>
          </button>
        </div>
      )}

      <Sheet
        open={open}
        onClose={closeSheet}
        closeLabel={t("challenge.close")}
        labelledBy="challenge-sheet-title"
      >
        <div className="flex flex-col gap-4">
          {prev && prevMine?.entered && (
            <section
              className={`relative flex flex-col items-center gap-2 overflow-hidden rounded-2xl border px-4 py-3 text-center ${
                !revealed && prevMine.prize !== "claimed"
                  ? "border-mk-reto bg-mk-reto-tint text-mk-reto-text"
                  : prevMine.won
                    ? "border-mk-guard bg-mk-guard-tint text-mk-guard-text"
                    : "border-mk-line bg-mk-surface text-mk-text"
              }`}
            >
              <p className="text-xs font-semibold tracking-wide uppercase opacity-80">
                {t("challenge.prev.kicker").replace(
                  "{title}",
                  locale === "es" ? prev.title.es : prev.title.en,
                )}
              </p>
              {!prevDrawn ? (
                <p className="text-sm">{t("challenge.result.pending")}</p>
              ) : !revealed && prevMine.prize !== "claimed" ? (
                <Chest
                  label={t("challenge.reveal.tap")}
                  onOpen={() => {
                    reveal();
                    setBurst(true);
                    track("challenge_result_revealed", {
                      challenge: prev.id,
                      won: prevMine.won,
                    });
                  }}
                />
              ) : prevMine.won && prevPerWinner ? (
                <>
                  {burst && <Confetti />}
                  <p className="prize-pop text-2xl font-black">
                    <Icon name="cup" className="mr-1.5 inline h-6 w-6 align-[-3px] text-mk-sun-deep" />
                    {t("challenge.prev.won").replace("{amount}", prevPerWinner)}
                  </p>
                  <PrizeClaim
                    challengeId={prev.id}
                    status={prevMine.prize}
                    amount={prevPerWinner}
                    prize={prize}
                    onClaimed={load}
                    after={<WinnerCrewOffer address={address} />}
                  />
                </>
              ) : (
                <p className="prize-pop text-sm">
                  {prevPerWinner && prevCount > 0
                    ? t(
                        prevCount === 1
                          ? "challenge.prev.lost.one"
                          : "challenge.prev.lost",
                      )
                        .replace("{n}", String(prevCount))
                        .replace("{amount}", prevPerWinner)
                    : t("challenge.result.pending")}
                </p>
              )}
            </section>
          )}
          <div className="flex flex-col gap-3">
            <div>
              <h2
                id="challenge-sheet-title"
                className="mk-title text-[1.75rem] text-mk-text"
              >
                {locale === "es" ? c.title.es : c.title.en}
              </h2>
              <p className="mt-1 text-[13px] text-mk-sub">
                {closed
                  ? t("challenge.closedAt").replace(
                      "{date}",
                      fmtDate(c.closesAt),
                    )
                  : t(
                      entriesOpen && !entered
                        ? "challenge.entriesLeft"
                        : "challenge.closesIn",
                    ).replace(
                      "{left}",
                      shortLeft(
                        new Date(
                          entriesOpen && !entered
                            ? c.entryClosesAt
                            : c.closesAt,
                        ).getTime() - now,
                      ) ?? "",
                    )}
              </p>
            </div>
            <div className="flex items-center gap-3 rounded-2xl bg-mk-warn px-4 py-3">
              <HexRing className="h-[33px] w-[30px] shrink-0 text-mk-sun-deep" />
              <div className="min-w-0">
                <p className="mk-num text-[2.5rem] leading-[0.95] text-mk-warn-text">
                  {formatPrize(c.token, c.pool, locale)}
                </p>
                <p className="mt-0.5 text-[13px] leading-tight text-mk-text">
                  {jarLine}
                </p>
              </div>
            </div>
          </div>
          {typeof c.qualified === "number" && c.entrants > 0 && (
            <p className="text-center text-xs text-mk-sub">
              {t(
                hasMissions
                  ? c.entrants === 1
                    ? "challenge.qualifiedMissions.one"
                    : "challenge.qualifiedMissions"
                  : c.entrants === 1
                    ? "challenge.qualified.one"
                    : "challenge.qualified",
              )
                .replace("{n}", String(c.qualified))
                .replace("{m}", String(c.entrants))}
            </p>
          )}
          {prev && !prevMine?.entered && prevCount > 0 && prevPerWinner && (
            <p className="text-[13px] leading-snug text-mk-sub">
              {t(
                prevCount === 1
                  ? "challenge.prev.proof.one"
                  : "challenge.prev.proof",
              )
                .replace("{n}", String(prevCount))
                .replace("{amount}", prevPerWinner)}
              {prevNamed.length > 0 && (
                <>
                  {" "}
                  <span className="font-semibold">
                    {prevNamed
                      .slice(0, 5)
                      .map((n) => `@${n}`)
                      .join(", ")}
                    {prevCount > Math.min(5, prevNamed.length)
                      ? " " +
                        t("challenge.prev.more").replace(
                          "{n}",
                          String(prevCount - Math.min(5, prevNamed.length)),
                        )
                      : ""}
                  </span>
                </>
              )}
            </p>
          )}
          <div className="flex flex-col gap-2">
            <MissionRows
              items={[...missions, ...runMissions]}
              claimLabel={t("challenge.reminder.ctaClaim")}
              badgeLabel={t("challenge.m.badgeChip")}
              onClaim={(id) => askClaim("sheet", id)}
            />
            {hasMissions ? (
              <MkMore
                variant="note"
                line={t("challenge.ruleMissionsShort")}
                more={t("challenge.ruleMissions")}
              />
            ) : (
              <p className="text-center text-[13px] text-mk-sub">
                {t("challenge.rule")}
              </p>
            )}
          </div>

          {data?.player?.free && (
            <FreeTrackLine
              challengeId={c.id}
              free={data.player.free}
              closed={closed}
              showBoth={entriesOpen && !entered}
            />
          )}

          {closed && won && perWinner ? (
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-mk-guard bg-mk-guard-tint px-4 py-3 text-center text-mk-guard-text">
              <p className="text-2xl font-black">
                <Icon name="cup" className="mr-1.5 inline h-6 w-6 align-[-3px] text-mk-sun-deep" />
                {t("challenge.prev.won").replace("{amount}", perWinner)}
              </p>
              <PrizeClaim
                challengeId={c.id}
                status={data?.player?.prize}
                amount={perWinner}
                prize={prize}
                onClaimed={load}
                after={<WinnerCrewOffer address={address} />}
              />
            </div>
          ) : closed ? (
            <p className="text-center text-sm font-medium text-mk-reto-text">
              {c.status === "rolled"
                ? t("challenge.result.rolled")
                : c.result?.winners && perWinner
                  ? t(
                      c.result.winners.length === 1
                        ? "challenge.result.done.one"
                        : "challenge.result.done",
                    )
                      .replace("{n}", String(c.result.winners.length))
                      .replace("{amount}", perWinner)
                  : t("challenge.result.pending")}
            </p>
          ) : entered && standing && standing.state !== "in" ? (
            <div className="flex flex-col rounded-2xl border border-mk-warn-edge bg-mk-warn px-4 py-3 text-left">
              <p className="flex items-start gap-2 text-[15px] leading-snug font-semibold text-mk-warn-text">
                <HexAlert className="mt-0.5 h-[18px] w-5 shrink-0 text-mk-warn-text" />
                <span>
                  {t(
                    hasMissions
                      ? standing.missing === 1
                        ? "challenge.notInYetMissions.one"
                        : "challenge.notInYetMissions"
                      : standing.missing === 1
                        ? "challenge.notInYet.one"
                        : "challenge.notInYet",
                  ).replace("{n}", String(standing.missing))}
                </span>
              </p>
              <p className="mt-1 text-[13px] leading-snug text-mk-warn-text">
                {t(
                  standing.state === "claim"
                    ? standing.missing === 1
                      ? "challenge.reminder.claim.one"
                      : "challenge.reminder.claim"
                    : hasMissions
                      ? standing.missing === 1
                        ? "challenge.reminder.runMissions.one"
                        : "challenge.reminder.runMissions"
                      : standing.missing === 1
                        ? "challenge.reminder.run.one"
                        : "challenge.reminder.run",
                )}
              </p>
              <Link
                href={standing.state === "claim" ? "/me" : "/run"}
                className="mk-btn mk-btn-sm mk-btn-reto mt-2 w-full"
              >
                {t(
                  standing.state === "claim"
                    ? standing.missing === 1
                      ? "challenge.reminder.ctaClaim.one"
                      : "challenge.reminder.ctaClaim"
                    : "challenge.reminder.ctaRun",
                )}
              </Link>
            </div>
          ) : entered ? (
            <p className="rounded-xl bg-mk-reto-tint px-3 py-2.5 text-center text-[15px] font-semibold text-mk-reto-text">
              {t(
                standing
                  ? hasMissions
                    ? "challenge.inDrawMissions"
                    : "challenge.inDraw"
                  : hasMissions
                    ? "challenge.enteredMissions"
                    : "challenge.entered",
              )}
            </p>
          ) : entriesOpen &&
            (state === "out-of-time" || data?.player?.reach?.ok === false) ? (
            // Entries are open all week, but this player can no longer meet
            // every mission before the close: no button, so nobody pays for
            // an entry with no chance. The server refuses it too.
            <div className="flex flex-col items-center gap-1 rounded-2xl border border-mk-warn-edge bg-mk-warn px-4 py-1.5">
              {data?.player?.reach && !data.player.reach.ok ? (
                <MkMore
                  variant="inline"
                  tone="inherit"
                  className="w-full font-semibold text-mk-warn-text"
                  line={t("challenge.outOfTimeLine")}
                  more={t("challenge.outOfTime")
                    .replace("{need}", String(data.player.reach.need))
                    .replace("{left}", String(data.player.reach.left))}
                />
              ) : (
                <p className="text-center text-sm font-semibold text-mk-warn-text">
                  {t("challenge.outOfTimeShort")}
                </p>
              )}
            </div>
          ) : entriesOpen && playerMissing && !playerGaveUp && state === "idle" ? (
            // B101: whether this wallet already entered is unknown for a
            // moment. No Enter until the re-read says, so a player who paid
            // is not shown "Enter" as if they had not.
            <p className="text-center text-sm text-mk-sub">{t("challenge.checking")}</p>
          ) : entriesOpen && address && (shortfall || state === "no-funds") ? (
            // B095: not enough USDT. No red, no dead Enter: what they have,
            // what is missing, and the way to add it. Unknown balance keeps
            // Enter; a tap that then fails with no funds lands here.
            <div ref={shortBlockRef} className="flex flex-col items-center gap-2">
              <p className="text-center text-sm font-semibold text-mk-text">
                {shortfall
                  ? t("challenge.short.have")
                      .replace("{bal}", formatTokenAmount(c.token, shortfall.balance, locale))
                      .replace("{gap}", formatTokenAmount(c.token, shortfall.gap, locale, "up"))
                  : t("challenge.noFunds").replace("{amount}", price)}
              </p>
              <a
                href={ADD_CASH_URL}
                onClick={() => {
                  afterAddCash.current = true;
                  rememberAddCash(c.id);
                  track("add_cash_tapped", { challenge: c.id, balance: balanceRaw ?? "" });
                  track("challenge_add_cash_tapped", { challenge: c.id });
                }}
                className="mk-btn w-full px-6"
              >
                {t("challenge.short.deposit")}
              </a>
              {data?.player?.free && (
                <p className="text-center text-xs text-mk-sub">{t("challenge.short.free")}</p>
              )}
            </div>
          ) : entriesOpen ? (
            <>
              {backBalance !== null && (
                <p
                  role="status"
                  className="rounded-xl bg-mk-guard-tint px-3 py-2 text-center text-sm font-semibold text-mk-guard-text"
                >
                  {t("challenge.short.back").replace(
                    "{bal}",
                    formatTokenAmount(c.token, backBalance, locale),
                  )}
                </p>
              )}
              {address && (
                needsApproval ? (
                  // Amounts stay in the line; the why goes behind the tap.
                  <MkMore
                    variant="note"
                    line={t("challenge.approveWhyShort")
                      .replace("{approve}", approveLabel)
                      .replace("{amount}", price)}
                    more={t("challenge.approveWhy")}
                  />
                ) : (
                  <p className="text-center text-[13px] text-mk-sub">
                    {t("challenge.oneTap").replace("{amount}", price)}
                  </p>
                )
              )}
              <button
                ref={enterRef}
                type="button"
                onClick={() => void enter()}
                disabled={
                  !address || state === "approving" || state === "entering"
                }
                className="mk-btn mk-btn-reto w-full px-6 disabled:opacity-60"
              >
                {state === "approving"
                  ? t("challenge.approving")
                  : state === "entering"
                    ? t("challenge.entering")
                    : needsApproval
                      ? t("challenge.approveEnter").replace("{amount}", price)
                      : t("challenge.enter").replace("{amount}", price)}
              </button>
              {state === "rejected" && (
                <MkMore
                  variant="note"
                  tone="warn"
                  line={t("challenge.approveRejectedShort")}
                  more={t("challenge.approveRejected")
                    .replace("{approve}", approveLabel)
                    .replace("{amount}", price)}
                />
              )}
              {state === "error" && (
                <p className="text-center text-xs text-mk-danger">
                  {t("challenge.failed")}
                </p>
              )}
              {state === "closed" && (
                <p className="text-center text-xs text-mk-danger">
                  {t("challenge.entriesClosed")}
                </p>
              )}
            </>
          ) : (
            <p className="text-center text-xs text-mk-reto-text">
              {t("challenge.entriesClosed")}
            </p>
          )}
        </div>
      </Sheet>
      {/* On the page, never inside the sheet: the sheet already says it, and
          the reminder's backdrop covered the sheet's Close. */}
      {!open && !closed && entered && standing && standing.state !== "in" && (
        <ChallengeReminder
          challengeId={c.id}
          standing={standing}
          missions={hasMissions}
          total={totalMissions}
          closesLabel={fmtDate(c.closesAt)}
        />
      )}
      {claimAsk && (
        <BadgeClaimPrompt
          key={claimAsk.n}
          address={address ?? null}
          enabled
          variant="modal"
          surface={`challenge_${claimAsk.surface}`}
        />
      )}
    </>
  );
}

/**
 * The tile's place while the challenge loads: the same box and lines as the
 * loaded tile with nothing in them, so it lands without moving Home (B098).
 * A fixed 66 px block was 7 px short of the full tile and 10 px over the
 * compact row.
 */
export function ChallengeSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div
      aria-hidden
      className="mk-tile flex w-full animate-pulse items-center gap-3 px-3 py-3"
    >
      {compact ? (
        <span className="-mr-1 h-7 w-7 shrink-0 rounded-lg bg-mk-well" />
      ) : (
        <>
          <span className="h-7 w-[26px] shrink-0" />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="text-base leading-tight">&nbsp;</span>
            <span className="text-[13px] leading-none">&nbsp;</span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1">
            <span className="mk-num text-2xl leading-none">&nbsp;</span>
            <span className="text-[13px] leading-none">&nbsp;</span>
          </span>
        </>
      )}
    </div>
  );
}
