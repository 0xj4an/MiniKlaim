"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Address } from "viem";
import { track } from "@/lib/analytics";
import { deviceTimeZone, useEnterChallenge } from "@/lib/challenges/useEnterChallenge";
import { useClaimTreasures } from "@/lib/drops/useClaimTreasures";
import { formatPrize } from "@/lib/drops/format";
import { ChallengeComeback } from "@/app/ChallengeComeback";
import { PrizeClaim, type PrizeStatus } from "@/app/ChallengePrize";
import { BadgeClaimPrompt } from "@/app/BadgeClaimPrompt";
import { ChallengeReminder } from "@/app/ChallengeReminder";
import { HexAlert, HexRing, Pips } from "@/app/Hex";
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

type MissionState = { kind: string; have: number; need: number; done: boolean };

type Previous = View & {
  winnerNames?: { address: string; name: string | null }[];
};

/** MiniPay's add-cash screen, scoped to the token the entry is paid in. */
const ADD_CASH_URL = "https://link.minipay.xyz/add_cash?tokens=USDT";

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
export function WeeklyChallenge() {
  const { t, locale } = useLocale();
  const { address } = useWallet();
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

  useEffect(() => {
    let cancelled = false;
    const tz = deviceTimeZone();
    const q = address
      ? `?address=${address}${tz ? `&tz=${encodeURIComponent(tz)}` : ""}`
      : "";
    void fetch(`/api/challenges/current${q}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { challenge: null }))
      .then((body: Payload) => {
        if (cancelled) return;
        setData(body);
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
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [address, refresh]);

  const c = data?.challenge ?? null;
  const allowance = data?.player?.allowance
    ? BigInt(data.player.allowance)
    : null;
  const approveTotal = data?.approveAmount ? BigInt(data.approveAmount) : null;
  const { enter, state } = useEnterChallenge({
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
        ? t("challenge.m.runs")
            .replace("{n}", String(m.count))
            .replace("{b}", String(m.minBlocks))
        : m.kind === "bestRun"
          ? t("challenge.m.bestRun").replace("{b}", String(m.blocks))
          : m.kind === "days"
            ? m.minBlocks
              ? t("challenge.m.daysMin")
                  .replace("{n}", String(m.count))
                  .replace("{b}", String(m.minBlocks))
              : t("challenge.m.days").replace("{n}", String(m.count))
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
        : `${p?.have ?? 0}/${need}`,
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
        <HexRing className="h-7 w-[26px] shrink-0 text-reto" />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="truncate text-base leading-tight font-semibold text-zinc-900">
            {resultPending
              ? t("challenge.teaser.result")
              : t("challenge.kicker")}
          </span>
          <span className="flex items-center gap-2">
            <Pips
              n={totalMissions}
              on={heldCount}
              className="text-reto"
            />
            <span className="truncate text-[13px] leading-none text-zinc-500">
              {t("challenge.teaser.count")
                .replace("{n}", String(heldCount))
                .replace("{m}", String(totalMissions))}
            </span>
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="mk-num text-2xl leading-none text-gold">
            {formatPrize(c.token, c.pool, locale)}
          </span>
          <span className="text-[13px] leading-none text-zinc-500">
            {closed
              ? t("challenge.teaser.closedShort")
              : entered
                ? t("challenge.teaser.inShort")
                : (shortLeft(new Date(c.entryClosesAt).getTime() - now) ?? "")}
          </span>
        </span>
        {resultPending && (
          <span
            aria-hidden
            className="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-white bg-red-500"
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
                  ? "border-violet-200 bg-violet-50 text-violet-950"
                  : prevMine.won
                    ? "border-emerald-300 bg-emerald-50 text-emerald-950"
                    : "border-zinc-200 bg-white text-zinc-800"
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
                    🎉{" "}
                    {t("challenge.prev.won").replace("{amount}", prevPerWinner)}
                  </p>
                  <PrizeClaim
                    challengeId={prev.id}
                    status={prevMine.prize}
                    amount={prevPerWinner}
                    prize={prize}
                    onClaimed={load}
                  />
                </>
              ) : (
                <p className="prize-pop text-sm">
                  {prevPerWinner && prevCount > 0
                    ? t("challenge.prev.lost")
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
                className="mk-title text-[1.75rem] text-zinc-900"
              >
                {locale === "es" ? c.title.es : c.title.en}
              </h2>
              <p className="mt-1 text-[13px] text-zinc-500">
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
            <div className="flex items-center gap-3 rounded-2xl bg-amber-100 px-4 py-3">
              <HexRing className="h-[33px] w-[30px] shrink-0 text-gold" />
              <div className="min-w-0">
                <p className="mk-num text-[2.5rem] leading-[0.95] text-gold">
                  {formatPrize(c.token, c.pool, locale)}
                </p>
                <p className="mt-0.5 text-[13px] leading-tight text-zinc-800">
                  {jarLine}
                </p>
              </div>
            </div>
          </div>
          {typeof c.qualified === "number" && c.entrants > 0 && (
            <p className="text-center text-xs text-zinc-600">
              {t(
                hasMissions
                  ? c.entrants === 1
                    ? "challenge.qualifiedMissions.one"
                    : "challenge.qualifiedMissions"
                  : "challenge.qualified",
              )
                .replace("{n}", String(c.qualified))
                .replace("{m}", String(c.entrants))}
            </p>
          )}
          {prev && !prevMine?.entered && prevCount > 0 && prevPerWinner && (
            <p className="text-[13px] leading-snug text-zinc-500">
              {t("challenge.prev.proof")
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
            <p className="text-center text-xs text-zinc-500">
              {t(hasMissions ? "challenge.ruleMissions" : "challenge.rule")}
            </p>
          </div>

          {closed && won && perWinner ? (
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-center text-emerald-950">
              <p className="text-2xl font-black">
                🎉{" "}
                {t("challenge.prev.won").replace("{amount}", perWinner)}
              </p>
              <PrizeClaim
                challengeId={c.id}
                status={data?.player?.prize}
                amount={perWinner}
                prize={prize}
                onClaimed={load}
              />
            </div>
          ) : closed ? (
            <p className="text-center text-sm font-medium text-violet-950">
              {c.status === "rolled"
                ? t("challenge.result.rolled")
                : c.result?.winners && perWinner
                  ? t("challenge.result.done")
                      .replace("{n}", String(c.result.winners.length))
                      .replace("{amount}", perWinner)
                  : t("challenge.result.pending")}
            </p>
          ) : entered && standing && standing.state !== "in" ? (
            <div className="flex flex-col rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-left">
              <p className="flex items-start gap-2 text-[15px] leading-snug font-semibold text-amber-950">
                <HexAlert className="mt-0.5 h-[18px] w-5 shrink-0 text-amber-700" />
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
              <p className="mt-1 text-[13px] leading-snug text-amber-900">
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
            <p className="rounded-xl bg-violet-100 px-3 py-2.5 text-center text-[15px] font-semibold text-violet-800">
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
            <div className="flex flex-col items-center gap-1 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3">
              <p className="text-center text-sm font-semibold text-amber-900">
                {data?.player?.reach && !data.player.reach.ok
                  ? t("challenge.outOfTime")
                      .replace("{need}", String(data.player.reach.need))
                      .replace("{left}", String(data.player.reach.left))
                  : t("challenge.outOfTimeShort")}
              </p>
            </div>
          ) : entriesOpen ? (
            <>
              {address && (
                <p className="text-center text-xs text-zinc-600">
                  {needsApproval
                    ? t("challenge.approveWhy")
                        .replace("{approve}", approveLabel)
                        .replace("{amount}", price)
                    : t("challenge.oneTap").replace("{amount}", price)}
                </p>
              )}
              <button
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
              {state === "no-funds" && (
                <div className="flex flex-col items-center gap-1">
                  <p className="text-center text-xs text-red-700">
                    {t("challenge.noFunds").replace("{amount}", price)}
                  </p>
                  <a
                    href={ADD_CASH_URL}
                    onClick={() =>
                      track("challenge_add_cash_tapped", { challenge: c.id })
                    }
                    className="mk-btn mk-btn-sm mk-btn-ghost px-5"
                  >
                    {t("challenge.addCash").replace("{amount}", price)}
                  </a>
                  <p className="text-center text-xs text-violet-800">
                    {t("challenge.addCashThen")}
                  </p>
                </div>
              )}
              {state === "rejected" && (
                <p className="text-center text-xs text-amber-800">
                  {t("challenge.approveRejected")
                    .replace("{approve}", approveLabel)
                    .replace("{amount}", price)}
                </p>
              )}
              {state === "error" && (
                <p className="text-center text-xs text-red-700">
                  {t("challenge.failed")}
                </p>
              )}
              {state === "closed" && (
                <p className="text-center text-xs text-red-700">
                  {t("challenge.entriesClosed")}
                </p>
              )}
            </>
          ) : (
            <p className="text-center text-xs text-violet-700">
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
