import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { PlainNode } from "@/lib/onchain/blockArtTree";
import { artRenderStats } from "@/lib/onchain/artRenderStats";
import { processShared } from "@/lib/processShared";

/**
 * Block NFT cards render in one worker thread (B106e).
 *
 * 25 Dec 2026, 15:54Z: an indexer burst of cold image fetches held the event
 * loop for 2.5 s and 1.3 s. satori and resvg run synchronously, about 1-2.5 s
 * a card on that host, and the 2-render gate capped how many ran, not how
 * long each held the loop. Two claims took 11 s, the primary missed its 2 s
 * health check and Caddy sent traffic to the standby. In a worker the render
 * blocks only the worker.
 *
 * One worker, one card at a time, at most RENDER_QUEUE_MAX waiting; past that
 * RenderBusyError, which the route answers with 503 and Retry-After. A card
 * that takes longer than RENDER_TIMEOUT_MS, the worker's start included,
 * ends the worker; the next card
 * starts a new one. So does a crash, including running out of its heap
 * (WORKER_HEAP_MB). The worker gets the card as a plain tree and the fonts;
 * it never holds a database connection.
 */
export const RENDER_QUEUE_MAX = 4;
export const RENDER_TIMEOUT_MS = 20_000;
export const WORKER_HEAP_MB = 192;
export const BUSY_RETRY_AFTER_S = 30;

export class RenderBusyError extends Error {
  constructor() {
    super("block art renderer busy");
  }
}

export type WorkerFont = {
  name: string;
  data: ArrayBuffer;
  weight: number;
  style: "normal";
};

type Job = {
  id: number;
  tree: PlainNode;
  width: number;
  height: number;
  resolve: (png: Uint8Array) => void;
  reject: (e: Error) => void;
};

type Reply = { ready?: true; id?: number; png?: Uint8Array; ms?: number; error?: string };

/** The parts of a worker the pool uses, so tests can stand in for it. */
export type WorkerLike = {
  postMessage(msg: unknown): void;
  on(event: "message", fn: (m: Reply) => void): unknown;
  on(event: "error", fn: (e: Error) => void): unknown;
  on(event: "exit", fn: (code: number) => void): unknown;
  terminate(): Promise<number>;
  unref?(): void;
};

export type PoolDeps = {
  fonts: () => Promise<WorkerFont[]>;
  spawn: (fonts: WorkerFont[]) => WorkerLike;
  timeoutMs: number;
  queueMax: number;
};

const WORKER_FILE = join(process.cwd(), "lib/onchain/blockArtWorker.mjs");

export function spawnArtWorker(fonts: WorkerFont[]): WorkerLike {
  return new Worker(WORKER_FILE, {
    workerData: { fonts },
    resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
  });
}

export function createRenderPool(deps: PoolDeps) {
  const queue: Job[] = [];
  let current: Job | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let worker: WorkerLike | null = null;
  let ready: Promise<WorkerLike> | null = null;
  let nextId = 1;
  /** Bumped whenever the worker is dropped, so a start still on its way is discarded. */
  let gen = 0;

  const publish = () => {
    artRenderStats.running = current ? 1 : 0;
    artRenderStats.queued = queue.length;
  };

  /** Ends `w` (if it is still the worker) and fails the card it was on. */
  const drop = (w: WorkerLike, why: Error, counted: "timeouts" | "crashes") => {
    if (worker !== w) return;
    worker = null;
    ready = null;
    gen += 1;
    void w.terminate().catch(() => {});
    artRenderStats[counted] += 1;
    if (timer) clearTimeout(timer);
    timer = null;
    const job = current;
    current = null;
    job?.reject(why);
    pump();
  };

  /**
   * The card in hand took too long, starting the worker included (Reviewer
   * on 805: a worker that never says ready would otherwise hold the slot for
   * good). Ends whatever worker there is, ready or not.
   */
  const timedOut = (job: Job) => {
    if (current !== job) return;
    const w = worker;
    worker = null;
    ready = null;
    gen += 1;
    if (w) void w.terminate().catch(() => {});
    artRenderStats.timeouts += 1;
    timer = null;
    current = null;
    job.reject(new Error("block art render timed out"));
    pump();
  };

  const start = (): Promise<WorkerLike> => {
    if (ready) return ready;
    const mine = gen;
    const p: Promise<WorkerLike> = deps.fonts().then(
      (fonts) =>
        new Promise<WorkerLike>((resolve, reject) => {
          if (mine !== gen) {
            reject(new Error("block art worker start abandoned"));
            return;
          }
          const w = deps.spawn(fonts);
          w.unref?.();
          worker = w;
          let up = false;
          w.on("message", (m) => {
            if (m.ready) {
              up = true;
              resolve(w);
              return;
            }
            if (worker !== w || !current || m.id !== current.id) return;
            if (timer) clearTimeout(timer);
            timer = null;
            const job = current;
            current = null;
            if (m.png) {
              artRenderStats.renders += 1;
              artRenderStats.maxMs = Math.max(artRenderStats.maxMs, Math.round(m.ms ?? 0));
              job.resolve(m.png);
            } else {
              job.reject(new Error(m.error ?? "block art render failed"));
            }
            pump();
          });
          const fail = (e: Error) => {
            if (!up) {
              if (worker === w) {
                worker = null;
                ready = null;
              }
              reject(e);
              return;
            }
            drop(w, e, "crashes");
          };
          w.on("error", fail);
          w.on("exit", (code) => fail(new Error(`block art worker exited (${code})`)));
        }),
    );
    ready = p;
    // A start that failed must not stick: the next card tries again. Only
    // this start: a late failure of an old one must not clear a newer one
    // (Reviewer on 805: that spawned a third worker and leaked the second).
    p.catch(() => {
      if (ready === p) ready = null;
    });
    return p;
  };

  function pump(): void {
    publish();
    if (current || queue.length === 0) return;
    const job = queue.shift()!;
    current = job;
    publish();
    // Covers the worker's start as well as the render.
    timer = setTimeout(() => timedOut(job), deps.timeoutMs);
    start().then(
      (w) => {
        if (current !== job) return;
        w.postMessage({ id: job.id, tree: job.tree, width: job.width, height: job.height });
      },
      (e: unknown) => {
        if (current !== job) return;
        if (timer) clearTimeout(timer);
        timer = null;
        current = null;
        artRenderStats.crashes += 1;
        job.reject(e instanceof Error ? e : new Error(String(e)));
        pump();
      },
    );
  }

  return {
    render(tree: PlainNode, size: { width: number; height: number }): Promise<Uint8Array> {
      if (current && queue.length >= deps.queueMax) {
        artRenderStats.busy += 1;
        return Promise.reject(new RenderBusyError());
      }
      return new Promise<Uint8Array>((resolve, reject) => {
        queue.push({ id: nextId++, tree, width: size.width, height: size.height, resolve, reject });
        pump();
      });
    },
    /** Tests only: ends the worker and fails what is queued. */
    async close(): Promise<void> {
      const w = worker;
      worker = null;
      ready = null;
      gen += 1;
      if (timer) clearTimeout(timer);
      timer = null;
      const pending = [...(current ? [current] : []), ...queue.splice(0)];
      current = null;
      for (const j of pending) j.reject(new Error("block art pool closed"));
      publish();
      if (w) await w.terminate().catch(() => 0);
    },
  };
}

export type RenderPool = ReturnType<typeof createRenderPool>;

/** The process's pool, shared by every copy of the image route. */
export function artRenderPool(fonts: () => Promise<WorkerFont[]>): RenderPool {
  return processShared("artRenderPool", () =>
    createRenderPool({
      fonts,
      spawn: spawnArtWorker,
      timeoutMs: RENDER_TIMEOUT_MS,
      queueMax: RENDER_QUEUE_MAX,
    }),
  );
}
