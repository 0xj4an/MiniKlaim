import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONFIRMING_MARK_MS,
  clearRunConfirming,
  confirmingStillHolds,
  isRunConfirming,
  markRunConfirming,
} from "@/lib/wallet/claimConfirming";

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

describe("claim confirming mark", () => {
  it("remembers a run for 10 minutes, then lets it go", () => {
    markRunConfirming("run-a", 1_000);
    expect(isRunConfirming("run-a", 1_000 + CONFIRMING_MARK_MS - 1)).toBe(true);
    expect(isRunConfirming("run-b", 2_000)).toBe(false);
    expect(isRunConfirming("run-a", 1_000 + CONFIRMING_MARK_MS)).toBe(false);
    expect(store.get("mk.claimConfirming") ?? null).toBeNull();
  });

  it("keeps other runs when one is cleared", () => {
    markRunConfirming("run-a", 0);
    markRunConfirming("run-b", 0);
    clearRunConfirming("run-a", 1);
    expect(isRunConfirming("run-a", 1)).toBe(false);
    expect(isRunConfirming("run-b", 1)).toBe(true);
  });

  it("survives broken storage content", () => {
    store.set("mk.claimConfirming", "{not json");
    expect(isRunConfirming("run-a", 0)).toBe(false);
    markRunConfirming("run-a", 0);
    expect(isRunConfirming("run-a", 1)).toBe(true);
  });
});

describe("confirmingStillHolds", () => {
  const answer = (status: number, body: unknown) => async () =>
    new Response(JSON.stringify(body), { status });

  it("is false and asks nothing for a run that was never marked", async () => {
    let asked = false;
    const held = await confirmingStillHolds("run-a", "celo", {}, async () => {
      asked = true;
      return new Response("{}");
    });
    expect(held).toBe(false);
    expect(asked).toBe(false);
  });

  it("holds while the server says a tx is in flight", async () => {
    markRunConfirming("run-a");
    expect(await confirmingStillHolds("run-a", "celo", {}, answer(200, { unminted: 5, inProgress: true }))).toBe(true);
    expect(isRunConfirming("run-a")).toBe(true);
  });

  it("clears the mark when nothing is in flight (tx failed or landed)", async () => {
    markRunConfirming("run-a");
    expect(await confirmingStillHolds("run-a", "celo", {}, answer(200, { unminted: 5, inProgress: false }))).toBe(false);
    expect(isRunConfirming("run-a")).toBe(false);
  });

  it("keeps the mark when the server cannot answer", async () => {
    markRunConfirming("run-a");
    expect(await confirmingStillHolds("run-a", "celo", {}, answer(503, {}))).toBe(true);
    expect(
      await confirmingStillHolds("run-a", "celo", {}, async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).toBe(true);
    expect(isRunConfirming("run-a")).toBe(true);
  });
});
