import { and, count, eq, gt, isNotNull, sql } from "drizzle-orm";
import {
  BlockNotFoundError,
  createPublicClient,
  http,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  type Hex,
  type PublicClient,
} from "viem";
import { db } from "@/lib/db";
import { ownerKeyChallenges, users } from "@/lib/db/schema";
import { createLogger } from "@/lib/logger";
import { getChain, type ChainKey } from "@/lib/onchain/chains";
import { signerAddresses } from "@/lib/onchain/signer";
import { hashOwnerKey, newOwnerKey } from "@/lib/ownerKeyRules";
import {
  REKEY_CHALLENGE_TTL_MS,
  REKEY_CHALLENGES_PER_ADDRESS_HOUR,
  REKEY_CHALLENGES_PER_IP_HOUR,
  REKEY_MAX_PER_DAY,
  REKEY_REDEEM_GRACE_MS,
  rekeyPayload,
  rekeySecretMatches,
  rekeyTxMiss,
  type RekeyTxMiss,
} from "@/lib/ownerKeyRekeyRules";

const log = createLogger("ownerKey:rekey");

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/** Chains a wallet can be re-keyed on. Celo only for now: on Soneium the
 * sender of a smart-account tx is not the player's address. */
const REKEY_CHAINS: ChainKey[] = ["celo", "celoSepolia"];

export function rekeyChainAllowed(chainKey: ChainKey): boolean {
  return REKEY_CHAINS.includes(chainKey);
}

export type ChallengeResult =
  | {
      ok: true;
      challengeId: string;
      payload: Hex;
      verifier: string;
      chainId: number;
      expiresAt: string;
    }
  | { ok: false; reason: "rate-limited" | "chain-not-supported" };

/** Hand out a challenge for this wallet. The secret's hash binds it to the
 * phone that asked. */
export async function createRekeyChallenge(args: {
  address: string;
  chainKey: ChainKey;
  secretHash: string;
  ip: string;
  now?: Date;
}): Promise<ChallengeResult> {
  if (!rekeyChainAllowed(args.chainKey)) return { ok: false, reason: "chain-not-supported" };
  const now = args.now ?? new Date();
  const lower = args.address.toLowerCase();
  const hourAgo = new Date(now.getTime() - HOUR_MS);
  const [byIp] = await db
    .select({ n: count() })
    .from(ownerKeyChallenges)
    .where(and(eq(ownerKeyChallenges.ip, args.ip), gt(ownerKeyChallenges.createdAt, hourAgo)));
  const [byAddress] = await db
    .select({ n: count() })
    .from(ownerKeyChallenges)
    .where(and(eq(ownerKeyChallenges.address, lower), gt(ownerKeyChallenges.createdAt, hourAgo)));
  if (
    (byIp?.n ?? 0) >= REKEY_CHALLENGES_PER_IP_HOUR ||
    (byAddress?.n ?? 0) >= REKEY_CHALLENGES_PER_ADDRESS_HOUR
  ) {
    log.warn("rekey challenge rate limited", {
      address: lower,
      byIp: byIp?.n ?? 0,
      byAddress: byAddress?.n ?? 0,
    });
    return { ok: false, reason: "rate-limited" };
  }
  const chain = getChain(args.chainKey);
  const expiresAt = new Date(now.getTime() + REKEY_CHALLENGE_TTL_MS);
  const [row] = await db
    .insert(ownerKeyChallenges)
    .values({
      address: lower,
      chainId: chain.chainId,
      secretHash: args.secretHash,
      ip: args.ip,
      createdAt: now,
      expiresAt,
    })
    .returning({ id: ownerKeyChallenges.id });
  return {
    ok: true,
    challengeId: row.id,
    payload: rekeyPayload(chain.chainId, lower, row.id),
    verifier: chain.linkVerifier,
    chainId: chain.chainId,
    expiresAt: expiresAt.toISOString(),
  };
}

export type RekeyResult =
  | { ok: true; key: string; hadKey: boolean }
  | {
      ok: false;
      reason:
        | "bad-challenge"
        | "bad-secret"
        | "tx-pending"
        | "too-many"
        | "chain-not-supported"
        | RekeyTxMiss;
    };

/** What the chain says about a tx. Injected in tests. */
export type ChainReader = (
  chainKey: ChainKey,
  txHash: Hex,
) => Promise<{
  receiptStatus: "success" | "reverted";
  tx: { from: string; to: string | null; input: string; value: bigint; chainId?: number };
  blockTimeMs: number;
} | null>;

/** The RPC calls readChainTxFrom makes. Injected in tests. */
export type TxClient = Pick<PublicClient, "getTransactionReceipt" | "getTransaction" | "getBlock">;

/** The RPC's "no such tx, receipt or block (yet)", as viem reports it. */
function isNotFound(err: unknown): boolean {
  return (
    err instanceof TransactionReceiptNotFoundError ||
    err instanceof TransactionNotFoundError ||
    err instanceof BlockNotFoundError
  );
}

function notFoundAsNull(err: unknown): null {
  if (isNotFound(err)) return null;
  throw err;
}

/** Reads the tx, its receipt and its block from the server's own RPC. */
export const readChainTx: ChainReader = async (chainKey, txHash) => {
  const chain = getChain(chainKey);
  const client = createPublicClient({ chain: chain.chain, transport: http() });
  return readChainTxFrom(client, txHash);
};

/**
 * null when the chain cannot show the whole picture yet: no receipt, no tx,
 * or (B086) a receipt whose block the RPC node does not serve yet. A load
 * balanced RPC can hand out the receipt from one node and miss the block on
 * the next; that used to throw BlockNotFoundError and answer 500. null makes
 * the route answer tx-pending, and the phone asks again. Any other RPC error
 * throws: a dead node is an error, not "pending".
 */
export async function readChainTxFrom(client: TxClient, txHash: Hex) {
  // Only "not there yet" is null. Any other RPC failure throws, so it is
  // seen as an error instead of making the phone retry forever.
  const [receipt, tx] = await Promise.all([
    client.getTransactionReceipt({ hash: txHash }).catch(notFoundAsNull),
    client.getTransaction({ hash: txHash }).catch(notFoundAsNull),
  ]);
  if (!receipt || !tx) return null;
  let block: { timestamp: bigint };
  try {
    block = await client.getBlock({ blockNumber: receipt.blockNumber });
  } catch (err) {
    if (!isNotFound(err)) throw err;
    log.warn("rekey block not served yet", {
      txHash,
      blockNumber: receipt.blockNumber.toString(),
    });
    return null;
  }
  return {
    receiptStatus: receipt.status,
    tx: {
      from: tx.from,
      to: tx.to ?? null,
      input: tx.input,
      value: tx.value,
      chainId: tx.chainId,
    },
    blockTimeMs: Number(block.timestamp) * 1000,
  };
};

/**
 * Check the tx against the challenge and, when it proves the wallet, issue a
 * new owner key, replacing the old one. The challenge is spent in the same
 * transaction as the key change, so it works once.
 */
export async function redeemRekey(args: {
  address: string;
  chainKey: ChainKey;
  challengeId: string;
  secret: unknown;
  txHash: Hex;
  readTx?: ChainReader;
}): Promise<RekeyResult> {
  if (!rekeyChainAllowed(args.chainKey)) return { ok: false, reason: "chain-not-supported" };
  const lower = args.address.toLowerCase();
  const chain = getChain(args.chainKey);
  const [challenge] = await db
    .select()
    .from(ownerKeyChallenges)
    .where(
      and(
        eq(ownerKeyChallenges.id, args.challengeId),
        eq(ownerKeyChallenges.address, lower),
        eq(ownerKeyChallenges.chainId, chain.chainId),
      ),
    )
    .limit(1);
  // A tx sent in time but mined late is still taken for REKEY_REDEEM_GRACE_MS;
  // rekeyTxMiss below refuses a tx whose block is outside the window.
  if (
    !challenge ||
    challenge.usedAt ||
    challenge.expiresAt.getTime() + REKEY_REDEEM_GRACE_MS <= Date.now()
  ) {
    return { ok: false, reason: "bad-challenge" };
  }
  if (!rekeySecretMatches(challenge.secretHash, args.secret)) {
    return { ok: false, reason: "bad-secret" };
  }

  const onChain = await (args.readTx ?? readChainTx)(args.chainKey, args.txHash);
  if (!onChain) return { ok: false, reason: "tx-pending" };
  const miss = rekeyTxMiss({
    ...onChain,
    chainId: chain.chainId,
    address: lower,
    challengeId: challenge.id,
    challengeCreatedAt: challenge.createdAt,
    challengeExpiresAt: challenge.expiresAt,
    verifiers: [chain.linkVerifier, ...signerAddresses()],
  });
  if (miss) {
    log.warn("rekey tx refused", { address: lower, reason: miss, txHash: args.txHash });
    return { ok: false, reason: miss };
  }

  const key = newOwnerKey();
  const outcome = await db.transaction(async (tx) => {
    // Lock the wallet's row so two challenges redeemed at once count
    // against the same daily cap.
    await tx.insert(users).values({ address: lower }).onConflictDoNothing();
    const [user] = await tx
      .select({ ownerKeyHash: users.ownerKeyHash })
      .from(users)
      .where(eq(users.address, lower))
      .for("update");
    const [today] = await tx
      .select({ n: count() })
      .from(ownerKeyChallenges)
      .where(
        and(
          eq(ownerKeyChallenges.address, lower),
          isNotNull(ownerKeyChallenges.usedAt),
          gt(ownerKeyChallenges.usedAt, new Date(Date.now() - DAY_MS)),
        ),
      );
    if ((today?.n ?? 0) >= REKEY_MAX_PER_DAY) return "too-many" as const;
    const hadKey = !!user?.ownerKeyHash;
    const spent = await tx
      .update(ownerKeyChallenges)
      .set({ usedAt: sql`now()`, txHash: args.txHash.toLowerCase(), hadKey })
      .where(
        and(
          eq(ownerKeyChallenges.id, challenge.id),
          sql`${ownerKeyChallenges.usedAt} is null`,
          sql`${ownerKeyChallenges.expiresAt} + make_interval(secs => ${REKEY_REDEEM_GRACE_MS / 1000}) > now()`,
        ),
      )
      .returning({ id: ownerKeyChallenges.id });
    if (spent.length === 0) return "bad-challenge" as const;
    await tx
      .update(users)
      .set({ ownerKeyHash: hashOwnerKey(key), ownerKeyAt: new Date() })
      .where(eq(users.address, lower));
    return { hadKey };
  });
  if (outcome === "too-many" || outcome === "bad-challenge") {
    log.warn("rekey refused", { address: lower, reason: outcome });
    return { ok: false, reason: outcome };
  }
  // At warn so every re-key reaches the production log and Sentry's
  // breadcrumbs; Trust and Safety watches repeats (B063).
  log.warn("owner_key_rekeyed", {
    address: lower,
    chain: args.chainKey,
    had_key: outcome.hadKey,
    txHash: args.txHash,
  });
  return { ok: true, key, hadKey: outcome.hadKey };
}
