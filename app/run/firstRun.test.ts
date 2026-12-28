import { describe, expect, it } from "vitest";
import { isOnlyRun } from "./firstRun";

describe("isOnlyRun", () => {
  const start = "2026-12-28T10:00:00.000Z";
  it("is the only run when the profile has no run", () => {
    expect(isOnlyRun(null, start)).toBe(true);
  });
  it("is the only run when the newest run is this one", () => {
    expect(isOnlyRun(start, start)).toBe(true);
    expect(isOnlyRun("2026-12-28T09:59:59.500Z", start)).toBe(true);
  });
  it("is not when an older run exists", () => {
    expect(isOnlyRun("2026-12-27T18:00:00.000Z", start)).toBe(false);
  });
  it("is not when the run start is unknown and a run exists", () => {
    expect(isOnlyRun(start, null)).toBe(false);
  });
});
