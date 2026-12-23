import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Privacy: an IP used only for rate limits is held in memory for up to an
// hour. These check that every limiter forgets a key once its window has
// passed, without waiting for 5000 entries (Reviewer on #717).
describe("in-memory rate limits forget a key after its window", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
    vi.resetModules();
  });
  afterEach(() => vi.useRealTimers());

  it("createSlidingWindow", async () => {
    const { createSlidingWindow, SWEEP_MS } = await import("@/lib/net/slidingWindow");
    const w = createSlidingWindow(120_000, 5);
    w.take("1.2.3.4");
    vi.advanceTimersByTime(SWEEP_MS);
    expect(w.size()).toBe(1); // still inside its window
    vi.advanceTimersByTime(2 * SWEEP_MS);
    expect(w.size()).toBe(0);
  });

  it("support form, one hour", async () => {
    const m = await import("@/lib/supportRateLimit");
    m.allowSupportRequest("1.2.3.4|ana@example.com");
    vi.advanceTimersByTime(59 * 60_000);
    expect(m.supportRateLimitKeys()).toBe(1);
    vi.advanceTimersByTime(2 * 60_000);
    expect(m.supportRateLimitKeys()).toBe(0);
  });

  it("support form still allows 3 an hour", async () => {
    const m = await import("@/lib/supportRateLimit");
    expect([1, 2, 3, 4].map(() => m.allowSupportRequest("k"))).toEqual([true, true, true, false]);
  });

  it("link check, one minute", async () => {
    const m = await import("@/lib/linkCheckRateLimit");
    m.allowLinkCheck("1.2.3.4");
    vi.advanceTimersByTime(2 * 60_000);
    expect(m.linkCheckRateLimitKeys()).toBe(0);
  });

  it("support auto-reply: the IP after an hour", async () => {
    const m = await import("@/lib/supportAutoReplyLimit");
    m.allowAutoReply("ana@example.com", "1.2.3.4");
    vi.advanceTimersByTime(61 * 60_000);
    expect(m.autoReplyLimitKeys().ips).toBe(0);
  });

  it("directions budget, one minute", async () => {
    const m = await import("@/lib/nav/budget");
    expect(m.spendNavCredit("1.2.3.4")).toBe("ok");
    vi.advanceTimersByTime(2 * 60_000);
    expect(m.navClientKeys()).toBe(0);
  });
});
