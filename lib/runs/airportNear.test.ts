import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AIRPORTS_FILE,
  airportIndex,
  buildAirportIndex,
  PLANE_GROUND_RADIUS_KM,
  planeGroundAllowed,
} from "@/lib/runs/airportNear";

describe("buildAirportIndex", () => {
  const index = buildAirportIndex("6.5774,3.3212\n-1.319,36.928\n10,179.99\n\nbad,line\n");

  it("reads only the good lines", () => {
    expect(index.points).toBe(3);
  });

  it("measures the distance to the nearest point, within the radius", () => {
    expect(index.nearestKm(6.5774, 3.3212)).toBeCloseTo(0, 5);
    // 0.04 degrees of latitude is about 4.45 km.
    expect(index.nearestKm(6.6174, 3.3212)).toBeCloseTo(4.45, 1);
    expect(index.nearestKm(6.6274, 3.3212)).toBe(Number.POSITIVE_INFINITY);
    expect(index.nearestKm(6.6274, 3.3212, 10)).toBeCloseTo(5.56, 1);
  });

  it("finds a point across a 0.1 degree cell edge and across the antimeridian", () => {
    expect(index.nearestKm(6.5999, 3.2999)).toBeLessThan(PLANE_GROUND_RADIUS_KM);
    expect(index.nearestKm(10, -179.99)).toBeCloseTo(2.19, 1);
  });

  it("is empty for an empty file", () => {
    expect(buildAirportIndex("").points).toBe(0);
  });
});

describe("the bundled OurAirports points (lib/runs/data)", () => {
  // The rule fails open when the file is missing, so a lost file must fail
  // here instead of in production without a sound (Engineering Lead, B114).
  it("ships with the app and holds tens of thousands of points", () => {
    const index = buildAirportIndex(readFileSync(AIRPORTS_FILE, "utf8"));
    expect(index.points).toBeGreaterThan(60_000);
    expect(airportIndex()?.points).toBe(index.points);
  });

  it("is where the production image puts it: the runner copies lib/ from the build", () => {
    expect(AIRPORTS_FILE).toBe(join(process.cwd(), "lib", "runs", "data", "airports.csv"));
    const dockerfile = readFileSync(join(process.cwd(), "Dockerfile"), "utf8");
    expect(dockerfile).toMatch(/^COPY --from=builder \/app\/lib \.\/lib$/m);
  });

  it("has the airports players fly from, and nothing in the open sea or a city centre far from one", () => {
    // Lagos LOS, Abuja ABV, Nairobi NBO, Accra ACC, Bogota BOG, Mumbai BOM.
    for (const [lat, lng] of [
      [6.5774, 3.3212],
      [9.0068, 7.2632],
      [-1.3192, 36.9278],
      [5.6052, -0.1668],
      [4.7016, -74.1469],
      [19.0887, 72.8679],
    ]) {
      expect(planeGroundAllowed(lat, lng)).toBe(true);
    }
    expect(planeGroundAllowed(6.4474, 3.55)).toBe(false); // Lekki, Lagos
    expect(planeGroundAllowed(0, -30)).toBe(false); // mid Atlantic
  });
});
