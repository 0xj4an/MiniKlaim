import { describe, expect, it } from "vitest";
import { hasBadRunId, isRunId } from "./runId";

const ID = "231b4853-aed2-4dd7-9d73-9cfdca3e98fc";

describe("isRunId", () => {
  it("accepts a uuid in either case", () => {
    expect(isRunId(ID)).toBe(true);
    expect(isRunId(ID.toUpperCase())).toBe(true);
  });

  it("rejects anything else", () => {
    for (const bad of ["999999", "", `${ID}x`, ` ${ID}`, "not-a-uuid", null, undefined, 42]) {
      expect(isRunId(bad)).toBe(false);
    }
  });
});

describe("hasBadRunId", () => {
  it("flags a run route whose id is not a uuid (MINIKLAIM-30/31)", () => {
    expect(hasBadRunId("/api/runs/999999/voucher")).toBe(true);
    expect(hasBadRunId("/api/runs/999999/sponsor-mint")).toBe(true);
    expect(hasBadRunId("/api/runs/999999")).toBe(true);
    expect(hasBadRunId("/api/runs/%E0%A4%A/claim")).toBe(true);
  });

  it("lets real run ids and other paths through", () => {
    expect(hasBadRunId(`/api/runs/${ID}/claim`)).toBe(false);
    expect(hasBadRunId(`/api/runs/${ID}/claim-all/voucher`)).toBe(false);
    expect(hasBadRunId("/api/runs")).toBe(false);
    expect(hasBadRunId("/api/runs/")).toBe(false);
    expect(hasBadRunId("/api/users/0x0000000000000000000000000000000000000001/stats")).toBe(false);
  });
});
