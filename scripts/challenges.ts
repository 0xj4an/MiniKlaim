import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Sentry from "@sentry/nextjs";
import { and, asc, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { type Address, encodeFunctionData, type Hex, keccak256, parseAbi, parseUnits, toBytes } from "viem";
import { pg as appPool } from "../lib/db";
import { type Challenge, challengeEntries, challenges, dropFinds, drops } from "../lib/db/schema";
import { blockAfter, drawWinners, prizePerWinner } from "../lib/challenges/math";
import { missionRunsOf, missionsOf } from "../lib/challenges/missionRuns";
import { missionsDone, parseMissionSpec } from "../lib/challenges/missions";
import { resolveQualified } from "../lib/challenges/qualified";
import { challengeDepositAddress, challengePool, entriesTotal, syncEntries } from "../lib/challenges/server";
import { CHALLENGE_ABI, challengeKey } from "../lib/challenges/allowance";
import { DROPS_ABI, DROPS_READ_ABI, dropsPublicClient, reconcilePendingClaims, sendDropsTx, sendRelayerTokenTransfer } from "../lib/drops/claim";
import { DROP_TOKENS, type DropTokenSymbol, dropsAddress, dropTokenByAddress } from "../lib/drops/config";
import { dropIdToUint } from "../lib/drops/ids";
import { onchainBadgeIdsHeldOrThrow } from "../lib/onchain/badges";
import { withBlockRetry } from "../lib/onchain/blockRetry";
import { addressesForPlayer } from "../lib/players";
import { completersOf, weeksToBuild, writeWeek } from "../lib/freeTrack/store";
import { freeBuildRetryMs } from "../lib/freeTrack/rules";

/**
 * Weekly challenge admin.
 *
 *   npx tsx scripts/challenges.ts create --id 2026-w46 --title-en "First badges" --title-es "Primeras badges" \
 *        --badges 10,1,34,48 --token USDT --entry 1 --seed 1 --winners 10 \
 *        --opens 2026-11-09T00:00:00Z --entry-closes 2026-11-11T23:59:59Z --closes 2026-11-16T00:00:00Z \
 *        [--carry 0] [--pool-bps 8000] [--missions runs:5x10,best:100,days:3] --execute
 *   npx tsx scripts/challenges.ts list
 *   npx tsx scripts/challenges.ts register <id> --execute   # entry terms onchain (create does it too)
 *   npx tsx scripts/challenges.ts fee-recipient <address> --execute   # where the non-pool share goes
 *   npx tsx scripts/challenges.ts sync   <id> --execute     # register entries from the chain
 *   npx tsx scripts/challenges.ts draw   <id> --execute     # snapshot at the close + draw
 *   npx tsx scripts/challenges.ts payout <id> --execute     # one drop slot per winner
 *   npx tsx scripts/challenges.ts draw   <id> --preview     # who would qualify if it closed now
 *   npx tsx scripts/challenges.ts settle --execute          # draw and pay whatever is due
 *
 * `settle` is what closes the week with nobody at the keyboard: the
 * `miniklaim-challenges` service runs it every 30 seconds (ops/README.md).
 * It draws every challenge that has closed, pays it, and carries a
 * pool with no qualifier into the next challenge. Each step can be repeated
 * safely, so a run that dies halfway is finished by the next one.
 *
 * `--missions` adds conditions counted from the runs of the week
 * (lib/challenges/missions): `runs:5x10` is five runs of 10 blocks, `best:100`
 * one run of 100, `days:3` three days played (`days:2x10`: two days with a run
 * of 10+ each), `blocks:200` 200 blocks in all.
 *
 * Entries: the player approves the drops contract once (bounded, MiniPay caps
 * approvals at $10) and each entry is a tap that the relayer turns into
 * `enterFor`, which pulls exactly the fee into the contract and sends the
 * non-pool share to the contract's fee recipient at once. The terms must be
 * registered onchain first (`register`, or `create --execute`). Legacy exact
 * transfers to the deposit wallet still count; payout tops the contract up
 * from that wallet with whatever the pool is short. Fund the seed into the
 * drops contract with any amount.
 *
 * The draw is seeded by the hash of the first block at or after the close,
 * so the result is reproducible by anyone and the draw can run the moment the
 * week ends. That block does not exist while runs still count, so nobody can
 * know the seed in time to act on it. Until 28 Nov 2026 the seed was a block
 * number estimated at create time with a ten minute margin: winners waited
 * those ten minutes for nothing, and an estimate made a week ahead can as
 * easily land before the close, with the seed known while the week is open.
 * `draw_block` still holds that estimate; the block actually used is in the
 * result. So:
 * qualified = entrants whose linked wallets hold every challenge badge when the
 * draw runs, whenever they were minted, and who met its missions with runs
 * started and finished inside the week; winners = drawWinners(qualified,
 * hash(first block at or after the close), id, winners).
 */

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL not set");
const client = postgres(url, { prepare: false, max: 2 });
const db = drizzle(client);
const pub = dropsPublicClient();
/** Block by number, retried once if the node has not seen it yet. */
const blockAt = (blockNumber: bigint) => withBlockRetry(() => pub.getBlock({ blockNumber }));

const [cmd, arg, ...rest] = process.argv.slice(2);
const args = [arg, ...rest];
const execute = args.includes("--execute");
function flag(name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}
function need(name: string): string {
  const v = flag(name);
  if (!v) throw new Error(`missing ${name}`);
  return v;
}

/** First block whose timestamp is at or after `at`. */
async function blockAtTime(at: Date): Promise<bigint> {
  const target = BigInt(Math.floor(at.getTime() / 1000));
  const latest = await pub.getBlock();
  if (latest.timestamp < target) throw new Error("that time is in the future");
  let hi = latest.number;
  let lo = hi - (latest.timestamp - target) - 3600n;
  if (lo < 0n) lo = 0n;
  while ((await blockAt(lo)).timestamp > target) lo -= 3600n;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if ((await blockAt(mid)).timestamp < target) lo = mid + 1n;
    else hi = mid;
  }
  return lo;
}

async function create() {
  const id = need("--id");
  const sym = (flag("--token") ?? "USDT") as DropTokenSymbol;
  const token = DROP_TOKENS[sym];
  if (!token) throw new Error("token must be USDT or COPm");
  const badgeIds = need("--badges").split(",").map((x) => Number(x.trim()));
  if (badgeIds.some((n) => !Number.isInteger(n) || n < 1 || n > 55)) throw new Error("bad --badges");
  const opensAt = new Date(need("--opens"));
  const entryClosesAt = new Date(need("--entry-closes"));
  const closesAt = new Date(need("--closes"));
  if (!(opensAt < entryClosesAt && entryClosesAt <= closesAt)) throw new Error("need opens < entry-closes <= closes");
  const winners = Number(need("--winners"));
  const poolBps = Number(flag("--pool-bps") ?? "8000");
  const missionSpec = flag("--missions");
  const missions = missionSpec ? parseMissionSpec(missionSpec) : null;
  if (!Number.isInteger(poolBps) || poolBps < 0 || poolBps > 10_000) throw new Error("--pool-bps must be 0..10000");
  const latest = await pub.getBlockNumber();
  const drawBlock = blockAfter(latest, (closesAt.getTime() - Date.now()) / 1000);
  const row = {
    id,
    titleEn: need("--title-en"),
    titleEs: need("--title-es"),
    badgeIds,
    token: token.address,
    entryAmount: parseUnits(need("--entry"), token.decimals).toString(),
    seedAmount: parseUnits(need("--seed"), token.decimals).toString(),
    carryAmount: parseUnits(flag("--carry") ?? "0", token.decimals).toString(),
    winners,
    poolBps,
    opensAt,
    entryClosesAt,
    closesAt,
    drawBlock: Number(drawBlock),
    missions,
  };
  console.log(JSON.stringify(row, null, 2));
  console.log(`about block ${drawBlock} at the close (now ${latest}): the first block at or after the close seeds the draw`);
  if (!execute) return console.log("dry run: pass --execute");
  await db.insert(challenges).values(row);
  console.log("created");
  await register(id);
}

/** Where the non-pool share of every entry goes, from now on. */
async function setFeeRecipient(to: string) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(to ?? "")) throw new Error("usage: fee-recipient <address> --execute");
  const contract = dropsAddress();
  if (!contract) throw new Error("NEXT_PUBLIC_CELO_DROPS_ADDRESS not set");
  const now = await pub.readContract({ address: contract, abi: CHALLENGE_ABI, functionName: "feeRecipient", authorizationList: undefined });
  console.log(`fee recipient ${now} -> ${to}`);
  if (!execute) return console.log("dry run: pass --execute");
  const tx = await sendDropsTx(encodeFunctionData({ abi: CHALLENGE_ABI, functionName: "setFeeRecipient", args: [to as Address] }));
  const r = await pub.waitForTransactionReceipt({ hash: tx, timeout: 90_000 });
  if (r.status !== "success") throw new Error(`setFeeRecipient reverted: ${tx}`);
  console.log(`fee recipient set: ${tx}`);
}

/** Put the entry terms onchain: token, fee, split and window. Token, fee and split are final. */
async function register(id: string) {
  const c = await load(id);
  const opens = BigInt(Math.floor(c.opensAt.getTime() / 1000));
  const closes = BigInt(Math.floor(c.entryClosesAt.getTime() / 1000));
  console.log(
    `register ${c.id} key ${challengeKey(c.id)} token ${c.token} entry ${c.entryAmount} pool ${c.poolBps} bps window ${opens}-${closes}`,
  );
  if (!execute) return console.log("dry run: pass --execute");
  const tx = await sendDropsTx(
    encodeFunctionData({
      abi: CHALLENGE_ABI,
      functionName: "setChallenge",
      args: [challengeKey(c.id), c.token as Address, BigInt(c.entryAmount), opens, closes, c.poolBps],
    }),
  );
  const r = await pub.waitForTransactionReceipt({ hash: tx, timeout: 90_000 });
  if (r.status !== "success") throw new Error(`setChallenge reverted: ${tx}`);
  console.log(`registered: ${tx}`);
}

async function list() {
  for (const c of await db.select().from(challenges).orderBy(desc(challenges.createdAt))) {
    const { entrants, total } = await entriesTotal(db, c.id);
    const sym = dropTokenByAddress(c.token) ?? c.token;
    console.log(
      `${c.id} ${c.status} entrants ${entrants} entries ${total} pool ${challengePool(c, total)} ${sym} winners ${c.winners} closes ${c.closesAt.toISOString()} draw block ${c.drawBlock}`,
    );
  }
}

async function load(id: string) {
  const [c] = await db.select().from(challenges).where(eq(challenges.id, id));
  if (!c) throw new Error("challenge not found");
  return c;
}

async function sync(id: string) {
  const c = await load(id);
  const deposit = challengeDepositAddress(c);
  if (!deposit) throw new Error("NEXT_PUBLIC_CELO_DROPS_ADDRESS not set");
  const from = flag("--from-block") ? BigInt(flag("--from-block")!) : await blockAtTime(c.opensAt);
  const now = new Date();
  const to = now > c.entryClosesAt ? await blockAtTime(c.entryClosesAt) : await pub.getBlockNumber();
  console.log(`scan blocks ${from} to ${to}`);
  if (!execute) return console.log("dry run: pass --execute");
  console.log(JSON.stringify(await syncEntries(db, c, deposit, from, to)));
}

/**
 * Who is in the draw right now, by the rule the card counts with
 * (lib/challenges/qualified).
 *
 * A badge read that fails stops everything here. `onchainBadgeIdsHeld`
 * answers "holds none" when the RPC fails, which is the right thing to show
 * on a card and the wrong thing to draw with: nobody is watching an automatic
 * draw, and one bad read would leave a player who qualified out of it for
 * good. Throwing leaves the challenge open, and the next run tries again.
 */
async function qualifiedNow(c: Challenge, players: string[]) {
  const missions = missionsOf(c);
  return resolveQualified(players, c.badgeIds, {
    walletsOf: (a) => addressesForPlayer(a),
    heldOf: (w) => onchainBadgeIdsHeldOrThrow(w as Address),
    ...(missions.length > 0
      ? {
          missionsMet: async (wallets: string[]) =>
            missionsDone(missions, await missionRunsOf(db, wallets, c)),
        }
      : {}),
  });
}

/**
 * Registering late entries means reading a week of logs, 5,000 blocks at a
 * time: minutes of work, measured on 28 Nov 2026. Done at the draw, that was
 * minutes between the close and the winners. So `settle` does it in the last
 * hour and a half before the close and notes the block it read up to; the
 * draw then only reads from there. The note is a file in the temp folder: if
 * the container restarts it is gone and the draw reads the whole week again,
 * which is slower and gives the same result.
 */
const SYNC_AHEAD_MS = 90 * 60_000;
const syncMark = (id: string) => join(tmpdir(), `miniklaim-challenge-sync-${id.replace(/[^a-z0-9-]/gi, "_")}`);
function syncedTo(id: string): bigint | null {
  try {
    return BigInt(readFileSync(syncMark(id), "utf8").trim());
  } catch {
    return null;
  }
}

async function presync(c: Challenge, now: Date) {
  const left = c.closesAt.getTime() - now.getTime();
  if (left <= 0 || left > SYNC_AHEAD_MS || syncedTo(c.id) !== null) return;
  const deposit = challengeDepositAddress(c);
  if (!deposit) return;
  const to = await pub.getBlockNumber();
  const from = await blockAtTime(c.opensAt);
  console.log(new Date().toISOString(), "presync", c.id, JSON.stringify(await syncEntries(db, c, deposit, from, to)));
  writeFileSync(syncMark(c.id), to.toString());
}

async function draw(id: string) {
  const c = await load(id);
  if (c.status !== "open") throw new Error(`status is ${c.status}`);
  const head = await pub.getBlock();
  const latest = head.number;
  // Due once the chain itself is past the close: the seed is the first block
  // at or after it, and that block has to exist.
  const due = head.timestamp >= BigInt(Math.ceil(c.closesAt.getTime() / 1000));
  // --preview: who would qualify if the week closed now. Never writes, and
  // its winners mean nothing: the real seed is a block not mined yet.
  const preview = args.includes("--preview") && !execute && !due;
  if (!preview) {
    if (!due) throw new Error("the challenge has not closed yet");
  }
  const deposit = challengeDepositAddress(c);
  if (!deposit) throw new Error("NEXT_PUBLIC_CELO_DROPS_ADDRESS not set");

  // Late registrations first, so nobody who paid in time is left out.
  if (execute) {
    // From where `presync` got to (with some overlap), or the whole week.
    const mark = syncedTo(c.id);
    const from = mark !== null ? mark - 600n : await blockAtTime(c.opensAt);
    const to = await blockAtTime(c.entryClosesAt);
    console.log("sync", JSON.stringify(await syncEntries(db, c, deposit, from, to)));
  }
  const closeBlock = preview ? latest : await blockAtTime(c.closesAt);
  const seed = (await blockAt(closeBlock)).hash as Hex;
  const entries = await db.select().from(challengeEntries).where(eq(challengeEntries.challengeId, c.id));

  const { qualified, detail } = await qualifiedNow(
    c,
    entries.map((e) => e.player),
  );
  const { total } = await entriesTotal(db, c.id);
  const pool = challengePool(c, total);
  const winners = drawWinners(qualified, seed, c.id, c.winners);
  const perWinner = prizePerWinner(pool, winners.length);
  const result = {
    closeBlock: closeBlock.toString(),
    // The block whose hash is the seed: the first one at or after the close.
    drawBlock: Number(closeBlock),
    seed,
    entrants: entries.length,
    qualified,
    winners,
    pool: pool.toString(),
    perWinner: perWinner.toString(),
    detail,
  };
  console.log(JSON.stringify(result, null, 2));
  if (preview) return console.log("preview: not closed yet. The seed is the latest block, so these winners are not the real ones.");
  if (!execute) return console.log("dry run: pass --execute");
  // Only an open challenge is drawn: two runs at once must not draw twice.
  const done = await db
    .update(challenges)
    .set({ status: winners.length > 0 ? "closed" : "rolled", result })
    .where(and(eq(challenges.id, c.id), eq(challenges.status, "open")))
    .returning({ id: challenges.id });
  if (done.length === 0) throw new Error("another run drew this challenge first");
  console.log(winners.length > 0 ? "drawn" : "no qualifier: rolled; pass the pool to the next one with --carry");
}

const DROP_STATE_ABI = parseAbi([
  "struct Drop { address token; uint128 amount; uint32 maxWinners; uint32 winners; uint8 status; bytes32 commitment; }",
  "function getDrop(uint256 dropId) view returns (Drop)",
]);

async function payout(id: string) {
  const c = await load(id);
  if (c.status !== "closed") throw new Error(`status is ${c.status}, expected closed`);
  const result = c.result as { winners: string[]; perWinner: string };
  const winners = result.winners;
  const amount = BigInt(result.perWinner);
  if (winners.length === 0 || amount <= 0n) throw new Error("nothing to pay");
  const commitment = keccak256(toBytes(`challenge:${c.id}`));
  const contract = dropsAddress();
  if (!contract) throw new Error("NEXT_PUBLIC_CELO_DROPS_ADDRESS not set");
  // The drop id is written on the challenge before the transaction goes out,
  // and a payout that finds one there asks the contract whether that drop
  // exists. A run that died between the transaction and the database (or two
  // runs at once) would otherwise create a second drop and reserve the pool
  // twice. The contract refuses a repeated id (DropExists) on its side too.
  const dropId = c.dropId ?? randomUUID();
  const onchain = (await pub.readContract({
    address: contract,
    abi: DROP_STATE_ABI,
    functionName: "getDrop",
    args: [dropIdToUint(dropId)],
    authorizationList: undefined,
  })) as { status: number };
  const exists = onchain.status !== 0;
  const total = amount * BigInt(winners.length);
  const free = (await pub.readContract({
    address: contract,
    abi: DROPS_READ_ABI,
    functionName: "freeBalance",
    args: [c.token as Address],
    authorizationList: undefined,
  })) as bigint;
  const shortfall = !exists && total > free ? total - free : 0n;
  console.log(`payout ${c.id}: ${winners.length} x ${amount} to ${winners.join(", ")}`);
  console.log(
    exists
      ? `drop ${dropId} is already onchain: only the records are missing`
      : `contract free ${free}, needs ${total}, top-up from deposit wallet ${challengeDepositAddress(c)} ${shortfall}`,
  );
  if (!execute) return console.log("dry run: pass --execute");
  let tx: Hex | null = null;
  if (!exists) {
    if (!c.dropId) await db.update(challenges).set({ dropId }).where(eq(challenges.id, c.id));
    if (shortfall > 0n) {
      // From this challenge's own wallet: the old one for a challenge made
      // before the relayer rotation, the new one after (lib/onchain/signer).
      const wallet = challengeDepositAddress(c);
      if (!wallet) throw new Error("no deposit wallet for the top-up");
      const topUp = await sendRelayerTokenTransfer(c.token as Address, contract, shortfall, wallet);
      const r = await pub.waitForTransactionReceipt({ hash: topUp, timeout: 90_000 });
      if (r.status !== "success") throw new Error(`top-up reverted: ${topUp}`);
      console.log(`topped up ${shortfall}: ${topUp}`);
    }
    tx = await sendDropsTx(
      encodeFunctionData({
        abi: DROPS_ABI,
        functionName: "createDrop",
        args: [dropIdToUint(dropId), c.token as Address, amount, BigInt(winners.length), commitment],
      }),
    );
    const receipt = await pub.waitForTransactionReceipt({ hash: tx, timeout: 90_000 });
    if (receipt.status !== "success") throw new Error(`createDrop reverted: ${tx}`);
  }
  const now = new Date();
  // One transaction: winners with a drop and no find, or a paid challenge
  // with no drop, are both states a player would see as a missing prize.
  await db.transaction(async (trx) => {
    // Not a map treasure: status found keeps it out of detection, hints and heat.
    await trx
      .insert(drops)
      .values({
        id: dropId,
        h3: `challenge:${c.id}`,
        hintH3: `challenge:${c.id}`,
        label: `🏆 ${c.titleEn}`,
        token: c.token,
        amount: amount.toString(),
        maxWinners: winners.length,
        startsAt: c.closesAt,
        endsAt: new Date(now.getTime() + 90 * 86_400_000),
        salt: "0x",
        commitment,
        status: "found",
        sponsor: "challenge",
        batch: c.id,
        createTx: tx,
      })
      .onConflictDoNothing();
    await trx
      .insert(dropFinds)
      .values(
        winners.map((player) => ({
          dropId,
          player,
          runId: randomUUID(),
          firstNearAt: now,
          lastNearAt: now,
          review: "ok",
          reviewReason: `challenge:${c.id}`,
          foundAt: now,
        })),
      )
      .onConflictDoNothing();
    await trx.update(challenges).set({ status: "paid", dropId }).where(eq(challenges.id, c.id));
  });
  console.log(`paid: drop ${dropId}, tx ${tx ?? "sent by an earlier run"}. Winners claim from the challenge card.`);
}

/**
 * A challenge nobody qualified for hands its pool to the next one: the
 * earliest challenge in the same token that closes after it. Nothing moves
 * onchain, the money never left the contract; the next pool just counts it.
 * Waits (and says so) when there is no next challenge yet.
 */
async function carryForward(c: Challenge) {
  if (c.rolledInto) return;
  const pool = BigInt((c.result as { pool?: string } | null)?.pool ?? "0");
  const [next] = await db
    .select()
    .from(challenges)
    .where(
      and(
        ne(challenges.id, c.id),
        eq(challenges.status, "open"),
        gte(challenges.closesAt, c.closesAt),
        sql`lower(${challenges.token}) = ${c.token.toLowerCase()}`,
      ),
    )
    .orderBy(asc(challenges.closesAt))
    .limit(1);
  if (!next) return console.log(`${c.id}: rolled, no next challenge to carry ${pool} into yet`);
  console.log(`${c.id}: carry ${pool} into ${next.id}`);
  if (!execute || pool <= 0n) return;
  await db.transaction(async (trx) => {
    const marked = await trx
      .update(challenges)
      .set({ rolledInto: next.id })
      .where(and(eq(challenges.id, c.id), sql`${challenges.rolledInto} is null`))
      .returning({ id: challenges.id });
    if (marked.length === 0) return;
    await trx
      .update(challenges)
      .set({ carryAmount: sql`${challenges.carryAmount} + ${pool.toString()}::numeric` })
      .where(eq(challenges.id, next.id));
  });
  await report("challenge_rolled", { challenge: c.id, into: next.id, pool: pool.toString() });
}

/** One line in the log and one event in PostHog, so a close can be checked without the VPS. */
async function report(event: string, props: Record<string, unknown>) {
  console.log(new Date().toISOString(), event, JSON.stringify(props));
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key || !execute) return;
  await fetch("https://us.i.posthog.com/capture/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      api_key: key,
      event,
      distinct_id: "challenge-settle",
      properties: { ...props, $process_person_profile: false },
    }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
}

/**
 * Close whatever is due, with nobody at the keyboard: draw each challenge
 * that has closed, pay it, carry a pool nobody won. One challenge
 * failing does not stop the others, and every failure reaches Sentry: this
 * runs unattended, and a draw that keeps failing is players waiting on a
 * prize with no one aware of it.
 */
/** How long after a challenge opens `settle` makes sure the fee recipient is its wallet. */
const FEE_RECIPIENT_WINDOW_MS = 15 * 60_000;

/**
 * The non-pool share of an entry goes to the drops contract's single
 * `feeRecipient`, set onchain for every challenge at once. Each challenge's
 * money belongs to its own wallet (old before the relayer rotation, new
 * after: `challengeDepositAddress`), so when a challenge opens the recipient
 * is pointed at that wallet. Only in the first minutes after the opening, so
 * the 30-second loop reads the chain then and not all week; never while
 * another challenge with a different wallet still takes entries.
 */
async function alignFeeRecipient(pending: Challenge[], now: Date) {
  const taking = pending.filter((c) => c.status === "open" && c.opensAt <= now && now <= c.entryClosesAt);
  const fresh = taking.filter((c) => now.getTime() - c.opensAt.getTime() < FEE_RECIPIENT_WINDOW_MS);
  if (fresh.length === 0) return;
  const wallets = new Set(taking.map((c) => challengeDepositAddress(c)?.toLowerCase() ?? ""));
  if (wallets.size !== 1) {
    console.log(new Date().toISOString(), "fee recipient left alone: challenges of different wallets take entries", [...wallets].join(","));
    return;
  }
  const want = challengeDepositAddress(fresh[0]);
  const contract = dropsAddress();
  if (!want || !contract) return;
  const current = (await pub.readContract({ address: contract, abi: CHALLENGE_ABI, functionName: "feeRecipient", authorizationList: undefined })) as Address;
  if (current.toLowerCase() === want.toLowerCase()) return;
  console.log(new Date().toISOString(), "fee recipient", current, "->", want, "for", fresh[0].id);
  const tx = await sendDropsTx(encodeFunctionData({ abi: CHALLENGE_ABI, functionName: "setFeeRecipient", args: [want] }));
  const r = await pub.waitForTransactionReceipt({ hash: tx, timeout: 90_000 });
  if (r.status !== "success") throw new Error(`setFeeRecipient reverted: ${tx}`);
  await report("challenge_fee_recipient", { challenge: fresh[0].id, from: current, to: want, tx });
}

/**
 * Failed free-week builds in a row and when the next try may run, kept in a
 * file like the sync mark: each settle pass is a new process.
 */
const freeMark = (id: string) => join(tmpdir(), `miniklaim-free-track-${id.replace(/[^a-z0-9-]/gi, "_")}`);
function freeFailures(id: string): { failures: number; nextAt: number } {
  try {
    const v = JSON.parse(readFileSync(freeMark(id), "utf8"));
    return { failures: Number(v.failures) || 0, nextAt: Number(v.nextAt) || 0 };
  } catch {
    return { failures: 0, nextAt: 0 };
  }
}

/**
 * B031: prize claims are settled from their receipts here too, not only when
 * the winner reopens their treasures. At most once every RECONCILE_EVERY_MS
 * (the mark is a file: each settle pass is a new process), so a pass with
 * nothing pending costs one query and no RPC most of the time. Reads
 * receipts and writes our rows; it sends nothing on chain.
 *
 * The mark lives as long as the container, not the process: prod runs the
 * settle loop as one long-lived container (miniklaim-challenges, `while
 * true; npm run challenges:settle; sleep 300`), so /tmp survives between
 * passes. Passes come about 5.5 min apart, so in practice this runs on every
 * pass; the mark only matters if the loop is ever run faster. A recreated
 * container starts with no mark and simply reconciles on its first pass.
 */
const RECONCILE_EVERY_MS = 5 * 60_000;
const reconcileMark = join(tmpdir(), "miniklaim-drops-reconcile");
async function reconcilePrizeClaims(now: Date) {
  let last = 0;
  try {
    last = Number(readFileSync(reconcileMark, "utf8")) || 0;
  } catch {
    last = 0;
  }
  if (now.getTime() - last < RECONCILE_EVERY_MS) return;
  writeFileSync(reconcileMark, String(now.getTime()));
  const players = await reconcilePendingClaims(db, pub);
  if (players > 0) console.log(now.toISOString(), "prize claims reconciled for", players, "players");
}

/** B060: build every closed free week not built yet (lib/freeTrack/store.ts). */
async function buildFreeWeeks(now: Date) {
  for (const c of await weeksToBuild(db, now)) {
    const mark = freeFailures(c.id);
    if (now.getTime() < mark.nextAt) continue;
    try {
      const done = await completersOf(db, c, (w) => onchainBadgeIdsHeldOrThrow(w as Address));
      await writeWeek(db, c.id, done);
      await report("free_track_week_built", { challenge: c.id, completers: done.length });
    } catch (e) {
      const failures = mark.failures + 1;
      const wait = freeBuildRetryMs(failures);
      writeFileSync(freeMark(c.id), JSON.stringify({ failures, nextAt: now.getTime() + wait }));
      await report("free_track_build_failed", {
        challenge: c.id,
        failures,
        retry_in_s: Math.round(wait / 1000),
        error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
      });
      throw e;
    }
  }
}

/**
 * B089: build this week's league groups, once, here in the settle loop (its
 * own process and pool) right after Monday 00:00Z, so no player read waits
 * on the build. A pass that finds the week built costs one indexed select; a
 * pass that finds another build running moves on (try-lock, no wait).
 */
async function buildLeagueWeek(now: Date) {
  const { ensureWeek } = await import("../lib/league/buildWeek");
  const { weekStartOf } = await import("../lib/league/rules");
  const week = weekStartOf(now);
  const started = Date.now();
  const built = await ensureWeek(week, { wait: false, database: db });
  if (built) await report("league_week_built", { week, ms: Date.now() - started });
}

/** Rebuild the rank snapshot the profile reads (counts and time only). */
async function buildRanks() {
  const { buildRankSnapshot } = await import("../lib/rankSnapshot");
  const started = Date.now();
  const groups = await buildRankSnapshot(db);
  console.log("rank snapshot built", JSON.stringify({ groups, ms: Date.now() - started }));
}

/**
 * The /stats payload the app reads (lib/stats/analytics), when its row is
 * 15 minutes old or missing: about 22 aggregates, 2 at a time, on this
 * process's pool instead of the app's.
 */
async function buildStats() {
  const { writeAnalyticsSnapshot } = await import("../lib/stats/analytics");
  const started = Date.now();
  if (await writeAnalyticsSnapshot(db)) {
    console.log("stats snapshot built", JSON.stringify({ ms: Date.now() - started }));
  }
}

async function settle() {
  Sentry.init({ dsn: process.env.NEXT_PUBLIC_SENTRY_DSN, enabled: Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN) && execute });
  const pending = await db
    .select()
    .from(challenges)
    .where(inArray(challenges.status, ["open", "closed", "rolled"]))
    .orderBy(asc(challenges.closesAt));
  // Runs every 30 seconds: with nothing closed it must cost one query and no RPC.
  const now = new Date();
  if (execute) {
    // First: a Monday draw can take minutes, and the leagues wait on this.
    // Never fatal: the next pass tries again, and `league:build --write` can.
    await buildLeagueWeek(now).catch((e) => {
      console.log("league build failed", e instanceof Error ? e.message : e);
      Sentry.captureException(e, { tags: { area: "challenge-settle", step: "league-build" } });
    });
    for (const c of pending) {
      if (c.status !== "open") continue;
      // Never fatal: without it the draw reads the whole week itself.
      await presync(c, now).catch((e) => console.log("presync failed", c.id, e instanceof Error ? e.message : e));
    }
    // B060: write the free week's completers once it closed. Never fatal:
    // the next pass tries again, and scripts/free-track.ts build can too.
    await buildFreeWeeks(now).catch((e) => {
      console.log("free track build failed", e instanceof Error ? e.message : e);
      Sentry.captureException(e, { tags: { area: "challenge-settle", step: "free-track" } });
    });
    // B031: never fatal; the next due pass tries again.
    await reconcilePrizeClaims(now).catch((e) => {
      console.log("prize claim reconcile failed", e instanceof Error ? e.message : e);
      Sentry.captureException(e, { tags: { area: "challenge-settle", step: "prize-reconcile" } });
    });
    // Never fatal either: the next pass, 30 seconds later, tries again.
    await alignFeeRecipient(pending, now).catch((e) => {
      console.log("fee recipient failed", e instanceof Error ? e.message : e);
      Sentry.captureException(e, { tags: { area: "challenge-settle", step: "fee-recipient" } });
    });
    // The profile's rank reads this snapshot (lib/rankSnapshot). Not on a
    // pass that draws or pays: those go first, and the next pass builds it.
    // Never fatal: a snapshot past its age makes the profile rank live.
    if (!pending.some((c) => c.status !== "open" || now >= c.closesAt)) {
      await buildRanks().catch((e) => {
        console.log("rank snapshot failed", e instanceof Error ? e.message : e);
        Sentry.captureException(e, { tags: { area: "challenge-settle", step: "rank-snapshot" } });
      });
      // Same rule: /stats builds live only while the row is missing.
      await buildStats().catch((e) => {
        console.log("stats snapshot failed", e instanceof Error ? e.message : e);
        Sentry.captureException(e, { tags: { area: "challenge-settle", step: "stats-snapshot" } });
      });
    }
  }
  const due = pending.filter((c) => c.status !== "open" || now >= c.closesAt);
  if (due.length === 0) return;
  const head = await pub.getBlock();
  let failed = false;
  for (const c of due) {
    let step = "draw";
    try {
      if (c.status === "open") {
        // The chain's clock, not ours: the seed block has to be mined.
        if (head.timestamp < BigInt(Math.ceil(c.closesAt.getTime() / 1000))) continue;
        await draw(c.id);
        if (!execute) continue;
        const r = (await load(c.id)).result as { entrants: number; qualified: string[]; winners: string[]; perWinner: string };
        await report("challenge_drawn", {
          challenge: c.id,
          entrants: r.entrants,
          qualified: r.qualified.length,
          winners: r.winners.length,
          per_winner: r.perWinner,
        });
      }
      const now = await load(c.id);
      if (now.status === "closed") {
        step = "payout";
        await payout(c.id);
        if (execute) await report("challenge_paid", { challenge: c.id, drop: (await load(c.id)).dropId });
      } else if (now.status === "rolled") {
        step = "carry";
        await carryForward(now);
      }
    } catch (e) {
      failed = true;
      const message = e instanceof Error ? e.message : String(e);
      await report("challenge_settle_failed", { challenge: c.id, step, error: message.slice(0, 300) });
      Sentry.captureException(e, { tags: { area: "challenge-settle", challenge: c.id, step } });
    }
  }
  await Sentry.flush(5000);
  if (failed) process.exitCode = 1;
}

async function main() {
  switch (cmd) {
    case "create":
      return create();
    case "list":
      return list();
    case "register":
      return register(arg);
    case "fee-recipient":
      return setFeeRecipient(arg);
    case "sync":
      return sync(arg);
    case "draw":
      return draw(arg);
    case "payout":
      return payout(arg);
    case "settle":
      return settle();
    default:
      console.log("usage: create ... | list | sync <id> | draw <id> [--preview] | payout <id> | settle  [--execute]");
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  // Both pools, or the process never exits. The lib/ helpers this script
  // calls (addressesForPlayer and friends) use lib/db's own pool, whose idle
  // connections stay open forever: a dry draw of w50 on 24 Dec 2026 printed
  // its result and then sat on four open Postgres sockets until killed. The
  // settle loop is `settle; sleep 300`, so a pass that never exits stops
  // every later pass until the container restarts.
  .finally(() => Promise.all([client.end(), appPool.end()]));
