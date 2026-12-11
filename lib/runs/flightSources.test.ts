import { describe, expect, it, vi } from "vitest";
import {
  aircraftByHex,
  aircraftNear,
  parseReadsb,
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
