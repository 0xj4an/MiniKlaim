import { eq, inArray, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  challengeEntries,
  challenges,
  flightSnapshots,
  hexActions,
  hexLosses,
  hexes,
  linkCodes,
  playerWallets,
  players,
  runs,
  users,
} from "@/lib/db/schema";
import { deletePlayer } from "@/lib/privacy/deletePlayer";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/privacy/deletePlayer
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

// One player with two linked wallets (A1, A2), a stranger B, and C, whom A referred.
const A1 = "0x00000000000000000000000000000000000b0531";
const A2 = "0x00000000000000000000000000000000000b0532";
const B = "0x00000000000000000000000000000000000b0533";
const C = "0x00000000000000000000000000000000000b0534";
const ALL = [A1, A2, B, C];
const PA = "b0530000-0000-4000-8000-0000000000a1";
const PC = "b0530000-0000-4000-8000-0000000000c1";
const RUN_A1 = "b0530000-0000-4000-8000-000000000001";
const RUN_A2 = "b0530000-0000-4000-8000-000000000002";
const RUN_B = "b0530000-0000-4000-8000-000000000003";
const RUNS = [RUN_A1, RUN_A2, RUN_B];
const HEX = (n: number) => `8c2a1072b59f${n}ff`;
const CH_OPEN = "b053-open";
const CH_PAID = "b053-paid";

const LEAGUE_WEEK = "2032-01-05";

async function clean() {
  await client!`DELETE FROM league_weeks WHERE week_start = ${LEAGUE_WEEK}`;
  await db!.delete(challengeEntries).where(inArray(challengeEntries.challengeId, [CH_OPEN, CH_PAID]));
  await db!.delete(challenges).where(inArray(challenges.id, [CH_OPEN, CH_PAID]));
  await db!.delete(flightSnapshots).where(inArray(flightSnapshots.runId, RUNS));
  await db!.delete(hexLosses).where(or(inArray(hexLosses.victim, ALL), inArray(hexLosses.actor, ALL)));
  await db!.delete(hexActions).where(inArray(hexActions.playerKey, ALL));
  await db!.delete(hexes).where(inArray(hexes.ownerAddress, ALL));
  await db!.delete(runs).where(inArray(runs.id, RUNS));
  await db!.delete(linkCodes).where(inArray(linkCodes.playerId, [PA, PC]));
  await db!.delete(playerWallets).where(inArray(playerWallets.address, ALL));
  await db!.delete(players).where(inArray(players.id, [PC, PA]));
  await db!.delete(users).where(inArray(users.address, ALL));
}

const challenge = (id: string, status: string) => ({
  id,
  titleEn: id,
  titleEs: id,
  badgeIds: [],
  token: "0x0000000000000000000000000000000000000000",
  entryAmount: "1000000",
  seedAmount: "0",
  winners: 1,
  opensAt: new Date("2026-12-01T00:00:00Z"),
  entryClosesAt: new Date("2026-12-06T00:00:00Z"),
  closesAt: new Date("2026-12-07T00:00:00Z"),
  drawBlock: 0,
  status,
});

async function seed() {
  await db!.insert(users).values([
    { address: A1, username: "b053alice", ownerKeyHash: "k1" },
    { address: A2 },
    { address: B, username: "b053bob" },
    { address: C },
  ]);
  await db!.insert(players).values({ id: PA });
  await db!.insert(players).values({ id: PC, referredByPlayer: PA, referredSrc: "wa" });
  await db!.insert(playerWallets).values([
    { address: A1, chainId: 42220, playerId: PA, isPrimary: true },
    { address: A2, chainId: 42220, playerId: PA },
    { address: C, chainId: 42220, playerId: PC, isPrimary: true },
  ]);
  await db!.insert(linkCodes).values({ code: "B053CODE", playerId: PA, expiresAt: new Date(Date.now() + 600_000) });
  const t = new Date("2026-12-20T12:00:00Z");
  await db!.insert(runs).values([
    { id: RUN_A1, userAddress: A1, startedAt: t },
    { id: RUN_A2, userAddress: A2, startedAt: t },
    { id: RUN_B, userAddress: B, startedAt: t },
  ]);
  await db!.insert(flightSnapshots).values({ runId: RUN_A2, lat: 1, lon: 2, source: "test", aircraft: {} });
  await db!.insert(hexes).values([
    { h3Id: HEX(1), ownerAddress: A1, runId: RUN_A1 },
    { h3Id: HEX(2), ownerAddress: A2, runId: RUN_A2 },
    { h3Id: HEX(3), ownerAddress: B, runId: RUN_B },
  ]);
  await db!.insert(hexActions).values([
    { h3Id: HEX(1), playerKey: A1, day: "2026-12-20", kind: "new" },
    { h3Id: HEX(3), playerKey: B, day: "2026-12-20", kind: "new" },
  ]);
  await db!.insert(hexLosses).values([
    { victim: A1, actor: B, h3Id: HEX(4), kind: "capture" },
    { victim: B, actor: A2, h3Id: HEX(5), kind: "capture" },
  ]);
  await db!.insert(challenges).values(challenge(CH_PAID, "paid"));
  await db!.insert(challengeEntries).values({
    challengeId: CH_PAID,
    player: A1,
    txHash: "0xb053000000000000000000000000000000000000000000000000000000000001",
    amount: "1000000",
    blockNumber: 1,
    enteredAt: t,
  });
  // A league week with the player (by player id) and B (by wallet).
  await client!`INSERT INTO league_weeks (week_start) VALUES (${LEAGUE_WEEK})`;
  const [g] = await client!`INSERT INTO league_groups (week_start, level, level_rank, idx, position)
    VALUES (${LEAGUE_WEEK}, 'single', 0, 1, 0) RETURNING id`;
  await client!`INSERT INTO league_members (week_start, member_key, group_id)
    VALUES (${LEAGUE_WEEK}, ${PA}, ${g.id}), (${LEAGUE_WEEK}, ${B}, ${g.id})`;
}

describe.skipIf(!db)("deletePlayer (database)", () => {
  beforeEach(async () => {
    await clean();
    await seed();
  });
  afterAll(async () => {
    if (db) await clean();
    await client?.end();
  });

  it("a dry run reports both wallets and deletes nothing", async () => {
    const res = await deletePlayer(client!, A2.toUpperCase().replace("0X", "0x"), { execute: false });
    expect(res.executed).toBe(false);
    expect(res.plan.addresses).toEqual([A1, A2]);
    expect(res.plan.playerId).toBe(PA);
    expect(res.plan.usernames).toEqual(["b053alice"]);
    expect(res.plan.remove).toEqual({
      flight_snapshots: 1,
      free_track_completions: 0,
      hex_losses: 2,
      hex_actions: 1,
      hexes: 2,
      runs: 2,
      league_members: 1,
      link_codes: 1,
      owner_key_challenges: 0,
      player_wallets: 2,
      players: 1,
      users: 2,
    });
    expect(res.plan.keep).toEqual({ sponsored_mints: 0, challenge_entries: 1, drop_finds: 0 });
    expect(res.plan.blockers).toEqual([]);
    expect((await db!.select().from(runs).where(inArray(runs.id, RUNS))).length).toBe(3);
    expect((await db!.select().from(users).where(inArray(users.address, ALL))).length).toBe(4);
  });

  it("a real run erases the player across wallets and leaves everyone else alone", async () => {
    const res = await deletePlayer(client!, A1, { execute: true });
    expect(res.executed).toBe(true);
    expect(res.deleted).toMatchObject({ hexes: 2, runs: 2, league_members: 1, users: 2, players: 1, player_wallets: 2 });
    // Their blocks are free again; B keeps theirs.
    const left = await db!.select({ h3: hexes.h3Id }).from(hexes).where(inArray(hexes.h3Id, [HEX(1), HEX(2), HEX(3)]));
    expect(left.map((h) => h.h3)).toEqual([HEX(3)]);
    expect((await db!.select().from(runs).where(inArray(runs.id, RUNS))).map((r) => r.id)).toEqual([RUN_B]);
    expect((await db!.select().from(users).where(inArray(users.address, ALL))).map((u) => u.address).sort()).toEqual(
      [B, C].sort(),
    );
    expect(await db!.select().from(players).where(eq(players.id, PA))).toEqual([]);
    expect(await db!.select().from(linkCodes).where(eq(linkCodes.playerId, PA))).toEqual([]);
    expect(await db!.select().from(flightSnapshots).where(inArray(flightSnapshots.runId, RUNS))).toEqual([]);
    expect(
      await db!.select().from(hexLosses).where(or(inArray(hexLosses.victim, [A1, A2]), inArray(hexLosses.actor, [A1, A2]))),
    ).toEqual([]);
    // The player they referred keeps playing, without the link.
    const [c] = await db!.select().from(players).where(eq(players.id, PC));
    expect(c.referredByPlayer).toBeNull();
    // The paid entry stays as a payment record.
    expect((await db!.select().from(challengeEntries).where(eq(challengeEntries.challengeId, CH_PAID))).length).toBe(1);
  });

  it("refuses a player in an open challenge unless told to go ahead", async () => {
    await db!.insert(challenges).values(challenge(CH_OPEN, "open"));
    await db!.insert(challengeEntries).values({
      challengeId: CH_OPEN,
      player: A2,
      txHash: "0xb053000000000000000000000000000000000000000000000000000000000002",
      amount: "1000000",
      blockNumber: 2,
      enteredAt: new Date(),
    });
    const dry = await deletePlayer(client!, A1, { execute: false });
    expect(dry.plan.blockers).toEqual([`entered open challenge ${CH_OPEN}`]);
    await expect(deletePlayer(client!, A1, { execute: true })).rejects.toThrow(/refused/);
    expect((await db!.select().from(runs).where(inArray(runs.id, RUNS))).length).toBe(3);
    const forced = await deletePlayer(client!, A1, { execute: true, allowOpen: true });
    expect(forced.deleted.runs).toBe(2);
  });

  it("deletes a wallet that was never linked", async () => {
    const res = await deletePlayer(client!, B, { execute: true });
    expect(res.plan.playerId).toBeNull();
    expect(res.deleted).toMatchObject({ runs: 1, hexes: 1, users: 1, hex_actions: 1, hex_losses: 2 });
  });

  it("refuses something that is not a wallet address", async () => {
    await expect(deletePlayer(client!, "b053alice", { execute: false })).rejects.toThrow(/not a wallet/);
  });
});
