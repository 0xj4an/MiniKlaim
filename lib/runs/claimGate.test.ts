import { afterEach, describe, expect, it, vi } from "vitest";
import { createClaimGate } from "./claimGate";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

afterEach(() => vi.useRealTimers());

describe("createClaimGate", () => {
  it("runs at most `limit` tasks at once and keeps arrival order", async () => {
    const gate = createClaimGate(2, 60_000);
    const order: number[] = [];
    const gates = [0, 1, 2, 3].map(() => deferred());
    const runs = gates.map((d, i) =>
      gate.run(async () => {
        order.push(i);
        await d.promise;
        return i;
      }),
    );
    await Promise.resolve();
    expect(gate.active()).toBe(2);
    expect(gate.queued()).toBe(2);
    expect(order).toEqual([0, 1]);
    gates[0].resolve();
    await runs[0];
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual([0, 1, 2]);
    expect(gate.active()).toBe(2);
    gates[1].resolve();
    gates[2].resolve();
    gates[3].resolve();
    expect(await Promise.all(runs)).toEqual([0, 1, 2, 3]);
    expect(gate.active()).toBe(0);
    expect(gate.queued()).toBe(0);
  });

  it("never lets a newcomer slip past the limit between hand-offs", async () => {
    const gate = createClaimGate(1, 60_000);
    let inside = 0;
    let max = 0;
    const task = async () => {
      inside++;
      max = Math.max(max, inside);
      await Promise.resolve();
      inside--;
    };
    await Promise.all(Array.from({ length: 50 }, () => gate.run(task)));
    expect(max).toBe(1);
    expect(gate.active()).toBe(0);
  });

  it("a failing task frees its slot", async () => {
    const gate = createClaimGate(1, 60_000);
    await expect(
      gate.run(async () => {
        throw new Error("x");
      }),
    ).rejects.toThrow("x");
    expect(await gate.run(async () => 7)).toBe(7);
    expect(gate.active()).toBe(0);
  });

  it("a batch that waits too long runs anyway and the count recovers", async () => {
    vi.useFakeTimers();
    const gate = createClaimGate(1, 1_000, () => Date.now());
    const hold = deferred();
    const first = gate.run(() => hold.promise);
    const waited: [number, boolean][] = [];
    const second = gate.run(
      async () => "ran",
      (ms, forced) => waited.push([ms, forced]),
    );
    await Promise.resolve();
    expect(gate.queued()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await second).toBe("ran");
    expect(waited).toEqual([[1_000, true]]);
    expect(gate.queued()).toBe(0);
    expect(gate.active()).toBe(1);
    hold.resolve();
    await first;
    expect(gate.active()).toBe(0);
  });

  it("reports the wait of a batch woken by a hand-off", async () => {
    vi.useFakeTimers();
    const gate = createClaimGate(1, 10_000, () => Date.now());
    const hold = deferred();
    const first = gate.run(() => hold.promise);
    const waited: [number, boolean][] = [];
    const second = gate.run(
      async () => 1,
      (ms, forced) => waited.push([ms, forced]),
    );
    await vi.advanceTimersByTimeAsync(300);
    hold.resolve();
    await first;
    await second;
    expect(waited).toEqual([[300, false]]);
    expect(gate.active()).toBe(0);
  });
});
