import { describe, expect, it } from "vitest";
import { comebackDue, comebackKey } from "./comeback";

const base = {
  address: "0x000000000000000000000000000000000000dEaD",
  entriesOpen: true,
  entered: false,
  enteredBefore: true,
  reachOk: true,
  outOfTime: false,
};

describe("comebackDue", () => {
  it("nudges a past payer who has not entered this week", () => {
    expect(comebackDue(base)).toBe(true);
  });

  it("nudges when the server could not tell the reach", () => {
    // Same as the card: unknown reach still shows the enter button.
    expect(comebackDue({ ...base, reachOk: null })).toBe(true);
    expect(comebackDue({ ...base, reachOk: undefined })).toBe(true);
  });

  it("never nudges someone who never paid, or an older server", () => {
    expect(comebackDue({ ...base, enteredBefore: false })).toBe(false);
    expect(comebackDue({ ...base, enteredBefore: undefined })).toBe(false);
  });

  it("never nudges an entrant", () => {
    expect(comebackDue({ ...base, entered: true })).toBe(false);
  });

  it("never nudges once entries are closed", () => {
    expect(comebackDue({ ...base, entriesOpen: false })).toBe(false);
  });

  it("never nudges without a wallet", () => {
    expect(comebackDue({ ...base, address: null })).toBe(false);
  });

  it("never sells an entry the missions can no longer be met for", () => {
    expect(comebackDue({ ...base, reachOk: false })).toBe(false);
    expect(comebackDue({ ...base, outOfTime: true })).toBe(false);
  });
});

describe("comebackKey", () => {
  it("is per challenge, apart from the entrant reminder", () => {
    expect(comebackKey("2026-w49")).toBe(
      "miniklaim_challenge_comeback_2026-w49",
    );
    expect(comebackKey("a")).not.toBe(comebackKey("b"));
  });
});
