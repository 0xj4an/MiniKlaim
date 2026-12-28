import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { firstCaptureGrants, playerWallets, players, runs, users } from "@/lib/db/schema";
import { CODE_INVITES_PER_DAY, inviteCodeOpen, saveCodeReferral } from "@/lib/referralCode";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/referralCode
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const INVITER = "0x00000000000000000000000000000000000ec001";
const INVITER_2ND = "0x00000000000000000000000000000000000ec002";
const FRIEND = "0x00000000000000000000000000000000000ec003";
const IDLE = "0x00000000000000000000000000000000000ec004";
const FRESH = "0x00000000000000000000000000000000000ec005";
const ALL = [INVITER, INVITER_2ND, FRIEND, IDLE, FRESH];
const DAY = 86_400_000;

let ids: Record<string, string> = {};

async function cleanup() {
  const wallets = await db!.select({ playerId: playerWallets.playerId }).from(playerWallets).where(inArray(playerWallets.address, ALL));
  await db!.delete(firstCaptureGrants).where(inArray(firstCaptureGrants.userAddress, ALL));
  await db!.delete(runs).where(inArray(runs.userAddress, ALL));
  await db!.delete(playerWallets).where(inArray(playerWallets.address, ALL));
  await db!.delete(users).where(inArray(users.address, ALL));
  const pids = wallets.map((w) => w.playerId);
  if (pids.length) {
    await db!.update(players).set({ referredByPlayer: null }).where(inArray(players.referredByPlayer, pids));
    await db!.delete(players).where(inArray(players.id, pids));
  }
}

async function player(addresses: string[], username?: string) {
  const [p] = await db!.insert(players).values({}).returning({ id: players.id });
  for (const a of addresses) {
    await db!.insert(users).values({ address: a, username: a === addresses[0] ? username : undefined });
    await db!.insert(playerWallets).values({ address: a, chainId: 42220, playerId: p.id, isPrimary: a === addresses[0] });
  }
  return p.id;
}

async function run(address: string, startedAt: Date, blocks: number, timeZone: string | null = null) {
  const [r] = await db!
    .insert(runs)
    .values({ userAddress: address, claimTokenHash: "x", startedAt, endedAt: new Date(startedAt.getTime() + 600_000), hexesClaimed: blocks, timeZone })
    .returning({ id: runs.id });
  return r.id;
}

async function referral(id: string) {
  const [p] = await db!
    .select({ by: players.referredByPlayer, src: players.referredSrc, clickedAt: players.referredClickedAt })
    .from(players)
    .where(inArray(players.id, [id]));
  return p;
}

describe.skipIf(!db)("saveCodeReferral (database)", () => {
  beforeEach(async () => {
    await cleanup();
    ids = {
      inviter: await player([INVITER, INVITER_2ND], "code_inviter"),
      friend: await player([FRIEND], "code_friend"),
      idle: await player([IDLE], "code_idle"),
      fresh: await player([FRESH]),
    };
    // The inviter's counted run is on the linked wallet: linked wallets count.
    await run(INVITER_2ND, new Date(Date.now() - 3 * DAY), 12);
  });
  afterAll(async () => {
    if (db) await cleanup();
  });

  it("saves a typed name for a brand-new player, as source code with the typed time", async () => {
    const now = new Date();
    expect(await saveCodeReferral(db!, { address: FRESH, ref: "Code_Inviter", now })).toEqual({ saved: true, reason: "saved" });
    const r = await referral(ids.fresh);
    expect(r.by).toBe(ids.inviter);
    expect(r.src).toBe("code");
    expect(r.clickedAt?.getTime()).toBe(now.getTime());
    expect(await saveCodeReferral(db!, { address: FRESH, ref: "code_friend" })).toEqual({ saved: false, reason: "already-set" });
  });

  it("still saves after the friend's first runs, through the end of their 2nd run day", async () => {
    const day1 = new Date("2026-12-27T10:00:00Z");
    await run(FRIEND, day1, 5);
    await run(FRIEND, new Date("2026-12-28T09:00:00Z"), 3);
    expect(await saveCodeReferral(db!, { address: FRIEND, ref: "code_inviter", now: new Date("2026-12-28T23:00:00Z") })).toEqual({ saved: true, reason: "saved" });
  });

  it("refuses after the 2nd run day ends, or with a 3rd run day", async () => {
    await run(FRIEND, new Date("2026-12-26T10:00:00Z"), 5);
    await run(FRIEND, new Date("2026-12-27T10:00:00Z"), 5);
    expect(await saveCodeReferral(db!, { address: FRIEND, ref: "code_inviter", now: new Date("2026-12-28T00:30:00Z") })).toEqual({ saved: false, reason: "too-late" });
    await run(FRIEND, new Date("2026-12-28T01:00:00Z"), 1);
    expect(await saveCodeReferral(db!, { address: FRIEND, ref: "code_inviter", now: new Date("2026-12-28T02:00:00Z") })).toEqual({ saved: false, reason: "too-late" });
  });

  it("cuts the run days in each run's own time zone", async () => {
    // 2026-12-27 23:30 and 2026-12-28 00:30 UTC are both 12-27 in Bogota (UTC-5).
    await run(FRIEND, new Date("2026-12-27T23:30:00Z"), 2, "America/Bogota");
    await run(FRIEND, new Date("2026-12-28T00:30:00Z"), 2, "America/Bogota");
    await run(FRIEND, new Date("2026-12-28T15:00:00Z"), 2, "America/Bogota");
    // Two Bogota days, and it is still 12-28 there at 03:00Z on 12-29.
    expect(await saveCodeReferral(db!, { address: FRIEND, ref: "code_inviter", now: new Date("2026-12-29T03:00:00Z") })).toEqual({ saved: true, reason: "saved" });
  });

  it("refuses the player's own name, also through a linked wallet", async () => {
    await db!.update(users).set({ username: "code_second" }).where(inArray(users.address, [INVITER_2ND]));
    expect(await saveCodeReferral(db!, { address: INVITER, ref: "code_second" })).toEqual({ saved: false, reason: "self" });
  });

  it("refuses an unknown name", async () => {
    expect(await saveCodeReferral(db!, { address: FRESH, ref: "nobody_here" })).toEqual({ saved: false, reason: "unknown-ref" });
  });

  it("refuses an inviter with no finished run with counted blocks", async () => {
    await run(IDLE, new Date(Date.now() - DAY), 0);
    // Only the guaranteed first block (B104): not counted.
    const granted = await run(IDLE, new Date(Date.now() - 2 * DAY), 1);
    await db!.insert(firstCaptureGrants).values({ runId: granted, userAddress: IDLE, playerKey: IDLE, h3Id: "8c2a1072b59ffff", reason: "start_hex:40m" });
    expect(await saveCodeReferral(db!, { address: FRESH, ref: "code_idle" })).toEqual({ saved: false, reason: "inviter-no-runs" });
  });

  it("refuses a loop: the player invited the inviter", async () => {
    await run(FRIEND, new Date(Date.now() - 2 * DAY), 4);
    await db!.update(players).set({ referredByPlayer: ids.fresh }).where(inArray(players.id, [ids.friend]));
    expect(await saveCodeReferral(db!, { address: FRESH, ref: "code_friend" })).toEqual({ saved: false, reason: "loop" });
  });

  it("refuses past the inviter's daily code cap, and old ones fall out of it", async () => {
    const extra: string[] = [];
    const now = new Date();
    for (let i = 0; i < CODE_INVITES_PER_DAY; i++) {
      const [p] = await db!
        .insert(players)
        .values({ referredByPlayer: ids.inviter, referredSrc: "code", referredAt: new Date(now.getTime() - 3_600_000) })
        .returning({ id: players.id });
      extra.push(p.id);
    }
    try {
      expect(await saveCodeReferral(db!, { address: FRESH, ref: "code_inviter", now })).toEqual({ saved: false, reason: "inviter-cap" });
      await db!.update(players).set({ referredAt: new Date(now.getTime() - 2 * DAY) }).where(inArray(players.id, extra));
      expect(await saveCodeReferral(db!, { address: FRESH, ref: "code_inviter", now })).toEqual({ saved: true, reason: "saved" });
    } finally {
      await db!.delete(players).where(inArray(players.id, extra));
    }
  });
});

describe.skipIf(!db)("inviteCodeOpen (database)", () => {
  beforeEach(async () => {
    await cleanup();
    ids = {
      inviter: await player([INVITER, INVITER_2ND], "code_inviter"),
      friend: await player([FRIEND], "code_friend"),
    };
  });
  afterAll(async () => {
    if (db) await cleanup();
  });

  it("is open for a wallet with no player yet and for a player with no runs", async () => {
    expect(await inviteCodeOpen(db!, FRESH)).toBe(true);
    expect(await inviteCodeOpen(db!, FRIEND)).toBe(true);
  });

  it("closes with the same run-day rule as the save", async () => {
    await run(FRIEND, new Date("2026-12-27T10:00:00Z"), 5);
    await run(FRIEND, new Date("2026-12-28T09:00:00Z"), 3);
    expect(await inviteCodeOpen(db!, FRIEND, new Date("2026-12-28T23:00:00Z"))).toBe(true);
    expect(await inviteCodeOpen(db!, FRIEND, new Date("2026-12-29T00:30:00Z"))).toBe(false);
  });

  it("closes once the player has an inviter", async () => {
    await db!.update(players).set({ referredByPlayer: ids.inviter }).where(inArray(players.id, [ids.friend]));
    expect(await inviteCodeOpen(db!, FRIEND)).toBe(false);
  });
});

afterAll(async () => {
  await client?.end();
});
