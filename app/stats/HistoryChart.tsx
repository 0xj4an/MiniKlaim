"use client";

import { MkMore } from "@/app/MkMore";
import { useEffect, useMemo, useState } from "react";
import { useLocale } from "@/lib/i18n";
import { groupNumber } from "@/lib/formatNumber";
import { createLogger } from "@/lib/logger";
import {
  linePath,
  metricValue,
  seriesMax,
  sliceRange,
  type HistoryDay,
  type Range,
} from "@/app/stats/historySeries";

const log = createLogger("page:stats:history");

const RANGES: Range[] = ["all", "90", "30"];

// Plot box in SVG units. The SVG stretches to the card width; strokes keep
// their width through vector-effect, and every label is HTML, not SVG text.
const W = 300;
const H = 56;

export type HistoryMetric = {
  key: string;
  label: string;
  /** How a value reads in the panel; plain grouped number by default. */
  format?: (v: number) => string;
};

type Props = {
  url: string;
  metrics: HistoryMetric[];
  note: string;
  /** The last day is today and still filling up (counts, not rates). */
  partialLast?: boolean;
};

/**
 * A stats section's history, closed by default: one row under its cards that
 * opens inside the same card, and nothing is fetched until someone opens it.
 */
export function HistoryChart(props: Props) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <details
      className="group flex flex-col mk-flat"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-xs font-medium text-mk-sub [&::-webkit-details-marker]:hidden">
        {t("stats.history.overTime")}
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
      {open && <History {...props} />}
    </details>
  );
}

/**
 * One small chart per metric on a shared day axis. Each keeps its own scale:
 * on one axis the biggest series flattens the others into the floor.
 */
function History({ url, metrics, note, partialLast = true }: Props) {
  const { t, locale } = useLocale();
  const [days, setDays] = useState<HistoryDay[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [range, setRange] = useState<Range>("all");
  const [picked, setPicked] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { days: HistoryDay[] };
        if (!cancelled) setDays(json.days);
      } catch (e) {
        log.error("fetch failed", { url, message: e instanceof Error ? e.message : String(e) });
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, attempt]);

  const shown = useMemo(() => (days ? sliceRange(days, range) : []), [days, range]);
  if (failed) {
    return (
      <div className="flex flex-col items-center gap-2 border-t border-mk-line px-3 py-4 text-center">
        <p className="text-xs text-mk-sub">{t("stats.history.failed")}</p>
        <button
          type="button"
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
          className="rounded-full bg-mk-well px-3 py-1 text-[12px] font-semibold text-mk-sub"
        >
          {t("stats.history.retry")}
        </button>
      </div>
    );
  }
  if (!days) {
    return (
      <div className="flex justify-center pb-6 pt-2">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-mk-line border-t-mk-orange"></div>
      </div>
    );
  }
  if (shown.length < 2) {
    return (
      <p className="border-t border-mk-line px-3 py-4 text-center text-xs text-mk-sub">
        {t("stats.history.empty")}
      </p>
    );
  }

  const last = shown.length - 1;
  // Rates arrive late (a D7 is known a week on), so the newest days can be
  // empty: start on the newest day that has any value, not on a row of dashes.
  let newest = last;
  while (newest > 0 && metrics.every((m) => metricValue(shown[newest], m.key) === null)) newest--;
  const at = picked !== null && picked <= last ? picked : newest;
  const point = shown[at];
  const fmtDay = (day: string, withYear = false) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
      ...(withYear ? { year: "numeric" } : {}),
      timeZone: "UTC",
    });
  const fmt = (m: HistoryMetric, v: number | null) =>
    v === null ? "-" : m.format ? m.format(v) : groupNumber(v, locale, 1);

  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    setPicked(Math.round(frac * last));
  };
  const xPct = (at / last) * 100;

  return (
    <div className="flex flex-col gap-3 border-t border-mk-line p-3">
      <div className="flex items-center justify-end gap-2">
        <div className="flex gap-1" role="group" aria-label={t("stats.history.range")}>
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
                range === r ? "bg-mk-ink text-mk-on-ink" : "bg-mk-well text-mk-sub"
              }`}
            >
              {r === "all" ? t("stats.history.all") : `${r}d`}
            </button>
          ))}
        </div>
      </div>

      <p className="text-center text-[13px] font-semibold text-mk-sub">
        {fmtDay(point.day, true)}
        {partialLast && at === last && (
          <span className="font-normal text-mk-sub"> ({t("stats.history.today")})</span>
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
        {metrics.map((m) => (
          <Panel
            key={m.key}
            label={m.label}
            maxLabel={t("stats.history.max")}
            values={shown.map((d) => metricValue(d, m.key))}
            fmt={(v) => fmt(m, v)}
            at={at}
            partialLast={partialLast}
          />
        ))}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-px bg-mk-line/70"
          style={{ left: `${xPct}%` }}
        />
      </div>

      <div className="flex justify-between text-[13px] text-mk-sub">
        <span>{fmtDay(shown[0].day)}</span>
        <span>{fmtDay(shown[last].day)}</span>
      </div>
      <MkMore variant="note" line={t("stats.howCounted")} more={note} />

      {/* sr-only on a wrapper: a table ignores width: 1px and grows to its
          content, so on its own it widened the page on small phones. */}
      <div className="sr-only">
        <table>
          <caption>{t("stats.history.overTime")}</caption>
          <thead>
            <tr>
              <th>{t("stats.history.day")}</th>
              {metrics.map((m) => (
                <th key={m.key}>{m.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((d) => (
              <tr key={d.day}>
                <td>{d.day}</td>
                {metrics.map((m) => (
                  <td key={m.key}>{fmt(m, metricValue(d, m.key))}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Panel({
  label,
  maxLabel,
  values,
  fmt,
  at,
  partialLast,
}: {
  label: string;
  maxLabel: string;
  values: Array<number | null>;
  fmt: (v: number | null) => string;
  at: number;
  partialLast: boolean;
}) {
  const max = seriesMax(values);
  const scale = max > 0 ? max : 1;
  const { line, area, partial } = linePath(values, scale, W, H, partialLast);
  const last = values.length - 1;
  const v = values[at];
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-semibold text-mk-sub">
          {label}
          <span className="ml-1.5 font-normal tabular-nums text-mk-sub">
            {maxLabel} {fmt(max)}
          </span>
        </span>
        <span className="mk-num text-lg leading-none text-mk-text">{fmt(v)}</span>
      </div>
      <div className="relative h-14">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full overflow-visible"
          aria-hidden
        >
          <line x1={0} x2={W} y1={0} y2={0} className="stroke-mk-line" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
          <line x1={0} x2={W} y1={H} y2={H} className="stroke-mk-line" vectorEffect="non-scaling-stroke" />
          <path d={area} className="fill-mk-orange/10" />
          <path d={line} fill="none" className="stroke-mk-orange" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {partial && (
            <path d={partial} fill="none" className="stroke-mk-orange" strokeWidth={2} strokeDasharray="3 3" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          )}
        </svg>
        {v !== null && (
          <span
            aria-hidden
            className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-mk-surface bg-mk-orange"
            style={{ left: `${(at / last) * 100}%`, top: `${(1 - v / scale) * 100}%` }}
          />
        )}
      </div>
    </div>
  );
}
