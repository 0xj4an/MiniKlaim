import { describe, expect, it } from "vitest";
import {
  emptyRunReason,
  noteTooFast,
  runDropNotice,
  shareKind,
  shownDistanceMeters,
  startSpot,
  tooFastLine,
} from "./runSummaryCopy";

describe("shownDistanceMeters", () => {
  it("takes the server's hex path when the phone dropped distance", () => {
    expect(shownDistanceMeters(0, 165)).toBe(165);
    expect(shownDistanceMeters(107, 12533)).toBe(12533);
  });
  it("keeps the phone's figure when it is the larger one", () => {
    expect(shownDistanceMeters(187, 150)).toBe(187);
  });
  it("is zero for a block captured without moving", () => {
    expect(shownDistanceMeters(0, 0)).toBe(0);
  });
  it("copes with an old server that sends no path, and with junk", () => {
    expect(shownDistanceMeters(42.6, undefined)).toBe(43);
    expect(shownDistanceMeters(Number.NaN, null)).toBe(0);
    expect(shownDistanceMeters(-5, -9)).toBe(0);
  });
});

describe("shareKind", () => {
  it("shares blocks when the run captured any", () => {
    expect(shareKind({ hexesClaimed: 14, badgeCount: 0 })).toBe("blocks");
    expect(shareKind({ hexesClaimed: 1, badgeCount: 2 })).toBe("blocks");
  });
  it("shares the badges, not zero blocks, when only badges were claimed", () => {
    expect(shareKind({ hexesClaimed: 0, badgeCount: 1 })).toBe("badges");
  });
  it("offers nothing to share for an empty run", () => {
    expect(shareKind({ hexesClaimed: 0, badgeCount: 0 })).toBe("none");
  });
});

describe("emptyRunReason", () => {
  it("names what stopped the run from capturing", () => {
    expect(emptyRunReason("searching")).toBe("gps");
    expect(emptyRunReason("repeat")).toBe("repeat");
    expect(emptyRunReason("owned")).toBe("owned");
    expect(emptyRunReason("ready")).toBe("still");
  });
  it("gives none when the run acted, or the state is unknown", () => {
    expect(emptyRunReason("acted")).toBeNull();
    expect(emptyRunReason("saved")).toBeNull();
    expect(emptyRunReason(undefined)).toBeNull();
  });
});

describe("noteTooFast", () => {
  const no = (h3: string, reason: string) => ({ h3, rejected: { reason } });

  it("counts a block once, however many times it is refused or resent", () => {
    const dropped = new Set<string>();
    const batch = [no("a", "too-fast-on-foot"), no("b", "too-fast-for-mode")];
    noteTooFast(dropped, batch);
    noteTooFast(dropped, batch);
    expect([...dropped]).toEqual(["a", "b"]);
  });
  it("leaves out refusals that are not about the mode", () => {
    const dropped = new Set<string>();
    noteTooFast(dropped, [
      no("a", "too-fast"),
      no("b", "path-mismatch"),
      no("c", "in-flight"),
      no("d", "late-crossing"),
      no("", "too-fast-on-foot"),
    ]);
    expect(dropped.size).toBe(0);
  });
  it("forgets a block that counts on a later pass, not one refused again", () => {
    const dropped = new Set(["a", "b"]);
    noteTooFast(dropped, [{ h3: "a", action: "new" }, no("b", "in-flight")]);
    expect([...dropped]).toEqual(["b"]);
  });
});

describe("tooFastLine", () => {
  it("names the mode the player picked", () => {
    expect(tooFastLine({ hexesTooFast: 12, declaredMode: "moto" })).toEqual({
      key: "run.summary.tooFast",
      count: 12,
      modeKey: "run.move.moto",
    });
  });
  it("has its own words for one block and for walking", () => {
    expect(tooFastLine({ hexesTooFast: 1, declaredMode: "foot" })).toEqual({
      key: "run.summary.tooFast.one",
      count: 1,
      modeKey: "run.summary.tooFast.foot",
    });
  });
  it("says nothing when no block was dropped", () => {
    expect(tooFastLine({ hexesTooFast: 0, declaredMode: "foot" })).toBeNull();
    expect(tooFastLine({ declaredMode: "foot" })).toBeNull();
  });
  it("says nothing without a mode to name", () => {
    expect(tooFastLine({ hexesTooFast: 3, declaredMode: null })).toBeNull();
    expect(tooFastLine({ hexesTooFast: 3, declaredMode: "rocket" })).toBeNull();
  });
});

describe("startSpot", () => {
  const used = new Set(["8c60b4a3a1a1dff"]);
  const mine = new Set(["8c60b4a3a1a13ff"]);

  it("warns on a block already used today, with hex strength on", () => {
    expect(startSpot({ here: "8c60b4a3a1a1dff", strength: true, usedToday: used, mine })).toBe("used");
  });
  it("says nothing on an own block not used today: starting reinforces it", () => {
    expect(startSpot({ here: "8c60b4a3a1a13ff", strength: true, usedToday: used, mine })).toBeNull();
  });
  it("warns on an own block when hex strength is off", () => {
    expect(startSpot({ here: "8c60b4a3a1a13ff", strength: false, usedToday: used, mine })).toBe("owned");
    expect(startSpot({ here: "8c60b4a3a1a1dff", strength: false, usedToday: used, mine })).toBeNull();
  });
  it("says nothing before the first fix or on a fresh block", () => {
    expect(startSpot({ here: null, strength: true, usedToday: used, mine })).toBeNull();
    expect(startSpot({ here: "8c60b4a3a1a17ff", strength: true, usedToday: used, mine })).toBeNull();
  });
});

describe("runDropNotice", () => {
  const drop = (reason: string) => ({ h3: `h-${reason}`, rejected: { reason } });
  it("says nothing when no block was dropped for the mode", () => {
    expect(runDropNotice([{ h3: "a" }, drop("gps-jump")])).toBeNull();
  });
  it("explains plane mode on the ground far from an airport (B114)", () => {
    expect(runDropNotice([{ h3: "a" }, drop("plane-ground-far")])).toBe("run.planeGroundFar");
  });
  it("puts speed first", () => {
    expect(runDropNotice([drop("plane-ground-far"), drop("too-fast-for-mode")])).toBe("run.modeTooFast");
    expect(runDropNotice([drop("in-flight"), drop("plane-ground-far")])).toBe("run.modeTooFast");
    expect(runDropNotice([drop("too-fast-for-mode"), drop("too-fast-on-foot")])).toBe("run.footTooFast");
  });
});
