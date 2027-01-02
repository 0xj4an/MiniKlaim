import { pg } from "@/lib/db";
import { packJsonText, type PackedJson } from "@/lib/http/json-body";
import { getRanking } from "@/lib/leaderboardRanking";
import { createLogger } from "@/lib/logger";
import type { ClaimedHexRow } from "@/lib/map/claimedView";
import { breathe } from "@/lib/breathe";
import {
  applyFullReadRows,
  applyRows,
  blocksInBox,
  createWorldState,
  fullReadSawAll,
  startFullRead,
  typedBytes,
  viewOf,
  type Box,
  type WorldState,
} from "@/lib/map/worldState";
import type { WorldThinRes } from "@/lib/map/worldThin";
import { ownerNameMap } from "@/lib/ownerNames";
import { packView, THIN_FINE_TO_COARSE } from "@/lib/map/worldPack";
import { packInWorker, worldPackWorkerOn } from "@/lib/map/worldPackPool";
import { fullGc } from "@/lib/server/fullGc";
import { busySection } from "@/lib/server/stallSource";
import { processShared } from "@/lib/processShared";
import { createSharedCache } from "@/lib/sharedCache";

const log = createLogger("map:worldList");

/**
 * The world list, built once and shared.
 *
 * Measured on prod: this costs 2.60 s to build and 180 ms to serve from
 * memory. Without stale-while-revalidate, one player every five minutes
 * waited the whole 2.6 s, on the endpoint whose rebuild blocks the process:
 * that is the shape of the 504s against /api/hexes and against claim
 * (MINIKLAIM-19, MINIKLAIM-17), since a blocked process makes everything
 * else late too.
 *
 * The answer can now be older than the TTL by one rebuild. For a world map
 * that is five minutes stale by design, and whose own fresh blocks are
 * merged in on the run map, that is the right trade.
 *
 * It lives here rather than in the route so that startup can fill it before
 * the first player arrives: a route module is only evaluated on its first
 * request, which is exactly the request that was paying the 2.6 s.
 */
// Fifteen minutes since 23 Nov 2026 (it was five): every rebuild reads all
// of `hexes` and takes 5 to 10 s, and 22 of 22 rebuilds in 48 h were slow.
// The world view is a far zoom of 600k blocks: a quarter of an hour of lag
// there is invisible, and it is a third of the database work.
export const WORLD_TTL_MS = 15 * 60_000;

export type WorldShape = "flat" | "owners";

// On globalThis (lib/processShared): one packed copy per process, not one
// per server chunk that imports this module.
const worldShared = processShared("worldList.packed", () =>
  createSharedCache<PackedJson>(WORLD_TTL_MS, {
    serveStaleWhileRevalidating: true,
  }),
);

/**
 * The grouped list and every thinned list, from one read of the table.
 *
 * Each list used to read all of `hexes` on its own: the grouped list and
 * the three thinned resolutions, every five minutes each. First timings
 * (21 Nov 2026, 592,641 blocks, slow builds logged for the first time):
 * 3.2 s for the grouped list and 4.2 to 7.3 s for each thinned one, so up
 * to four full reads and about 20 s of work per five minutes for data that
 * is the same rows every time.
 *
 * One read now feeds all of them, and since 25 Nov 2026 that read is of
 * what changed, not of the table (`worldState`). The coarser thinned lists are thinned
 * from the finest one instead of from the table: the winner of a cell is
 * the best of its children's winners (highest rank, then lowest id, a total
 * order), so thinning 900 winners gives the same answer as thinning 600k
 * rows.
 */
type WorldScan = {
  owners: PackedJson;
  thin: Record<WorldThinRes, PackedJson>;
};

/**
 * One copy for the whole process.
 *
 * The server bundle holds this module twice: once for instrumentation.ts,
 * which warms the list at startup, and once for the routes, which serve it.
 * Module-level state was therefore two states. Every container read the
 * whole table twice at each start (two "mode: 'full'" lines a second apart,
 * 26 Nov 2026), the warm filled a cache no route ever read, and the first
 * player after a deploy paid for the second read. `globalThis` is the one
 * place both copies share.
 */
type WorldShared = {
  scan: ReturnType<typeof createSharedCache<WorldScan>>;
  live: Live | null;
  lastMode: "full" | "changes" | "unchanged" | null;
  /**
   * True while the boot warm has built the list but is still tidying up
   * (`warmWorldList`): the container is not ready until it is done. Here
   * and not in a module `let`, because the warm runs in instrumentation's
   * copy of this module and /api/ready reads the routes' copy.
   */
  settling: boolean;
  /** The boot warm, once started: a second call waits for the same one. */
  warm: Promise<void> | null;
  /** The boot warm gave up (the read failed). /api/ready then uses the short ceiling. */
  warmFailed: boolean;
};
const SHARED_KEY = Symbol.for("miniklaim.worldList");
const holder = globalThis as unknown as Record<symbol, WorldShared | undefined>;
const shared: WorldShared = (holder[SHARED_KEY] ??= {
  scan: createSharedCache<WorldScan>(WORLD_TTL_MS, {
    serveStaleWhileRevalidating: true,
  }),
  live: null,
  lastMode: null,
  settling: false,
  warm: null,
  warmFailed: false,
});
const scanShared = shared.scan;


/**
 * The table is read whole this often; in between only what changed is
 * read (see lib/map/worldState.ts). The whole read is the safety net for
 * anything that could move a block without touching `claimed_at`.
 */
export const FULL_READ_EVERY_MS = 6 * 60 * 60_000;

/**
 * How far back each read of changes reaches behind the previous one.
 * `claimed_at` is the start of the transaction that wrote it, so a claim
 * that was still open when we last looked carries a time from before that
 * look. Five minutes is far longer than any claim stays open, and the
 * overlap costs a few hundred rows that change nothing.
 */
const CHANGES_OVERLAP_MS = 5 * 60_000;

/** With nothing changed the last lists are served as they are, this long. */
const UNCHANGED_FOR_AT_MOST_MS = 60 * 60_000;

type Live = {
  state: WorldState;
  fullAt: number;
  builtAt: number;
  sinceMs: number;
  topKey: string;
  scan: WorldScan;
};



/**
 * Whether this process has built the world list once. /api/ready waits for
 * it, so a container fresh from a deploy is not handed players until the map
 * is in memory: the first /api/hexes after a deploy took 15 to 22 s while
 * the list was built (26 Nov 2026).
 */
export function worldListWarm(): boolean {
  return shared.live !== null && !shared.settling;
}

/** What /api/ready needs: warm, still warming, or the warm gave up. */
export function worldWarmState(): "warm" | "warming" | "failed" {
  if (worldListWarm()) return "warm";
  return shared.warmFailed ? "failed" : "warming";
}

/** Test hooks. `expire` makes the next call refresh, as the TTL would. */
export const worldStateForTests = {
  /** Forget what is in memory, as a restart would. */
  forget(): void {
    shared.live = null;
    shared.lastMode = null;
    shared.settling = false;
    shared.warm = null;
    shared.warmFailed = false;
    scanShared.clear();
  },
  expire(): void {
    scanShared.clear();
  },
  lastMode: () => shared.lastMode,
  /** The state held now, to tell a read in place from a rebuild. */
  state: () => shared.live?.state ?? null,
  /** Pretend the last whole read was this long ago. */
  ageFullRead(ms: number): void {
    if (shared.live) shared.live.fullAt -= ms;
  },
};

type Change = { h3: string; owner: string };

/** Now, the size of the table and what changed since, from one snapshot. */
async function readChanges(
  sinceMs: number | null,
): Promise<{ nowMs: number; total: number; rows: Change[] }> {
  return pg.begin("isolation level repeatable read read only", async (tx) => {
    // The clock is the database's, as a number: this connection hands
    // timestamps back as text, and the app's clock is not the one that
    // stamped `claimed_at`.
    const [head] = await tx<{ now_ms: number; total: number }[]>`
      select (extract(epoch from now()) * 1000)::float8 as now_ms,
             (select count(*) from hexes)::int as total`;
    const rows =
      sinceMs === null
        ? []
        : await tx<Change[]>`
            select h.h3_id as h3, h.owner_address as owner
            from hexes h
            where h.claimed_at >= to_timestamp(${sinceMs}::float8 / 1000.0)
            order by h.claimed_at, h.h3_id`;
    return {
      nowMs: Number(head.now_ms),
      total: Number(head.total),
      rows: [...rows],
    };
  });
}

function worldScan(): Promise<WorldScan> {
  return scanShared.get("scan", async () => {
    const started = Date.now();
    const cpuStart = process.cpuUsage();
    const read: ReadTiming = { waitMs: 0, workMs: 0, maxHoldMs: 0 };
    // A top-ten block wins its cell: those ten colours are the only thing
    // distinguishing the world map from a grey smear.
    const top = await busySection("worldList:ranking", topOwners);
    const topKey = [...top].sort().join(",");
    const rank = (owner: string) => (top.has(owner.toLowerCase()) ? 1 : 0);

    let mode: "full" | "changes" | "unchanged" = "full";
    let changed = 0;
    let state: WorldState;
    let fullAt = started;
    const prev = shared.live;
    const head = await busySection("worldList:changes", () =>
      readChanges(prev && started - prev.fullAt < FULL_READ_EVERY_MS ? prev.sinceMs : null),
    );
    if (prev && started - prev.fullAt < FULL_READ_EVERY_MS) {
      changed = applyRows(prev.state, head.rows);
      if (prev.state.size === head.total) {
        mode = "changes";
      } else {
        // Same snapshot, so the two must agree. If they do not, something
        // changed the table in a way `claimed_at` did not show.
        log.warn("world state drifted, reading the table again", {
          inMemory: prev.state.size,
          inTable: head.total,
        });
      }
    }
    if (mode === "changes" && prev) {
      state = prev.state;
      fullAt = prev.fullAt;
      if (
        changed === 0 &&
        topKey === prev.topKey &&
        started - prev.builtAt < UNCHANGED_FOR_AT_MOST_MS
      ) {
        prev.sinceMs = head.nowMs - CHANGES_OVERLAP_MS;
        shared.lastMode = "unchanged";
        logBuild(started, { mode: "unchanged", count: state.size });
        return prev.scan;
      }
    } else if (prev) {
      // The whole read every six hours goes into the state already held:
      // a known block with the same owner costs a lookup, not h3 maths and
      // a new object, and the collector does not get a second world to
      // walk while the first is still live. Only a block that left the
      // table (nothing deletes one today) needs a state from scratch.
      const into = prev.state;
      const mark = startFullRead(into);
      await busySection("worldList:read", () =>
        eachWorldBatch((rows) => {
          changed += applyFullReadRows(into, mark, rows);
        }, read),
      );
      if (fullReadSawAll(into, mark)) {
        state = into;
      } else {
        log.warn("world state held blocks the table no longer has, reading it again", {
          inMemory: into.size,
          seen: mark.count,
        });
        state = await readWhole(read);
        changed = state.size;
      }
    } else {
      state = await readWhole(read);
      changed = state.size;
    }
    const readDone = Date.now();

    const packed =
      (worldPackWorkerOn() ? await packedByWorker(state, rank) : null) ??
      (await packOnMainThread(state, rank));
    const { owners, thin } = packed;
    const count = state.size;
    // Where the seconds went. waitMs is waiting for rows (Postgres, and the
    // driver turning them into objects), workMs is filing them, tailMs is
    // everything after the read, maxHoldMs is the longest the read went
    // without letting anything else run, and cpuMs is the CPU this process
    // used meanwhile, for everything it was doing.
    const cpu = process.cpuUsage(cpuStart);
    const scan = { owners, thin };
    shared.live = {
      state,
      fullAt,
      builtAt: Date.now(),
      sinceMs: head.nowMs - CHANGES_OVERLAP_MS,
      topKey,
      scan,
    };
    shared.lastMode = mode;
    logBuild(started, {
      mode,
      count,
      changed,
      owners: packed.groups,
      packedBy: packed.by,
      workerMs: packed.workerMs,
      waitMs: Math.round(read.waitMs),
      workMs: Math.round(read.workMs),
      tailMs: Date.now() - readDone,
      maxHoldMs: Math.round(read.maxHoldMs),
      cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      typedMb: Math.round(typedBytes(state) / 1e5) / 10,
    });
    return scan;
  });
}

type Packed = WorldScan & { groups: number; by: "main" | "worker"; workerMs: number | null };

/**
 * The view and pack steps on this thread, as before fix 4. Their logic
 * (viewOf, ownersJson, createThinner, packView) is mirrored by hand in
 * worldPackWorker.mjs: change both, and keep worldPackWorker.test.ts
 * byte-identical.
 */
async function packOnMainThread(
  state: WorldState,
  rank: (owner: string) => number,
): Promise<Packed> {
  const view = await busySection("worldList:view", () => viewOf(state, rank, breathe));
  const groups = view.groups;
  const names = await busySection("worldList:names", () => ownerNameMap(groups.keys()));
  const { owners, thin } = await busySection("worldList:pack", () =>
    packView(view, state.size, rank, names),
  );
  return { owners, thin, groups: groups.size, by: "main", workerMs: null };
}

/**
 * The same lists from the worker (lib/map/worldPackPool.ts), or null when
 * it failed: the build then packs on this thread. Here only the owners that
 * hold a block are found (one pass over a typed column) and named.
 */
async function packedByWorker(
  state: WorldState,
  rank: (owner: string) => number,
): Promise<Packed | null> {
  try {
    const present = await busySection("worldList:present", () => ownersHolding(state));
    const names = await busySection("worldList:names", () =>
      ownerNameMap(present.map((o) => state.owners[o])),
    );
    const ownerRank = new Float64Array(state.owners.length);
    const byIndex: (string | null)[] = new Array(state.owners.length).fill(null);
    for (const o of present) {
      const address = state.owners[o];
      ownerRank[o] = rank(address);
      byIndex[o] = names.get(address) ?? null;
    }
    const out = await packInWorker({
      state,
      ownerRank,
      names: byIndex,
      thinRes: THIN_FINE_TO_COARSE,
    });
    return { owners: out.owners, thin: out.thin, groups: out.groups, by: "worker", workerMs: out.workerMs };
  } catch {
    // Logged by packInWorker; this build packs here.
    return null;
  }
}

/** Indexes of the owners holding at least one block, in first-slot order. */
async function ownersHolding(state: WorldState): Promise<number[]> {
  const seen = new Uint8Array(state.owners.length);
  const out: number[] = [];
  const size = state.size;
  for (let slot = 0; slot < size; slot++) {
    const o = state.owner[slot];
    if (seen[o] === 0) {
      seen[o] = 1;
      out.push(o);
    }
    if ((slot + 1) % 200_000 === 0) await breathe();
  }
  return out;
}

/** A state from scratch: every block read and filed. */
async function readWhole(read: ReadTiming): Promise<WorldState> {
  const state = createWorldState(THIN_FINE_TO_COARSE[0]);
  await busySection("worldList:read", () =>
    eachWorldBatch((rows) => {
      applyRows(state, rows);
    }, read),
  );
  return state;
}

/**
 * Rows per slice. 5,000 is 2 ms to group and 11 ms to thin. Smaller slices
 * were tried for the boot read (28 Dec 2026): 2,000 cut no hold on a quiet
 * host and added a round trip per slice, which on a loaded host is what
 * the read waits on most.
 */
const WORLD_BATCH = 5_000;

/**
 * Every claim, without each block's level (the world map does not draw
 * levels, and carrying them is ~250k more numbers), handed over in slices.
 *
 * Building this list used to freeze the process. 16 Nov 2026, first night
 * of the stall log: 68 freezes in 9.3 h, 1.3 to 4.3 s each, and 24 of the
 * 28 times the full list was served a freeze sat on top of it. Measured on
 * prod with 498,906 blocks, the build was a chain of uninterrupted steps:
 * the driver turning the rows into objects (155 ms holds), grouping
 * (192 ms), JSON.stringify (135 ms), gzipSync (446 ms), and for the thinned
 * list 1,140 ms of cellToParent. On a host whose CPU is contended those
 * double or triple, and both lists rebuild every five minutes.
 *
 * A cursor makes the database hand the rows over 5,000 at a time. Each
 * slice is a network wait, so the process answers players in between, and
 * the list is never held whole in memory as half a million objects. The
 * longest hold measured this way was 40 ms.
 *
 * Raw SQL because drizzle has no cursor. The column aliases are the row
 * shape the rest of the app uses; a test reads them back.
 *
 * No join to `users`. The join made Postgres hash the whole users table on
 * every rebuild, 13.6 times an hour for each list, and held that work inside
 * the cursor: the query's worst case grew from 2.9 s to 4.1 s between 19 and
 * 21 Nov 2026 as both tables grew. Names are looked up afterwards, by
 * primary key, for the few thousand owners that actually hold blocks
 * (`namesFor`). Rows leave here with `ownerUsername: null`.
 */
type ReadTiming = { waitMs: number; workMs: number; maxHoldMs: number };

async function eachWorldBatch(
  onBatch: (rows: ClaimedHexRow[]) => void,
  timing?: ReadTiming,
): Promise<number> {
  let count = 0;
  let mark = performance.now();
  const query = pg<ClaimedHexRow[]>`
    select h.h3_id as h3, h.owner_address as owner, null::text as "ownerUsername"
    from hexes h`;
  for await (const batch of query.cursor(WORLD_BATCH)) {
    const got = performance.now();
    onBatch(batch);
    count += batch.length;
    if (timing) {
      const done = performance.now();
      timing.waitMs += got - mark;
      timing.workMs += done - got;
      if (done - got > timing.maxHoldMs) timing.maxHoldMs = done - got;
      mark = done;
    }
  }
  return count;
}

/**
 * A build that takes this long is worth a line in the log. `info` is
 * dropped in production (lib/logger.ts), which is why "world list built"
 * never showed up there; a slow build logs at `warn` with its timing.
 */
const SLOW_BUILD_MS = 2_000;

function logBuild(started: number, data: Record<string, unknown>): void {
  const ms = Date.now() - started;
  if (ms >= SLOW_BUILD_MS) log.warn("world list built slowly", { ms, ...data });
  else log.info("world list built", { ms, ...data });
}

/** Blocks sent for a view drawn as blocks; past this the view is clipped. */
export const VIEW_BLOCK_LIMIT = 60_000;

/**
 * What the run map shows for a far view: the blocks in its box, from the
 * world state already in memory, instead of the whole world list.
 *
 * The run screen used to download every claimed block (2.1 MB compressed,
 * 685k blocks) whenever the player zoomed out past about 1 km, then threw
 * away what was off screen: 265 downloads and 497 MB in 3.2 days, 26 of them
 * over 20 s on mobile data (Caddy, 25 to 28 Nov 2026, P184).
 *
 * Below the dot zoom it keeps one block per dot, ranked like the phone does
 * as far as the server can know: the viewer's own wallets, then the top
 * ten, then the lowest id. The phone still adds its pending captures.
 */
export async function blocksInView(
  box: Box,
  dotZoom: number | null,
  viewer: readonly string[],
): Promise<{ rows: ClaimedHexRow[]; scanned: number; truncated: boolean; ms: number }> {
  await worldScan();
  const live = shared.live;
  if (!live) throw new Error("world state not built");
  const started = Date.now();
  // Ranks only pick between blocks sharing a dot; a view of blocks sends
  // them all, and the ranking costs seconds when its cache is cold.
  const top = dotZoom === null ? new Set<string>() : await topOwners();
  const mine = new Set(viewer.map((a) => a.toLowerCase()));
  const rank = (owner: string) => {
    const o = owner.toLowerCase();
    return mine.has(o) ? 2 : top.has(o) ? 1 : 0;
  };
  const found = blocksInBox(live.state, {
    ...box,
    dotZoom,
    rank,
    limit: VIEW_BLOCK_LIMIT,
  });
  const ms = Date.now() - started;
  const names = await ownerNameMap(new Set(found.rows.map((r) => r.owner)));
  const rows: ClaimedHexRow[] = found.rows.map((r) => ({
    h3: r.h3,
    owner: r.owner,
    ownerUsername: names.get(r.owner) ?? null,
  }));
  return { rows, scanned: found.scanned, truncated: found.truncated, ms };
}

/** The ten owners the world map colours, lowercased. */
async function topOwners(): Promise<Set<string>> {
  const top = new Set<string>();
  try {
    const ranking = await getRanking();
    for (const r of ranking.rows.slice(0, 10)) top.add(r.address.toLowerCase());
  } catch {
    // Without it the map is correct, just less colourful. Not a reason to
    // fail the world view.
  }
  return top;
}

export function worldList(shape: WorldShape): Promise<PackedJson> {
  if (shape === "owners") return worldScan().then((scan) => scan.owners);
  return worldShared.get(shape, async () => {
    // One row per block. Nothing asks for it (the route logs a warning when
    // something does); written slice by slice all the same, so a scraper
    // cannot freeze the process by asking.
    // Names first here: each slice is written as text as it arrives, so
    // the name has to be known by then.
    const started = Date.now();
    const owners = await pg<{ owner: string }[]>`
      select distinct owner_address as owner from hexes`;
    const names = await ownerNameMap(owners.map((o) => o.owner));
    const slices: string[] = [];
    const count = await eachWorldBatch((rows) => {
      if (rows.length === 0) return;
      for (const r of rows) r.ownerUsername = names.get(r.owner) ?? null;
      slices.push(JSON.stringify(rows).slice(1, -1));
    });
    logBuild(started, { count, shape });
    return packJsonText(`{"hexes":[${slices.join(",")}]}`);
  });
}

export function thinnedWorldList(res: WorldThinRes): Promise<PackedJson> {
  return worldScan().then((scan) => scan.thin[res]);
}

/**
 * Fill the caches at startup, so the first player after a deploy is served
 * from memory instead of paying the 2.6 s build.
 *
 * One read of the table builds the grouped list and every thinned
 * resolution (see `worldScan`), so there is nothing to order or to choose.
 *
 * Failures are logged and dropped. A cold cache is the state this is trying
 * to improve on, not a reason to refuse to boot.
 *
 * Both outcomes log at `warn`, not `info`, for the reason in lib/logger.ts:
 * production has no LOG_LEVEL, so the floor is `warn` and an `info` line is
 * dropped. This is the only evidence that the warm happened at all, and a
 * startup step you cannot see in the logs is one you cannot trust. It is one
 * line per boot.
 *
 * /api/ready stays false until this returns: after the list it warms the
 * leaderboard page and runs a full collection, both of which used to land
 * on players in the first minutes after a deploy.
 */
export function warmWorldList(): Promise<void> {
  // Once per process: a second call (another copy of this module, a retry)
  // waits for the warm in progress instead of starting one whose `finally`
  // would say ready while the first is still collecting.
  shared.warm ??= runWarm();
  return shared.warm;
}

async function runWarm(): Promise<void> {
  const started = Date.now();
  // Logged before the work, so the logs tell "never started" apart from
  // "started and failed". Without this line the only evidence of a failed
  // warm is a slow first request, which is what it is meant to prevent.
  log.warn("world list warm started");
  shared.settling = true;
  // One build fills the grouped list and every thinned one.
  try {
    await worldScan();
  } catch (e) {
    shared.settling = false;
    shared.warmFailed = true;
    log.warn("world list warm incomplete", {
      ms: Date.now() - started,
      message: e instanceof Error ? e.message : String(e),
    });
    return;
  }
  const builtMs = Date.now() - started;
  let leaderboardMs: number | null = null;
  let gcMs: number | null = null;
  try {
    leaderboardMs = await warmLeaderboard();
    // The boot read's garbage, collected while no player is routed here.
    gcMs = fullGc();
  } finally {
    shared.settling = false;
  }
  log.warn("world list warm", {
    ms: Date.now() - started,
    builtMs,
    leaderboardMs,
    gcMs: gcMs === null ? null : Math.round(gcMs),
  });
}

/** Longest the boot waits for the leaderboard before saying ready. */
const LEADERBOARD_WARM_MAX_MS = 20_000;

/**
 * The leaderboard page, built once before the container is ready: its
 * first call after a deploy took 6.4 s (28 Dec 2026, after #881), paid by
 * whichever player opened the board first. The ranking under it is
 * already built for the map's colours, so this is the page's own queries.
 * A slow or failing build does not hold the boot past
 * LEADERBOARD_WARM_MAX_MS; the board then builds on its first call, as
 * before. Returns the ms it took, or null when it did not finish.
 */
async function warmLeaderboard(): Promise<number | null> {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { getLeaderboardTop } = await import("@/lib/leaderboardPage");
    const done = await Promise.race([
      getLeaderboardTop().then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), LEADERBOARD_WARM_MAX_MS);
        timer.unref?.();
      }),
    ]);
    return done ? Date.now() - started : null;
  } catch (e) {
    log.warn("leaderboard warm failed", {
      message: e instanceof Error ? e.message : String(e),
    });
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
