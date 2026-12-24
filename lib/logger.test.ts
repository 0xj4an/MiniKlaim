import { describe, expect, it } from "vitest";
import { createLogger, redactWallets, resolveMinLevel } from "@/lib/logger";

const DEBUG = 10;
const INFO = 20;
const WARN = 30;

describe("resolveMinLevel", () => {
  it("keeps the old default: quiet in production, everything elsewhere", () => {
    expect(resolveMinLevel(undefined, "production")).toBe(WARN);
    expect(resolveMinLevel(undefined, "development")).toBe(DEBUG);
    expect(resolveMinLevel(undefined, undefined)).toBe(DEBUG);
  });

  // The maintenance jobs run with NODE_ENV=production and report only
  // through log.info, so without this they say nothing at all.
  it("lets a job ask for info while still running as production", () => {
    expect(resolveMinLevel("info", "production")).toBe(INFO);
    expect(resolveMinLevel("INFO", "production")).toBe(INFO);
    expect(resolveMinLevel("  debug  ", "production")).toBe(DEBUG);
  });

  it("falls back to the default when the value is not a level", () => {
    expect(resolveMinLevel("verbose", "production")).toBe(WARN);
    expect(resolveMinLevel("", "production")).toBe(WARN);
  });

  // `named in LEVELS` walks the prototype, so these used to resolve to a
  // function and every later comparison against it was NaN.
  it("does not take a level off Object's prototype", () => {
    for (const key of [
      "constructor",
      "tostring",
      "valueof",
      "hasownproperty",
    ]) {
      expect(resolveMinLevel(key, "production")).toBe(WARN);
    }
  });
});

describe("redactWallets", () => {
  const W = "0x" + "aB".repeat(20);
  const TX = "0x" + "c".repeat(64);

  it("replaces addresses in strings, objects, arrays and errors", () => {
    expect(redactWallets(`from: ${W} reverted`)).toBe(
      "from: [wallet] reverted",
    );
    expect(
      redactWallets({ player: W, runId: "r1", nested: { list: [W, 3] } }),
    ).toEqual({
      player: "[wallet]",
      runId: "r1",
      nested: { list: ["[wallet]", 3] },
    });
    const e = redactWallets(new Error(`Details: from ${W.toLowerCase()}`)) as {
      message: string;
      stack: string;
    };
    expect(e.message).toBe("Details: from [wallet]");
    expect(e.stack).not.toContain(W.toLowerCase());
  });

  it("keeps an error's cause and own fields, redacted", () => {
    const cause = new Error(`inner ${W}`);
    const e = Object.assign(new Error("outer", { cause }), {
      code: "23505",
      shortMessage: `from ${W}`,
    });
    const out = redactWallets(e) as Record<string, unknown>;
    expect(out.code).toBe("23505");
    expect(out.shortMessage).toBe("from [wallet]");
    expect((out.cause as { message: string }).message).toBe("inner [wallet]");
  });

  it("matches an address glued to a word character", () => {
    expect(redactWallets(`x_${W}`)).toBe("x_[wallet]");
  });

  it("keeps tx hashes, numbers and dates", () => {
    const d = new Date(0);
    expect(redactWallets({ txHash: TX, n: 5, at: d })).toEqual({
      txHash: TX,
      n: 5,
      at: d,
    });
  });

  it("stops at depth on a cyclic object", () => {
    const a: Record<string, unknown> = { player: W };
    a.self = a;
    expect(() => redactWallets(a)).not.toThrow();
  });
});

describe("createLogger on the server", () => {
  it("never prints a wallet", () => {
    const W = "0x" + "1".repeat(40);
    const seen: unknown[][] = [];
    const orig = console.warn;
    console.warn = (...args: unknown[]) => void seen.push(args);
    try {
      createLogger("t").warn(`claim by ${W}`, {
        player: W,
        error: `from: ${W}`,
      });
    } finally {
      console.warn = orig;
    }
    expect(JSON.stringify(seen)).not.toContain(W);
    expect(JSON.stringify(seen)).toContain("[wallet]");
  });
});
