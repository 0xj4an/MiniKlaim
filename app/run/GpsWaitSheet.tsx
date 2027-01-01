"use client";

import { useEffect, useRef, useState } from "react";
import { Sheet } from "@/app/ChallengeBits";
import { Icon } from "@/app/Icon";
import { type GpsWaitVia, track } from "@/lib/analytics";
import { useLocale } from "@/lib/i18n";

/** Accuracy the capture gate needs (app/run/page.tsx, lib/runs/validation). */
const GOAL_M = 30;
/**
 * "Start anyway" stays out of the way until the player has waited this long:
 * 20 s on a first run, where the guide explains the wait, and 12 s (the old
 * hold) on every later run (Product on #707).
 */
export const ANYWAY_AFTER_MS = { firstRun: 20_000, later: 12_000 } as const;
/** The ready state shows this long before the run starts by itself. */
const READY_HOLD_MS = 800;
/** Where the goal tick sits on the bar. */
const GOAL_AT = 0.85;

/**
 * B092: Start tapped before the phone has a fix good enough to capture with.
 * Instead of a disabled button for 12 s and then "Start anyway", the player
 * gets a sheet that shows the accuracy live, says what helps, and starts the
 * run by itself the moment the fix is good. "Start anyway" is a small link
 * after 20 s (12 s after the first run). Replaces the first-run coach (#514), for every player.
 *
 * The close X, the backdrop and Escape all mean Cancel.
 *
 * `during`: the same wait inside a first run that has no fix and no block,
 * opened by Finish (C2, week plan 2026-12-28: every 0-block first run in a
 * week ended while still "searching"). Closing means keep looking, the run
 * goes on; a good fix closes it by itself; "End without blocks" finishes.
 */
export function GpsWaitSheet({
  fixReady,
  accuracyM,
  firstRun,
  during = false,
  onStart,
  onCancel,
}: {
  fixReady: boolean;
  /** Latest accuracy in metres (5 m steps); null before any fix. */
  accuracyM: number | null;
  firstRun: boolean;
  /** Opened from Finish during a run, not from Start. */
  during?: boolean;
  onStart: (how: "ready" | "anyway") => void;
  onCancel: () => void;
}) {
  const { t } = useLocale();
  const via: GpsWaitVia = during ? "finish" : "start";
  const openedAt = useRef(Date.now());
  const firstAcc = useRef<number | null>(accuracyM);
  if (firstAcc.current === null && accuracyM !== null)
    firstAcc.current = accuracyM;
  const [anywayShown, setAnywayShown] = useState(false);
  const startedRef = useRef(false);
  // The countdown reads these when it fires, so a new reading or a new
  // onStart does not restart it (Reviewer on #707).
  const accRef = useRef(accuracyM);
  const onStartRef = useRef(onStart);
  useEffect(() => {
    accRef.current = accuracyM;
    onStartRef.current = onStart;
  });

  useEffect(() => {
    track("gps_wait_shown", { acc: accuracyM, first_run: firstRun, via });
    // From Finish the player has already waited through the run: ending
    // without blocks is offered at once.
    if (during) {
      setAnywayShown(true);
      return;
    }
    const id = window.setTimeout(
      () => setAnywayShown(true),
      firstRun ? ANYWAY_AFTER_MS.firstRun : ANYWAY_AFTER_MS.later,
    );
    return () => window.clearTimeout(id);
    // Once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ready: say so for a moment, then start without a tap.
  useEffect(() => {
    if (!fixReady || startedRef.current) return;
    const id = window.setTimeout(() => {
      startedRef.current = true;
      track("gps_wait_ready", {
        ms: Date.now() - openedAt.current,
        acc: accRef.current,
        via,
      });
      onStartRef.current("ready");
    }, READY_HOLD_MS);
    return () => window.clearTimeout(id);
  }, [fixReady, via]);

  const cancel = () => {
    if (startedRef.current) return;
    track("gps_wait_cancel", { ms: Date.now() - openedAt.current, via });
    onCancel();
  };
  const anyway = () => {
    if (startedRef.current) return;
    startedRef.current = true;
    track("gps_wait_anyway", {
      ms: Date.now() - openedAt.current,
      acc: accuracyM,
      via,
    });
    onStart("anyway");
  };

  // No fix yet, or a network-only one: the run would capture next to nothing.
  const weak = accuracyM === null || accuracyM > 100;
  const fill =
    accuracyM === null
      ? 0
      : Math.min(1, (GOAL_M / Math.max(accuracyM, 1)) * GOAL_AT);
  const tips: Array<{ key: Parameters<typeof t>[0]; done: boolean | null }> = [
    {
      key: "run.wait.tipOutside",
      done:
        firstAcc.current !== null && accuracyM !== null
          ? accuracyM <= firstAcc.current * 0.5
          : null,
    },
    // Holding still cannot be measured before the run without motion data:
    // the tip shows with no check (Design spec).
    { key: "run.wait.tipStill", done: null },
    {
      key: "run.wait.tipPrecise",
      done: accuracyM !== null ? accuracyM < 100 : null,
    },
  ];

  // The ready body sits in the same grid cell as the wait body, which stays
  // laid out (invisible, inert), so the sheet keeps its height and the mode
  // picker behind it does not show through (Design on #707).
  return (
    <Sheet
      open
      onClose={cancel}
      closeLabel={t(during ? "run.wait.keepLooking" : "run.wait.cancel")}
      labelledBy="gps-wait-title"
      topGap={72}
      // Design on #871: from Start the quiet Cancel link is the only exit,
      // so the X does not invite an early cancel. During a run the X does
      // what "Keep looking" does, so it stays.
      close={during ? "round" : "none"}
    >
      <div className="grid">
        {fixReady && (
          <div role="status" className="flex flex-col gap-2 self-center [grid-area:1/1]">
            <h2
              id="gps-wait-title"
              className="mk-title text-mk-text flex items-center gap-2 text-[1.5rem] leading-tight"
            >
              <Icon name="pin" className="text-mk-guard h-6 w-6" />
              {t("run.wait.readyTitle")}
            </h2>
            <p className="text-mk-sub text-[15px]">
              {t(during ? "run.wait.counting" : "run.wait.starting")}
            </p>
            {accuracyM !== null && (
              <span className="bg-mk-guard-tint text-mk-guard-text flex w-fit items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold">
                <Icon name="check" className="h-3.5 w-3.5" strokeWidth={2.6} />
                {t("run.wait.accurate").replace("{m}", String(accuracyM))}
              </span>
            )}
          </div>
        )}
        <div
          className={`flex flex-col [grid-area:1/1] ${fixReady ? "invisible" : ""}`}
          aria-hidden={fixReady || undefined}
          inert={fixReady}
        >
          <h2
            id={fixReady ? undefined : "gps-wait-title"}
            className="mk-title text-mk-text flex items-center gap-2 text-[1.5rem] leading-tight"
          >
            <Icon name="pin" className="text-mk-orange-text h-6 w-6" />
            {t(during ? "run.wait.duringTitle" : "run.wait.title")}
          </h2>
          {during ? (
            <p className="text-mk-sub mt-1 text-[15px] leading-snug text-pretty">
              {t("run.wait.duringBody")}
            </p>
          ) : (
            // From Start the body says what to do about the signal: almost
            // every first run with 0 blocks started on network-only location
            // (100 to 2,000 m) and kept it for the whole run (Backend on B104).
            <p
              className={`mt-1 text-[13px] leading-[18px] text-pretty ${
                weak ? "text-mk-warn-text" : "text-mk-sub"
              }`}
              aria-live="polite"
            >
              {t(weak ? "run.wait.weak" : "run.wait.almost")}
            </p>
          )}
          <div className="mk-well mt-4 p-3">
            <div className="flex items-baseline justify-between">
              <span className="text-mk-sub text-[13px]">
                {t("run.wait.now")}
              </span>
              <span
                className="text-mk-text font-display text-[1.75rem] leading-none font-extrabold"
                aria-live="polite"
              >
                {accuracyM === null ? "-" : `±${accuracyM} m`}
              </span>
            </div>
            <div className="bg-mk-line relative mt-3 h-2 rounded-full">
              <div
                className="bg-mk-sun h-2 rounded-full transition-[width] duration-500"
                style={{ width: `${Math.round(fill * 100)}%` }}
              />
              <span
                aria-hidden
                className="bg-mk-text absolute -top-1 h-4 w-0.5 rounded"
                style={{ left: `${GOAL_AT * 100}%` }}
              />
            </div>
            <p className="text-mk-sub mt-1.5 text-right text-[13px]">
              {t("run.wait.goal").replace("{m}", String(GOAL_M))}
            </p>
          </div>
          <ul className="mt-3 flex flex-col gap-2">
            {tips.map((tip) => (
              <li
                key={tip.key}
                className="text-mk-text flex items-center gap-2 text-[14px]"
              >
                <span
                  aria-hidden
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] ${
                    tip.done
                      ? "border-mk-guard bg-mk-guard text-white"
                      : "border-mk-line"
                  }`}
                >
                  {tip.done && (
                    <Icon name="check" className="h-3 w-3" strokeWidth={2.6} />
                  )}
                </span>
                <span className={tip.done ? "text-mk-sub" : ""}>
                  {t(tip.key)}
                </span>
              </li>
            ))}
          </ul>
          {during ? (
            <>
              <button
                type="button"
                onClick={cancel}
                className="mk-btn mt-4 w-full px-4"
              >
                {t("run.wait.keepLooking")}
              </button>
              <button
                type="button"
                onClick={anyway}
                className="text-mk-sub mx-auto mt-2 py-1 text-[13px] underline"
              >
                {t("run.wait.endAnyway")}
              </button>
            </>
          ) : (
            // The run starts by itself: Cancel is a quiet link, not a
            // button that reads as the next step (62 of 134 cancelled, a
            // third of them within 5 s, while ready came at a median 6 s).
            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5">
              {anywayShown && (
                <p className="text-mk-sub w-full text-center text-[13px] leading-[18px]">
                  {t("run.wait.anywayNote")}
                </p>
              )}
              <button
                type="button"
                onClick={cancel}
                className="text-mk-sub py-1 text-[13px] underline"
              >
                {t("run.wait.cancel")}
              </button>
              {anywayShown && (
                <button
                  type="button"
                  onClick={anyway}
                  className="text-mk-sub py-1 text-[13px] underline"
                >
                  {t("run.wait.anyway")}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </Sheet>
  );
}
