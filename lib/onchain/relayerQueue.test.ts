import { describe, expect, it, vi } from "vitest";

type Mod = typeof import("./relayerQueue");

async function freshModule(): Promise<Mod> {
  vi.resetModules();
  return import("./relayerQueue");
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("relayer queue", () => {
  it("returns the task's value", async () => {
    const m = await freshModule();
    await expect(m.sendExclusive(async () => 42)).resolves.toBe(42);
  });

  it("never overlaps two tasks", async () => {
    const m = await freshModule();
    let running = 0;
    let maxConcurrent = 0;
    const task = async () => {
      running += 1;
      maxConcurrent = Math.max(maxConcurrent, running);
      await tick(5);
      running -= 1;
    };
    await Promise.all([
      m.sendExclusive(task),
      m.sendExclusive(task),
      m.sendExclusive(task),
    ]);
    expect(maxConcurrent).toBe(1);
  });

  it("preserves submission order", async () => {
    const m = await freshModule();
    const order: number[] = [];
    await Promise.all([
      m.sendExclusive(async () => {
        await tick(9);
        order.push(1);
      }),
      m.sendExclusive(async () => {
        await tick(1);
        order.push(2);
      }),
      m.sendExclusive(async () => {
        order.push(3);
      }),
    ]);
    expect(order).toEqual([1, 2, 3]);
  });

  it("a rejected task does not block the queue", async () => {
    const m = await freshModule();
    const failing = m.sendExclusive(async () => {
      throw new Error("boom");
    });
    await expect(failing).rejects.toThrow("boom");
    await expect(m.sendExclusive(async () => "after")).resolves.toBe("after");
  });

  it("a rejected task does not swallow the next task's ordering", async () => {
    const m = await freshModule();
    const order: string[] = [];
    const a = m.sendExclusive(async () => {
      order.push("a");
      throw new Error("boom");
    });
    const b = m.sendExclusive(async () => {
      order.push("b");
    });
    await expect(a).rejects.toThrow("boom");
    await b;
    expect(order).toEqual(["a", "b"]);
  });

  it("propagates a synchronous throw as a rejection", async () => {
    const m = await freshModule();
    await expect(
      m.sendExclusive(() => {
        throw new Error("sync boom");
      }),
    ).rejects.toThrow("sync boom");
    await expect(m.sendExclusive(async () => "still works")).resolves.toBe(
      "still works",
    );
  });
});

describe("nonce retry", () => {
  vi.setConfig({ testTimeout: 10_000 });
  it("retries a nonce collision and returns the second result", async () => {
    let calls = 0;
    const { sendExclusive } = await freshModule();
    const out = await sendExclusive(async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error(
          "Nonce provided for the transaction is lower than the current nonce of the account.",
        );
      }
      return "0xhash";
    });
    expect(out).toBe("0xhash");
    expect(calls).toBe(2);
  });

  it("does not retry other errors", async () => {
    const { sendExclusive } = await freshModule();
    let calls = 0;
    await expect(
      sendExclusive(async () => {
        calls += 1;
        throw new Error("execution reverted");
      }),
    ).rejects.toThrow("execution reverted");
    expect(calls).toBe(1);
  });

  it("recognises the Celo and geth wordings", async () => {
    const { isNonceError } = await freshModule();
    expect(isNonceError(new Error("nonce too low"))).toBe(true);
    expect(isNonceError(new Error("insufficient funds"))).toBe(false);
  });
});

describe("relayer key fallback", () => {
  it("recognises a send the key cannot pay for or lacks the role for", async () => {
    const { isFallbackError } = await freshModule();
    expect(isFallbackError(new Error("insufficient funds for gas * price + value"))).toBe(true);
    expect(
      isFallbackError(
        new Error("The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account."),
      ),
    ).toBe(true);
    expect(isFallbackError(new Error("execution reverted: AccessControlUnauthorizedAccount(0x8da26Ae1B32a7e4Cd158622D7d70Fe16D6F1dE83, 0x0000000000000000000000000000000000000000000000000000000000000000)"))).toBe(true);
    expect(isFallbackError(new Error('reverted with custom error 0xe2517d3f000000'))).toBe(true);
    expect(isFallbackError(new Error("nonce too low"))).toBe(false);
    expect(isFallbackError(new Error("execution reverted: DropExists"))).toBe(false);
    expect(isFallbackError(new Error("request timed out"))).toBe(false);
  });

  it("uses the primary when it works", async () => {
    const { sendWithFallback } = await freshModule();
    const used: string[] = [];
    const out = await sendWithFallback(["new", "old"], async (k) => {
      used.push(k);
      return `sent by ${k}`;
    });
    expect(out).toBe("sent by new");
    expect(used).toEqual(["new"]);
  });

  it("moves to the next key when the primary has no gas, and says so", async () => {
    const { sendWithFallback } = await freshModule();
    const used: string[] = [];
    const moves: string[] = [];
    const out = await sendWithFallback(
      ["new", "old"],
      async (k) => {
        used.push(k);
        if (k === "new") throw new Error("insufficient funds for gas * price + value");
        return `sent by ${k}`;
      },
      (from, to) => moves.push(`${from}->${to}`),
    );
    expect(out).toBe("sent by old");
    expect(used).toEqual(["new", "old"]);
    expect(moves).toEqual(["new->old"]);
  });

  it("does not try another key for an ordinary failure", async () => {
    const { sendWithFallback } = await freshModule();
    const used: string[] = [];
    await expect(
      sendWithFallback(["new", "old"], async (k) => {
        used.push(k);
        throw new Error("execution reverted: DropExists");
      }),
    ).rejects.toThrow("DropExists");
    expect(used).toEqual(["new"]);
  });

  it("throws the last key's error when every key fails", async () => {
    const { sendWithFallback } = await freshModule();
    await expect(
      sendWithFallback(["new", "old"], async (k) => {
        throw new Error(`insufficient funds (${k})`);
      }),
    ).rejects.toThrow("insufficient funds (old)");
  });

  it("refuses with no key at all", async () => {
    const { sendWithFallback } = await freshModule();
    await expect(sendWithFallback([], async () => "x")).rejects.toThrow("no relayer key configured");
  });

  it("stays in the shared queue with sendExclusive", async () => {
    const m = await freshModule();
    const order: string[] = [];
    const a = m.sendExclusive(async () => {
      await tick(20);
      order.push("a");
    });
    const b = m.sendWithFallback(["k"], async () => {
      order.push("b");
    });
    await Promise.all([a, b]);
    expect(order).toEqual(["a", "b"]);
  });
});
