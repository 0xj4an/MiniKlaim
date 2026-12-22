import { describe, expect, it } from "vitest";
import {
  bearingDeg,
  distanceKm,
  inFlightEnvelope,
  liveFit,
  liveMatch,
  originCandidates,
  otherTripAircraft,
  passengerFits,
  phoneAltitudeOf,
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
    const a = plane({ lat: 5.52, lon: -74.81 });
    expect(liveMatch({ at: here, kmh, bearing, aircraft: [a] })?.hex).toBe("0acb03");
    expect(liveFit({ at: here, kmh, bearing, aircraft: [a] })?.km).toBeLessThan(3);
  });

  it("ignores aircraft on the ground, far away, too slow or going elsewhere", () => {
    const aircraft = [
      plane({ hex: "a1", lat: 5.5, lon: -74.8, onGround: true }),
      plane({ hex: "a2", lat: 6.0, lon: -74.8 }),
      // 15 km away: matched before B025, not any more (5 km).
      plane({ hex: "a5", lat: 5.635, lon: -74.8 }),
      plane({ hex: "a3", lat: 5.5, lon: -74.8, gsKmh: 200 }),
      plane({ hex: "a4", lat: 5.5, lon: -74.8, track: (bearing + 180) % 360 }),
    ];
    expect(liveMatch({ at: here, kmh, bearing, aircraft })).toBeNull();
  });

  it("gives an old fix the distance the aircraft flew since", () => {
    // 11 km off; 60 s at 750 km/h is 12.5 km of slack.
    const old = plane({ lat: 5.6, lon: -74.8, at: new Date(T.getTime() - 60_000) });
    expect(liveMatch({ at: here, kmh, bearing, aircraft: [old] })).not.toBeNull();
    const fresh = plane({ lat: 5.6, lon: -74.8 });
    expect(liveMatch({ at: here, kmh, bearing, aircraft: [fresh] })).toBeNull();
  });

  it("skips heading when the run has none, but never speed (B025 rule 1)", () => {
    const a = plane({ lat: 5.5, lon: -74.8, track: 10 });
    expect(liveMatch({ at: here, kmh, bearing: null, aircraft: [a] })).not.toBeNull();
    expect(liveMatch({ at: here, kmh: null, bearing: null, aircraft: [a] })).toBeNull();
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

describe("B025 passenger tolerance (T&S sign-off cases)", () => {
  const here = { lat: 5.5, lon: -74.8, at: T };
  const near = { lat: 5.51, lon: -74.8 };

  it("a passenger at cruise passes", () => {
    const a = plane({ ...near, altFt: 36_000, gsKmh: 850 });
    expect(liveMatch({ at: here, kmh: 820, bearing: null, aircraft: [a] })?.hex).toBe("0acb03");
  });

  it("a 300 km/h approach under FL100 passes", () => {
    const a = plane({ ...near, altFt: 8_000, gsKmh: 320 });
    expect(liveMatch({ at: here, kmh: 300, bearing: null, aircraft: [a] })?.hex).toBe("0acb03");
  });

  it("36,000 ft at 511 km/h fails, on speed ratio and on altitude alone", () => {
    // AIQ3171, run 36cfc8eb: an airliner at FL360 does about 850 over the ground.
    expect(liveMatch({ at: here, kmh: 511, bearing: null, aircraft: [plane({ ...near, altFt: 36_000, gsKmh: 850 })] })).toBeNull();
    // Even with a ground speed inside the ratio, FL360 needs 600 km/h or more.
    expect(passengerFits(plane({ ...near, altFt: 36_000, gsKmh: 560 }), 511)).toBe(false);
  });

  it("no measured speed fails", () => {
    const a = plane({ ...near, altFt: 36_000, gsKmh: 850 });
    expect(liveMatch({ at: here, kmh: null, bearing: null, aircraft: [a] })).toBeNull();
  });

  it("needs altitude and ground speed from the aircraft", () => {
    expect(passengerFits(plane({ ...near, altFt: null }), 760)).toBe(false);
    expect(passengerFits(plane({ ...near, gsKmh: null }), 760)).toBe(false);
    expect(passengerFits(plane({ ...near, onGround: true }), 760)).toBe(false);
  });

  it("speed ratio 0.75 to 1.33", () => {
    expect(passengerFits(plane({ ...near, gsKmh: 750 }), 1000)).toBe(true);
    expect(passengerFits(plane({ ...near, gsKmh: 740 }), 1000)).toBe(false);
    expect(passengerFits(plane({ ...near, gsKmh: 798 }), 600)).toBe(true);
    expect(passengerFits(plane({ ...near, gsKmh: 810 }), 600)).toBe(false);
  });

  it("below FL100 the run cannot be faster than 560 km/h", () => {
    expect(passengerFits(plane({ ...near, altFt: 9_000, gsKmh: 600 }), 580)).toBe(false);
    expect(passengerFits(plane({ ...near, altFt: 15_000, gsKmh: 600 }), 580)).toBe(true);
  });

  it("phone altitude, when sent, must agree", () => {
    const a = plane({ ...near, altFt: 36_000, gsKmh: 850 });
    expect(passengerFits(a, 820, { ft: 35_000, accuracyM: 50 })).toBe(true);
    expect(passengerFits(a, 820, { ft: 30_000, accuracyM: 50 })).toBe(false);
    // A vague phone altitude is not compared closely...
    expect(passengerFits(a, 820, { ft: 30_000, accuracyM: 400 })).toBe(true);
    // A phone on the ground with a good fix is never on an aircraft at altitude...
    expect(passengerFits(a, 820, { ft: 600, accuracyM: 30 })).toBe(false);
    // ...but a low reading with a vague or missing accuracy is not trusted.
    expect(passengerFits(a, 820, { ft: 600, accuracyM: 400 })).toBe(true);
    expect(passengerFits(a, 820, null)).toBe(true);
  });
});

describe("B025 rule 7: one aircraft per trip", () => {
  const t = (min: number) => new Date(T.getTime() + min * 60_000);

  it("two aircraft in 3 min fails", () => {
    expect(otherTripAircraft([{ hex: "aaaaaa", at: t(0) }], "bbbbbb", t(3))).toEqual([{ hex: "aaaaaa", at: t(0) }]);
  });

  it("the same aircraft, or another one more than 3 h later, is fine", () => {
    expect(otherTripAircraft([{ hex: "aaaaaa", at: t(0) }], "aaaaaa", t(3))).toEqual([]);
    expect(otherTripAircraft([{ hex: "aaaaaa", at: t(0) }], "bbbbbb", t(181))).toEqual([]);
  });

  it("names each other aircraft once, at its latest proof", () => {
    const prev = [
      { hex: "aaaaaa", at: t(0) },
      { hex: "aaaaaa", at: t(2) },
      { hex: "cccccc", at: t(4) },
    ];
    expect(otherTripAircraft(prev, "bbbbbb", t(5))).toEqual([
      { hex: "aaaaaa", at: t(2) },
      { hex: "cccccc", at: t(4) },
    ]);
  });
});

describe("phoneAltitudeOf (B025b: the phone sends metres)", () => {
  it("converts metres to feet and keeps accuracy in metres", () => {
    const p = phoneAltitudeOf([{ altitude: 10_000, altitudeAccuracy: 25 }]);
    expect(p?.ft).toBeCloseTo(32_808.4, 1);
    expect(p?.accuracyM).toBe(25);
  });

  it("takes the batch end: the last block with a usable altitude", () => {
    expect(phoneAltitudeOf([{ altitude: 100 }, { altitude: 3_000 }, {}])?.ft).toBeCloseTo(9_842.5, 1);
  });

  it("skips junk and keeps an altitude without a usable accuracy", () => {
    expect(phoneAltitudeOf([])).toBeNull();
    expect(phoneAltitudeOf([{ altitude: "high" }, { altitude: Number.NaN }, { altitude: 99_999 }, { altitude: -2_000 }])).toBeNull();
    expect(phoneAltitudeOf([{ altitude: 500, altitudeAccuracy: -1 }])).toMatchObject({ accuracyM: null });
    expect(phoneAltitudeOf([{ altitude: 500, altitudeAccuracy: "x" }])).toMatchObject({ accuracyM: null });
  });

  it("altitude 0 with no accuracy (an Android phone with no vertical fix) passes at 35,000 ft", () => {
    const a = plane({ lat: 5.51, lon: -74.8, altFt: 35_000, gsKmh: 850 });
    const phone = phoneAltitudeOf([{ altitude: 0 }]);
    expect(phone).toEqual({ ft: 0, accuracyM: null });
    expect(passengerFits(a, 820, phone)).toBe(true);
    expect(liveMatch({ at: { lat: 5.5, lon: -74.8, at: T }, kmh: 820, bearing: null, aircraft: [a], phone })?.hex).toBe("0acb03");
  });

  it("feeds rule 5 in feet: 9,150 m fits an aircraft at 30,000 ft, 914 m does not", () => {
    const a = plane({ lat: 5.51, lon: -74.8, altFt: 30_000, gsKmh: 850 });
    expect(passengerFits(a, 820, phoneAltitudeOf([{ altitude: 9_150, altitudeAccuracy: 20 }]))).toBe(true);
    expect(passengerFits(a, 820, phoneAltitudeOf([{ altitude: 914, altitudeAccuracy: 20 }]))).toBe(false);
  });
});
