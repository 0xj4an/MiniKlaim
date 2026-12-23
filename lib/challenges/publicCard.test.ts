import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

const { forgetPublicCard, publicCardCache } = await import("@/lib/challenges/publicCard");
const { createSharedCache } = await import("@/lib/sharedCache");
const { recordEntry } = await import("@/lib/challenges/server");

const card = publicCardCache(() => createSharedCache<number>(60_000));

/** A database whose insert answers with these rows. */
const dbReturning = (rows: { id: string }[]) =>
  ({
    insert: () => ({
      values: () => ({ onConflictDoNothing: () => ({ returning: async () => rows }) }),
    }),
  }) as unknown as Parameters<typeof recordEntry>[0];

const challenge = { id: "w52" } as Parameters<typeof recordEntry>[1];
const entry = { player: "0x1", amount: BigInt(1), blockNumber: BigInt(1), at: new Date(0) };

describe("publicCard", () => {
  it("is one cache however many times the module asks for it", () => {
    expect(publicCardCache(() => createSharedCache<number>(1))).toBe(card);
  });

  it("forgetPublicCard makes the next read rebuild", async () => {
    let n = 0;
    const load = async () => ++n;
    expect(await card.get("current", load)).toBe(1);
    expect(await card.get("current", load)).toBe(1);
    forgetPublicCard();
    expect(await card.get("current", load)).toBe(2);
  });

  it("a recorded entry drops the card, a duplicate does not", async () => {
    let n = 0;
    const load = async () => ++n;
    forgetPublicCard();
    expect(await card.get("current", load)).toBe(1);
    expect(await recordEntry(dbReturning([]), challenge, "0xaa", entry)).toBe("duplicate");
    expect(await card.get("current", load)).toBe(1);
    expect(await recordEntry(dbReturning([{ id: "e1" }]), challenge, "0xbb", entry)).toBe("entered");
    expect(await card.get("current", load)).toBe(2);
  });
});
