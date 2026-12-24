import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { inBusyWindow } from "../../scripts/settle-busy-window.mjs";

const at = (hms: string) => new Date(`2026-12-24T${hms}Z`);

describe("settle busy-minute gate", () => {
  it("skips starts in :00-:03 and :30-:33", () => {
    for (const t of [
      "02:00:00",
      "02:01:30",
      "02:03:59",
      "02:30:00",
      "02:33:59",
    ]) {
      expect(inBusyWindow(at(t)), t).toBe(true);
    }
  });

  it("skips a start in the minute before, whose startup runs into it", () => {
    expect(inBusyWindow(at("01:59:00"))).toBe(true);
    expect(inBusyWindow(at("02:29:30"))).toBe(true);
  });

  it("runs every other minute", () => {
    for (const t of [
      "02:04:00",
      "02:10:00",
      "02:28:59",
      "02:34:00",
      "02:58:59",
    ]) {
      expect(inBusyWindow(at(t)), t).toBe(false);
    }
  });

  it("never skips two passes in a row (passes are at least 300 s apart)", () => {
    // The skip window is 5 min long, and the loop sleeps 300 s after every
    // pass, so the pass after a skipped one always starts outside it.
    for (let s = 0; s < 3600; s += 7) {
      const t = new Date(Date.UTC(2026, 11, 24, 2, 0, 0) + s * 1000);
      if (!inBusyWindow(t)) continue;
      expect(inBusyWindow(new Date(t.getTime() + 300_500))).toBe(false);
    }
  });

  it("exits 1 (run) when the gate is off", () => {
    let code = 0;
    try {
      execFileSync(process.execPath, ["scripts/settle-busy-minute.mjs"], {
        env: { ...process.env, SETTLE_SKIP_BUSY: "0" },
        stdio: "ignore",
      });
    } catch (e) {
      code = (e as { status: number }).status;
    }
    expect(code).toBe(1);
  });
});

describe("settle busy-minute gate, real process", () => {
  const run = (fakeNow?: string) => {
    try {
      execFileSync(process.execPath, ["scripts/settle-busy-minute.mjs"], {
        env: { ...process.env, SETTLE_SKIP_BUSY: fakeNow ? "1" : "0" },
        stdio: "ignore",
      });
      return 0;
    } catch (e) {
      return (e as { status: number }).status;
    }
  };

  it("exits 1 (run) unless it is a busy minute right now", () => {
    const busy = inBusyWindow(new Date());
    expect(run("now")).toBe(busy ? 0 : 1);
  });
});
