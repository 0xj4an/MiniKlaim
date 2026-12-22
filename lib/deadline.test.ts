import { describe, expect, it } from "vitest";
import { msFromEnv, TIMED_OUT, withDeadline } from "./deadline";

const after = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));

describe("withDeadline", () => {
  it("gives the value when the work is in time", async () => {
    expect(await withDeadline(after(5, "ok"), 200)).toBe("ok");
  });

  it("gives TIMED_OUT when the work is late, and a late failure stays handled", async () => {
    const late = after(50, null).then(() => {
      throw new Error("late");
    });
    expect(await withDeadline(late, 5)).toBe(TIMED_OUT);
    await new Promise((r) => setTimeout(r, 80));
  });

  it("passes on an error that comes in time", async () => {
    await expect(withDeadline(Promise.reject(new Error("boom")), 100)).rejects.toThrow("boom");
  });

  it("reads a positive ms value from the environment", () => {
    process.env.TEST_MS = "250";
    expect(msFromEnv("TEST_MS", 10)).toBe(250);
    process.env.TEST_MS = "-1";
    expect(msFromEnv("TEST_MS", 10)).toBe(10);
    delete process.env.TEST_MS;
    expect(msFromEnv("TEST_MS", 10)).toBe(10);
  });
});
