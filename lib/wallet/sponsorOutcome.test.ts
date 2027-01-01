import { describe, expect, it } from "vitest";
import {
  sponsorDeferred,
  sponsorHeld,
  badgeRefusalWhy,
  sponsorRefusalFor,
  sponsorWantsPlayerToPay,
} from "./sponsorOutcome";

describe("sponsorRefusalFor", () => {
  it("treats a player who can pay as a refusal, not a failure", () => {
    expect(sponsorRefusalFor(402)).toBe("refused");
  });

  it("treats the daily cap as a failed claim", () => {
    expect(sponsorRefusalFor(429)).toBe("failed");
  });

  it("treats a missing run token as a failed claim, never an error", () => {
    // A run played in another browser, or local storage cleared. Nothing to
    // fix from a report, so this must not reach Sentry.
    expect(sponsorRefusalFor(403)).toBe("failed");
  });

  it("leaves real server failures to the caller", () => {
    for (const status of [500, 502, 503, 504, 409, 404]) {
      expect(sponsorRefusalFor(status)).toBeNull();
    }
  });
});

describe("sponsorWantsPlayerToPay", () => {
  it("hands over when the relayer declines, caps, or fails", () => {
    // 402: below the claim floor and the player can pay. 429: this wallet is
    // past today's 1,000-block allowance. 503: the relayer tx failed.
    expect(sponsorWantsPlayerToPay(402)).toBe(true);
    expect(sponsorWantsPlayerToPay(429)).toBe(true);
    expect(sponsorWantsPlayerToPay(503)).toBe(true);
  });

  it("does not hand over a run this browser cannot prove", () => {
    // 403 is a missing run token, and the voucher the player's own tx needs
    // is gated on the same token, so there is nothing to hand over to.
    expect(sponsorWantsPlayerToPay(403)).toBe(false);
  });

  it("leaves success and the unexpected alone", () => {
    for (const s of [200, 201, 400, 404, 409, 500]) {
      expect(sponsorWantsPlayerToPay(s)).toBe(false);
    }
  });
});

describe("sponsorDeferred", () => {
  it("reads the server's deferred claim", () => {
    expect(
      sponsorDeferred({ ok: true, minted: 0, deferred: true, capped: false }),
    ).toBe(true);
  });
  it("is false for a normal mint, an error body or no body", () => {
    expect(sponsorDeferred({ ok: true, minted: 12, capped: false })).toBe(false);
    expect(sponsorDeferred({ deferred: "true" })).toBe(false);
    expect(sponsorDeferred(null)).toBe(false);
    expect(sponsorDeferred("deferred")).toBe(false);
  });
});

describe("badgeRefusalWhy", () => {
  it("tells the shared daily budget apart from the player's own cap", () => {
    expect(badgeRefusalWhy(429, "budget_cap")).toBe("budget_cap");
    expect(badgeRefusalWhy(429, "daily_cap")).toBe("daily_cap");
  });
  it("reads a 429 without a reason as the player's cap", () => {
    expect(badgeRefusalWhy(429, undefined)).toBe("daily_cap");
  });
  it("keeps the status for anything else", () => {
    expect(badgeRefusalWhy(503, undefined)).toBe("sponsor_503");
    expect(badgeRefusalWhy(403, "no_token")).toBe("sponsor_403");
  });
});

describe("sponsorHeld", () => {
  const held = { ok: true, minted: 0, capped: false, deferred: true, held: true, autoMintAt: null };

  it("reads a Trust and Safety hold (B073), which is still a deferred answer", () => {
    expect(sponsorHeld(held)).toBe(true);
    expect(sponsorDeferred(held)).toBe(true);
  });

  it("keeps a day-ceiling deferral apart from a hold", () => {
    expect(sponsorHeld({ ...held, held: false })).toBe(false);
    expect(sponsorHeld({ ok: true, minted: 0, capped: false, deferred: true, autoMintAt: null })).toBe(false);
  });

  it("never reads a hold without a deferred answer or from junk", () => {
    expect(sponsorHeld({ ok: true, minted: 0, held: true })).toBe(false);
    expect(sponsorHeld({ ...held, held: "true" })).toBe(false);
    expect(sponsorHeld(null)).toBe(false);
  });
});
