import { describe, expect, it } from "vitest";
import { slowCallSplit } from "./uiTelemetry";

const entry = (t: Partial<PerformanceResourceTiming>) =>
  ({
    startTime: 100,
    requestStart: 0,
    responseStart: 0,
    responseEnd: 0,
    serverTiming: [],
    ...t,
  }) as PerformanceResourceTiming;

describe("slowCallSplit", () => {
  it("splits wait, first byte, server and download", () => {
    const res = entry({
      requestStart: 400,
      responseStart: 9400,
      responseEnd: 9900,
      serverTiming: [
        {
          name: "app",
          duration: 1234.4,
          description: "",
        } as PerformanceServerTiming,
      ],
    });
    expect(slowCallSplit(res)).toEqual({
      wait_ms: 300,
      ttfb_ms: 9000,
      server_ms: 1234,
      download_ms: 500,
    });
  });

  it("leaves out what the WebView does not give", () => {
    expect(slowCallSplit(entry({}))).toEqual({});
  });

  it("ignores other Server-Timing names", () => {
    const res = entry({
      serverTiming: [
        { name: "db", duration: 5, description: "" } as PerformanceServerTiming,
      ],
    });
    expect(slowCallSplit(res).server_ms).toBeUndefined();
  });
});
