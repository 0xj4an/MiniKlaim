import { describe, expect, it } from "vitest";
import { COLD_HARD_MAX_S, COLD_MAX_S, readiness } from "./drain";

describe("readiness", () => {
  it("is ready once warm and not draining", () => {
    expect(readiness({ draining: false, warm: true, uptimeS: 5 })).toEqual({
      ready: true,
      via: "warm",
    });
  });

  it("waits for the world list on a fresh container", () => {
    expect(readiness({ draining: false, warm: false, uptimeS: 10 })).toEqual({
      ready: false,
      reason: "warming",
    });
  });

  it("keeps waiting past the old 90 s ceiling (the list took 84 s under load)", () => {
    expect(readiness({ draining: false, warm: false, uptimeS: 120 })).toEqual({
      ready: false,
      reason: "warming",
    });
  });

  it("lets a container whose warm failed in after the short ceiling", () => {
    expect(
      readiness({ draining: false, warm: false, failed: true, uptimeS: COLD_MAX_S }),
    ).toEqual({ ready: true, via: "failed-ceiling" });
  });

  it("keeps a slow warm out past the short ceiling (90 s under load, 28 Dec 2026)", () => {
    expect(readiness({ draining: false, warm: false, uptimeS: COLD_MAX_S + 30 })).toEqual({
      ready: false,
      reason: "warming",
    });
  });

  it("lets a warm that never ends in after the hard ceiling", () => {
    expect(readiness({ draining: false, warm: false, uptimeS: COLD_HARD_MAX_S })).toEqual({
      ready: true,
      via: "ceiling",
    });
  });

  it("draining wins over everything", () => {
    expect(readiness({ draining: true, warm: true, uptimeS: 9999 })).toEqual({
      ready: false,
      reason: "draining",
    });
  });
});
