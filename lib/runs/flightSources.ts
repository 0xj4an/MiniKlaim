import { createLogger } from "@/lib/logger";

const log = createLogger("runs:flight-sources");

/** One aircraft as a live ADS-B source reports it. */
export type Aircraft = {
  /** ICAO 24-bit address, lower case hex. */
  hex: string;
  callsign: string | null;
  onGround: boolean;
  lat: number;
  lon: number;
  altFt: number | null;
  gsKmh: number | null;
  /** Degrees from north. */
  track: number | null;
  /** When the position was fixed. */
  at: Date;
};

/**
 * A source of live aircraft positions. `null` means the source failed or is
 * unavailable; an empty list is a definitive "no aircraft there".
 */
export type FlightSource = {
  name: string;
  enabled: () => boolean;
  point: (lat: number, lon: number, radiusKm: number) => Promise<Aircraft[] | null>;
  byHex: (hex: string) => Promise<Aircraft | null | undefined>;
};

const TIMEOUT_MS = 2_000;
const KNOT_KMH = 1.852;

type ReadsbAircraft = {
  hex?: unknown;
  flight?: unknown;
  alt_baro?: unknown;
  gs?: unknown;
  track?: unknown;
  true_heading?: unknown;
  lat?: unknown;
  lon?: unknown;
  seen_pos?: unknown;
};

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** readsb JSON (adsb.lol and its siblings) to Aircraft; null when it has no position. */
export function parseReadsb(raw: ReadsbAircraft, now: Date): Aircraft | null {
  const lat = num(raw.lat);
  const lon = num(raw.lon);
  if (typeof raw.hex !== "string" || lat === null || lon === null) return null;
  const gs = num(raw.gs);
  const alt = num(raw.alt_baro);
  const seen = num(raw.seen_pos) ?? 0;
  const callsign = typeof raw.flight === "string" ? raw.flight.trim() || null : null;
  return {
    hex: raw.hex.toLowerCase().replace(/^~/, ""),
    callsign,
    onGround: raw.alt_baro === "ground",
    lat,
    lon,
    altFt: alt,
    gsKmh: gs === null ? null : gs * KNOT_KMH,
    track: num(raw.track) ?? num(raw.true_heading),
    at: new Date(now.getTime() - Math.max(0, seen) * 1000),
  };
}

/**
 * adsb.lol says its rate limits change with load, so the real allowance is
 * unknown. Each container spends at most this many calls per UTC day
 * (ADSBLOL_DAILY_BUDGET, default 200; both containers share the host IP).
 */
export const DEFAULT_DAILY_BUDGET = 200;
export function dailyCallBudget(env: Record<string, string | undefined> = process.env): number {
  const n = Number.parseInt(env.ADSBLOL_DAILY_BUDGET ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DAILY_BUDGET;
}

/** After a 429 or a 5xx the source rests this long in this container. */
export const BACKOFF_MS = 10 * 60_000;
/** After no answer at all (network error, timeout) it rests this long. */
export const NO_ANSWER_BACKOFF_MS = 2 * 60_000;
const STATE_LOG_EVERY_MS = 60 * 60_000;

const budget = { day: "", calls: 0, backoffUntil: 0, lastStateLog: 0 };

export function flightCallsToday(now = new Date()): number {
  return budget.day === now.toISOString().slice(0, 10) ? budget.calls : 0;
}

/** Budget and backoff state, logged at most once an hour. */
function logState(now: Date, event: string, extra: Record<string, unknown> = {}): void {
  if (now.getTime() - budget.lastStateLog < STATE_LOG_EVERY_MS) return;
  budget.lastStateLog = now.getTime();
  log.warn("flight source limited", {
    event,
    calls: budget.calls,
    budget: dailyCallBudget(),
    backoffUntil: budget.backoffUntil ? new Date(budget.backoffUntil).toISOString() : null,
    ...extra,
  });
}

function spendCall(now: Date): boolean {
  const day = now.toISOString().slice(0, 10);
  if (budget.day !== day) {
    budget.day = day;
    budget.calls = 0;
  }
  if (now.getTime() < budget.backoffUntil) {
    logState(now, "backoff");
    return false;
  }
  if (budget.calls >= dailyCallBudget()) {
    logState(now, "budget used up");
    return false;
  }
  budget.calls += 1;
  return true;
}

export function resetFlightBudget(): void {
  budget.day = "";
  budget.calls = 0;
  budget.backoffUntil = 0;
  budget.lastStateLog = 0;
}

async function readsbGet(url: string, headers: Record<string, string>): Promise<ReadsbAircraft[] | null> {
  const now = new Date();
  if (!spendCall(now)) return null;
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (!res.ok) {
      if (res.status === 429 || res.status >= 500) {
        budget.backoffUntil = now.getTime() + BACKOFF_MS;
        budget.lastStateLog = 0;
        logState(now, "backing off", { status: res.status });
      } else {
        log.warn("flight source answered an error", { url, status: res.status });
      }
      return null;
    }
    const body = (await res.json()) as { ac?: unknown };
    return Array.isArray(body.ac) ? (body.ac as ReadsbAircraft[]) : [];
  } catch (e) {
    budget.backoffUntil = now.getTime() + NO_ANSWER_BACKOFF_MS;
    budget.lastStateLog = 0;
    logState(now, "backing off", {
      error: (e instanceof Error ? e.message : String(e)).slice(0, 200),
    });
    return null;
  }
}

/** adsb.lol, ODbL 1.0. Works without a key (500 requests a day per IP). */
export const adsbLol: FlightSource = {
  name: "adsb.lol",
  enabled: () => process.env.ADSBLOL_DISABLED !== "1",
  async point(lat, lon, radiusKm) {
    const nm = Math.min(250, Math.max(1, Math.ceil(radiusKm / KNOT_KMH)));
    const key = process.env.ADSBLOL_API_KEY;
    const ac = await readsbGet(
      `https://api.adsb.lol/v2/point/${lat.toFixed(4)}/${lon.toFixed(4)}/${nm}`,
      key ? { "x-api-key": key } : {},
    );
    if (ac === null) return null;
    const now = new Date();
    return ac.map((a) => parseReadsb(a, now)).filter((a): a is Aircraft => a !== null);
  },
  async byHex(hex) {
    const key = process.env.ADSBLOL_API_KEY;
    const ac = await readsbGet(
      `https://api.adsb.lol/v2/hex/${encodeURIComponent(hex)}`,
      key ? { "x-api-key": key } : {},
    );
    if (ac === null) return undefined;
    const now = new Date();
    return ac.map((a) => parseReadsb(a, now)).find((a): a is Aircraft => a !== null) ?? null;
  },
};

/** In order of preference. Adding a source is one entry here. */
export const FLIGHT_SOURCES: FlightSource[] = [adsbLol];

/** First enabled source that answers; null when none does. */
export async function aircraftNear(
  lat: number,
  lon: number,
  radiusKm: number,
  sources: FlightSource[] = FLIGHT_SOURCES,
): Promise<{ source: string; aircraft: Aircraft[] } | null> {
  for (const s of sources) {
    if (!s.enabled()) continue;
    const aircraft = await s.point(lat, lon, radiusKm);
    if (aircraft !== null) return { source: s.name, aircraft };
  }
  return null;
}

/**
 * Where one aircraft is now. `undefined`: no source answered. `null`: the
 * sources answered and do not see it.
 */
export async function aircraftByHex(
  hex: string,
  sources: FlightSource[] = FLIGHT_SOURCES,
): Promise<{ source: string; aircraft: Aircraft | null } | undefined> {
  for (const s of sources) {
    if (!s.enabled()) continue;
    const found = await s.byHex(hex);
    if (found !== undefined) return { source: s.name, aircraft: found };
  }
  return undefined;
}
