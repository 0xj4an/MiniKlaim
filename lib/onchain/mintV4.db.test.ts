import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { Address } from "viem";
import { zeroAddress } from "viem";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hexes, hexTokenHolders, users } from "@/lib/db/schema";

// Hexes v4 stolen-block NFT rule (B116): which blocks a convert takes, and the
// counts the profile shows. CI has no database, so it is skipped there:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/onchain/mintV4.db.test.ts
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const ME = "0x00000000000000000000000000000000000b1601";
const MY_OTHER = "0x00000000000000000000000000000000000b1602"; // linked to ME
const THEM = "0x00000000000000000000000000000000000b1603";
const WALLETS = [ME, MY_OTHER, THEM];

// Made-up cells, unique to this file.
const cell = (n: number) => `8c00000b16${n.toString(16).padStart(5, "0")}`;
const DAY = 86_400_000;

type Split = (
  ids: string[],
) => Promise<{ tokenless: string[]; existing: Array<{ h3: string; owner: Address }> }>;

let mod: typeof import("./mintV4");

/** The chain as a map h3 -> holder; absent means no token. */
function chainOf(holders: Record<string, string>): Split {
  return async (ids) => ({
    tokenless: ids.filter((id) => !holders[id]),
    existing: ids
      .filter((id) => holders[id])
      .map((id) => ({ h3: id, owner: holders[id] as Address })),
  });
}

async function block(
  n: number,
  opts: { heldDays: number; token?: boolean; holder?: string; holderAt?: Date },
) {
  const claimedAt = new Date(Date.now() - opts.heldDays * DAY);
  await db!.insert(hexes).values({
    h3Id: cell(n),
    ownerAddress: ME,
    claimedAt,
    mintedAt: claimedAt,
    tokenAt: opts.token ? claimedAt : null,
  });
  if (opts.holder) {
    await db!.insert(hexTokenHolders).values({
      h3Id: cell(n),
      holder: opts.holder,
      updatedAt: opts.holderAt ?? new Date(0),
    });
  }
}

describe.skipIf(!db)("Hexes v4 convert pick (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    mod = await import("./mintV4");
    await db!
      .insert(users)
      .values(WALLETS.map((address) => ({ address })))
      .onConflictDoNothing();
  }, 30_000);

  beforeEach(async () => {
    // The cases below are about the move rule itself; the switch has its own case.
    vi.stubEnv("NFT_STEAL_MOVES", "on");
    const mine = Array.from({ length: 40 }, (_, i) => cell(i));
    await db!.delete(hexTokenHolders).where(inArray(hexTokenHolders.h3Id, mine));
    await db!.delete(hexes).where(inArray(hexes.ownerAddress, WALLETS));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    const mine = Array.from({ length: 40 }, (_, i) => cell(i));
    await db!.delete(hexTokenHolders).where(inArray(hexTokenHolders.h3Id, mine));
    await db!.delete(hexes).where(inArray(hexes.ownerAddress, WALLETS));
    await db!.delete(users).where(inArray(users.address, WALLETS));
    await client!.end();
  });

  const linked = [ME, MY_OTHER];

  it("takes a stolen block only after 15 days held, and blocks with no NFT at once", async () => {
    await block(1, { heldDays: 0 }); // no NFT: no wait
    await block(2, { heldDays: 16, token: true, holder: THEM }); // waited
    await block(3, { heldDays: 14, token: true, holder: THEM }); // one day to go
    const chain = chainOf({ [cell(2)]: THEM, [cell(3)]: THEM });
    const pick = await mod.pickV4Batch(db as never, { lower: ME, linked, chainKey: "celo", max: 100 }, chain as never);
    expect(pick.h3Ids).toEqual([cell(1), cell(2)]);
    expect(pick.holders).toEqual([zeroAddress, THEM]);
    expect(pick).toMatchObject({ minting: 1, moving: 1 });

    const counts = await mod.stealCounts(db as never, ME, linked);
    expect(counts).toMatchObject({ holdDays: 15, ready: 1, waiting: 1, lostHeld: 0 });
    const readyAt = new Date(counts.nextReadyAt!).getTime();
    expect(Math.abs(readyAt - (Date.now() + DAY))).toBeLessThan(60_000);
  });

  it("starts the count again when the block is retaken (claimed_at moves)", async () => {
    await block(4, { heldDays: 20, token: true, holder: THEM });
    await client!`update hexes set claimed_at = now() where h3_id = ${cell(4)}`;
    const pick = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 100 },
      chainOf({ [cell(4)]: THEM }) as never,
    );
    expect(pick.h3Ids).toEqual([]);
    expect((await mod.stealCounts(db as never, ME, linked)).waiting).toBe(1);
  });

  it("never treats an NFT in a linked wallet as stolen", async () => {
    await block(5, { heldDays: 0, token: true, holder: MY_OTHER });
    const pick = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 100 },
      chainOf({ [cell(5)]: MY_OTHER }) as never,
    );
    expect(pick.h3Ids).toEqual([]);
    expect(await mod.stealCounts(db as never, ME, linked)).toMatchObject({ ready: 0, waiting: 0 });
  });

  it("skips the wait when the NFT moved there after the block was taken (T&S R1)", async () => {
    await block(6, { heldDays: 2, token: true, holder: THEM, holderAt: new Date(Date.now() - DAY) });
    const pick = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 100 },
      chainOf({ [cell(6)]: THEM }) as never,
    );
    expect(pick.h3Ids).toEqual([cell(6)]);
    expect(pick.holders).toEqual([THEM]);
  });

  it("uses the holder read from the chain, not the cached one", async () => {
    await block(7, { heldDays: 30, token: true, holder: THEM });
    // The table is behind: the NFT is in one of my wallets now.
    const pick = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 100 },
      chainOf({ [cell(7)]: MY_OTHER }) as never,
    );
    expect(pick.h3Ids).toEqual([]);
    const [row] = await db!
      .select()
      .from(hexTokenHolders)
      .where(inArray(hexTokenHolders.h3Id, [cell(7)]));
    expect(row.holder).toBe(MY_OTHER);
    expect(row.updatedAt.getTime()).toBe(0); // seen by a read: no R1 shortcut
  });

  it("drops the R1 shortcut when the chain names another holder than the cache", async () => {
    // Cached: moved to THEM after the capture (R1). Chain: a third wallet.
    const OUTSIDER = "0x00000000000000000000000000000000000b1604";
    await block(16, { heldDays: 2, token: true, holder: THEM, holderAt: new Date(Date.now() - DAY) });
    const pick = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 100 },
      chainOf({ [cell(16)]: OUTSIDER }) as never,
    );
    expect(pick.h3Ids).toEqual([]);
  });

  it("dates a holder by the move it was given, not by the write", async () => {
    await db!.insert(hexes).values({ h3Id: cell(17), ownerAddress: ME });
    const old = new Date(Date.now() - 30 * DAY);
    await mod.recordHolders(db as never, [{ h3: cell(17), holder: THEM }], old);
    const [row] = await db!.select().from(hexTokenHolders).where(inArray(hexTokenHolders.h3Id, [cell(17)]));
    expect(row.updatedAt.getTime()).toBe(old.getTime());
  });

  it("applies the wait to a block marked tokenless whose NFT turns out to exist", async () => {
    await block(8, { heldDays: 3 });
    await block(9, { heldDays: 20 });
    const pick = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 100 },
      chainOf({ [cell(8)]: THEM, [cell(9)]: THEM }) as never,
    );
    expect(pick.h3Ids).toEqual([cell(9)]);
    const marked = await db!
      .select({ n: sql<number>`count(*)::int` })
      .from(hexes)
      .where(sql`${hexes.h3Id} in (${cell(8)}, ${cell(9)}) and ${hexes.tokenAt} is not null`);
    expect(marked[0].n).toBe(2);
  });

  it("an old app's voucher call on v4 keeps a found stolen block in the v4 lists", async () => {
    await block(18, { heldDays: 20 }); // marked tokenless, NFT is with THEM
    // What tokens/voucher does for a client without voucherVersion 4.
    await mod.markFoundTokens(db as never, [{ h3: cell(18), owner: THEM }]);
    const counts = await mod.stealCounts(db as never, ME, linked);
    expect(counts.ready).toBe(1);
    const pick = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 100 },
      chainOf({ [cell(18)]: THEM }) as never,
    );
    expect(pick.h3Ids).toEqual([cell(18)]);
    expect(pick.holders).toEqual([THEM]);
  });

  it("caps the batch at max, new NFTs first", async () => {
    await block(10, { heldDays: 30, token: true, holder: THEM });
    await block(11, { heldDays: 1 });
    await block(12, { heldDays: 1 });
    const pick = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 2 },
      chainOf({ [cell(10)]: THEM }) as never,
    );
    expect(pick.h3Ids.sort()).toEqual([cell(11), cell(12)]);
  });

  it("with NFT_STEAL_MOVES off takes only blocks with no NFT, and says moves are paused", async () => {
    vi.stubEnv("NFT_STEAL_MOVES", "");
    await block(15, { heldDays: 0 });
    await block(16, { heldDays: 20, token: true, holder: THEM }); // ready, but moves are off
    const pick = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 100 },
      chainOf({ [cell(16)]: THEM }) as never,
    );
    expect(pick.h3Ids).toEqual([cell(15)]);
    expect(pick.holders).toEqual([zeroAddress]);
    expect(pick).toMatchObject({ minting: 1, moving: 0 });
    expect(await mod.stealCounts(db as never, ME, linked)).toMatchObject({ ready: 1, movesPaused: true });
    // A tokenless-marked block whose NFT turns out to sit elsewhere is not taken either.
    await block(17, { heldDays: 20 });
    const again = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 100 },
      chainOf({ [cell(16)]: THEM, [cell(17)]: THEM }) as never,
    );
    expect(again.h3Ids).toEqual([cell(15)]);
  });

  it("NFT_STEAL_HOLD_DAYS=0 turns the wait off", async () => {
    vi.stubEnv("NFT_STEAL_HOLD_DAYS", "0");
    await block(13, { heldDays: 0, token: true, holder: THEM });
    const pick = await mod.pickV4Batch(
      db as never,
      { lower: ME, linked, chainKey: "celo", max: 100 },
      chainOf({ [cell(13)]: THEM }) as never,
    );
    expect(pick.h3Ids).toEqual([cell(13)]);
  });

  it("counts NFTs held here of blocks the player lost", async () => {
    await db!.insert(hexes).values({ h3Id: cell(14), ownerAddress: THEM, mintedAt: new Date(), tokenAt: new Date() });
    await db!.insert(hexTokenHolders).values({ h3Id: cell(14), holder: ME, updatedAt: new Date(0) });
    expect((await mod.stealCounts(db as never, ME, linked)).lostHeld).toBe(1);
    expect((await mod.stealCounts(db as never, THEM, [THEM])).waiting).toBe(1);
  });

  it("recordHolders keeps the time of a holder that did not change", async () => {
    await db!.insert(hexes).values({ h3Id: cell(15), ownerAddress: ME });
    await mod.recordHolders(db as never, [{ h3: cell(15), holder: ME }], new Date());
    const [first] = await db!.select().from(hexTokenHolders).where(inArray(hexTokenHolders.h3Id, [cell(15)]));
    await mod.recordHolders(db as never, [{ h3: cell(15), holder: ME }], "unknown");
    const [again] = await db!.select().from(hexTokenHolders).where(inArray(hexTokenHolders.h3Id, [cell(15)]));
    expect(again.updatedAt.getTime()).toBe(first.updatedAt.getTime());
    await mod.recordHolders(db as never, [{ h3: cell(15), holder: THEM }], "unknown");
    const [moved] = await db!.select().from(hexTokenHolders).where(inArray(hexTokenHolders.h3Id, [cell(15)]));
    expect(moved).toMatchObject({ holder: THEM });
    expect(moved.updatedAt.getTime()).toBe(0);
  });
});
