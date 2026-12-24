import { describe, expect, it } from "vitest";
import { mapLimit, READ_CONCURRENCY, resolveQualified } from "./qualified";

const deps = (wallets: Record<string, string[]>, held: Record<string, number[]>) => ({
  walletsOf: async (a: string) => wallets[a] ?? [a],
  heldOf: async (w: string) => held[w] ?? [],
});

describe("resolveQualified", () => {
  it("counts only entrants holding every badge", async () => {
    const out = await resolveQualified(
      ["0xa", "0xb", "0xc"],
      [1, 2],
      deps({}, { "0xa": [1, 2, 9], "0xb": [1], "0xc": [] }),
    );
    expect(out.qualified).toEqual(["0xa"]);
    expect(out.detail).toEqual([
      { player: "0xa", held: [1, 2] },
      { player: "0xb", held: [1] },
      { player: "0xc", held: [] },
    ]);
  });

  it("needs the missions of the week too, counted over the linked wallets", async () => {
    const seen: string[][] = [];
    const out = await resolveQualified(["0xa", "0xb"], [1], {
      ...deps({ "0xa": ["0xa", "0xz"] }, { "0xa": [1], "0xb": [1] }),
      missionsMet: async (wallets) => {
        seen.push(wallets);
        return wallets.includes("0xz");
      },
    });
    expect(out.qualified).toEqual(["0xa"]);
    expect(out.detail).toEqual([
      { player: "0xa", held: [1], missions: true },
      { player: "0xb", held: [1], missions: false },
    ]);
    // Entrants are read a few at a time, so the call order is not fixed.
    expect(seen).toHaveLength(2);
    expect(seen).toEqual(expect.arrayContaining([["0xa", "0xz"], ["0xb"]]));
  });

  it("adds up the badges across a player's linked wallets", async () => {
    const out = await resolveQualified(
      ["0xa"],
      [1, 2],
      deps({ "0xa": ["0xa", "0xz"] }, { "0xa": [1], "0xz": [2] }),
    );
    expect(out.qualified).toEqual(["0xa"]);
  });

  it("gives one ticket to a person who entered from two linked wallets", async () => {
    const linked = { "0xa": ["0xa", "0xb"], "0xb": ["0xa", "0xb"] };
    const out = await resolveQualified(
      ["0xb", "0xa"],
      [1],
      deps(linked, { "0xa": [1], "0xb": [1] }),
    );
    expect(out.qualified).toEqual(["0xb"]);
    expect(out.detail[1]).toEqual({ player: "0xa", held: [] });
  });

  it("qualifies nobody when there is nobody", async () => {
    expect((await resolveQualified([], [1], deps({}, {}))).qualified).toEqual([]);
  });
  it("reads a few entrants at once and keeps entry order in the result", async () => {
    let inFlight = 0;
    let most = 0;
    const entrants = Array.from({ length: 10 }, (_, i) => `0x${i}`);
    const out = await resolveQualified(entrants, [1], {
      walletsOf: async (a) => {
        inFlight++;
        most = Math.max(most, inFlight);
        // The first entrant answers last.
        await new Promise((r) => setTimeout(r, a === "0x0" ? 20 : 1));
        inFlight--;
        return [a];
      },
      heldOf: async (w) => (w === "0x3" ? [] : [1]),
    });
    expect(most).toBe(READ_CONCURRENCY);
    expect(out.detail.map((d) => d.player)).toEqual(entrants);
    expect(out.qualified).toEqual(entrants.filter((e) => e !== "0x3"));
  });

  it("keeps the ticket on the first entry of a person whatever answers first", async () => {
    const linked = { "0xa": ["0xa", "0xb"], "0xb": ["0xa", "0xb"] };
    const out = await resolveQualified(["0xb", "0xa"], [1], {
      walletsOf: async (a) => {
        await new Promise((r) => setTimeout(r, a === "0xb" ? 20 : 1));
        return linked[a as "0xa" | "0xb"];
      },
      heldOf: async () => [1],
    });
    expect(out.qualified).toEqual(["0xb"]);
  });
});

describe("resolveQualified with walletsOfAll", () => {
  it("looks every entrant up in one call and never per entrant", async () => {
    const calls: (readonly string[])[] = [];
    const out = await resolveQualified(["0xB", "0xa", "0xc"], [1], {
      walletsOf: async () => {
        throw new Error("per-entrant lookup");
      },
      walletsOfAll: async (all) => {
        calls.push(all);
        return new Map([
          ["0xb", ["0xa", "0xb"]],
          ["0xa", ["0xa", "0xb"]],
        ]);
      },
      heldOf: async (w) => (w === "0xa" ? [1] : []),
    });
    expect(calls).toEqual([["0xB", "0xa", "0xc"]]);
    // 0xB and 0xa are one person: the first entry keeps the ticket, and it
    // holds the badge through its linked wallet. 0xc, missing from the map,
    // stands for itself.
    expect(out.qualified).toEqual(["0xB"]);
    expect(out.detail.map((d) => d.held)).toEqual([[1], [], []]);
  });
});

describe("resolveQualified with missionsMetAll", () => {
  it("checks every counted entrant's missions in one call, in entry order", async () => {
    const calls: string[][][] = [];
    const out = await resolveQualified(["0xa", "0xb", "0xc", "0xd"], [1], {
      walletsOf: async (a) => (a === "0xd" ? ["0xa", "0xd"] : [a]),
      missionsMet: async () => {
        throw new Error("per-entrant mission check");
      },
      missionsMetAll: async (lists) => {
        calls.push(lists);
        return lists.map((w) => !w.includes("0xb"));
      },
      heldOf: async () => [1],
    });
    // 0xd is 0xa's second wallet and entered later: not counted, not asked.
    expect(calls).toEqual([[["0xa"], ["0xb"], ["0xc"]]]);
    expect(out.qualified).toEqual(["0xa", "0xc"]);
    expect(out.detail.map((d) => d.missions)).toEqual([true, false, true, false]);
  });
});

describe("mapLimit", () => {
  it("returns results in input order", async () => {
    const out = await mapLimit([30, 1, 10], 2, async (ms) => {
      await new Promise((r) => setTimeout(r, ms));
      return ms;
    });
    expect(out).toEqual([30, 1, 10]);
  });

  it("handles an empty list", async () => {
    expect(await mapLimit([], 4, async (x) => x)).toEqual([]);
  });
});
