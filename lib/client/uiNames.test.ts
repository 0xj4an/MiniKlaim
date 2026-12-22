import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dictionaries } from "@/lib/i18nDict";
import { apiRoute, i18nKeyOf, linkName, screenName } from "./uiNames";

const WALLET = "0x2bba6b6077304dd0719b1f6348da8f9719a8a4c8";

describe("screenName", () => {
  it("names screens without the player or the run in them", () => {
    expect(screenName("/me")).toBe("/me");
    expect(screenName("/p/some_player")).toBe("/p/[username]");
    expect(screenName("/r/3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90")).toBe("/r/[id]");
    expect(screenName(`/${WALLET}`)).toBe("other");
  });
});

/** Every route folder under app/api, as written on disk. */
function routes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? routes(join(dir, e.name))
      : e.name === "route.ts"
        ? [dir.replace(/^app/, "")]
        : [],
  );
}

describe("apiRoute", () => {
  it("gives back the template of every route we have", () => {
    const all = routes("app/api");
    expect(all.length).toBeGreaterThan(40);
    for (const route of all) {
      const url = route
        .replace("[address]", WALLET)
        .replace("[username]", "active")
        .replace("[id]", "badges");
      expect(apiRoute(`${url}?near=8c66e09a1b2c3ff`)).toBe(route);
    }
  });

  it("hides data in a route it does not know", () => {
    expect(apiRoute(`/api/new/${WALLET}`)).toBe("/api/new/[id]");
  });
});

describe("i18nKeyOf", () => {
  it("finds the key in both languages", () => {
    expect(i18nKeyOf(dictionaries.en["run.mode.ask"])).toBe("run.mode.ask");
    expect(i18nKeyOf(dictionaries.es["run.mode.ask"])).toBe("run.mode.ask");
  });

  it("prefers the key of the screen when several say the same", () => {
    const stats = dictionaries.en["stats.title"];
    expect(i18nKeyOf(stats, "/stats")).toBe("stats.title");
    expect(i18nKeyOf(stats, "/about")?.startsWith("about.")).toBe(true);
  });

  it("looks past an arrow or an emoji", () => {
    expect(i18nKeyOf(`\u2190 ${dictionaries.en["run.mode.ask"]}`)).toBe("run.mode.ask");
  });

  it("matches a template by its fixed part, and returns only the key", () => {
    const text = dictionaries.en["run.signal.ready.m"].replace("{m}", "12");
    expect(i18nKeyOf(text)).toBe("run.signal.ready.m");
  });

  it("knows nothing about names, places or addresses", () => {
    for (const text of ["some_player", "@some_player", "Medellin", WALLET, "", null]) {
      expect(i18nKeyOf(text)).toBeNull();
    }
  });
});

describe("linkName", () => {
  const origin = "https://miniklaim.fun";
  it("keeps where it goes and drops who it is about", () => {
    expect(linkName("/p/some_player", origin)).toBe("link:/p/[username]");
    expect(linkName(`https://celoscan.io/address/${WALLET}`, origin)).toBe("link:celoscan.io");
    expect(linkName("mailto:a@b.co", origin)).toBe("link:mailto");
  });
});
