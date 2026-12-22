import { beforeEach, describe, expect, it, vi } from "vitest";

const logged = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  createLogger: () => ({ debug: vi.fn(), warn: vi.fn(), ...logged }),
}));
import {
  FIRST_AUTO_WEEK,
  RETRY_MS,
  STORE_GRACE_MS,
  ensureCrewWeek,
  lastClosedWeek,
  resetCrewWeekForTests,
} from "./autoWeek";

const MONDAY = new Date("2026-12-28T00:20:00Z");

describe("ensureCrewWeek", () => {
  beforeEach(() => resetCrewWeekForTests());

  it("names the week that closed at the last Monday 00:00Z", () => {
    expect(lastClosedWeek(new Date("2026-12-28T00:00:00Z"))).toBe("2026-12-21");
    expect(lastClosedWeek(new Date("2026-12-27T23:59:59Z"))).toBe("2026-12-14");
    expect(FIRST_AUTO_WEEK).toBe("2026-12-21");
  });

  it("stores nothing before the first public week has closed", async () => {
    const store = vi.fn(async () => ({ ok: true as const, crews: 0 }));
    await ensureCrewWeek(new Date("2026-12-27T23:59:59Z"), store);
    expect(store).not.toHaveBeenCalled();
  });

  it("waits STORE_GRACE_MS after Monday 00:00Z for late uploads", async () => {
    const store = vi.fn(async () => ({ ok: true as const, crews: 1 }));
    const closed = new Date("2026-12-28T00:00:00Z").getTime();
    await ensureCrewWeek(new Date(closed + STORE_GRACE_MS - 1), store);
    expect(store).not.toHaveBeenCalled();
    await ensureCrewWeek(new Date(closed + STORE_GRACE_MS), store);
    expect(store).toHaveBeenCalledWith("2026-12-21", expect.any(Date));
  });

  it("stores the closed week once per process, even with reads at the same time", async () => {
    const store = vi.fn(async () => ({ ok: true as const, crews: 4 }));
    await Promise.all([ensureCrewWeek(MONDAY, store), ensureCrewWeek(MONDAY, store)]);
    await ensureCrewWeek(new Date("2026-12-29T09:00:00Z"), store);
    expect(store).toHaveBeenCalledTimes(1);
    expect(store).toHaveBeenCalledWith("2026-12-21", MONDAY);
    expect(logged.info).toHaveBeenCalledWith("crew week stored", { week: "2026-12-21", crews: 4 });
    await ensureCrewWeek(new Date("2027-01-04T00:20:00Z"), store);
    expect(store).toHaveBeenLastCalledWith("2026-12-28", expect.any(Date));
  });

  it("takes a week another server stored as done", async () => {
    const store = vi.fn(async () => ({ reason: "already-built" }));
    await ensureCrewWeek(MONDAY, store);
    await ensureCrewWeek(new Date(MONDAY.getTime() + 1000), store);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("logs a failure, never throws, and retries after RETRY_MS", async () => {
    const store = vi
      .fn()
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValue({ ok: true, crews: 2 });
    await expect(ensureCrewWeek(MONDAY, store)).resolves.toBeUndefined();
    expect(logged.error).toHaveBeenCalledWith(
      "crew week not stored, next crew read retries",
      expect.objectContaining({ week: "2026-12-21", error: "db down" }),
    );
    await ensureCrewWeek(new Date(MONDAY.getTime() + RETRY_MS - 1), store);
    expect(store).toHaveBeenCalledTimes(1);
    await ensureCrewWeek(new Date(MONDAY.getTime() + RETRY_MS), store);
    expect(store).toHaveBeenCalledTimes(2);
  });
});
