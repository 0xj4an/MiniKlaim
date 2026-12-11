import { describe, expect, it } from "vitest";
import {
  atDestination,
  bearingDeg,
  distanceKm,
  inFlightEnvelope,
  liveMatch,
  originCandidates,
} from "@/lib/runs/flightMatch";
import type { Aircraft } from "@/lib/runs/flightSources";

const T = new Date("2026-12-11T15:00:00Z");
const at = (min: number) => new Date(T.getTime() + min * 60_000);
// Medellin (MDE) and Bogota (BOG), about 215 km apart.
const MDE = { lat: 6.1645, lon: -75.4231 };
const BOG = { lat: 4.7016, lon: -74.1469 };

function plane(p: Partial<Aircraft> & { lat: number; lon: number }): Aircraft {
  return {
    hex: "0acb03",
    callsign: "AVA9321",
    onGround: false,
    altFt: 24000,
    gsKmh: 750,
    track: bearingDeg(MDE, BOG),
    at: T,
    ...p,
  };
}

describe("distanceKm and bearingDeg", () => {
  it("measure MDE to BOG", () => {
    expect(distanceKm(MDE, BOG)).toBeGreaterThan(200);
    expect(distanceKm(MDE, BOG)).toBeLessThan(230);
    const b = bearingDeg(MDE, BOG);
    expect(b).toBeGreaterThan(130);
    expect(b).toBeLessThan(150);
  });
});

describe("liveMatch", () => {
  const here = { lat: 5.5, lon: -74.8, at: T };
  const kmh = 760;
  const bearing = bearingDeg(MDE, BOG);

  it("matches an airborne aircraft near the player at a similar speed and heading", () => {
    const a = plane({ lat: 5.55, lon: -74.82 });
    expect(liveMatch({ at: here, kmh, bearing, aircraft: [a] })?.hex).toBe("0acb03");
  });

  it("ignores aircraft on the ground, far away, too slow or going elsewhere", () => {
    const aircraft = [
      plane({ hex: "a1", lat: 5.5, lon: -74.8, onGround: true }),
      plane({ hex: "a2", lat: 6.0, lon: -74.8 }),
      plane({ hex: "a3", lat: 5.5, lon: -74.8, gsKmh: 200 }),
      plane({ hex: "a4", lat: 5.5, lon: -74.8, track: (bearing + 180) % 360 }),
    ];
    expect(liveMatch({ at: here, kmh, bearing, aircraft })).toBeNull();
  });

  it("gives an old fix the distance the aircraft flew since", () => {
    const old = plane({ lat: 5.55 + 0.15, lon: -74.82, at: new Date(T.getTime() - 60_000) });
    expect(liveMatch({ at: here, kmh, bearing, aircraft: [old] })).not.toBeNull();
    const fresh = plane({ lat: 5.55 + 0.15, lon: -74.82 });
    expect(liveMatch({ at: here, kmh, bearing, aircraft: [fresh] })).toBeNull();
  });

  it("skips speed and heading when the run has none", () => {
    const a = plane({ lat: 5.5, lon: -74.8, gsKmh: 300, track: 10 });
    expect(liveMatch({ at: here, kmh: null, bearing: null, aircraft: [a] })).not.toBeNull();
  });

  it("after a match only the same aircraft counts", () => {
    const other = plane({ hex: "bbbbbb", lat: 5.5, lon: -74.8 });
    expect(liveMatch({ at: here, kmh, bearing, aircraft: [other], stickTo: "0acb03" })).toBeNull();
    const same = plane({ lat: 5.52, lon: -74.81, gsKmh: 100 });
    expect(liveMatch({ at: here, kmh, bearing, aircraft: [same], stickTo: "0acb03" })).not.toBeNull();
  });
});

describe("bookends", () => {
  it("candidates are the aircraft within 5 km of the player, nearest first", () => {
    const origin = { ...MDE, at: T };
    const list = originCandidates(origin, [
      plane({ hex: "far", lat: MDE.lat + 0.1, lon: MDE.lon, onGround: true }),
      plane({ hex: "near", lat: MDE.lat + 0.005, lon: MDE.lon, onGround: true }),
      plane({ hex: "nearest", lat: MDE.lat + 0.001, lon: MDE.lon, onGround: true }),
    ]);
    expect(list.map((a) => a.hex)).toEqual(["nearest", "near"]);
  });

  it("the aircraft must be next to the player at the destination", () => {
    expect(atDestination(BOG, plane({ lat: BOG.lat + 0.01, lon: BOG.lon, onGround: true }))).toBe(true);
    expect(atDestination(BOG, plane({ lat: BOG.lat + 0.5, lon: BOG.lon }))).toBe(false);
    expect(atDestination(BOG, null)).toBe(false);
  });
});

describe("inFlightEnvelope", () => {
  const origin = { ...MDE, at: at(0) };
  const dest = { ...BOG, at: at(60) };

  it("accepts a point on the way at the right time", () => {
    const mid = { lat: (MDE.lat + BOG.lat) / 2, lon: (MDE.lon + BOG.lon) / 2, at: at(30) };
    expect(inFlightEnvelope(origin, dest, mid)).toBe(true);
  });

  it("refuses a point too far from the origin for the time elapsed", () => {
    const early = { lat: BOG.lat + 0.2, lon: BOG.lon, at: at(2) };
    expect(inFlightEnvelope(origin, dest, early)).toBe(false);
  });

  it("refuses a detour far off the line", () => {
    const off = { lat: 7.5, lon: -72.5, at: at(30) };
    expect(inFlightEnvelope(origin, dest, off)).toBe(false);
  });

  it("refuses a point outside the time between the bookends", () => {
    const mid = { lat: (MDE.lat + BOG.lat) / 2, lon: (MDE.lon + BOG.lon) / 2, at: at(90) };
    expect(inFlightEnvelope(origin, dest, mid)).toBe(false);
  });
});
