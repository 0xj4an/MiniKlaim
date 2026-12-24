import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_IN_FLIGHT,
  SLOT_MAX_MS,
  inFlightForTests,
  queuedFetch,
  resetApiQueueForTests,
  whenOpenSettled,
  whenReadsIdle,
} from "@/lib/client/apiQueue";

type Pending = { url: string; resolve: (r: Response) => void };

let pending: Pending[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  resetApiQueueForTests();
  pending = [];
  // Node test run: the queue only needs timers and frames from window.
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", new URL("https://miniklaim.test/"));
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

describe("apiQueue after a write (B108)", () => {
  it("does not join a GET that was on its way when a write started", async () => {
    const before = queuedFetch("/api/stats-x", undefined, {
      priority: "first",
    });
    await flush();
    // A claim, sent with plain fetch as the app does.
    void window.fetch("/api/claim", { method: "POST" });
    const after = queuedFetch("/api/stats-x", undefined, { priority: "first" });
    await flush();
    expect(urls()).toEqual(["/api/stats-x", "/api/claim", "/api/stats-x"]);
    pending[0].resolve(ok({ n: "old" }));
    pending[2].resolve(ok({ n: "new" }));
    expect(await (await before).json()).toEqual({ n: "old" });
    expect(await (await after).json()).toEqual({ n: "new" });
  });

  it("does not join a GET started during the write once the write ended", async () => {
    // The write goes out first and is still running.
    void queuedFetch("/api/warm", undefined, { priority: "first" });
    await flush();
    void window.fetch("/api/finish", { method: "POST" });
    const during = queuedFetch("/api/pending-x", undefined, {
      priority: "first",
    });
    await flush();
    expect(urls()).toEqual(["/api/warm", "/api/finish", "/api/pending-x"]);
    // The write answers while that read is still on its way.
    pending[1].resolve(ok({}));
    await flush();
    void queuedFetch("/api/pending-x", undefined, { priority: "first" });
    await flush();
    pending[0].resolve(ok({}));
    await flush();
    expect(urls().filter((u) => u === "/api/pending-x")).toHaveLength(2);
    pending[2].resolve(ok({}));
    await during;
  });

  it("keeps sharing across a wallet RPC POST to another host", async () => {
    void queuedFetch("/api/r", undefined, { priority: "first" });
    void window.fetch("https://forno.celo.org/", { method: "POST" });
    void queuedFetch("/api/r", undefined, { priority: "first" });
    await flush();
    expect(urls().filter((u) => u === "/api/r")).toHaveLength(1);
  });

  it("still shares GETs when nothing was written", async () => {
    void window.fetch("/api/read-only");
    void queuedFetch("/api/s", undefined, { priority: "first" });
    void queuedFetch("/api/s", undefined, { priority: "first" });
    await flush();
    expect(urls().filter((u) => u === "/api/s")).toHaveLength(1);
  });
});

describe("whenReadsIdle (B108 prefetch)", () => {
  it("waits for the page to settle and the line to empty", async () => {
    let idle = false;
    void whenReadsIdle().then(() => {
      idle = true;
    });
    void queuedFetch("/api/a", undefined, { priority: "first" });
    void queuedFetch("/api/b", undefined, { priority: "later", rank: 1 });
    await whenOpenSettledAfter();
    expect(idle).toBe(false);
    pending[0].resolve(ok({}));
    await flush();
    expect(idle).toBe(false);
    pending[1].resolve(ok({}));
    await flush();
    expect(idle).toBe(true);
  });

  it("gives up waiting after the cap", async () => {
    let idle = false;
    void queuedFetch("/api/slow", undefined, { priority: "first" });
    void whenReadsIdle(2_000).then(() => {
      idle = true;
    });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(idle).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(idle).toBe(true);
  });
});

async function whenOpenSettledAfter(): Promise<void> {
  const settled = whenOpenSettled();
  await vi.advanceTimersByTimeAsync(3_000);
  await settled;
  await flush();
}
