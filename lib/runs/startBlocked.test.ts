import { describe, expect, it } from "vitest";
import { startBlockedReason } from "./startBlocked";

const open = {
  canStart: true,
  locationReady: true,
  hasMode: true,
  holdForFix: false,
};

describe("startBlockedReason", () => {
  it("is null when Start is open", () => {
    expect(startBlockedReason(open)).toBeNull();
  });

  it("names the first unmet condition, in the order Start checks them", () => {
    expect(
      startBlockedReason({
        canStart: false,
        locationReady: false,
        hasMode: false,
        holdForFix: true,
      }),
    ).toBe("no_wallet");
    expect(
      startBlockedReason({
        ...open,
        locationReady: false,
        hasMode: false,
        holdForFix: true,
      }),
    ).toBe("no_location");
    expect(
      startBlockedReason({ ...open, hasMode: false, holdForFix: true }),
    ).toBe("no_mode");
    expect(startBlockedReason({ ...open, holdForFix: true })).toBe("no_fix");
  });
});
