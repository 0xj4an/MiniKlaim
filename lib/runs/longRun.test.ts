import { describe, expect, it } from "vitest";
import {
  LONG_RUN_MS,
  SCREEN_TIP_CYCLE_MS,
  SCREEN_TIP_SHOW_MS,
  screenTipShowing,
} from "./longRun";

describe("screenTipShowing", () => {
  const start = 1_800_000_000_000;
  const at = (ms: number) => screenTipShowing(start, start + ms);

  it("stays off without a run or before 30 minutes", () => {
    expect(screenTipShowing(null, start)).toBe(false);
    expect(at(0)).toBe(false);
    expect(at(LONG_RUN_MS - 1)).toBe(false);
  });

  it("shows capture first, then the reminder at the end of each turn", () => {
    const hold = SCREEN_TIP_CYCLE_MS - SCREEN_TIP_SHOW_MS;
    expect(at(LONG_RUN_MS)).toBe(false);
    expect(at(LONG_RUN_MS + hold - 1)).toBe(false);
    expect(at(LONG_RUN_MS + hold)).toBe(true);
    expect(at(LONG_RUN_MS + SCREEN_TIP_CYCLE_MS - 1)).toBe(true);
    expect(at(LONG_RUN_MS + SCREEN_TIP_CYCLE_MS)).toBe(false);
  });

  it("keeps turning on a much longer run", () => {
    const hours = 3 * 60 * 60 * 1000;
    expect(at(LONG_RUN_MS + hours + SCREEN_TIP_CYCLE_MS - 1)).toBe(true);
  });
});
