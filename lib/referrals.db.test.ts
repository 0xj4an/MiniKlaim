import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { playerWallets, players, runs, users } from "@/lib/db/schema";
import { saveReferral } from "@/lib/referrals";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/referrals
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const SHARER = "0x00000000000000000000000000000000000ef001";
const SHARER_2ND = "0x00000000000000000000000000000000000ef002";
const NEWBIE = "0x00000000000000000000000000000000000ef003";
const VETERAN = "0x00000000000000000000000000000000000ef004";
const OTHER = "0x00000000000000000000000000000000000ef005";
const ALL = [SHARER, SHARER_2ND, NEWBIE, VETERAN, OTHER];

let ids: Record<string, string> = {};

async function cleanup() {
  const wallets = await db!.select({ playerId: playerWallets.playerId }).from(playerWallets).where(inArray(playerWallets.address, ALL));
  await db!.delete(runs).where(inArray(runs.userAddress, ALL));
  await db!.delete(playerWallets).where(inArray(playerWallets.address, ALL));
  await db!.delete(users).where(inArray(users.address, ALL));
  const pids = wallets.map((w) => w.playerId);
  if (pids.length) await db!.delete(players).where(inArray(players.id, pids));
}

async function player(addresses: string[], username?: string) {
  const [p] = await db!.insert(players).values({}).returning({ id: players.id });
  for (const a of addresses) {
    await db!.insert(users).values({ address: a, username: a === addresses[0] ? username : undefined });
    await db!.insert(playerWallets).values({ address: a, chainId: 42220, playerId: p.id, isPrimary: a === addresses[0] });
  }
  return p.id;
}

async function referredBy(id: string) {
  const [p] = await db!
    .select({
      by: players.referredByPlayer,
      at: players.referredAt,
      src: players.referredSrc,
      clickedAt: players.referredClickedAt,
    })
    .from(players)
    .where(inArray(players.id, [id]));
  return p;
}

describe.skipIf(!db)("saveReferral (database)", () => {
  beforeEach(async () => {
    await cleanup();
    ids = {
      sharer: await player([SHARER, SHARER_2ND], "test_sharer"),
      newbie: await player([NEWBIE]),
      veteran: await player([VETERAN]),
      other: await player([OTHER], "test_other"),
    };
    // The veteran ran yesterday, before any click in these tests.
    await db!.insert(runs).values({ userAddress: VETERAN, claimTokenHash: "x", startedAt: new Date(Date.now() - 86_400_000) });
  });
  afterAll(async () => {
    if (db) await cleanup();
    await client?.end();
  });

  it("saves the sharer for a new player, and the first one wins", async () => {
    expect(await saveReferral(db!, { address: NEWBIE, ref: "Test_Sharer", clickedAt: new Date() })).toEqual({ saved: true, reason: "saved" });
    expect((await referredBy(ids.newbie)).by).toBe(ids.sharer);
    expect(await saveReferral(db!, { address: NEWBIE, ref: "test_other", clickedAt: new Date() })).toEqual({ saved: false, reason: "already-set" });
    expect((await referredBy(ids.newbie)).by).toBe(ids.sharer);
  });

  it("keeps where and when the link was clicked", async () => {
    const clickedAt = new Date(Date.now() - 2 * 60_000);
    expect(await saveReferral(db!, { address: NEWBIE, ref: "test_sharer", src: "wa", clickedAt })).toEqual({
      saved: true,
      reason: "saved",
    });
    const p = await referredBy(ids.newbie);
    expect(p.src).toBe("wa");
    expect(p.clickedAt?.getTime()).toBe(clickedAt.getTime());
  });

  it("refuses a player made well before the click, allows 5 min of slack", async () => {
    const tenMinAgo = new Date(Date.now() - 10 * 60_000);
    await db!.update(players).set({ createdAt: tenMinAgo }).where(inArray(players.id, [ids.newbie]));
    expect(
      await saveReferral(db!, { address: NEWBIE, ref: "test_sharer", clickedAt: new Date() }),
    ).toEqual({ saved: false, reason: "created-before-click" });
    expect((await referredBy(ids.newbie)).by).toBeNull();
    expect(
      await saveReferral(db!, {
        address: NEWBIE,
        ref: "test_sharer",
        clickedAt: new Date(tenMinAgo.getTime() + 4 * 60_000),
      }),
    ).toEqual({ saved: true, reason: "saved" });
  });

  it("refuses the sharer's own name, also from a linked wallet", async () => {
    expect(await saveReferral(db!, { address: SHARER_2ND, ref: "test_sharer", clickedAt: new Date() })).toEqual({ saved: false, reason: "self" });
  });

  it("refuses an unknown name and a wallet without a player", async () => {
    expect(await saveReferral(db!, { address: NEWBIE, ref: "nobody_here", clickedAt: new Date() })).toEqual({ saved: false, reason: "unknown-ref" });
    expect(
      await saveReferral(db!, { address: "0x00000000000000000000000000000000000ef0ff", ref: "test_sharer", clickedAt: new Date() }),
    ).toEqual({ saved: false, reason: "no-player" });
  });

  it("refuses a referral without a click time", async () => {
    expect(await saveReferral(db!, { address: NEWBIE, ref: "test_sharer" })).toEqual({ saved: false, reason: "no-click" });
    expect((await referredBy(ids.newbie)).by).toBeNull();
  });

  it("lets a lapsed player (no run in 30 days) join, made long before the click", async () => {
    const old = new Date(Date.now() - 60 * 86_400_000);
    await db!.update(players).set({ createdAt: old }).where(inArray(players.id, [ids.veteran]));
    await db!
      .update(runs)
      .set({ startedAt: new Date(Date.now() - 31 * 86_400_000) })
      .where(inArray(runs.userAddress, [VETERAN]));
    expect(await saveReferral(db!, { address: VETERAN, ref: "test_sharer", clickedAt: new Date() })).toEqual({
      saved: true,
      reason: "saved",
    });
    expect((await referredBy(ids.veteran)).by).toBe(ids.sharer);
  });

  it("refuses a player who ran in the last 30 days", async () => {
    expect(await saveReferral(db!, { address: VETERAN, ref: "test_sharer", clickedAt: new Date() })).toEqual({ saved: false, reason: "has-runs" });
    expect((await referredBy(ids.veteran)).by).toBeNull();
  });

  it("does not count the new player's own runs after the click (B016-share-2)", async () => {
    const clickedAt = new Date(Date.now() - 60 * 60_000);
    await db!.insert(runs).values([
      { userAddress: NEWBIE, claimTokenHash: "x", startedAt: new Date(clickedAt.getTime() + 10 * 60_000) },
      { userAddress: NEWBIE, claimTokenHash: "x", startedAt: new Date(clickedAt.getTime() + 40 * 60_000) },
    ]);
    expect(await saveReferral(db!, { address: NEWBIE, ref: "test_sharer", clickedAt })).toEqual({ saved: true, reason: "saved" });
    expect((await referredBy(ids.newbie)).by).toBe(ids.sharer);
  });

  it("still refuses a player who ran before the click, even if they ran again after", async () => {
    const clickedAt = new Date(Date.now() - 60 * 60_000);
    await db!.insert(runs).values({ userAddress: VETERAN, claimTokenHash: "x", startedAt: new Date(clickedAt.getTime() + 10 * 60_000) });
    expect(await saveReferral(db!, { address: VETERAN, ref: "test_sharer", clickedAt })).toEqual({ saved: false, reason: "has-runs" });
  });

  it("treats a run just before the click as the same visit (phone clock ahead)", async () => {
    const clickedAt = new Date(Date.now() - 60 * 60_000);
    await db!.insert(runs).values({ userAddress: NEWBIE, claimTokenHash: "x", startedAt: new Date(clickedAt.getTime() - 2 * 60_000) });
    expect(await saveReferral(db!, { address: NEWBIE, ref: "test_sharer", clickedAt })).toEqual({ saved: true, reason: "saved" });
  });

  it("deleting the sharer's player clears the link instead of failing", async () => {
    await saveReferral(db!, { address: NEWBIE, ref: "test_sharer", clickedAt: new Date() });
    await db!.delete(playerWallets).where(inArray(playerWallets.address, [SHARER, SHARER_2ND]));
    await db!.delete(players).where(inArray(players.id, [ids.sharer]));
    expect((await referredBy(ids.newbie)).by).toBeNull();
  });
});
