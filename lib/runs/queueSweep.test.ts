import { describe, expect, it, vi } from "vitest";
import { queueAgeMin, queueStorageKey, serverClosedKey, type QueuedHex } from "./claimOutbox";
import { dropReasonFor, storedQueueRunIds, sweepQueues, type SweepDeps } from "./queueSweep";

function memStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
    map: m,
  };
}

const q = (...ids: string[]): QueuedHex[] => ids.map((h3) => ({ h3, distanceMeters: 0, at: 1000 }));

function deps(storage: ReturnType<typeof memStorage>, fetchImpl: SweepDeps["fetchImpl"], extra: Partial<SweepDeps> = {}) {
  const dropped: Array<[string, string, number]> = [];
  const infos: Array<{ ageMin: number | null; serverClosed: boolean; lateReason: string | null }> = [];
  const accepted: Array<[string, number]> = [];
  const d: SweepDeps = {
    storage,
    token: () => "tok",
    skip: new Set(),
    fetchImpl,
    now: () => 5000,
    onDropped: (r, reason, n, info) => {
      dropped.push([r, reason, n]);
      infos.push(info);
    },
    onAccepted: (r, n) => accepted.push([r, n]),
    ...extra,
  };
  return { d, dropped, accepted, infos };
}

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("storedQueueRunIds", () => {
  it("lists runs with a stored queue only", () => {
    const s = memStorage({ [queueStorageKey("a")]: "[]", other: "x", [queueStorageKey("b")]: "[]" });
    expect(storedQueueRunIds(s).sort()).toEqual(["a", "b"]);
  });
});

describe("dropReasonFor", () => {
  it("drops only on a definite no", () => {
    expect(dropReasonFor(410)).toBe("late_window_closed");
    expect(dropReasonFor(403)).toBe("forbidden");
    expect(dropReasonFor(409)).toBe("ended");
    expect(dropReasonFor(429)).toBeNull();
    expect(dropReasonFor(500)).toBeNull();
  });
});

describe("sweepQueues", () => {
  it("sends a leftover queue with its token and clears what the server took", async () => {
    const s = memStorage({ [queueStorageKey("r1")]: JSON.stringify(q("h1", "h2")) });
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)["x-run-token"]).toBe("tok");
      const body = JSON.parse(String(init?.body)) as { hexes: Array<{ ageMs?: number }> };
      expect(body.hexes[0].ageMs).toBe(4000);
      return json(200, { results: [{ h3: "h1", action: "capture" }, { h3: "h2", rejected: { reason: "gap" } }] });
    });
    const { d, accepted, dropped } = deps(s, fetchImpl as unknown as typeof fetch);
    const r = await sweepQueues(d);
    expect(r).toEqual({ sent: 2, dropped: 0, retryLater: false });
    expect(s.map.has(queueStorageKey("r1"))).toBe(false);
    expect(accepted).toEqual([["r1", 1]]);
    expect(dropped).toEqual([]);
  });

  it("leaves the run a screen is sending alone", async () => {
    const s = memStorage({ [queueStorageKey("live")]: JSON.stringify(q("h1")) });
    const fetchImpl = vi.fn();
    const { d } = deps(s, fetchImpl as unknown as typeof fetch, { skip: new Set(["live"]) });
    await sweepQueues(d);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(s.map.has(queueStorageKey("live"))).toBe(true);
  });

  it.each([
    [410, "late_window_closed"],
    [403, "forbidden"],
    [409, "ended"],
  ])("drops the queue on %i and says why", async (status, reason) => {
    const s = memStorage({ [queueStorageKey("r1")]: JSON.stringify(q("h1", "h2", "h3")) });
    const { d, dropped } = deps(s, (async () => json(status)) as unknown as typeof fetch);
    const r = await sweepQueues(d);
    expect(r.dropped).toBe(3);
    expect(dropped).toEqual([["r1", reason, 3]]);
    expect(s.map.has(queueStorageKey("r1"))).toBe(false);
  });

  it("keeps everything on a network error, 429 or server error", async () => {
    for (const f of [
      async () => {
        throw new TypeError("offline");
      },
      async () => json(429, { retryAfter: 2 }),
      async () => json(503),
    ]) {
      const s = memStorage({ [queueStorageKey("r1")]: JSON.stringify(q("h1")) });
      const { d, dropped } = deps(s, f as unknown as typeof fetch);
      const r = await sweepQueues(d);
      expect(r.retryLater).toBe(true);
      expect(dropped).toEqual([]);
      expect(s.map.has(queueStorageKey("r1"))).toBe(true);
    }
  });

  it("drops a queue this phone has no token for without sending it", async () => {
    const s = memStorage({ [queueStorageKey("r1")]: JSON.stringify(q("h1")) });
    const fetchImpl = vi.fn();
    const { d, dropped } = deps(s, fetchImpl as unknown as typeof fetch, { token: () => null });
    await sweepQueues(d);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(dropped).toEqual([["r1", "no_token", 1]]);
  });

  it("does not spin when the server takes none of a batch", async () => {
    const s = memStorage({ [queueStorageKey("r1")]: JSON.stringify(q("h1")) });
    const fetchImpl = vi.fn(async () => json(200, { results: [] }));
    const { d } = deps(s, fetchImpl as unknown as typeof fetch);
    const r = await sweepQueues(d);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.retryLater).toBe(true);
  });
});

// QA's failing case for #529 (reportes/qa/pr529-unbound-fetch.test.ts): in a
// browser, window.fetch called with `this` set to another object throws
// "Illegal invocation", and the sweep read that as offline forever.
describe("queue sweep with a browser-like fetch", () => {
  const browserLikeFetch = function (this: unknown) {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
    }
    return Promise.resolve(json(200, { results: [{ h3: "h1", action: "capture" }] }));
  } as unknown as typeof fetch;

  it("sends a stored queue", async () => {
    const s = memStorage({ [queueStorageKey("r1")]: JSON.stringify(q("h1")) });
    const { d } = deps(s, browserLikeFetch);
    const r = await sweepQueues(d);
    expect(r.sent).toBe(1);
    expect(s.map.has(queueStorageKey("r1"))).toBe(false);
  });
});

describe("drop context (B091)", () => {
  const MIN = 60_000;
  it("reports the queue age, the 410 reason and the server-closed mark, then clears the mark", async () => {
    const items: QueuedHex[] = [
      { h3: "h1", distanceMeters: 0, at: 10 * MIN },
      { h3: "h2", distanceMeters: 0, at: 4 * MIN },
    ];
    const s = memStorage({
      [queueStorageKey("r1")]: JSON.stringify(items),
      [serverClosedKey("r1")]: "1",
    });
    const fetchImpl = vi.fn(async () => json(410, { error: "late window closed", reason: "window" }));
    const { d, dropped, infos } = deps(s, fetchImpl, { now: () => 64 * MIN });
    await sweepQueues(d);
    expect(dropped).toEqual([["r1", "late_window_closed", 2]]);
    expect(infos).toEqual([{ ageMin: 60, serverClosed: true, lateReason: "window" }]);
    expect(s.map.has(serverClosedKey("r1"))).toBe(false);
  });

  it("has no age for unstamped queues and no server-closed flag without the mark", async () => {
    const s = memStorage({ [queueStorageKey("r1")]: JSON.stringify([{ h3: "h1", distanceMeters: 0 }]) });
    const { d, infos } = deps(s, vi.fn(), { token: () => null });
    await sweepQueues(d);
    expect(infos).toEqual([{ ageMin: null, serverClosed: false, lateReason: null }]);
  });

  it("ignores a 410 reason that is not a short word", async () => {
    const s = memStorage({ [queueStorageKey("r1")]: JSON.stringify(q("h1")) });
    const fetchImpl = vi.fn(async () => json(410, { reason: "0xdeadbeef and more" }));
    const { d, infos } = deps(s, fetchImpl);
    await sweepQueues(d);
    expect(infos[0].lateReason).toBeNull();
  });

  it("queueAgeMin uses the oldest stamp", () => {
    expect(queueAgeMin([{ h3: "a", distanceMeters: 0, at: 2 * MIN }, { h3: "b", distanceMeters: 0 }], 5 * MIN)).toBe(3);
    expect(queueAgeMin([], 5 * MIN)).toBeNull();
  });
});
