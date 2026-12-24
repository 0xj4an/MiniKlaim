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
