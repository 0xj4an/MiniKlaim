import { describe, expect, it } from "vitest";
import { withServerTiming } from "./serverTiming";

describe("withServerTiming", () => {
  it("adds app;dur with the handler's time and keeps the answer", async () => {
    const route = withServerTiming(async (n: number) => {
      await new Promise((r) => setTimeout(r, 30));
      return Response.json({ n }, { status: 201 });
    });
    const res = await route(7);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ n: 7 });
    const m = /^app;dur=(\d+)$/.exec(res.headers.get("Server-Timing") ?? "");
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(25);
  });

  it("answers even when the headers cannot change", async () => {
    const route = withServerTiming(async () =>
      Response.redirect("https://example.com/", 302),
    );
    const res = await route();
    expect(res.status).toBe(302);
  });

  it("names nothing but the metric", async () => {
    const res = await withServerTiming(async () => new Response("x"))();
    expect(res.headers.get("Server-Timing")).toMatch(/^app;dur=\d+$/);
  });
});

describe("appendPhaseTiming", () => {
  it("adds one entry per known phase, under fixed names", async () => {
    const { appendPhaseTiming } = await import("./serverTiming");
    const res = appendPhaseTiming(new Response("ok"), {
      queue: 12,
      "body+run": 3.4,
      prefetch: 250,
      guard: 0,
      strength: 4100,
      write: 700,
      drops: 5,
      "0xabc-not-a-phase": 9,
    });
    expect(res.headers.get("Server-Timing")).toBe(
      "gate;dur=12, run;dur=3, prefetch;dur=250, guard;dur=0, strength;dur=4100, write;dur=700, drops;dur=5",
    );
  });

  it("leaves the header alone with no known phase", async () => {
    const { appendPhaseTiming } = await import("./serverTiming");
    expect(appendPhaseTiming(new Response("ok"), {}).headers.get("Server-Timing")).toBeNull();
  });
});
