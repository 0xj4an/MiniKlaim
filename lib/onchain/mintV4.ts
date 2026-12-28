import { and, eq, gt, inArray, isNotNull, lte, notInArray, or, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { type Address, zeroAddress } from "viem";
import { hexes, hexTokenHolders } from "@/lib/db/schema";
import type { ChainKey } from "@/lib/onchain/chains";
import { splitByToken, tokenlessOwnedWhere } from "@/lib/onchain/mintTokens";

type Db = PostgresJsDatabase<Record<string, unknown>>;

/**
 * Hexes v4, the stolen-block NFT rule (0xj4an, 27 Dec 2026). Recording a run
 * moves no NFT. A player who owns a block whose NFT sits in someone else's
 * wallet gets it by converting the block, like any NFT (they pay, or the
 * relayer does within the daily free NFTs), and only once they have held the
 * block NFT_STEAL_HOLD_DAYS days in a row ("15 dias": blocks are often
 * disputed). hexes.claimed_at restarts on every capture, so it is the "held
 * since". Blocks with no NFT have no wait, and the player's linked wallets
 * count as the player (a token in one of them is never "stolen").
 *
 * One exception (T&S R1): when the NFT reached the other wallet after this
 * player took the block, there is no wait. That is a voucher used in its last
 * minutes after a takeback; the real owner did nothing wrong.
 */

export const NFT_STEAL_HOLD_DAYS_DEFAULT = 15;

/** Days a stolen block must be held before its NFT moves. 0 turns it off. */
export function stealHoldDays(): number {
  const raw = process.env.NFT_STEAL_HOLD_DAYS;
  if (raw === undefined || raw.trim() === "") return NFT_STEAL_HOLD_DAYS_DEFAULT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : NFT_STEAL_HOLD_DAYS_DEFAULT;
}

/**
 * hex_token_holders.updated_at for a holder found by reading the chain, not
 * by seeing the move (the backfill, an ownerOf check). Old on purpose: the R1
 * shortcut must only fire on a move the app saw happen.
 */
export const HOLDER_SEEN_UNKNOWN = new Date(0);

function heldLongEnough(holdDays: number) {
  return lte(hexes.claimedAt, sql`now() - make_interval(days => ${holdDays})`);
}

/** Owned, recorded blocks whose NFT is in a wallet outside the player's. */
function stolenWhere(lower: string, linked: string[]) {
  return and(
    eq(hexes.ownerAddress, lower),
    isNotNull(hexes.mintedAt),
    isNotNull(hexes.tokenAt),
    notInArray(hexTokenHolders.holder, linked),
  );
}

function readyWhere(holdDays: number) {
  if (holdDays === 0) return sql`true`;
  return or(heldLongEnough(holdDays), gt(hexTokenHolders.updatedAt, hexes.claimedAt));
}

/**
 * Whether a convert may move a stolen block's NFT (`NFT_STEAL_MOVES=on`).
 * Off by default: moving one needs the 5-argument v4 `mintTokens`, and MiniPay
 * answered "Permission denied" to it on 28 Dec 2026 (7 tries, 0 mints, from
 * 03:08Z to 10:52Z), so it waits until MiniPay allows that method. Blocks with
 * no NFT convert either way, through the v2 call that MiniPay accepts.
 */
export function stealMovesOn(): boolean {
  return (process.env.NFT_STEAL_MOVES ?? "").trim().toLowerCase() === "on";
}

export type StealCounts = {
  holdDays: number;
  /** True while NFT_STEAL_MOVES is off: `ready` ones cannot move yet. */
  movesPaused: boolean;
  /** Stolen blocks whose NFT can be converted now. */
  ready: number;
  /** Stolen blocks still inside the wait. */
  waiting: number;
  /** When the first waiting one becomes ready (ISO), or null. */
  nextReadyAt: string | null;
  /** NFTs in this wallet of blocks the player no longer owns. */
  lostHeld: number;
};

export async function stealCounts(
  db: Db,
  lower: string,
  linked: string[],
): Promise<StealCounts> {
  const holdDays = stealHoldDays();
  const ready = readyWhere(holdDays);
  const [own] = await db
    .select({
      ready: sql<number>`count(*) filter (where ${ready})::int`,
      waiting: sql<number>`count(*) filter (where not (${ready}))::int`,
      nextReadyAt: sql<string | null>`min(${hexes.claimedAt} + make_interval(days => ${holdDays})) filter (where not (${ready}))`,
    })
    .from(hexes)
    .innerJoin(hexTokenHolders, eq(hexTokenHolders.h3Id, hexes.h3Id))
    .where(stolenWhere(lower, linked));
  const [lost] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(hexTokenHolders)
    .innerJoin(hexes, eq(hexes.h3Id, hexTokenHolders.h3Id))
    .where(and(eq(hexTokenHolders.holder, lower), notInArray(hexes.ownerAddress, linked)));
  const next = own?.nextReadyAt ? new Date(own.nextReadyAt).toISOString() : null;
  return {
    holdDays,
    movesPaused: !stealMovesOn(),
    ready: own?.ready ?? 0,
    waiting: own?.waiting ?? 0,
    nextReadyAt: next,
    lostHeld: lost?.n ?? 0,
  };
}

/**
 * Write what the chain says about who holds these tokens. `movedAt` is the
 * block time of the tx that moved them there, when the app has its receipt;
 * otherwise "unknown". Never the time of the request: confirm takes any past
 * tx of the wallet, and a replayed old one must not look like a fresh move
 * (Reviewer, PR 842). A row whose holder did not change keeps its time.
 */
export async function recordHolders(
  db: Db,
  rows: Array<{ h3: string; holder: string }>,
  movedAt: Date | "unknown",
): Promise<void> {
  if (rows.length === 0) return;
  const when = movedAt === "unknown" ? HOLDER_SEEN_UNKNOWN : movedAt;
  const at = sql`${when.toISOString()}::timestamptz`;
  const values = rows.map((r) => ({ h3Id: r.h3, holder: r.holder.toLowerCase() }));
  for (let i = 0; i < values.length; i += 1000) {
    await db
      .insert(hexTokenHolders)
      .values(values.slice(i, i + 1000).map((v) => ({ ...v, updatedAt: at as never })))
      .onConflictDoUpdate({
        target: hexTokenHolders.h3Id,
        set: { holder: sql`excluded.holder`, updatedAt: sql`excluded.updated_at` },
        where: sql`${hexTokenHolders.holder} <> excluded.holder`,
      });
  }
}

/**
 * Tokens the chain shows for blocks the database had as tokenless: mark them
 * (hexes.token_at) and write their holders in the same step. Both or neither:
 * a row with token_at but no holder row falls out of every v4 list
 * (Reviewer, PR 842). Holders first: if the second step fails, a holder row
 * with token_at still null is harmless (the block is found again as
 * tokenless next time).
 */
export async function markFoundTokens(
  db: Db,
  existing: Array<{ h3: string; owner: string }>,
): Promise<void> {
  if (existing.length === 0) return;
  await recordHolders(
    db,
    existing.map((e) => ({ h3: e.h3, holder: e.owner })),
    "unknown",
  );
  await db
    .update(hexes)
    .set({ tokenAt: sql`now()` })
    .where(
      and(
        inArray(
          hexes.h3Id,
          existing.map((e) => e.h3),
        ),
        sql`${hexes.tokenAt} is null`,
      ),
    );
}

export type V4Batch = {
  h3Ids: string[];
  /** Per hex: who holds its token now, zero address when it has none. */
  holders: Address[];
  minting: number;
  moving: number;
};

type ChainSplit = typeof splitByToken;

/**
 * What a v4 convert of this wallet should take: its recorded blocks with no
 * token, and its stolen blocks that are ready, at most `max`. The holders are
 * read from the chain here, right before the caller signs or sends, never
 * from the cache table. Tokens found along the way are written back
 * (hexes.token_at, hex_token_holders).
 */
export async function pickV4Batch(
  db: Db,
  args: { lower: string; linked: string[]; chainKey: ChainKey; max: number; moves?: boolean },
  split: ChainSplit = splitByToken,
): Promise<V4Batch> {
  const { lower, linked, chainKey, max } = args;
  // With moves off only blocks with no NFT are taken (stealMovesOn).
  const moves = args.moves ?? stealMovesOn();
  const holdDays = stealHoldDays();
  const linkedSet = new Set(linked.map((a) => a.toLowerCase()));
  linkedSet.add(lower);
  const linkedList = [...linkedSet];

  const tokenless = await db
    .select({
      h3Id: hexes.h3Id,
      ready: holdDays === 0 ? sql<boolean>`true` : sql<boolean>`${heldLongEnough(holdDays)}`,
    })
    .from(hexes)
    .where(tokenlessOwnedWhere(lower))
    .orderBy(hexes.claimedAt)
    .limit(max * 2);
  const stolen = await db
    .select({
      h3Id: hexes.h3Id,
      cachedHolder: hexTokenHolders.holder,
      held: holdDays === 0 ? sql<boolean>`true` : sql<boolean>`${heldLongEnough(holdDays)}`,
    })
    .from(hexes)
    .innerJoin(hexTokenHolders, eq(hexTokenHolders.h3Id, hexes.h3Id))
    .where(and(stolenWhere(lower, linkedList), readyWhere(holdDays)))
    .orderBy(hexes.claimedAt)
    .limit(moves ? max : 0);

  // A row marked tokenless can still have a token (a v1 token, or a marker
  // behind): then the wait applies to it like to any stolen block.
  const readyById = new Map<string, boolean>();
  for (const r of tokenless) readyById.set(r.h3Id, Boolean(r.ready));
  for (const r of stolen) readyById.set(r.h3Id, true);
  // A stolen row may be ready only through the R1 shortcut, which rests on
  // the cached holder. If the chain names someone else, the shortcut does not
  // hold: only the plain wait counts.
  const heldById = new Map(stolen.map((r) => [r.h3Id, Boolean(r.held)]));
  const cachedById = new Map(stolen.map((r) => [r.h3Id, r.cachedHolder.toLowerCase()]));
  const ids = [...readyById.keys()];
  if (ids.length === 0) return { h3Ids: [], holders: [], minting: 0, moving: 0 };

  const chain = await split(ids, chainKey);
  await markFoundTokens(db, chain.existing);

  const out: V4Batch = { h3Ids: [], holders: [], minting: 0, moving: 0 };
  // New tokens first, they are the cheap part of the batch.
  for (const h3 of chain.tokenless) {
    if (out.h3Ids.length >= max) break;
    out.h3Ids.push(h3);
    out.holders.push(zeroAddress);
    out.minting += 1;
  }
  for (const e of moves ? chain.existing : []) {
    if (out.h3Ids.length >= max) break;
    const owner = e.owner.toLowerCase();
    if (linkedSet.has(owner)) continue;
    const cached = cachedById.get(e.h3);
    const ready = cached !== undefined && cached !== owner ? heldById.get(e.h3) : readyById.get(e.h3);
    if (!ready) continue;
    out.h3Ids.push(e.h3);
    out.holders.push(e.owner);
    out.moving += 1;
  }
  return out;
}
