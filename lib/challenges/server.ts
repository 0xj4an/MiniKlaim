import { and, asc, count, eq, gt, inArray, lte, ne, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { type Address, type Hex, decodeEventLog, parseAbiItem } from "viem";
import { challengeEntries, challenges, type Challenge } from "@/lib/db/schema";
import { CHALLENGE_ABI, challengeKey, entryEventsIn } from "@/lib/challenges/allowance";
import { poolAmount } from "@/lib/challenges/math";
import { type Mission, parseMissions } from "@/lib/challenges/missions";
import { dropsPublicClient } from "@/lib/drops/claim";
import { dropsAddress } from "@/lib/drops/config";
import { createLogger } from "@/lib/logger";
import { challengeWalletAddress, signerAddresses } from "@/lib/onchain/signer";
import { forgetPublicCard } from "@/lib/challenges/publicCard";

const log = createLogger("challenges");

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

/** Senders whose transfers to the contract are funding, never entries. */
function excludedSenders(): Set<string> {
  const raw = process.env.CHALLENGE_EXCLUDED_SENDERS ?? "";
  const list = raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  // The relayer funds and pays; it never plays. Every relayer key counts,
  // the current one and the one kept as fallback after a rotation.
  list.push("0x8da26ae1b32a7e4cd158622d7d70fe16d6f1de83");
  for (const a of signerAddresses()) list.push(a.toLowerCase());
  return new Set(list);
}

/**
 * Where legacy transfer entries were paid: a plain wallet, the relayer by
 * default (`CHALLENGE_DEPOSIT_ADDRESS` overrides it), per challenge after a
 * relayer rotation (`challengeWalletAddress`). New entries go through
 * the allowance and `enterFor` (lib/challenges/allowance.ts); this address
 * stays readable so a transfer already sent still counts.
 *
 * Not the MiniKlaimDrops contract. Inside the MiniPay mini app a USDT
 * `transfer` to that contract was refused before the sheet even opened
 * ("Permission denied", three tries on 7 Nov 2026 from a wallet that minted
 * 13 NFTs the same morning), while MiniPay's documented pattern is a token
 * transfer to a wallet. The payout moves the pool into the contract instead
 * (scripts/challenges.ts payout), so winners still claim with one tap.
 */
export function challengeDepositAddress(c: Pick<Challenge, "createdAt">): Address | null {
  // Per challenge since the relayer rotation: one created before it keeps
  // its money with the old wallet, a later one with the new (lib/onchain/signer).
  return challengeWalletAddress(c.createdAt);
}

export type ChallengeView = {
  id: string;
  title: { en: string; es: string };
  badgeIds: number[];
  /** What to do during the week, beside holding the badges. Empty: badges only. */
  missions: Mission[];
  token: string;
  entryAmount: string;
  winners: number;
  opensAt: string;
  entryClosesAt: string;
  closesAt: string;
  drawBlock: number;
  status: string;
  entrants: number;
  pool: string;
  result: unknown;
};

export async function entriesTotal(database: Db, challengeId: string) {
  const [row] = await database
    .select({
      n: count(),
      total: sql<string>`coalesce(sum(${challengeEntries.amount}), 0)::text`,
    })
    .from(challengeEntries)
    .where(eq(challengeEntries.challengeId, challengeId));
  return { entrants: row?.n ?? 0, total: BigInt(row?.total ?? "0") };
}

export function challengePool(c: Challenge, entries: bigint): bigint {
  return poolAmount({
    seed: BigInt(c.seedAmount),
    carry: BigInt(c.carryAmount),
    entries,
    poolBps: c.poolBps,
  });
}

export async function viewOf(database: Db, c: Challenge): Promise<ChallengeView> {
  const { entrants, total } = await entriesTotal(database, c.id);
  return {
    id: c.id,
    title: { en: c.titleEn, es: c.titleEs },
    badgeIds: c.badgeIds,
    missions: parseMissions(c.missions) ?? [],
    token: c.token,
    entryAmount: c.entryAmount,
    winners: c.winners,
    opensAt: c.opensAt.toISOString(),
    entryClosesAt: c.entryClosesAt.toISOString(),
    closesAt: c.closesAt.toISOString(),
    drawBlock: c.drawBlock,
    status: c.status,
    entrants,
    pool: challengePool(c, total).toString(),
    result: c.result ?? null,
  };
}

/**
 * The challenge to show now: the one open for entries or still running, else
 * the most recent one closed in the last 7 days (to show its result).
 */
export async function currentChallenge(database: Db, now: Date): Promise<Challenge | null> {
  const [live] = await database
    .select()
    .from(challenges)
    .where(and(lte(challenges.opensAt, now), gt(challenges.closesAt, now)))
    .orderBy(asc(challenges.closesAt))
    .limit(1);
  if (live) return live;
  const [recent] = await database
    .select()
    .from(challenges)
    .where(and(lte(challenges.closesAt, now), gt(challenges.closesAt, new Date(now.getTime() - 7 * 86_400_000))))
    .orderBy(sql`${challenges.closesAt} desc`)
    .limit(1);
  return recent ?? null;
}

/**
 * The challenge before `current`: the most recent one closed in the last 7
 * days. The card shows its result to the players who entered it, above the
 * new one, so a winner sees the prize and the next challenge together.
 */
export async function previousChallenge(
  database: Db,
  now: Date,
  currentId: string,
): Promise<Challenge | null> {
  const [prev] = await database
    .select()
    .from(challenges)
    .where(
      and(
        lte(challenges.closesAt, now),
        gt(challenges.closesAt, new Date(now.getTime() - 7 * 86_400_000)),
        ne(challenges.id, currentId),
      ),
    )
    .orderBy(sql`${challenges.closesAt} desc`)
    .limit(1);
  return prev ?? null;
}

export async function hasEntered(database: Db, challengeId: string, players: string[]): Promise<boolean> {
  if (players.length === 0) return false;
  const [row] = await database
    .select({ id: challengeEntries.id })
    .from(challengeEntries)
    .where(and(eq(challengeEntries.challengeId, challengeId), inArray(challengeEntries.player, players)))
    .limit(1);
  return !!row;
}

/** Did any of these wallets enter a challenge other than `exceptId`? */
export async function enteredAnyOther(database: Db, exceptId: string, players: string[]): Promise<boolean> {
  if (players.length === 0) return false;
  const [row] = await database
    .select({ id: challengeEntries.id })
    .from(challengeEntries)
    .where(and(ne(challengeEntries.challengeId, exceptId), inArray(challengeEntries.player, players)))
    .limit(1);
  return !!row;
}

export type EntryCheck =
  | { ok: true; player: string; amount: bigint; blockNumber: bigint; at: Date }
  | { ok: false; reason: "pending" | "reverted" | "no-transfer" | "wrong-amount" | "outside-window" | "excluded" };

/**
 * How long to keep asking for a block the node may not have yet (12 s in
 * all). It was 4 s, and on 7 Dec 2026 block 84702671 still was not there
 * (MINIKLAIM-22); the entry waited for the next sync.
 */
const BLOCK_READ_TRIES = 24;
const BLOCK_READ_DELAY_MS = 500;

/**
 * When a mined block happened. The public RPC is several nodes behind one
 * address, and one can hand out a receipt before the next one asked has that
 * block: "Block at number 83021189 could not be found" on 17 Nov 2026, right
 * after `enterFor` confirmed. The entry was paid onchain and missing from the
 * table until a sync. So ask again for a few seconds before giving up.
 */
async function blockTime(client: ReturnType<typeof dropsPublicClient>, blockNumber: bigint): Promise<Date> {
  for (let attempt = 1; ; attempt++) {
    try {
      const block = await client.getBlock({ blockNumber });
      return new Date(Number(block.timestamp) * 1000);
    } catch (e) {
      if (attempt >= BLOCK_READ_TRIES) throw e;
      await new Promise((r) => setTimeout(r, BLOCK_READ_DELAY_MS));
    }
  }
}

/** The parts of a receipt an entry is read from. */
export type EntryReceipt = {
  status: "success" | "reverted";
  blockNumber: bigint;
  logs: { address: Address; data: Hex; topics: [Hex, ...Hex[]] | [] }[];
};

/**
 * Read an entry from the chain. Either a `ChallengeEntered` from the drops
 * contract for this challenge (allowance entry), or a successful transfer of
 * exactly the entry amount, in the challenge token, to the deposit address
 * (legacy). Both must be mined inside the entry window. Never trusts the
 * client beyond the tx hash.
 *
 * `known` is the receipt of `txHash` when the caller already waited for it
 * (the relayer's own `enterFor`), so a node that lags behind is not asked for
 * it a second time and answered "pending".
 */
export async function checkEntryTx(
  c: Challenge,
  txHash: Hex,
  deposit: Address,
  known?: EntryReceipt,
): Promise<EntryCheck> {
  const client = dropsPublicClient();
  const receipt: EntryReceipt | null =
    known ?? (await client.getTransactionReceipt({ hash: txHash }).catch(() => null));
  if (!receipt) return { ok: false, reason: "pending" };
  if (receipt.status !== "success") return { ok: false, reason: "reverted" };
  const contract = dropsAddress();
  const viaAllowance = contract ? entryEventsIn(receipt.logs, contract, c)[0] : undefined;
  if (viaAllowance) {
    if (viaAllowance.amount !== BigInt(c.entryAmount)) return { ok: false, reason: "wrong-amount" };
    const at = await blockTime(client, receipt.blockNumber);
    if (at < c.opensAt || at > c.entryClosesAt) return { ok: false, reason: "outside-window" };
    return { ok: true, player: viaAllowance.player, amount: viaAllowance.amount, blockNumber: receipt.blockNumber, at };
  }
  let found: { from: string; value: bigint } | null = null;
  for (const l of receipt.logs) {
    if (l.address.toLowerCase() !== c.token.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: [TRANSFER], data: l.data, topics: l.topics }) as {
        args: { from: Address; to: Address; value: bigint };
      };
      if (ev.args.to.toLowerCase() === deposit.toLowerCase()) {
        found = { from: ev.args.from.toLowerCase(), value: ev.args.value };
        break;
      }
    } catch {
      // Not a Transfer.
    }
  }
  if (!found) return { ok: false, reason: "no-transfer" };
  if (found.value !== BigInt(c.entryAmount)) return { ok: false, reason: "wrong-amount" };
  if (excludedSenders().has(found.from)) return { ok: false, reason: "excluded" };
  const at = await blockTime(client, receipt.blockNumber);
  if (at < c.opensAt || at > c.entryClosesAt) return { ok: false, reason: "outside-window" };
  return { ok: true, player: found.from, amount: found.value, blockNumber: receipt.blockNumber, at };
}

/** Insert a verified entry. One per player per challenge; a second payment is not an entry. */
export async function recordEntry(
  database: Db,
  c: Challenge,
  txHash: Hex,
  e: { player: string; amount: bigint; blockNumber: bigint; at: Date },
): Promise<"entered" | "duplicate"> {
  const rows = await database
    .insert(challengeEntries)
    .values({
      challengeId: c.id,
      player: e.player,
      txHash: txHash.toLowerCase(),
      amount: e.amount.toString(),
      blockNumber: Number(e.blockNumber),
      enteredAt: e.at,
    })
    .onConflictDoNothing()
    .returning({ id: challengeEntries.id });
  if (rows.length === 0) return "duplicate";
  log.warn("challenge entry", { challengeId: c.id, player: e.player, txHash });
  // The card's shared half holds the pot and the count: rebuild it on the
  // next read here instead of up to its TTL plus a stale copy later.
  forgetPublicCard();
  return "entered";
}

/**
 * Pick up entries whose POST never reached us (app closed after paying):
 * scan the token's Transfer logs to the deposit address in [fromBlock,
 * toBlock], in the 5,000-block chunks the public RPC allows.
 */
export async function syncEntries(
  database: Db,
  c: Challenge,
  deposit: Address,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<{ scanned: number; entered: number; skipped: Record<string, number> }> {
  const client = dropsPublicClient();
  const out = { scanned: 0, entered: 0, skipped: {} as Record<string, number> };
  const contract = dropsAddress();
  for (let start = fromBlock; start <= toBlock; start += 5000n) {
    const end = start + 4999n < toBlock ? start + 4999n : toBlock;
    const transfers = await client.getLogs({
      address: c.token as Address,
      event: TRANSFER,
      args: { to: deposit },
      fromBlock: start,
      toBlock: end,
    });
    const allowanceEntries = contract
      ? await client.getLogs({
          address: contract,
          event: CHALLENGE_ABI.find((x) => x.type === "event" && x.name === "ChallengeEntered") as Extract<
            (typeof CHALLENGE_ABI)[number],
            { type: "event" }
          >,
          args: { challengeId: challengeKey(c.id) },
          fromBlock: start,
          toBlock: end,
        })
      : [];
    for (const l of [...transfers, ...allowanceEntries]) {
      out.scanned++;
      const check = await checkEntryTx(c, l.transactionHash, deposit);
      if ("reason" in check) {
        out.skipped[check.reason] = (out.skipped[check.reason] ?? 0) + 1;
        continue;
      }
      if ((await recordEntry(database, c, l.transactionHash, check)) === "entered") out.entered++;
      else out.skipped.duplicate = (out.skipped.duplicate ?? 0) + 1;
    }
  }
  return out;
}

/**
 * Money owed by challenges not paid yet (their whole pools), in `token`.
 * Treasure creation must leave this much of the contract's free balance
 * alone. Allowance entries sit in the contract; the few legacy transfer
 * entries sit in the deposit wallet and payout tops the contract up for them,
 * so counting them here only errs on the safe side.
 */
export async function owedToChallenges(database: Db, token: string): Promise<bigint> {
  const open = await database
    .select()
    .from(challenges)
    .where(and(inArray(challenges.status, ["open", "closed"]), sql`lower(${challenges.token}) = ${token.toLowerCase()}`));
  let owed = 0n;
  for (const c of open) {
    const { total } = await entriesTotal(database, c.id);
    owed += challengePool(c, total);
  }
  return owed;
}
