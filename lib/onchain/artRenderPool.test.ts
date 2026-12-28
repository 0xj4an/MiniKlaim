import { describe, expect, it } from "vitest";
import {
  createRenderPool,
  RenderBusyError,
  type WorkerLike,
} from "@/lib/onchain/artRenderPool";
import { artRenderStats, takeArtRenderStats } from "@/lib/onchain/artRenderStats";

type Msg = { id: number; tree: unknown };

/** A stand-in worker: `answer` decides what each card gets back. */
function fakeWorkers(answer: (w: Fake, m: Msg) => void = (w, m) => w.reply(m.id)) {
  const all: Fake[] = [];
  const spawn = () => {
    const w = new Fake(answer);
    all.push(w);
    queueMicrotask(() => w.emit("message", { ready: true }));
    return w;
  };
  return { all, spawn };
}

class Fake implements WorkerLike {
  handlers: Record<string, ((x: never) => void)[]> = {};
  got: Msg[] = [];
  terminated = false;
  constructor(private answer: (w: Fake, m: Msg) => void) {}
  on(event: string, fn: (x: never) => void) {
    (this.handlers[event] ??= []).push(fn);
    return this;
  }
  emit(event: string, x: unknown) {
    for (const fn of this.handlers[event] ?? []) fn(x as never);
  }
  postMessage(m: unknown) {
    this.got.push(m as Msg);
    this.answer(this, m as Msg);
  }
  reply(id: number, bytes = [1]) {
    queueMicrotask(() => this.emit("message", { id, png: new Uint8Array(bytes), ms: 5 }));
  }
  async terminate() {
    this.terminated = true;
    queueMicrotask(() => this.emit("exit", 1));
    return 1;
  }
}

const size = { width: 512, height: 512 };
const pool = (spawn: () => WorkerLike, timeoutMs = 1_000, queueMax = 4) =>
  createRenderPool({ fonts: async () => [], spawn, timeoutMs, queueMax });

describe("block art render pool (B106e)", () => {
  it("renders one card at a time in order, on one worker", async () => {
    const held: Array<() => void> = [];
    const f = fakeWorkers((w, m) => held.push(() => w.reply(m.id, [m.id])));
    const p = pool(f.spawn);
    const out = [p.render("a", size), p.render("b", size), p.render("c", size)];
    await new Promise((r) => setTimeout(r, 0));
    expect(held).toHaveLength(1);
    expect(artRenderStats.running).toBe(1);
    expect(artRenderStats.queued).toBe(2);
    while (held.length) {
      held.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    }
    expect((await Promise.all(out)).map((b) => b[0])).toEqual([1, 2, 3]);
    expect(f.all).toHaveLength(1);
    expect(f.all[0].got.map((m) => m.tree)).toEqual(["a", "b", "c"]);
    await p.close();
  });

  it("refuses a card past the queue with RenderBusyError, and takes one again once there is room", async () => {
    const held: Array<() => void> = [];
    const f = fakeWorkers((w, m) => held.push(() => w.reply(m.id)));
    const p = pool(f.spawn, 1_000, 2);
    takeArtRenderStats();
    const ok = [p.render(1, size), p.render(2, size), p.render(3, size)];
    await expect(p.render(4, size)).rejects.toBeInstanceOf(RenderBusyError);
    expect(takeArtRenderStats().busy).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    held.shift()!();
    await ok[0];
    const late = p.render(5, size);
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 0));
      held.shift()?.();
    }
    await Promise.all([...ok, late]);
    await p.close();
  });

  it("a card past the timeout ends the worker, fails that card, and the next one gets a new worker", async () => {
    let n = 0;
    const f = fakeWorkers((w, m) => {
      if (n++ > 0) w.reply(m.id);
    });
    const p = pool(f.spawn, 20);
    takeArtRenderStats();
    const slow = p.render("slow", size);
    const next = p.render("next", size);
    await expect(slow).rejects.toThrow(/timed out/);
    await expect(next).resolves.toBeInstanceOf(Uint8Array);
    expect(f.all).toHaveLength(2);
    expect(f.all[0].terminated).toBe(true);
    expect(takeArtRenderStats().timeouts).toBe(1);
    await p.close();
  });

  it("a worker that crashes fails its card and the next one starts a new worker", async () => {
    let n = 0;
    const f = fakeWorkers((w, m) => {
      if (n++ === 0) queueMicrotask(() => w.emit("error", new Error("ERR_WORKER_OUT_OF_MEMORY")));
      else w.reply(m.id);
    });
    const p = pool(f.spawn);
    takeArtRenderStats();
    const a = p.render("a", size);
    const b = p.render("b", size);
    await expect(a).rejects.toThrow(/OUT_OF_MEMORY/);
    await expect(b).resolves.toBeInstanceOf(Uint8Array);
    expect(f.all).toHaveLength(2);
    expect(takeArtRenderStats().crashes).toBe(1);
    await p.close();
  });

  it("a render error fails only that card and keeps the worker", async () => {
    let n = 0;
    const f = fakeWorkers((w, m) => {
      if (n++ === 0) queueMicrotask(() => w.emit("message", { id: m.id, error: "bad font" }));
      else w.reply(m.id);
    });
    const p = pool(f.spawn);
    await expect(p.render("a", size)).rejects.toThrow("bad font");
    await expect(p.render("b", size)).resolves.toBeInstanceOf(Uint8Array);
    expect(f.all).toHaveLength(1);
    await p.close();
  });

  it("a worker that dies before it is ready fails the card and the next one tries again", async () => {
    let spawns = 0;
    const spawn = () => {
      const w = new Fake((x, m) => x.reply(m.id));
      if (spawns++ === 0) queueMicrotask(() => w.emit("exit", 1));
      else queueMicrotask(() => w.emit("message", { ready: true }));
      return w;
    };
    const p = pool(spawn);
    await expect(p.render("a", size)).rejects.toThrow(/exited/);
    await expect(p.render("b", size)).resolves.toBeInstanceOf(Uint8Array);
    expect(spawns).toBe(2);
    await p.close();
  });

  it("a worker that never says ready fails the card at the timeout, and the next card gets a new worker (Reviewer on 805)", async () => {
    const spawned: Fake[] = [];
    const spawn = () => {
      const w = new Fake((x, m) => x.reply(m.id));
      if (spawned.length > 0) queueMicrotask(() => w.emit("message", { ready: true }));
      spawned.push(w);
      return w;
    };
    const p = pool(spawn, 20);
    takeArtRenderStats();
    const a = p.render("a", size);
    const b = p.render("b", size);
    await expect(a).rejects.toThrow(/timed out/);
    await expect(b).resolves.toBeInstanceOf(Uint8Array);
    expect(spawned).toHaveLength(2);
    expect(spawned[0].terminated).toBe(true);
    expect(spawned[0].got).toHaveLength(0);
    expect(takeArtRenderStats().timeouts).toBe(1);
    await p.close();
  });

  it("a late exit of a timed-out worker does not start a third worker (Reviewer on 805)", async () => {
    const spawned: Fake[] = [];
    const spawn = () => {
      const w = new Fake((x, m) => x.reply(m.id));
      if (spawned.length > 0) queueMicrotask(() => w.emit("message", { ready: true }));
      spawned.push(w);
      return w;
    };
    // The never-ready worker's exit comes late, not right at terminate.
    const p = pool(() => {
      const w = spawn();
      if (spawned.length === 1) {
        (w as Fake).terminate = async () => {
          (w as Fake).terminated = true;
          return 1;
        };
      }
      return w;
    }, 20);
    await expect(p.render("a", size)).rejects.toThrow(/timed out/);
    await expect(p.render("b", size)).resolves.toBeInstanceOf(Uint8Array);
    spawned[0].emit("exit", 1);
    await new Promise((r) => setTimeout(r, 0));
    await expect(p.render("c", size)).resolves.toBeInstanceOf(Uint8Array);
    await expect(p.render("d", size)).resolves.toBeInstanceOf(Uint8Array);
    expect(spawned).toHaveLength(2);
    expect(spawned.filter((w) => w.terminated)).toHaveLength(1);
    expect(spawned[1].got.map((m) => m.tree)).toEqual(["b", "c", "d"]);
    await p.close();
  });

  it("fonts that never load fail the card at the timeout and do not hold the slot", async () => {
    let calls = 0;
    const p = createRenderPool({
      fonts: () => (calls++ === 0 ? new Promise<never>(() => {}) : Promise.resolve([])),
      spawn: fakeWorkers().spawn,
      timeoutMs: 20,
      queueMax: 4,
    });
    await expect(p.render("a", size)).rejects.toThrow(/timed out/);
    await expect(p.render("b", size)).resolves.toBeInstanceOf(Uint8Array);
    await p.close();
  });

  it("ignores a late answer from a worker it already ended", async () => {
    let first: Fake | null = null;
    let firstId = 0;
    const f = fakeWorkers((w, m) => {
      if (!first) {
        first = w;
        firstId = m.id;
      } else w.reply(m.id, [9]);
    });
    const p = pool(f.spawn, 20);
    await expect(p.render("a", size)).rejects.toThrow(/timed out/);
    const b = p.render("b", size);
    first!.emit("message", { id: firstId, png: new Uint8Array([7]), ms: 1 });
    expect((await b)[0]).toBe(9);
    await p.close();
  });
});
