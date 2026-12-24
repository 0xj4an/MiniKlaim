/**
 * Keeps the app's own reads from piling up on the phone (B108).
 *
 * Home used to fire about a dozen reads in the same few milliseconds on
 * open, up to nine at once. On a weak phone the later ones then wait in the
 * WebView's own queue: on 160 slow calls, pending-claim took 4.2 s on the
 * phone and 0.6 s on the server. So:
 *
 * - at most MAX_IN_FLIGHT reads run at once, the rest wait their turn;
 * - "first" reads (what the first screen draws: the player, the start
 *   button, the league card) go straight into that line;
 * - "later" reads wait until the page has painted and gone idle once, then
 *   queue in the order of their `rank`, lowest first;
 * - the same GET already on its way is shared, not asked twice, unless a
 *   write (any non-GET fetch from the app) started or ended since: a read
 *   asked for after a claim or a finish must not get the answer from before.
 *
 * After the first open the gate stays open, so moving between screens only
 * keeps the in-flight limit.
 */

export const MAX_IN_FLIGHT = 3;
/** The latest a "later" read waits for the page to go idle. */
const IDLE_TIMEOUT_MS = 1_200;
/**
 * A read that hangs gives its slot back after this long (it still finishes
 * in the background), so one stuck call cannot hold the whole line.
 */
export const SLOT_MAX_MS = 4_000;

export type ReadPriority = "first" | "later";

type Waiting = { rank: number; seq: number; later: boolean; start: () => void };

let inFlight = 0;
let seq = 0;
const waiting: Waiting[] = [];
const shared = new Map<string, Promise<Response>>();
let gate: Promise<void> | null = null;
let gateOpen = false;

/** Resolves once the page has painted and been idle, or after a short cap. */
export function whenOpenSettled(): Promise<void> {
  if (gate) return gate;
  if (typeof window === "undefined") {
    gateOpen = true;
    return (gate = Promise.resolve());
  }
  gate = new Promise<void>((done) => {
    const resolve = () => {
      if (!gateOpen) {
        gateOpen = true;
        next();
      }
      done();
    };
    const afterPaint = () => {
      const w = window as Window & {
        requestIdleCallback?: (
          cb: () => void,
          o?: { timeout: number },
        ) => number;
      };
      if (typeof w.requestIdleCallback === "function") {
        w.requestIdleCallback(() => resolve(), { timeout: IDLE_TIMEOUT_MS });
      } else {
        // Old WebViews (and Safari) have no idle callback.
        window.setTimeout(resolve, 300);
      }
    };
    // Two frames: the first runs before the paint, the second after it.
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(afterPaint),
      );
    } else {
      window.setTimeout(afterPaint, 0);
    }
    // A tab opened in the background gets no frames until it is shown.
    window.setTimeout(resolve, IDLE_TIMEOUT_MS * 2);
  });
  return gate;
}

/** Waiting for the line to empty once the page settled. */
let idleWaiters: Array<() => void> = [];
let readsIdled = false;

function checkIdle(): void {
  if (!gateOpen || inFlight > 0 || waiting.length > 0) return;
  readsIdled = true;
  const ws = idleWaiters;
  idleWaiters = [];
  for (const w of ws) w();
}

/**
 * Resolves once the page settled and the read line has emptied, or after
 * `capMs`. Link prefetches wait for it (B108): Next's router fetches go
 * around the line, and on open they were half of what was in flight.
 */
export function whenReadsIdle(capMs = 6_000): Promise<void> {
  if (readsIdled) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      readsIdled = true;
      resolve();
    };
    idleWaiters.push(finish);
    if (typeof window !== "undefined") window.setTimeout(finish, capMs);
    void whenOpenSettled().then(checkIdle);
  });
}

/** True once `whenReadsIdle` resolved in this page. */
export function readsHaveIdled(): boolean {
  return readsIdled;
}

function next(): void {
  while (inFlight < MAX_IN_FLIGHT) {
    waiting.sort((a, b) => a.rank - b.rank || a.seq - b.seq);
    // Later reads stay parked, in rank order, until the page settled.
    const i = waiting.findIndex((w) => gateOpen || !w.later);
    if (i < 0) return checkIdle();
    const [w] = waiting.splice(i, 1);
    inFlight += 1;
    w.start();
  }
}

/**
 * Runs `task` when a slot is free; `rank` orders the waiting line. `later`
 * tasks also wait for the page to settle once.
 */
export function inLine<T>(
  task: () => Promise<T>,
  rank = 0,
  later = false,
): Promise<T> {
  if (later) void whenOpenSettled();
  return new Promise<T>((resolve, reject) => {
    waiting.push({
      rank,
      seq: seq++,
      later,
      start: () => {
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          window.clearTimeout(timer);
          inFlight -= 1;
          next();
        };
        const timer = window.setTimeout(release, SLOT_MAX_MS);
        task().then(resolve, reject).finally(release);
      },
    });
    next();
  });
}

/** Forgets the shared reads: the next GET of each goes out fresh. */
export function forgetSharedReads(): void {
  shared.clear();
}

function methodOf(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== "undefined" && input instanceof Request) {
    return input.method.toUpperCase();
  }
  return "GET";
}

/** Our own API only: wallet RPC calls are POSTs too, and change none of it. */
function isOwnApi(input: RequestInfo | URL): boolean {
  try {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const u = new URL(raw, window.location.href);
    return (
      u.origin === window.location.origin && u.pathname.startsWith("/api/")
    );
  } catch {
    return false;
  }
}

let watching: { original: typeof fetch } | null = null;

/**
 * Sees every fetch the page makes, so a write anywhere (claim, finish, name,
 * link; most of them call fetch directly) forgets the shared reads when it
 * starts and again when it ends. A read already on its way when the write
 * starts may carry old data, and one started during the write too, so the
 * end clears them as well.
 */
function watchWrites(): void {
  if (
    watching ||
    typeof window === "undefined" ||
    typeof window.fetch !== "function"
  )
    return;
  // Bound: window.fetch throws "Illegal invocation" when called off window.
  const original = window.fetch.bind(window);
  watching = { original };
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const method = methodOf(input, init);
    if (method === "GET" || method === "HEAD" || !isOwnApi(input)) {
      return original(input, init);
    }
    forgetSharedReads();
    const p = original(input, init);
    p.then(forgetSharedReads, forgetSharedReads);
    return p;
  };
}

/**
 * `fetch` for the app's own reads. `later` waits for the first paint; `rank`
 * orders the reads that wait (lower goes first). Each caller gets its own
 * copy of the response, so a shared GET can be read by both.
 */
export function queuedFetch(
  url: string,
  init: RequestInit | undefined,
  opts: { priority: ReadPriority; rank?: number },
): Promise<Response> {
  watchWrites();
  const method = (init?.method ?? "GET").toUpperCase();
  const key = method === "GET" && !init?.body ? url : null;
  const existing = key ? shared.get(key) : undefined;
  if (existing) return existing.then((r) => r.clone());

  const later = opts.priority === "later";
  const rank = later ? (opts.rank ?? 0) : -1;
  const p = inLine(() => fetch(url, init), rank, later);
  if (key) {
    shared.set(key, p);
    const drop = () => {
      if (shared.get(key) === p) shared.delete(key);
    };
    p.then(drop, drop);
  }
  return p.then((r) => r.clone());
}

/** Order of the reads that wait for the first paint (B108). */
export const LATER_RANK = {
  pendingClaim: 1,
  losses: 2,
  globalStats: 3,
  playerStats: 4,
  challenge: 5,
  badges: 6,
  leagueResult: 7,
} as const;

/** For tests: forget the queue, the shared reads and the gate. */
export function resetApiQueueForTests(): void {
  inFlight = 0;
  seq = 0;
  waiting.length = 0;
  shared.clear();
  gate = null;
  gateOpen = false;
  watching = null;
  idleWaiters = [];
  readsIdled = false;
}

/** For tests: how many reads run right now. */
export function inFlightForTests(): number {
  return inFlight;
}
