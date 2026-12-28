"use client";

import { MkMore } from "@/app/MkMore";
import { Icon } from "@/app/Icon";
import { useLocale } from "@/lib/i18n";
import {
  MOVE_MODES,
  type MoveMode,
  moveModeLabelKey,
} from "@/lib/runs/moveMode";
import type { CaptureStatus } from "@/lib/runs/captureStatus";
import { screenTipShowing } from "@/lib/runs/longRun";
import { useCallback, useEffect, useRef, useState } from "react";
import { track } from "@/lib/analytics";
import {
  type StartLabel,
  startBlockedReason,
  startLabel,
} from "@/lib/runs/startBlocked";
import { ElapsedBanner } from "./ElapsedBanner";
import { GpsWaitSheet } from "./GpsWaitSheet";
import type { GeoStatus } from "./GeoStatusBanner";

/**
 * Bottom-of-map primary action for the run flow. Shows a Start button
 * before the run begins, then swaps to the live ElapsedBanner + Finish
 * button once active.
 */
export function RunControls({
  canStart,
  locationReady,
  geoStatus,
  fixReady,
  accuracyM,
  isActive,
  isBusy,
  hexCount,
  capture,
  hideReadyHint = false,
  stolenCount = 0,
  reinforcedCount = 0,
  attackedCount = 0,
  distanceMeters,
  runStartTime,
  onStart,
  onFinish,
  mode,
  onModeChange,
  startSpot = null,
  firstRun = false,
  walletPending = false,
}: {
  /**
   * The wallet or its active-run check has not answered yet: Start says it is
   * connecting, and a tap is not counted as "no wallet" (B099).
   */
  walletPending?: boolean;
  /**
   * No run yet on this wallet: tags run_mode_picked, and Start without an
   * accurate fix opens the coach first.
   */
  firstRun?: boolean;
  /** The block under the player will not count if they stay on it. */
  startSpot?: "used" | "owned" | null;
  canStart: boolean;
  locationReady: boolean;
  geoStatus: GeoStatus;
  /** The latest fixes are accurate enough to capture with. */
  fixReady: boolean;
  /** Accuracy of the latest fix in meters, rounded; null before any fix. */
  accuracyM: number | null;
  isActive: boolean;
  isBusy: boolean;
  hexCount: number;
  /** What to tell the player about capture right now. */
  capture: CaptureStatus;
  /**
   * A drop notice (too fast, plane on the ground) is up: "GPS ready. Move to
   * capture blocks." would contradict it, so that line steps aside.
   */
  hideReadyHint?: boolean;
  stolenCount?: number;
  reinforcedCount?: number;
  attackedCount?: number;
  distanceMeters: number;
  runStartTime: number | null;
  onStart: () => void;
  onFinish: () => void;
  /** How the player says they will move; null until they pick once. */
  mode: MoveMode | null;
  onModeChange: (mode: MoveMode) => void;
}) {
  const { t } = useLocale();
  // Start no longer sits disabled while the GPS settles: a tap without an
  // accurate fix opens the guided wait (B092), which starts the run by
  // itself once the fix is good, and offers "Start anyway" after 20 s.
  const waitingForSignal = canStart && locationReady && !fixReady;
  // The flight data credit opens from an (i) on the title row, so picking
  // Plane does not make the panel taller over the map controls.
  const [creditOpen, setCreditOpen] = useState(false);
  const showCredit = mode === "plane" && creditOpen;

  // Once per visit to /run: why Start could not be pressed, when the player
  // taps it disabled or leaves without starting. Read from refs so the
  // pagehide and unmount handlers see the latest state.
  const blocked = startBlockedReason({
    canStart,
    locationReady,
    hasMode: !!mode,
    holdForFix: false,
  });
  const blockedRef = useRef(blocked);
  const walletPendingRef = useRef(walletPending);
  const startedRef = useRef(isActive);
  const reportedRef = useRef(false);
  const openedAtRef = useRef(0);
  useEffect(() => {
    blockedRef.current = blocked;
    walletPendingRef.current = walletPending;
    if (isActive) startedRef.current = true;
  }, [blocked, walletPending, isActive]);
  const reportBlocked = useCallback((via: "tap" | "leave") => {
    const reason = blockedRef.current;
    if (reportedRef.current || startedRef.current || !reason) return;
    // Before the wallet has answered, "no wallet" is only "not yet": it fired
    // on every first mount (#514 review). Wait until it is known.
    if (reason === "no_wallet" && walletPendingRef.current) return;
    reportedRef.current = true;
    track("start_blocked_reason", {
      reason,
      waited_ms: Date.now() - openedAtRef.current,
      via,
    });
  }, []);
  useEffect(() => {
    openedAtRef.current = Date.now();
    const onHide = () => reportBlocked("leave");
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      onHide();
    };
  }, [reportBlocked]);

  const [waitOpen, setWaitOpen] = useState(false);
  // A tap on Start before a move mode is picked shakes the picker once, so
  // the button's "Pick how you move" points somewhere (B099: no_mode held 22
  // players at Start).
  const [nudge, setNudge] = useState(0);
  const geo: "granted" | "pending" | "off" =
    geoStatus === "granted"
      ? "granted"
      : geoStatus === "denied" ||
          geoStatus === "unavailable" ||
          geoStatus === "timeout"
        ? "off"
        : "pending";
  const label: StartLabel = startLabel({
    canStart,
    walletPending,
    isBusy,
    geo,
    hasMode: !!mode,
  });
  const LABEL_KEY = {
    connecting: "run.start.connecting",
    signIn: "run.start.signIn",
    starting: "run.start.starting",
    noLocation: "run.start.noLocation",
    pickMode: "run.mode.pick",
    findingLocation: "run.start.findingLocation",
    start: "run.start.button",
  } as const;
  const start = useCallback(() => {
    startedRef.current = true;
    onStart();
  }, [onStart]);
  // C2 (week plan 2026-12-28): a first run still searching with no block
  // does not end at 0 on Finish. The guided wait opens over the run; a good
  // fix closes it and the run goes on, or the player ends it anyway.
  const [finishWaitOpen, setFinishWaitOpen] = useState(false);
  const holdFinish =
    firstRun &&
    capture.kind === "searching" &&
    hexCount === 0 &&
    reinforcedCount === 0 &&
    attackedCount === 0;
  const finish = useCallback(() => {
    if (holdFinish) {
      setFinishWaitOpen(true);
      return;
    }
    onFinish();
  }, [holdFinish, onFinish]);
  const startFromWait = useCallback(() => {
    setWaitOpen(false);
    start();
  }, [start]);

  if (!isActive) {
    return (
      <>
        {waitOpen && (
          <GpsWaitSheet
            fixReady={fixReady}
            accuracyM={accuracyM}
            firstRun={firstRun}
            onStart={startFromWait}
            onCancel={() => setWaitOpen(false)}
          />
        )}
        <div
          className="absolute inset-x-0 bottom-0 z-20"
          style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        >
          <div className="border-mk-line bg-mk-surface mx-auto w-full max-w-md rounded-t-3xl border-t-[1.5px] px-4 pt-4 pb-4">
            {canStart ? (
              <>
                {/* One line, not a title and a paragraph: on a 664 px tall
                    phone the old sheet covered the player's own dot. What the
                    blocks are is said in the welcome and under Help. */}
                <div className="relative">
                  <h2
                    className={`mk-title text-mk-text text-[1.375rem] ${showCredit ? "invisible" : ""}`}
                  >
                    {t("run.mode.ask")}
                  </h2>
                  {showCredit && (
                    <div className="absolute inset-y-0 right-9 left-0 flex items-center">
                      <PlaneCredit />
                    </div>
                  )}
                  {mode === "plane" && (
                    <button
                      type="button"
                      aria-expanded={showCredit}
                      aria-label={t("run.mode.planeCreditShow")}
                      onClick={() => setCreditOpen((v) => !v)}
                      className={`absolute top-1/2 right-0 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border-[1.5px] text-[13px] leading-none font-bold ${
                        showCredit
                          ? "border-mk-orange bg-mk-me-tint text-mk-orange-text"
                          : "border-mk-line bg-mk-surface text-mk-sub"
                      }`}
                    >
                      i
                    </button>
                  )}
                </div>
                <div
                  key={nudge}
                  role="radiogroup"
                  aria-label={t("run.mode.ask")}
                  className={`mt-3 grid grid-cols-5 gap-1.5 ${nudge > 0 && !mode ? "mode-nudge" : ""}`}
                >
                  {MOVE_MODES.map((m) => {
                    const label = t(moveModeLabelKey(m));
                    const on = m === mode;
                    return (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => {
                          onModeChange(m);
                          // The credit belongs to Plane: a new pick closes it.
                          if (m !== mode) setCreditOpen(false);
                          track("run_mode_picked", {
                            mode: m,
                            first_run: firstRun,
                          });
                        }}
                        className={`flex min-h-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 ${
                          on
                            ? "border-mk-orange bg-mk-me-tint text-mk-text border-2"
                            : "border-mk-line bg-mk-surface text-mk-sub border-[1.5px]"
                        }`}
                      >
                        <Icon name={m} className="h-6 w-6" />
                        <span
                          className={`max-w-full truncate text-[13px] leading-tight ${
                            on ? "text-mk-text font-semibold" : "text-mk-sub"
                          }`}
                        >
                          {label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="text-mk-sub mx-auto max-w-[17rem] text-center text-[13px] leading-snug">
                {t("run.start.hint")}
              </p>
            )}
            {canStart && startSpot && (
              <div
                role="status"
                className="bg-mk-warn text-mk-warn-text mx-auto mt-2 max-w-[18rem] rounded-md px-3 font-medium"
              >
                {startSpot === "used" ? (
                  <MkMore
                    variant="inline"
                    tone="inherit"
                    line={t("run.start.usedBlockShort")}
                    more={t("run.start.usedBlock")}
                  />
                ) : (
                  <p className="py-1.5 text-center text-[13px] leading-[18px]">
                    {t("run.start.ownedBlock")}
                  </p>
                )}
              </div>
            )}
            {canStart && (
              <SignalRow
                geoStatus={geoStatus}
                fixReady={fixReady}
                accuracyM={accuracyM}
                tip={waitingForSignal}
              />
            )}
            {/* A disabled button gets no click, so the tap is caught here:
                the button lets pointer events through while disabled. */}
            <div
              onClick={() => {
                reportBlocked("tap");
                // Only nudge the step the button asks for: with location off
                // it asks for location, not a mode.
                if (label === "pickMode") setNudge((n) => n + 1);
              }}
            >
              <button
                onClick={() => {
                  // Started without an accurate fix, a run captures nothing
                  // and reads as the game not working: wait with the player.
                  if (!fixReady) {
                    setWaitOpen(true);
                    return;
                  }
                  start();
                }}
                disabled={!canStart || !locationReady || isBusy || !mode}
                className="mk-btn mt-3 w-full px-4 disabled:pointer-events-none"
              >
                {t(LABEL_KEY[label])}
              </button>
            </div>
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      {finishWaitOpen && (
        <GpsWaitSheet
          during
          fixReady={fixReady}
          accuracyM={accuracyM}
          firstRun={firstRun}
          onStart={(how) => {
            setFinishWaitOpen(false);
            if (how === "anyway") onFinish();
          }}
          onCancel={() => setFinishWaitOpen(false)}
        />
      )}
      <div
        className="absolute right-3 left-3 z-20 mx-auto flex max-w-md flex-col items-center gap-2.5"
        style={{ bottom: "max(1.5rem, env(safe-area-inset-bottom))" }}
      >
        {!(hideReadyHint && capture.kind === "ready") && (
          <CaptureLine capture={capture} startTime={runStartTime} />
        )}
        <ElapsedBanner
          startTime={runStartTime}
          hexCount={hexCount}
          stolenCount={stolenCount}
          reinforcedCount={reinforcedCount}
          attackedCount={attackedCount}
          distanceMeters={distanceMeters}
        />
        <button
          onClick={finish}
          disabled={isBusy}
          className="mk-btn mk-btn-ink w-full px-6"
          aria-label={t("run.finish.button")}
        >
          {isBusy ? t("run.finish.finishing") : t("run.finish.button")}
        </button>
      </div>
    </>
  );
}

const TIP_SWAP_MS = 3_000;

/**
 * The GPS, before the run: asking, getting a signal, or accurate. Three
 * bars fill as it gets there, so "wait a moment" has something to watch.
 * While Start waits for a fix, the text takes turns with a tip on where the
 * signal comes faster: on the same line, so the panel never grows over the
 * map controls.
 */
function SignalRow({
  geoStatus,
  fixReady,
  accuracyM,
  tip,
}: {
  geoStatus: GeoStatus;
  fixReady: boolean;
  accuracyM: number | null;
  tip: boolean;
}) {
  const { t } = useLocale();
  const [tipTurn, setTipTurn] = useState(false);
  useEffect(() => {
    if (!tip) return;
    const id = window.setInterval(() => setTipTurn((v) => !v), TIP_SWAP_MS);
    return () => window.clearInterval(id);
  }, [tip]);
  const granted = geoStatus === "granted";
  const blocked =
    geoStatus === "denied" ||
    geoStatus === "unavailable" ||
    geoStatus === "timeout";
  const bars = !granted
    ? 0
    : fixReady
      ? 3
      : accuracyM !== null && accuracyM <= 60
        ? 2
        : 1;
  const showTip = tip && tipTurn && granted && !fixReady && !blocked;
  const withM = (key: "run.signal.searching" | "run.signal.ready") =>
    accuracyM === null
      ? t(key)
      : t(`${key}.m`).replace("{m}", String(accuracyM));
  const text = blocked
    ? t("run.signal.blocked")
    : !granted
      ? t("run.signal.requesting")
      : fixReady
        ? withM("run.signal.ready")
        : showTip
          ? t("run.signal.tip")
          : withM("run.signal.searching");
  const ready = granted && fixReady;
  return (
    <div
      role="status"
      aria-live="polite"
      className={`mt-3 flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-[13px] leading-tight font-semibold ${
        ready
          ? "bg-mk-guard-tint text-mk-guard-text"
          : blocked
            ? "bg-mk-warn text-mk-warn-text"
            : "bg-mk-well text-mk-sub"
      }`}
    >
      <span className="flex shrink-0 items-end gap-0.5" aria-hidden>
        {[1, 2, 3].map((n) => (
          <span
            key={n}
            className={`w-1 rounded-sm ${n === 1 ? "h-2" : n === 2 ? "h-3" : "h-4"} ${
              n <= bars
                ? ready
                  ? "bg-mk-guard-chip"
                  : "bg-mk-orange"
                : `bg-mk-line ${granted && !ready && n === bars + 1 ? "signal-pulse" : ""}`
            }`}
          />
        ))}
      </span>
      {/* One line: a wrapped line made the panel taller over the map
          controls (Spanish, 360 px wide). */}
      <span className="min-w-0 truncate">{text}</span>
    </div>
  );
}

/**
 * One line that says whether blocks are being captured, and why not when
 * they are not. Announced politely so a screen reader hears each change.
 */
function CaptureLine({
  capture,
  startTime,
}: {
  capture: CaptureStatus;
  startTime: number | null;
}) {
  const { t } = useLocale();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startTime === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startTime]);
  // After 30 minutes the pill takes turns with a reminder to keep the screen
  // on: on one line in the same pill, so the panel never grows over the map.
  const screenTip = screenTipShowing(startTime, now);
  const good = capture.kind === "saved" || capture.kind === "acted";
  const waiting =
    capture.kind === "queued" ||
    capture.kind === "searching" ||
    capture.kind === "owned" ||
    capture.kind === "repeat";
  const text =
    capture.kind === "queued"
      ? t(
          capture.count === 1 ? "run.capture.queued.one" : "run.capture.queued",
        ).replace("{n}", String(capture.count))
      : capture.kind === "saving"
        ? t(
            capture.count === 1
              ? "run.capture.saving.one"
              : "run.capture.saving",
          ).replace("{n}", String(capture.count))
        : capture.kind === "saved"
          ? t(
              capture.count === 1
                ? "run.capture.saved.one"
                : "run.capture.saved",
            ).replace("{n}", String(capture.count))
          : t(`run.capture.${capture.kind}`);
  return (
    <div
      role="status"
      aria-live="polite"
      className={`max-w-[19rem] rounded-full px-3.5 py-1.5 text-center text-[13px] leading-tight font-semibold ${
        screenTip
          ? "border-mk-line bg-mk-surface text-mk-text truncate border-[1.5px]"
          : good
            ? "bg-mk-guard-chip text-white"
            : waiting
              ? "border-mk-warn-edge bg-mk-warn text-mk-warn-text border-[1.5px]"
              : "border-mk-line bg-mk-surface text-mk-text border-[1.5px]"
      }`}
    >
      {/* Screen readers keep hearing the capture status only: the reminder
          coming back every 20 s would be read out each time. */}
      <span className="sr-only">{text}</span>
      <span aria-hidden>{screenTip ? t("run.longRun.screenOn") : text}</span>
    </div>
  );
}

const ADSB_LOL = "adsb.lol";
const ODBL = "ODbL 1.0";

/**
 * Plane runs are checked against live aircraft positions from adsb.lol,
 * whose data is under the ODbL: the notice has to name and link the source
 * and the license wherever the data is used.
 */
function PlaneCredit() {
  const { t } = useLocale();
  const text = t("run.mode.planeCredit");
  const parts = text.split(/(adsb\.lol|ODbL 1\.0)/);
  return (
    <p className="text-mk-sub min-w-0 truncate text-[13px]">
      {parts.map((part, i) =>
        part === ADSB_LOL ? (
          <a
            key={i}
            href="https://adsb.lol"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            {part}
          </a>
        ) : part === ODBL ? (
          <a
            key={i}
            href="https://opendatacommons.org/licenses/odbl/1.0/"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  );
}
