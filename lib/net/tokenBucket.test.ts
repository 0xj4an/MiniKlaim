import { describe, expect, it } from "vitest";
import { createTokenBucket } from "@/lib/net/tokenBucket";

describe("createTokenBucket", () => {
  it("lets a burst through, then the rate, and says when to come back", () => {
    const b = createTokenBucket(2, 3);
    const t = 1_000_000;
    expect([0, 1, 2].map(() => b.take("a", t).ok)).toEqual([true, true, true]);
    const over = b.take("a", t);
    expect(over.ok).toBe(false);
    expect(over.retryAfterMs).toBe(500);
    expect(b.take("a", t + 500).ok).toBe(true);
    expect(b.take("a", t + 500).ok).toBe(false);
    expect(b.take("b", t).ok).toBe(true);
  });

  it("refills to the burst at most", () => {
    const b = createTokenBucket(2, 3);
    b.take("a", 0);
    const later = 60_000;
    expect([0, 1, 2, 3].map(() => b.take("a", later).ok)).toEqual([true, true, true, false]);
  });
});
