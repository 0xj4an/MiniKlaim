import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { breathe } from "@/lib/breathe";
import type { PackedJson } from "@/lib/http/json-body";
import { createLogger } from "@/lib/logger";
import type { WorldState } from "@/lib/map/worldState";
import type { WorldThinRes } from "@/lib/map/worldThin";
import { processShared } from "@/lib/processShared";

const log = createLogger("map:worldPack");

/**
 * The world list's view and pack steps in a worker thread (fix 4).
 *
 * Every 15 minutes each web container groups all 1.3M blocks by owner,
 * picks a block per dot, writes about 20 MB of JSON and hashes it. It
 * breathes between slices, but the slices and the garbage they leave (1.3M
 * array entries and the text, every build) still stalled the loop: on
 * 2 Jan 2027, in 12 h, the view and pack sections overlapped 12 stalls of
 * up to 2.1 s (11 s in all), and 47 of the 73 stalls of the 09-11Z peak had
 * GC time in them. In a worker that work and its garbage are the worker's.
 *
 * What crosses to the worker per build is small: the owner and parent
 * columns (typed-array copies, a few ms), the owner tables and names
 * (~3,800 entries), and the ids of blocks new since the last build. The ids
 * of all blocks go once per state (at boot, in slices, before the container
 * is ready): slots never move, and a state built from scratch starts a new
 * epoch. The answer comes back as transferred bytes with their ETags.
 *
 * WORLD_PACK_WORKER=on turns it on; off by default. Any failure (the worker
 * dies, times out, or answers an error) makes that build pack on the main
 * thread as before, and the next build starts a new worker.
 */
export const PACK_TIMEOUT_MS = 120_000;
export const WORKER_HEAP_MB = 768;
/** Block ids sent per message while the worker catches up. */
export const IDS_PER_MESSAGE = 100_000;

export function worldPackWorkerOn(): boolean {
  return process.env.WORLD_PACK_WORKER?.trim().toLowerCase() === "on";
}

export type PackInput = {
  state: WorldState;
  /** Rank per owner index (what `rank(owner)` gives). */
  ownerRank: Float64Array;
  /** Display name per owner index, null for none. */
  names: (string | null)[];
  /** Finest first, as worldList builds them. */
  thinRes: readonly WorldThinRes[];
};

export type PackOutput = {
  owners: PackedJson;
  thin: Record<WorldThinRes, PackedJson>;
  groups: number;
  workerMs: number;
};

type Reply = {
  ready?: true;
  id?: number;
  error?: string;
  have?: number;
  owners?: PackedJson;
  thin?: Record<WorldThinRes, PackedJson>;
  groups?: number;
  ms?: number;
};

/** The parts of a worker used here, so tests can stand in for it. */
export type WorkerLike = {
  postMessage(msg: unknown, transfer?: readonly ArrayBuffer[]): void;
  on(event: "message", fn: (m: Reply) => void): unknown;
  on(event: "error", fn: (e: Error) => void): unknown;
  on(event: "exit", fn: (code: number) => void): unknown;
  terminate(): Promise<number>;
  unref?(): void;
};

const WORKER_FILE = join(process.cwd(), "lib/map/worldPackWorker.mjs");

export function spawnPackWorker(): WorkerLike {
  return new Worker(WORKER_FILE, {
    resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
  });
}

type Live = {
  worker: WorkerLike;
  ready: Promise<void>;
  pending: Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>;
  /** The state whose ids the worker holds, and how many. */
  state: WorldState | null;
  sent: number;
  epoch: number;
};

type Shared = { live: Live | null; nextId: number; nextEpoch: number; spawn: () => WorkerLike };

const shared = processShared<Shared>("worldPackPool", () => ({
  live: null,
  nextId: 1,
  nextEpoch: 1,
  spawn: spawnPackWorker,
}));

function start(): Live {
  const worker = shared.spawn();
  worker.unref?.();
  const pending: Live["pending"] = new Map();
  let markReady: () => void = () => {};
  let failReady: (e: Error) => void = () => {};
  const ready = new Promise<void>((resolve, reject) => {
    markReady = resolve;
    failReady = reject;
  });
  // A worker that fails before it is asked anything must not be an unhandled rejection.
  ready.catch(() => {});
  const live: Live = { worker, ready, pending, state: null, sent: 0, epoch: 0 };
  const fail = (e: Error) => {
    failReady(e);
    for (const p of pending.values()) p.reject(e);
    pending.clear();
    if (shared.live === live) shared.live = null;
  };
  worker.on("message", (m) => {
    if (m.ready) return markReady();
    if (m.id === undefined) return;
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error));
    else p.resolve(m);
  });
  worker.on("error", (e) => fail(e));
  worker.on("exit", (code) => fail(new Error(`world pack worker exited (${code})`)));
  return live;
}

function ask(live: Live, msg: Record<string, unknown>, transfer?: ArrayBuffer[]): Promise<Reply> {
  const id = shared.nextId++;
  return new Promise<Reply>((resolve, reject) => {
    live.pending.set(id, { resolve, reject });
    live.worker.postMessage({ ...msg, id }, transfer);
  });
}

/** End the worker; the next build starts a new one. */
function stop(live: Live): void {
  if (shared.live === live) shared.live = null;
  for (const p of live.pending.values()) p.reject(new Error("world pack worker stopped"));
  live.pending.clear();
  void live.worker.terminate().catch(() => {});
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`world pack over ${ms} ms`)), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Pack the world list in the worker. Rejects on any failure; the caller
 * then packs on the main thread.
 */
export async function packInWorker(input: PackInput): Promise<PackOutput> {
  const live = (shared.live ??= start());
  try {
    return await withTimeout(run(live, input), PACK_TIMEOUT_MS);
  } catch (e) {
    log.warn("world pack worker failed", {
      message: (e instanceof Error ? e.message : String(e)).slice(0, 200),
    });
    stop(live);
    throw e;
  }
}

async function run(live: Live, { state, ownerRank, names, thinRes }: PackInput): Promise<PackOutput> {
  await live.ready;
  if (live.state !== state) {
    live.state = state;
    live.sent = 0;
    live.epoch = shared.nextEpoch++;
  }
  const size = state.size;
  while (live.sent < size) {
    const to = Math.min(size, live.sent + IDS_PER_MESSAGE);
    const reply = await ask(live, { type: "ids", epoch: live.epoch, from: live.sent, ids: state.h3.slice(live.sent, to) });
    live.sent = to;
    if (reply.have !== to) throw new Error(`worker holds ${reply.have} ids, expected ${to}`);
    if (to < size) await breathe();
  }
  const owner = state.owner.slice(0, size);
  const parent = state.parent.slice(0, size);
  const reply = await ask(
    live,
    {
      type: "build",
      epoch: live.epoch,
      size,
      owner,
      parent,
      parentCount: state.parents.length,
      owners: state.owners.slice(),
      ownerRank,
      names,
      thinRes: [...thinRes],
    },
    [owner.buffer, parent.buffer],
  );
  if (!reply.owners || !reply.thin || reply.groups === undefined) {
    throw new Error("world pack worker answered without a list");
  }
  for (const res of thinRes) {
    if (!reply.thin[res]) throw new Error(`world pack worker answered without res ${res}`);
  }
  return { owners: reply.owners, thin: reply.thin, groups: reply.groups, workerMs: Math.round(reply.ms ?? 0) };
}

/** Tests only: stand in for the worker, or forget it. */
export const worldPackForTests = {
  useSpawn(spawn: () => WorkerLike): void {
    if (shared.live) stop(shared.live);
    shared.spawn = spawn;
  },
  reset(): void {
    if (shared.live) stop(shared.live);
    shared.spawn = spawnPackWorker;
  },
  live: () => shared.live,
};
