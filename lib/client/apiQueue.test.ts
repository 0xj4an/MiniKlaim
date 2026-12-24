import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_IN_FLIGHT,
  SLOT_MAX_MS,
  inFlightForTests,
  queuedFetch,
  resetApiQueueForTests,
  whenOpenSettled,
} from "@/lib/client/apiQueue";

type Pending = { url: string; resolve: (r: Response) => void };

let pending: Pending[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  resetApiQueueForTests();
  pending = [];
  // Node test run: the queue only needs timers and frames from window.
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) =>
    setTimeout(cb, 16),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (url: string) =>
        new Promise<Response>((resolve) => pending.push({ url, resolve })),
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200 });
const flush = () => vi.advanceTimersByTimeAsync(0);
const urls = () => pending.map((p) => p.url);

describe("apiQueue (B108)", () => {
  it(`runs at most ${MAX_IN_FLIGHT} reads at once and starts the next when one ends`, async () => {
    for (const u of ["/a", "/b", "/c", "/d"])
      void queuedFetch(u, undefined, { priority: "first" });
    await flush();
    expect(urls()).toEqual(["/a", "/b", "/c"]);
    expect(inFlightForTests()).toBe(3);
    pending[0].resolve(ok({}));
    await flush();
    expect(urls()).toEqual(["/a", "/b", "/c", "/d"]);
  });

  it("holds later reads until the page settled, then sends them by rank", async () => {
    void queuedFetch("/late-2", undefined, { priority: "later", rank: 2 });
    void queuedFetch("/late-1", undefined, { priority: "later", rank: 1 });
    void queuedFetch("/first", undefined, { priority: "first" });
    await flush();
    expect(urls()).toEqual(["/first"]);
    await whenOpenSettledAfter();
    expect(urls()).toEqual(["/first", "/late-1", "/late-2"]);
  });

  it("puts first reads ahead of later ones already waiting", async () => {
    for (const u of ["/a", "/b", "/c"])
      void queuedFetch(u, undefined, { priority: "first" });
    await whenOpenSettledAfter();
    void queuedFetch("/later", undefined, { priority: "later", rank: 1 });
    await flush();
    void queuedFetch("/first", undefined, { priority: "first" });
    await flush();
    pending[0].resolve(ok({}));
    await flush();
    expect(urls()[3]).toBe("/first");
  });

  it("asks the same GET once and gives each caller its own copy", async () => {
    const one = queuedFetch("/same", undefined, { priority: "first" });
    const two = queuedFetch("/same", undefined, { priority: "first" });
    await flush();
    expect(urls()).toEqual(["/same"]);
    pending[0].resolve(ok({ n: 1 }));
    expect(await (await one).json()).toEqual({ n: 1 });
    expect(await (await two).json()).toEqual({ n: 1 });
    // Once answered it is asked again.
    void queuedFetch("/same", undefined, { priority: "first" });
    await flush();
    expect(urls()).toEqual(["/same", "/same"]);
  });

  it("never shares a POST", async () => {
    void queuedFetch("/p", { method: "POST" }, { priority: "first" });
    void queuedFetch("/p", { method: "POST" }, { priority: "first" });
    await flush();
    expect(urls()).toEqual(["/p", "/p"]);
  });

  it("gives the slot back when a read hangs", async () => {
    for (const u of ["/a", "/b", "/c", "/d"])
      void queuedFetch(u, undefined, { priority: "first" });
    await flush();
    expect(urls()).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(SLOT_MAX_MS);
    expect(urls()).toContain("/d");
    // The late answer does not free a second slot.
    pending[0].resolve(ok({}));
    await flush();
    expect(inFlightForTests()).toBeLessThanOrEqual(MAX_IN_FLIGHT);
  });
});

async function whenOpenSettledAfter(): Promise<void> {
  const settled = whenOpenSettled();
  await vi.advanceTimersByTimeAsync(3_000);
  await settled;
  await flush();
}
