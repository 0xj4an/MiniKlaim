import { describe, expect, it } from "vitest";
import { startBlockedReason, startLabel } from "./startBlocked";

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

describe("startLabel", () => {
  const ready = {
    canStart: true,
    walletPending: false,
    isBusy: false,
    geo: "granted" as const,
    hasMode: true,
  };

  it("reads Start only when Start works", () => {
    expect(startLabel(ready)).toBe("start");
  });

  it("says the wallet is connecting before it says sign in", () => {
    expect(startLabel({ ...ready, canStart: false, walletPending: true })).toBe(
      "connecting",
    );
    expect(startLabel({ ...ready, canStart: false })).toBe("signIn");
  });

  it("names location that is off before the move mode", () => {
    expect(startLabel({ ...ready, geo: "off", hasMode: false })).toBe(
      "noLocation",
    );
  });

  it("asks for the move mode while location is still being found", () => {
    expect(startLabel({ ...ready, geo: "pending", hasMode: false })).toBe(
      "pickMode",
    );
    expect(startLabel({ ...ready, geo: "pending" })).toBe("findingLocation");
  });

  it("says starting while the run is being created", () => {
    expect(startLabel({ ...ready, isBusy: true, hasMode: false })).toBe(
      "starting",
    );
  });
});
