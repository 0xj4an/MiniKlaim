"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale } from "@/lib/i18n";
import { createLogger } from "@/lib/logger";
import { linePath, sliceRange, type ActiveDay, type Range } from "@/app/stats/activeSeries";

const log = createLogger("page:stats:active");

const RANGES: Range[] = ["all", "90", "30"];
const METRICS = ["dau", "wau", "mau"] as const;
type Metric = (typeof METRICS)[number];

// Plot box in SVG units. The SVG stretches to the card width; strokes keep
// their width through vector-effect, and every label is HTML, not SVG text.
const W = 300;
const H = 56;

/**
 * Closed by default: the history sits behind one row under the cards, and
 * nothing is fetched until someone opens it.
 */
export function ActiveUsersChart() {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <details
      className="group flex flex-col mk-flat"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-xs font-medium text-zinc-700 [&::-webkit-details-marker]:hidden">
        {t("stats.active.overTime")}
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="h-4 w-4 text-zinc-500 transition-transform group-open:rotate-180"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </summary>
      {open && <ActiveUsersHistory />}
    </details>
  );
}

/**
 * DAU, WAU and MAU over time as three small charts on one shared day axis.
 * Each keeps its own scale: on one axis MAU flattens DAU into the floor and
 * the daily line, the one that moves, is the one you cannot read.
 */
function ActiveUsersHistory() {
  const { t, locale } = useLocale();
  const [days, setDays] = useState<ActiveDay[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [range, setRange] = useState<Range>("all");
  const [picked, setPicked] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/stats/active-history");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { days: ActiveDay[] };
        if (!cancelled) setDays(json.days);
      } catch (e) {
        log.error("fetch failed", { message: e instanceof Error ? e.message : String(e) });
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const shown = useMemo(() => (days ? sliceRange(days, range) : []), [days, range]);
  if (failed) {
    return (
      <div className="flex flex-col items-center gap-2 border-t border-zinc-200 px-3 py-4 text-center">
        <p className="text-xs text-zinc-500">{t("stats.active.failed")}</p>
        <button
          type="button"
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
          className="rounded-full bg-zinc-100 px-3 py-1 text-[12px] font-semibold text-zinc-700"
        >
          {t("stats.active.retry")}
        </button>
      </div>
    );
  }
  if (!days) {
    return (
      <div className="flex justify-center pb-6 pt-2">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-orange-600"></div>
      </div>
    );
  }
  if (shown.length < 2) {
    return (
      <p className="border-t border-zinc-200 px-3 py-4 text-center text-xs text-zinc-500">
        {t("stats.active.empty")}
      </p>
    );
  }

  const last = shown.length - 1;
  const at = picked !== null && picked <= last ? picked : last;
  const point = shown[at];
  const fmtDay = (day: string, withYear = false) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
      ...(withYear ? { year: "numeric" } : {}),
      timeZone: "UTC",
    });

  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    setPicked(Math.round(frac * last));
  };
  const xPct = (at / last) * 100;

  return (
    <div className="flex flex-col gap-3 border-t border-zinc-200 p-3">
      <div className="flex items-center justify-end gap-2">
        <div className="flex gap-1" role="group" aria-label={t("stats.active.range")}>
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setRange(r);
                setPicked(null);
              }}
              aria-pressed={range === r}
              className={`rounded-full px-2.5 py-0.5 text-[12px] font-semibold tabular-nums ${
                range === r ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-600"
              }`}
            >
              {r === "all" ? t("stats.active.all") : `${r}d`}
            </button>
          ))}
        </div>
      </div>

      <p className="text-center text-[12px] font-semibold text-zinc-700">
        {fmtDay(point.day, true)}
        {at === last && (
          <span className="font-normal text-zinc-400"> ({t("stats.active.today")})</span>
        )}
      </p>

      <div
        className="relative flex touch-pan-y flex-col gap-3"
        onPointerDown={pick}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse" || e.buttons > 0) pick(e);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setPicked(null);
        }}
      >
        {METRICS.map((m) => (
          <Panel key={m} metric={m} label={t(`stats.card.${m}`)} maxLabel={t("stats.active.max")} days={shown} at={at} />
        ))}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-px bg-zinc-400/70"
          style={{ left: `${xPct}%` }}
        />
      </div>

      <div className="flex justify-between text-[12px] text-zinc-400">
        <span>{fmtDay(shown[0].day)}</span>
        <span>{fmtDay(shown[last].day)}</span>
      </div>
      <p className="text-[12px] leading-snug text-zinc-400">{t("stats.active.note")}</p>

      <table className="sr-only">
        <caption>{t("stats.active.overTime")}</caption>
        <thead>
          <tr>
            <th>{t("stats.active.day")}</th>
            <th>DAU</th>
            <th>WAU</th>
            <th>MAU</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((d) => (
            <tr key={d.day}>
              <td>{d.day}</td>
              <td>{d.dau}</td>
              <td>{d.wau}</td>
              <td>{d.mau}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Panel({
  metric,
  label,
  maxLabel,
  days,
  at,
}: {
  metric: Metric;
  label: string;
  maxLabel: string;
  days: ActiveDay[];
  at: number;
}) {
  const values = days.map((d) => d[metric]);
  const max = Math.max(1, ...values);
  const { line, area, partial } = linePath(values, max, W, H);
  const last = values.length - 1;
  const dotX = (at / last) * 100;
  const dotY = (1 - values[at] / max) * 100;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-semibold text-zinc-700">
          {label}
          <span className="ml-1.5 font-normal tabular-nums text-zinc-400">
            {maxLabel} {max.toLocaleString()}
          </span>
        </span>
        <span className="mk-num text-lg leading-none text-zinc-900">
          {values[at].toLocaleString()}
        </span>
      </div>
      <div className="relative h-14">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full overflow-visible"
          aria-hidden
        >
          <line x1={0} x2={W} y1={0} y2={0} className="stroke-zinc-200" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
          <line x1={0} x2={W} y1={H} y2={H} className="stroke-zinc-300" vectorEffect="non-scaling-stroke" />
          <path d={area} className="fill-mine/10" />
          <path d={line} fill="none" className="stroke-mine" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {partial && (
            <path d={partial} fill="none" className="stroke-mine" strokeWidth={2} strokeDasharray="3 3" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          )}
        </svg>
        <span
          aria-hidden
          className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-mine"
          style={{ left: `${dotX}%`, top: `${dotY}%` }}
        />
      </div>
    </div>
  );
}
