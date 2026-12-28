import { describe, expect, it } from "vitest";
import { fullGc } from "@/lib/server/fullGc";

describe("fullGc", () => {
  it("runs a full collection and says how long it took", () => {
    // Garbage the collection can take back.
    let junk: unknown[] | null = Array.from({ length: 200_000 }, (_, i) => ({ i }));
    expect(junk.length).toBe(200_000);
    junk = null;
    const ms = fullGc();
    expect(ms).not.toBeNull();
    expect(ms!).toBeGreaterThanOrEqual(0);
    // A second call reuses the same function.
    expect(fullGc()).not.toBeNull();
  });
});
