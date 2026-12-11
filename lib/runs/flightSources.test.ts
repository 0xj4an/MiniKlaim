import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BACKOFF_MS,
  NO_ANSWER_BACKOFF_MS,
  adsbLol,
  aircraftByHex,
  aircraftNear,
  dailyCallBudget,
  flightCallsToday,
  parseReadsb,
  resetFlightBudget,
  type Aircraft,
  type FlightSource,
} from "@/lib/runs/flightSources";

const NOW = new Date("2026-12-11T21:30:00Z");

describe("parseReadsb", () => {
  it("reads an adsb.lol aircraft in km/h, with the fix time", () => {
    const a = parseReadsb(
      {
        hex: "0AC138",
        flight: "NSE8605 ",
        alt_baro: 24000,
        gs: 400,
        track: 140.5,
        lat: 6.2,
        lon: -75.5,
        seen_pos: 2,
      },
      NOW,
    );
    expect(a).toMatchObject({ hex: "0ac138", callsign: "NSE8605", onGround: false, altFt: 24000, track: 140.5 });
    expect(a!.gsKmh).toBeCloseTo(740.8, 1);
    expect(a!.at.getTime()).toBe(NOW.getTime() - 2000);
  });

  it("knows an aircraft on the ground and drops one without a position", () => {
    expect(parseReadsb({ hex: "abc", alt_baro: "ground", lat: 1, lon: 2 }, NOW)?.onGround).toBe(true);
    expect(parseReadsb({ hex: "abc", alt_baro: 1000 }, NOW)).toBeNull();
  });
});

function source(name: string, point: Aircraft[] | null, enabled = true): FlightSource {
  return {
    name,
    enabled: () => enabled,
    point: vi.fn(async () => point),
    byHex: vi.fn(async () => (point === null ? undefined : (point[0] ?? null))),
  };
}

describe("source chain", () => {
  const a = parseReadsb({ hex: "0acb03", lat: 6, lon: -75, alt_baro: 20000 }, NOW)!;

  it("falls over to the next source when one fails, and skips disabled ones", async () => {
    const off = source("off", [a], false);
    const down = source("down", null);
    const up = source("up", [a]);
    const got = await aircraftNear(6, -75, 15, [off, down, up]);
    expect(got).toEqual({ source: "up", aircraft: [a] });
    expect(off.point).not.toHaveBeenCalled();
  });

  it("an empty answer is final", async () => {
    const empty = source("empty", []);
    const up = source("up", [a]);
    expect(await aircraftNear(6, -75, 15, [empty, up])).toEqual({ source: "empty", aircraft: [] });
    expect(up.point).not.toHaveBeenCalled();
  });

  it("no source answering is null for a point and undefined for a hex", async () => {
    expect(await aircraftNear(6, -75, 15, [source("down", null)])).toBeNull();
    expect(await aircraftByHex("0acb03", [source("down", null)])).toBeUndefined();
    expect(await aircraftByHex("0acb03", [source("empty", [])])).toEqual({ source: "empty", aircraft: null });
  });
});

describe("adsb.lol limits", () => {
  const ok = () => new Response(JSON.stringify({ ac: [] }), { status: 200 });

  beforeEach(() => {
    resetFlightBudget();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("the daily budget per container defaults low and is set by env", () => {
    expect(dailyCallBudget({})).toBe(200);
    expect(dailyCallBudget({ ADSBLOL_DAILY_BUDGET: "50" })).toBe(50);
    expect(dailyCallBudget({ ADSBLOL_DAILY_BUDGET: "0" })).toBe(0);
    expect(dailyCallBudget({ ADSBLOL_DAILY_BUDGET: "lots" })).toBe(200);
  });

  it("stops calling once the day's budget is spent, and starts again the next UTC day", async () => {
    vi.stubEnv("ADSBLOL_DAILY_BUDGET", "3");
    const fetchMock = vi.fn(async () => ok());
    vi.stubGlobal("fetch", fetchMock);
    for (let i = 0; i < 3; i++) expect(await adsbLol.point(6, -75, 15)).toEqual([]);
    expect(await adsbLol.point(6, -75, 15)).toBeNull();
    expect(await adsbLol.byHex("0acb03")).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(flightCallsToday()).toBe(3);

    vi.setSystemTime(new Date("2026-12-12T00:00:01Z"));
    expect(await adsbLol.point(6, -75, 15)).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("rests 10 min after a 429 or a 5xx, not after other errors", async () => {
    const fetchMock = vi.fn(async () => new Response("slow down", { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await adsbLol.point(6, -75, 15)).toBeNull();
    fetchMock.mockImplementation(async () => ok());
    vi.setSystemTime(new Date(NOW.getTime() + BACKOFF_MS - 1_000));
    expect(await adsbLol.byHex("0acb03")).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date(NOW.getTime() + BACKOFF_MS));
    expect(await adsbLol.point(6, -75, 15)).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockImplementation(async () => new Response("", { status: 503 }));
    expect(await adsbLol.point(6, -75, 15)).toBeNull();
    expect(await adsbLol.point(6, -75, 15)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);

    resetFlightBudget();
    fetchMock.mockImplementation(async () => new Response("", { status: 404 }));
    expect(await adsbLol.byHex("0acb03")).toBeUndefined();
    expect(await adsbLol.byHex("0acb03")).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("rests 2 min when the source does not answer at all", async () => {
    const fetchMock = vi.fn(async (): Promise<Response> => {
      throw new Error("The operation was aborted due to timeout");
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await adsbLol.point(6, -75, 15)).toBeNull();
    vi.setSystemTime(new Date(NOW.getTime() + NO_ANSWER_BACKOFF_MS - 1_000));
    expect(await adsbLol.point(6, -75, 15)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(NOW.getTime() + NO_ANSWER_BACKOFF_MS));
    fetchMock.mockImplementation(async () => ok());
    expect(await adsbLol.point(6, -75, 15)).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
