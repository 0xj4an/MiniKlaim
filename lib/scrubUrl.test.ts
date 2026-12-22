import { describe, expect, it } from "vitest";
import { scrubRecord, scrubText, scrubUrl } from "./scrubUrl";

describe("scrubUrl", () => {
  it("drops the query of our own routes, where the location is", () => {
    expect(scrubUrl("/api/hexes?near=8c66e09a1b2c3ff&k=40")).toBe("/api/hexes");
    expect(scrubUrl("https://miniklaim.fun/api/nav/search?q=calle+10&lat=6.2")).toBe(
      "https://miniklaim.fun/api/nav/search",
    );
    expect(scrubUrl("https://www.miniklaim.fun/run#x")).toBe("https://www.miniklaim.fun/run");
  });

  it("keeps only the host of outside services", () => {
    expect(scrubUrl("https://api.adsb.lol/v2/point/6.2442/-75.5812/25")).toBe(
      "https://api.adsb.lol",
    );
    expect(scrubUrl("https://api.geoapify.com/v1/routing?apiKey=secret")).toBe(
      "https://api.geoapify.com",
    );
    expect(scrubUrl("https://notminiklaim.fun/a")).toBe("https://notminiklaim.fun");
  });

  it("leaves what is not a URL", () => {
    expect(scrubUrl("blob:https://miniklaim.fun/1")).toBe("blob:https://miniklaim.fun/1");
    expect(scrubUrl("plain")).toBe("plain");
  });
});

describe("scrubText", () => {
  it("cleans URLs inside a sentence and span names", () => {
    expect(scrubText("GET https://api.adsb.lol/v2/point/6.24/-75.58/25 failed")).toBe(
      "GET https://api.adsb.lol failed",
    );
    expect(scrubText("GET /api/hexes?near=8c66e09a1b2c3ff")).toBe("GET /api/hexes");
  });

  it("does not touch SQL or ordinary text", () => {
    const sql = "select a / b from runs where x = $1 and y ? 'k'";
    expect(scrubText(sql)).toBe(sql);
  });
});

describe("scrubRecord", () => {
  it("removes query attributes and keeps other types", () => {
    expect(
      scrubRecord({
        "url.query": "near=1",
        "http.query": "near=1",
        "http.target": "/api/hexes?near=1",
        "db.query.text": "select 1",
        "http.status_code": 200,
      }),
    ).toEqual({
      "http.target": "/api/hexes",
      "db.query.text": "select 1",
      "http.status_code": 200,
    });
  });
});
