import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { originFromHeaders, originFromTiming, selfTimed } from "./responseOrigin";

describe("originFromHeaders", () => {
  it("reads our mark, a timed route or Caddy's Via as the server", () => {
    expect(originFromHeaders(new Headers({ "server-timing": "mk" }))).toBe("server");
    expect(originFromHeaders(new Headers({ "server-timing": "app;dur=12, mk" }))).toBe("server");
    expect(originFromHeaders(new Headers({ via: "1.1 Caddy" }))).toBe("server");
  });

  it("reads an answer with none of them as the proxy", () => {
    expect(originFromHeaders(new Headers())).toBe("proxy");
    expect(originFromHeaders(new Headers({ "server-timing": "cdn;dur=3", via: "1.1 opera" }))).toBe(
      "proxy",
    );
    // A name that only starts with "mk" is not the mark.
    expect(originFromHeaders(new Headers({ "server-timing": "mkt;dur=1" }))).toBe("proxy");
  });
});

describe("originFromTiming", () => {
  it("is unknown when the WebView gives no list", () => {
    expect(originFromTiming(undefined)).toBe("unknown");
  });

  it("is the server with our entry and the proxy without it", () => {
    expect(originFromTiming([{ name: "mk" }])).toBe("server");
    expect(originFromTiming([{ name: "app" }, { name: "mk" }])).toBe("server");
    expect(originFromTiming([])).toBe("proxy");
  });
});

describe("selfTimed", () => {
  it("lists exactly the routes wrapped in withServerTiming", () => {
    const wrapped = globSync("app/api/**/route.ts")
      .filter((f) => readFileSync(f, "utf8").includes("withServerTiming("))
      .map((f) =>
        f
          .replace(/^app/, "")
          .replace(/\/route\.ts$/, "")
          .replace(/\[[^\]]+\]/g, "x"),
      )
      .sort();
    expect(wrapped.length).toBeGreaterThan(0);
    for (const path of wrapped) expect(selfTimed(path), path).toBe(true);
    expect(selfTimed("/api/league/me")).toBe(false);
    expect(selfTimed("/api/runs")).toBe(false);
  });
});
