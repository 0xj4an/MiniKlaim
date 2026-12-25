"use client";

import { Icon } from "@/app/Icon";
import { HomeLink } from "@/app/HomeLink";
import { useEffect, useState } from "react";
import countries from "i18n-iso-countries";
import en from "i18n-iso-countries/langs/en.json";
import es from "i18n-iso-countries/langs/es.json";
import { HexRing } from "@/app/Hex";
import { LegalFooter } from "@/app/LegalFooter";
import { useLocale } from "@/lib/i18n";
import { fixedNumber, groupNumber } from "@/lib/formatNumber";
import { MoveModeIcon } from "@/app/MoveModeIcon";
import { HistoryChart } from "@/app/stats/HistoryChart";
import { TopCrews } from "@/app/stats/TopCrews";
import type { MoveMode } from "@/lib/runs/moveMode";
import { createLogger } from "@/lib/logger";

const log = createLogger("page:stats");

countries.registerLocale(en);
countries.registerLocale(es);

type Analytics = {
  totalPlayers: number;
  totalBlocks: number;
  runsLifetime: number;
  runs24h: number;
  runs7d: number;
  activePlayers7d: number;
  totalDistanceMeters: number;
  dau: number;
  wau: number;
  mau: number;
  hexesOnchain: number;
  onchainHolders: number;
  captureTxs: number;
  onchainTxs24h: number;
  onchainTxs7d: number;
  retention: {
    d1: number;
    d7: number;
    d30: number;
  };
  retentionCohort?: { d1: number; d7: number; d30: number };
  topCountries: Array<{
    country: string;
    count: number;
  }>;
  citiesByCountry: Array<{
    country: string;
    city: string;
    count: number;
  }>;
  hexesContract: string;
  badgesContract: string;
  runsByMode?: Array<{ mode: string; runs: number; blocks: number; meters: number }>;
  typicalRun?: { seconds: number; meters: number; blocks: number };
  records?: { blocks: number; meters: number };
  runsPerDay?: Array<{ day: string; runs: number }>;
  conquests?: number;
};

export default function StatsPage() {
  const { t } = useLocale();
  const [data, setData] = useState<Analytics | null>(null);
  // Loading, loaded or failed: a refused or unreachable server must not
  // leave the spinner up for ever. Retry bumps the attempt.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        let res = await fetch("/api/stats/analytics");
        // 503 while the first copy is still building: ask again after its
        // Retry-After, a few times, with the spinner still up.
        for (let tries = 0; res.status === 503 && tries < 6 && !cancelled; tries += 1) {
          const wait = Math.min(15, Number(res.headers.get("retry-after")) || 10);
          await new Promise((resolve) => setTimeout(resolve, wait * 1000));
          if (cancelled) return;
          res = await fetch("/api/stats/analytics");
        }
        if (!res.ok) throw new Error(`status ${res.status}`);
        const json = (await res.json()) as Analytics;
        if (!cancelled) setData(json);
      } catch (e) {
        log.error("fetch failed", {
          message: e instanceof Error ? e.message : String(e),
        });
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <main className="min-h-screen">
      <div className="mx-auto flex max-w-2xl flex-col gap-5 px-4 py-6 pb-24">
        <header className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <HomeLink />
            <h1 className="mk-title text-2xl">{t("stats.title")}</h1>
            <span className="flex w-16 justify-end">
              <span className="flex items-center gap-1 rounded-full bg-mk-well px-2 py-0.5 text-[12px] font-semibold text-mk-sub">
                <span className="h-1.5 w-1.5 rounded-full bg-mk-guard-chip"></span>
                LIVE
              </span>
            </span>
          </div>
          <p className="text-center text-xs text-mk-sub">
            {t("stats.subtitle")}
          </p>
        </header>

        {!data && failed && (
          <div className="flex flex-col gap-1 rounded-2xl bg-mk-bg px-4 py-5 text-left">
            <p className="flex items-start gap-2 text-[15px] leading-snug font-semibold text-mk-text">
              <HexRing className="mt-0.5 h-[18px] w-5 shrink-0 text-mk-sub" />
              {t("stats.failed.title")}
            </p>
            <p className="text-[13px] leading-snug text-mk-sub">
              {t("stats.failed.body")}
            </p>
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
              className="mk-btn mk-btn-sm mk-btn-ghost mt-2 self-start px-5"
            >
              {t("stats.history.retry")}
            </button>
          </div>
        )}

        {!data && !failed && (
          <div className="flex flex-col items-center gap-3 py-12">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-mk-line border-t-mk-orange"></div>
            <p className="text-xs font-medium text-mk-sub">
              {t("common.loading")}
            </p>
          </div>
        )}

      {data && (
        <>
          <section className="flex flex-col gap-2">
            <h2 className="flex items-center justify-center gap-1.5 text-xs text-mk-sub">
              <Icon name="cup" className="h-4 w-4" />
              {t("stats.section.lifetime")}
            </h2>
            <div className="grid w-full grid-cols-2 gap-2">
              <StatCard
                label={t("stats.card.players")}
                value={data.totalPlayers}
              />
              <StatCard
                label={t("stats.card.finishedRuns")}
                value={data.runsLifetime}
              />
            </div>
            <StatCard
              label={t("stats.card.blocksOwned")}
              value={data.totalBlocks}
            />
            <div className="grid w-full grid-cols-2 gap-2">
              <StatCard
                label={t("stats.card.kmTraveled")}
                value={Math.round(data.totalDistanceMeters / 1000)}
                suffix=" km"
              />
              <StatCard
                label={t("stats.card.captureTxs")}
                value={data.captureTxs}
              />
            </div>
          </section>

          <RunsSection data={data} />

          <section className="flex flex-col gap-2">
            <h2 className="flex items-center justify-center gap-1.5 text-xs text-mk-sub">
              <Icon name="community" className="h-4 w-4" />
              {t("stats.section.active")}
            </h2>
            <div className="grid w-full grid-cols-3 gap-2">
              <StatCard label={t("stats.card.dau")} value={data.dau} />
              <StatCard label={t("stats.card.wau")} value={data.wau} />
              <StatCard label={t("stats.card.mau")} value={data.mau} />
            </div>
            <HistoryChart
              url="/api/stats/active-history"
              metrics={[
                { key: "dau", label: t("stats.card.dau") },
                { key: "wau", label: t("stats.card.wau") },
                { key: "mau", label: t("stats.card.mau") },
              ]}
              note={t("stats.active.note")}
            />
          </section>

          <RetentionSection data={data} />

          <section className="flex flex-col gap-2">
            <h2 className="flex items-center justify-center gap-1.5 text-xs text-mk-sub">
              <Icon name="link" className="h-4 w-4" />
              {t("stats.section.onchain")}
            </h2>
            <div className="grid w-full grid-cols-2 gap-2">
              <StatCard
                label={t("stats.card.hexesMinted")}
                value={data.hexesOnchain}
                subtitle={`${Math.round((data.hexesOnchain / data.totalBlocks) * 100)}% ${t("stats.card.ofTotal")}`}
              />
              <StatCard
                label={t("stats.card.holders")}
                value={data.onchainHolders}
              />
            </div>
            <div className="grid w-full grid-cols-2 gap-2">
              <StatCard
                label={t("stats.card.txs24h")}
                value={data.onchainTxs24h}
              />
              <StatCard
                label={t("stats.card.txs7d")}
                value={data.onchainTxs7d}
              />
            </div>
            <HistoryChart
              url="/api/stats/onchain-history"
              metrics={[
                { key: "hexes", label: t("stats.history.hexes") },
                { key: "holders", label: t("stats.history.holders") },
                { key: "txs", label: t("stats.history.txs") },
              ]}
              note={t("stats.onchain.note")}
            />
          </section>

          {data.topCountries.length > 0 && (
            <TopCountriesSection
              countries={data.topCountries}
              citiesByCountry={data.citiesByCountry}
            />
          )}

          <TopCrews />

          <section className="flex flex-col gap-2 mk-flat p-3">
            <h3 className="flex items-center justify-center gap-1.5 text-xs text-mk-sub">
              <Icon name="doc" className="h-4 w-4" />
              {t("stats.section.contracts")}
            </h3>
            <div className="flex flex-col gap-2 text-[12px]">
              <div className="flex justify-between gap-2">
                <span className="shrink-0 text-mk-sub">{t("stats.card.hexesContract")}:</span>
                <a
                  href={`https://celoscan.io/address/${data.hexesContract}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all text-right font-mono text-mk-orange-text"
                >
                  {data.hexesContract}
                </a>
              </div>
              <div className="flex justify-between gap-2">
                <span className="shrink-0 text-mk-sub">{t("stats.card.badgesContract")}:</span>
                <a
                  href={`https://celoscan.io/address/${data.badgesContract}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all text-right font-mono text-mk-orange-text"
                >
                  {data.badgesContract}
                </a>
              </div>
            </div>
          </section>
        </>
      )}
        <LegalFooter />
      </div>
    </main>
  );
}

/**
 * A retention rate needs a cohort big enough to mean something. Most players
 * arrived after 7 Oct 2026, so D7 and D30 came from a handful of early
 * players and read 100% / 0%. Hide a rate until its cohorts reach this size.
 */
const MIN_RETENTION_COHORT = 100;

const pct = (locale: string) => (v: number) => `${fixedNumber(v * 100, locale, 1)}%`;
const km = (locale: string) => (v: number) => `${groupNumber(v, locale, 1)} km`;

function RetentionSection({ data }: { data: Analytics }) {
  const { t, locale } = useLocale();
  const sizes = data.retentionCohort;
  const cards = (
    [
      ["d1", t("stats.card.d1")],
      ["d7", t("stats.card.d7")],
      ["d30", t("stats.card.d30")],
    ] as const
  ).filter(([k]) => (sizes ? sizes[k] >= MIN_RETENTION_COHORT : false));
  if (cards.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex items-center justify-center gap-1.5 text-xs text-mk-sub">
        <Icon name="stats" className="h-4 w-4" />
        {t("stats.section.retention")}
      </h2>
      <div className={`grid w-full gap-2 ${cards.length === 1 ? "grid-cols-1" : cards.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
        {cards.map(([k, label]) => (
          <StatCard key={k} label={label} value={Math.round(data.retention[k] * 100)} suffix="%" />
        ))}
      </div>
      <HistoryChart
        url="/api/stats/retention-history"
        metrics={[
          { key: "d1", label: t("stats.card.d1"), format: pct(locale) },
          { key: "d7", label: t("stats.card.d7"), format: pct(locale) },
          { key: "d30", label: t("stats.card.d30"), format: pct(locale) },
        ]}
        note={t("stats.retention.note")}
        partialLast={false}
      />
    </section>
  );
}

const MODE_ORDER: MoveMode[] = ["foot", "bike", "moto", "car", "bus", "train", "plane", "boat", "horse"];

function formatMeters(m: number, locale: string): string {
  return m >= 1000 ? `${fixedNumber(m / 1000, locale, 1)} km` : `${groupNumber(m, locale)} m`;
}

function RunsSection({ data }: { data: Analytics }) {
  const { t, locale } = useLocale();
  if (!data.runsByMode || !data.typicalRun || !data.records) return null;
  const byMode = new Map(data.runsByMode.map((r) => [r.mode, r]));
  const totalRuns = data.runsByMode.reduce((sum, r) => sum + r.runs, 0);
  const totalBlocks = data.runsByMode.reduce((sum, r) => sum + r.blocks, 0);
  const days = data.runsPerDay ?? [];
  const maxDay = Math.max(1, ...days.map((d) => d.runs));
  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex items-center justify-center gap-1.5 text-xs text-mk-sub">
        <Icon name="foot" className="h-4 w-4" />
        {t("stats.section.runs")}
      </h2>

      <div className="flex flex-col gap-2 mk-flat p-3">
        <p className="text-xs text-mk-sub">
          {t("stats.runs.byMode")}
        </p>
        {MODE_ORDER.map((mode) => {
          const row = byMode.get(mode);
          if (!row) return null;
          const runPct = totalRuns ? Math.round((row.runs / totalRuns) * 100) : 0;
          const blockPct = totalBlocks ? Math.round((row.blocks / totalBlocks) * 100) : 0;
          return (
            <div key={mode} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <MoveModeIcon mode={mode} showLabel className="font-semibold text-mk-text" />
                <span className="tabular-nums text-mk-sub">
                  {groupNumber(row.runs, locale)} {t("stats.card.runs")} · {groupNumber(row.blocks, locale)}{" "}
                  {t("stats.runs.blocks")} · {formatMeters(row.meters, locale)}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[12px] tabular-nums text-mk-sub">
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-mk-well">
                  <span className="block h-full rounded-full bg-mk-orange" style={{ width: `${runPct}%` }} />
                </span>
                <span className="shrink-0 whitespace-nowrap text-right">
                  {runPct}% {t("stats.runs.ofRuns")} · {blockPct}% {t("stats.runs.ofBlocks")}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-1 text-xs text-mk-sub">
        {t("stats.runs.typical")}
      </p>
      <div className="grid w-full grid-cols-3 gap-2">
        <StatCard
          label={t("stats.runs.duration")}
          value={Math.round(data.typicalRun.seconds / 60)}
          suffix=" min"
        />
        <StatCard
          label={t("stats.runs.distance")}
          value={
            data.typicalRun.meters >= 1000
              ? Number((data.typicalRun.meters / 1000).toFixed(1))
              : data.typicalRun.meters
          }
          suffix={data.typicalRun.meters >= 1000 ? " km" : " m"}
        />
        <StatCard label={t("stats.runs.blocks")} value={data.typicalRun.blocks} />
      </div>
      <div className="grid w-full grid-cols-3 gap-2">
        <StatCard label={t("stats.runs.recordBlocks")} value={data.records.blocks} />
        <StatCard
          label={t("stats.runs.recordDistance")}
          value={Number((data.records.meters / 1000).toFixed(1))}
          suffix=" km"
        />
        <StatCard label={t("stats.runs.conquests")} value={data.conquests ?? 0} />
      </div>
      <HistoryChart
        url="/api/stats/runs-history"
        metrics={[
          { key: "minutes", label: t("stats.history.perRoute.duration"), format: (v) => `${groupNumber(v, locale)} min` },
          { key: "typicalKm", label: t("stats.history.perRoute.distance"), format: km(locale) },
          { key: "typicalBlocks", label: t("stats.history.perRoute.blocks") },
        ]}
        note={t("stats.typical.note")}
      />

      {days.length > 0 && (
        <div className="flex flex-col gap-2 mk-flat p-3">
          <p className="text-xs text-mk-sub">
            {t("stats.runs.perDay")}
          </p>
          <div className="flex h-24 items-end gap-1">
            {days.map((d) => (
              <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                <span className="h-4 shrink-0 text-[12px] leading-4 tabular-nums text-mk-sub">
                  {d.runs > 0 ? d.runs : ""}
                </span>
                {/* The bar shares its column with the number above it, so it
                    is sized against what the number leaves (1rem + the gap).
                    Sized against the whole column, every tall bar was squeezed
                    to the same height: 141, 168 and 169 looked alike. */}
                <span
                  className="w-full shrink-0 rounded-t bg-mk-orange"
                  style={{
                    height: `max(2px, calc((100% - 1.25rem) * ${d.runs / maxDay}))`,
                  }}
                  title={`${d.day}: ${d.runs}`}
                />
              </div>
            ))}
          </div>
          <div className="flex justify-between text-[12px] text-mk-sub">
            <span>{new Date(`${days[0].day}T12:00:00Z`).toLocaleDateString(locale, { month: "short", day: "numeric" })}</span>
            <span>{new Date(`${days[days.length - 1].day}T12:00:00Z`).toLocaleDateString(locale, { month: "short", day: "numeric" })}</span>
          </div>
        </div>
      )}
      <HistoryChart
        url="/api/stats/runs-history"
        metrics={[
          { key: "runs", label: t("stats.history.perDay.routes") },
          { key: "blocks", label: t("stats.history.perDay.blocks") },
          { key: "km", label: t("stats.history.perDay.distance"), format: km(locale) },
        ]}
        note={t("stats.runs.note")}
      />
    </section>
  );
}

function StatCard({
  label,
  value,
  suffix,
  subtitle,
}: {
  label: string;
  value: number;
  suffix?: string;
  subtitle?: string;
}) {
  const { locale } = useLocale();
  // The number's size follows the tile's width, never its own length, so
  // the tiles of one row (equal widths) show one size: 24 px where there is
  // room, smaller in a three-tile row on a narrow phone.
  return (
    <div className="mk-flat @container p-3 text-center">
      <div className="flex flex-col items-center gap-1">
        <span className="mk-num text-[min(1.5rem,26cqw)] leading-tight text-mk-text">
          {groupNumber(value, locale, 1)}
          {suffix && <span className="text-sm">{suffix}</span>}
        </span>
        <span className="break-words text-xs text-mk-sub">{label}</span>
        {subtitle && (
          <span className="break-words text-[12px] font-medium text-mk-sub">{subtitle}</span>
        )}
      </div>
    </div>
  );
}

function TopCountriesSection({
  countries,
  citiesByCountry,
}: {
  countries: Array<{ country: string; count: number }>;
  citiesByCountry: Array<{ country: string; city: string; count: number }>;
}) {
  const { t, locale } = useLocale();
  const [expandedCount, setExpandedCount] = useState(5);
  const [expandedCountries, setExpandedCountries] = useState<Set<string>>(new Set());

  const citiesMap = new Map<string, Array<{ city: string; count: number }>>();
  for (const item of citiesByCountry) {
    if (!citiesMap.has(item.country)) {
      citiesMap.set(item.country, []);
    }
    citiesMap.get(item.country)!.push({ city: item.city, count: item.count });
  }

  const visibleCountries = countries.slice(0, expandedCount);
  const hasMore = expandedCount < countries.length;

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
    <section className="flex flex-col gap-2">
      <h2 className="flex items-center justify-center gap-1.5 text-xs text-mk-sub">
        <Icon name="globe" className="h-4 w-4" />
        {t("stats.section.countries")}
      </h2>
      <div className="flex flex-col gap-2 mk-flat p-3">
        {visibleCountries.map((country, idx) => {
          const cities = citiesMap.get(country.country) ?? [];
          const isExpanded = expandedCountries.has(country.country);
          return (
            <div key={country.country} className="flex flex-col rounded-md border border-mk-line bg-mk-surface">
              <div className="flex items-center justify-between p-2.5">
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-mk-well text-[12px] font-bold text-mk-text">
                    {idx + 1}
                  </span>
                  <span className="text-lg">{getFlag(country.country)}</span>
                  <span className="text-xs font-semibold text-mk-text">
                    {getCountryName(country.country, locale)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-mk-well px-2.5 py-0.5 text-xs font-bold text-mk-text">
                    {groupNumber(country.count, locale)}
                  </span>
                  {/* Always show expand button - every country should be expandable */}
                  <button
                    onClick={() => toggleCountry(country.country)}
                    className="flex h-5 w-5 items-center justify-center rounded-full bg-mk-well text-mk-sub hover:bg-mk-line"
                    aria-label={isExpanded ? t("stats.cities.hide") : t("stats.cities.show")}
                    title={isExpanded ? t("stats.cities.hide") : t("stats.cities.show")}
                  >
                    <span className="text-xs font-bold">{isExpanded ? "−" : "+"}</span>
                  </button>
                </div>
              </div>
              {/* Cities open inside the country's own box, not as boxes of
                  their own under it. */}
              {isExpanded && (
                <div className="flex flex-col gap-1 border-t border-mk-line py-1.5 pl-9 pr-2.5">
                  {cities.length === 0 ? (
                    <div className="py-1 text-xs italic text-mk-sub">
                      {t("stats.cities.processing")}
                    </div>
                  ) : (
                    cities.map((city) => (
                      <div
                        key={city.city}
                        className="flex items-center justify-between py-1"
                      >
                        <span className="text-xs text-mk-sub">{city.city}</span>
                        <span className="text-xs font-semibold text-mk-sub">
                          {groupNumber(city.count, locale)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          );
        })}
        {hasMore && (
          <button
            onClick={() => setExpandedCount((prev) => Math.min(prev + 5, countries.length))}
            className="mt-1 flex items-center justify-center gap-1 rounded-lg border border-mk-line bg-mk-bg py-2 text-xs font-medium text-mk-sub hover:bg-mk-well"
          >
            {t("stats.countries.showMore")}
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        )}
      </div>
    </section>
  );
}

function getFlag(code: string): string {
  if (code.length === 3) {
    const iso2 = countries.alpha3ToAlpha2(code);
    if (iso2) {
      const codePoints = [...iso2].map(char => 127397 + char.charCodeAt(0));
      return String.fromCodePoint(...codePoints);
    }
  }
  return "";
}

function getCountryName(code: string, locale: "en" | "es" = "en"): string {
  const name = countries.getName(code, locale, { select: "official" });
  return name || code;
}

