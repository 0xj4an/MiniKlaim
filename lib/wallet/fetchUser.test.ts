import { describe, expect, it, vi } from "vitest";
import {
  afterNameSave,
  fetchUser,
  inviteCodeOpen,
  needsFirstName,
  USER_FETCH_TRIES,
} from "./fetchUser";
import type { User } from "./useUser";

const named: User = { address: "0xabc", username: "runner", createdAt: "2026-12-01T00:00:00Z", lastRunAt: null };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const noSleep = async () => {};

describe("fetchUser", () => {
  it("answers known with the player", async () => {
    const fetchImpl = vi.fn(async () => json(200, { user: named }));
    expect(await fetchUser("0xABC", "celo", { fetchImpl, sleep: noSleep })).toEqual({ status: "known", user: named });
    expect(fetchImpl).toHaveBeenCalledWith("/api/users/0xabc?chain=celo");
  });

  it("answers known with null for a new wallet", async () => {
    const fetchImpl = vi.fn(async () => json(200, { user: null }));
    expect(await fetchUser("0xabc", "celo", { fetchImpl, sleep: noSleep })).toEqual({ status: "known", user: null });
  });

  it("asks again after a 503 and uses the answer that comes", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(503, { error: "slow, try again" }))
      .mockResolvedValueOnce(json(200, { user: named }));
    expect(await fetchUser("0xabc", "celo", { fetchImpl, sleep: noSleep })).toEqual({ status: "known", user: named });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("three 503s give unknown, never user null", async () => {
    const fetchImpl = vi.fn(async () => json(503, { error: "slow, try again" }));
    const r = await fetchUser("0xabc", "celo", { fetchImpl, sleep: noSleep });
    expect(r.status).toBe("unknown");
    expect(fetchImpl).toHaveBeenCalledTimes(USER_FETCH_TRIES);
  });

  it("a network error or a 500 gives unknown", async () => {
    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect((await fetchUser("0xabc", "celo", { fetchImpl: offline, sleep: noSleep })).status).toBe("unknown");
    const broken = vi.fn(async () => json(500, { error: "boom" }));
    expect((await fetchUser("0xabc", "celo", { fetchImpl: broken, sleep: noSleep })).status).toBe("unknown");
    expect(broken).toHaveBeenCalledTimes(1);
  });

  it("stops retrying once the caller is gone", async () => {
    const fetchImpl = vi.fn(async () => json(503, {}));
    await fetchUser("0xabc", "celo", { fetchImpl, sleep: noSleep, cancelled: () => true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("needsFirstName", () => {
  it("asks only when the server said there is no name", () => {
    expect(needsFirstName("known", null)).toBe(true);
    expect(needsFirstName("known", { ...named, username: null })).toBe(true);
    expect(needsFirstName("known", named)).toBe(false);
  });

  it("never asks while loading or when the server did not answer", () => {
    expect(needsFirstName("unknown", null)).toBe(false);
    expect(needsFirstName("loading", null)).toBe(false);
    expect(needsFirstName("idle", null)).toBe(false);
  });
});

describe("inviteCodeOpen", () => {
  const u = (open?: boolean) => ({
    address: "0xa",
    username: null,
    createdAt: "2026-12-28T00:00:00Z",
    lastRunAt: null,
    ...(open === undefined ? {} : { inviteCodeOpen: open }),
  });
  it("is open for a wallet the server has no row for yet", () => {
    expect(inviteCodeOpen("known", null)).toBe(true);
  });
  it("follows the server's flag otherwise", () => {
    expect(inviteCodeOpen("known", u(true))).toBe(true);
    expect(inviteCodeOpen("known", u(false))).toBe(false);
    expect(inviteCodeOpen("known", u())).toBe(false);
  });
  it("is closed while the profile is unknown", () => {
    expect(inviteCodeOpen("loading", null)).toBe(false);
    expect(inviteCodeOpen("unknown", null)).toBe(false);
  });
});

describe("afterNameSave", () => {
  const saved = { address: "0xa", username: "ana", createdAt: "2026-12-28T00:00:00Z", lastRunAt: null };
  it("shows the link for a brand-new wallet when the name route says so", () => {
    const next = afterNameSave(null, { ...saved, inviteCodeOpen: true });
    expect(inviteCodeOpen("known", next)).toBe(true);
  });
  it("hides the link when no flag came back and none was loaded", () => {
    const next = afterNameSave(null, saved);
    expect(next.inviteCodeOpen).toBe(false);
    expect(inviteCodeOpen("known", next)).toBe(false);
  });
  it("keeps the loaded flag and last run on a rename", () => {
    const prev = { ...saved, username: null, lastRunAt: "2026-12-30T10:00:00Z", inviteCodeOpen: false };
    expect(afterNameSave(prev, saved)).toMatchObject({
      inviteCodeOpen: false,
      lastRunAt: "2026-12-30T10:00:00Z",
    });
  });
  it("takes the server's values when the route sends them", () => {
    const prev = { ...saved, inviteCodeOpen: true };
    expect(afterNameSave(prev, { ...saved, inviteCodeOpen: false }).inviteCodeOpen).toBe(false);
  });
});
