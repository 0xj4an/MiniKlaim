import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import type { Address } from "viem";
import { db } from "@/lib/db";
import { hexes, runs } from "@/lib/db/schema";
import { msFromEnv, TIMED_OUT, withDeadline } from "@/lib/deadline";
import { createLogger } from "@/lib/logger";
import { computeEligibleBadgeIds } from "@/lib/onchain/badgeEligibility";
import { BadgeHoldingsUnavailable } from "@/lib/onchain/badgeHoldings";
import { badgeIdsHeldByPlayerAnyChain } from "@/lib/onchain/playerHeldBadges";
import { type ChainKey, parseChainKey } from "@/lib/onchain/chains";
import { signClaimAllVoucher } from "@/lib/onchain/claimAllVoucher";
import { inFlightH3Ids, settlePendingSponsorTxs } from "@/lib/onchain/sponsorPending";

const log = createLogger("api:runs:claimAllVoucher");

export const dynamic = "force-dynamic";

/**
 * The most this route holds a request (B084). On 22 Dec 2026 it answered a
 * 200 after 48 s, when the phone had long given up. Past this it answers
 * 202 { status: "pending", retryAfter } and the client asks again.
 */
const routeBudgetMs = () => msFromEnv("VOUCHER_ROUTE_BUDGET_MS", 10_000);
/**
 * The most the badge part (lifetime stats, holdings on every badge chain) may
 * take. Past this the voucher settles the run's blocks only; its badges come
 * with a later claim, as when a chain's holdings cannot be read.
 */
const badgeBudgetMs = () => msFromEnv("VOUCHER_BADGE_BUDGET_MS", 6_000);
/** Seconds the client waits before asking again after a 202. */
const RETRY_AFTER_S = 3;
/** How long a finished voucher waits for the client's next ask. */
const KEEP_RESULT_MS = 30_000;
/**
 * A job older than this is dropped and the next ask starts afresh, so work
 * that never finishes (a hung RPC or query) cannot answer 202 forever.
 */
const jobMaxAgeMs = () => msFromEnv("VOUCHER_JOB_MAX_AGE_MS", 60_000);

/** h3Ids: the blocks a 200 voucher settles, to check it is still current. */
type Answer = { status: number; body: unknown; h3Ids?: string[] };
type Job = { work: Promise<Answer>; startedAt: number };

/**
 * Voucher work per run and chain, shared by the first ask and its retries, so
 * a retry picks up the same work instead of starting it again.
 */
const jobs = new Map<string, Job>();

/**
 * Issue the single EIP-712 voucher that settles a whole run through
 * MiniKlaimClaimRouter: this run's hexes plus every badge the player has earned
 * but does not hold yet, in one `claimAll` tx and therefore one wallet approval.
 *
 * MiniPay exposes a plain EIP-1193 provider with no EIP-5792, so bundling has to
 * happen in a contract rather than in the wallet.
 *
 * Returns 409 when there is nothing to settle and 503 when the router is not
 * deployed on this chain; the client falls back to the two-tx path on 503.
 * Returns 202 { status: "pending", retryAfter } when the voucher is not ready
 * within the route's budget: asking again is safe (same work, and the nonce
 * is deterministic) and answers the voucher once it is ready.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const chainKey = parseChainKey(
    new URL(request.url).searchParams.get("chain"),
  );

  const key = `${id}:${chainKey}`;
  let job = jobs.get(key);
  if (job && Date.now() - job.startedAt > jobMaxAgeMs()) {
    log.warn("claimAll voucher job dropped: too old", { runId: id, ageMs: Date.now() - job.startedAt });
    jobs.delete(key);
    job = undefined;
  }
  // A job this ask did not start may have finished while the sponsor (or the
  // player's own tx) settled some of its blocks: checked below before use.
  const inherited = !!job;
  if (!job) job = startJob(key, id, chainKey);

  let answer = await withDeadline(job.work, routeBudgetMs());
  if (answer !== TIMED_OUT && inherited && answer.status === 200 && !(await stillUnminted(id, answer.h3Ids ?? []))) {
    // Handing it out would send blocks already on chain: they would count
    // twice and the player would pay for them. Build it again.
    log.info("claimAll voucher stale, rebuilding", { runId: id });
    if (jobs.get(key) === job) jobs.delete(key);
    job = startJob(key, id, chainKey);
    answer = await withDeadline(job.work, routeBudgetMs());
  }
  if (answer === TIMED_OUT) {
    log.warn("claimAll voucher pending", { runId: id, chainKey });
    return NextResponse.json(
      { status: "pending", retryAfter: RETRY_AFTER_S },
      { status: 202, headers: { "Retry-After": String(RETRY_AFTER_S) } },
    );
  }
  // Handed out: the next ask builds afresh (a new badge may have been earned).
  if (jobs.get(key) === job) jobs.delete(key);
  return NextResponse.json(answer.body, { status: answer.status });
}

function startJob(key: string, id: string, chainKey: ChainKey): Job {
  const job: Job = { work: buildVoucher(id, chainKey), startedAt: Date.now() };
  jobs.set(key, job);
  const forget = () => setTimeout(() => jobs.get(key) === job && jobs.delete(key), KEEP_RESULT_MS);
  job.work.then(
    (answer) => {
      const ms = Date.now() - job.startedAt;
      if (ms > routeBudgetMs()) log.warn("claimAll voucher over budget", { runId: id, ms, status: answer.status });
      forget();
    },
    () => {
      if (jobs.get(key) === job) jobs.delete(key);
    },
  );
  return job;
}

/**
 * The run's blocks a voucher may carry: not minted, and not in a relayer tx
 * already sent (B082). A sponsor tx whose wait was cut short is settled from
 * its receipt first; one still in flight keeps its blocks out of the
 * voucher, or the player would pay to record them a second time.
 */
async function claimableH3Ids(id: string): Promise<string[]> {
  await settlePendingSponsorTxs(db, { runId: id }).catch((e: unknown) =>
    log.warn("pending sponsor txs not settled", {
      runId: id,
      error: e instanceof Error ? e.message.slice(0, 160) : String(e),
    }),
  );
  const [rows, flight] = await Promise.all([
    db
      .select({ h3Id: hexes.h3Id })
      .from(hexes)
      .where(and(eq(hexes.runId, id), isNull(hexes.mintedAt))),
    inFlightH3Ids(db, id),
  ]);
  return rows.map((r) => r.h3Id).filter((h) => !flight.ids.has(h));
}

/** Whether the run's claimable blocks are still exactly these. */
async function stillUnminted(id: string, h3Ids: string[]): Promise<boolean> {
  const rows = await claimableH3Ids(id);
  if (rows.length !== h3Ids.length) return false;
  const now = new Set(rows);
  return h3Ids.every((h) => now.has(h));
}

async function buildVoucher(id: string, chainKey: ChainKey): Promise<Answer> {
  const [run] = await db
    .select({ userAddress: runs.userAddress })
    .from(runs)
    .where(eq(runs.id, id))
    .limit(1);

  if (!run) {
    return { status: 404, body: { error: "run not found" } };
  }

  const player = run.userAddress as Address;

  // Only hexes not yet settled. Hexes v2 records rather than tracking each id,
  // so resending a settled hex would count it twice in the on-chain metrics.
  const hexesRead = claimableH3Ids(id);
  const badgesRead = withDeadline(badgesToOffer(id, player, chainKey), badgeBudgetMs());
  const [h3Ids, badges] = await Promise.all([hexesRead, badgesRead]);
  let badgeIds: bigint[];
  if (badges === TIMED_OUT) {
    // The run's blocks still settle now; its badges wait for a later claim.
    log.warn("claimAll voucher without badges: badge read over budget", {
      runId: id,
      chainKey,
      budgetMs: badgeBudgetMs(),
    });
    badgeIds = [];
  } else {
    badgeIds = badges;
  }

  if (h3Ids.length === 0 && badgeIds.length === 0) {
    return { status: 409, body: { error: "nothing to claim" } };
  }

  const result = await signClaimAllVoucher(
    player,
    h3Ids,
    badgeIds,
    id,
    chainKey,
  );
  if (result.ok !== true) {
    log.warn("claimAll voucher not issued", {
      runId: id,
      reason: result.reason,
    });
    return { status: 503, body: { error: "voucher unavailable", reason: result.reason } };
  }

  return { status: 200, body: result.voucher, h3Ids };
}

/**
 * Badges the player has earned and does not hold. Held means on any linked
 * wallet, not only this address: mintBatch only skips the address in the tx,
 * so a badge already on the player's other wallet would be offered again
 * here. Other chains count too: a badge is minted once, on one chain.
 */
async function badgesToOffer(id: string, player: Address, chainKey: ChainKey): Promise<bigint[]> {
  const eligible = await computeEligibleBadgeIds(player);
  try {
    const held = new Set(await badgeIdsHeldByPlayerAnyChain(player, chainKey));
    return eligible.filter((b) => !held.has(Number(b)));
  } catch (e) {
    if (!(e instanceof BadgeHoldingsUnavailable)) throw e;
    // The run's blocks still settle; its badges wait for a later claim,
    // when the other chain can be read again.
    log.warn("claimAll voucher without badges: holdings unreadable", {
      runId: id,
      chainKey,
      unreadable: e.chainKey,
    });
    return [];
  }
}
