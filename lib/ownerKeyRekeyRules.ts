import { createHash, timingSafeEqual } from "node:crypto";
import { keccak256, toBytes, type Hex } from "viem";

/**
 * Pure rules for re-keying a wallet by proving it onchain (B063, approved by
 * the owner on 21 Dec 2026). No I/O; lib/ownerKeyRekey.ts does the reads.
 *
 * A phone that lost its owner key, or never got one, cannot rename or link.
 * It proves the wallet instead with a 0-value tx from that wallet to the
 * link verifier, whose calldata names a one-time challenge the server gave
 * out. The tx is public, so the challenge also carries the hash of a secret
 * the phone keeps until it asks for the key: someone who copies the tx hash
 * from the chain still cannot collect the key.
 */

/** How long a challenge stays open, for the tx and for the redeem. */
export const REKEY_CHALLENGE_TTL_MS = 10 * 60_000;
/**
 * How long after expires_at a redeem is still taken, when the tx itself landed
 * inside the challenge window (rekeyTxMiss). MiniPay can take minutes to mine
 * a tx, and the player has already paid its fee by then (T&S, B063b note a).
 */
export const REKEY_REDEEM_GRACE_MS = 5 * 60_000;
/** Unused challenges are deleted, and every challenge's IP cleared, after this. */
export const REKEY_CHALLENGE_KEEP_DAYS = 30;
/** Clock skew allowed between the chain's block time and ours. */
export const REKEY_CLOCK_SKEW_MS = 60_000;
/** Successful re-keys per wallet per day. */
export const REKEY_MAX_PER_DAY = 3;
/** Open challenges per wallet per hour: generous, so a stranger spamming an
 * address cannot lock its owner out. The real limit is per IP. */
export const REKEY_CHALLENGES_PER_ADDRESS_HOUR = 30;
/** Challenges per IP per hour. */
export const REKEY_CHALLENGES_PER_IP_HOUR = 10;

/**
 * The calldata the wallet must send: bound to the chain, the wallet and the
 * challenge, and prefixed so it cannot be read as a link code's keccak256.
 */
export function rekeyPayload(chainId: number, address: string, challengeId: string): Hex {
  return keccak256(
    toBytes(`miniklaim-rekey:${chainId}:${address.toLowerCase()}:${challengeId}`),
  );
}

/** sha256 hex of the phone's secret, as stored with the challenge. */
export function hashRekeySecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function rekeySecretMatches(storedHash: string, secret: unknown): boolean {
  if (typeof secret !== "string" || secret.length < 32 || secret.length > 200) return false;
  const a = Buffer.from(storedHash, "hex");
  const b = Buffer.from(hashRekeySecret(secret), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A secret hash as the client sends it: 64 lowercase hex characters. */
export function isSecretHash(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

export type RekeyTxMiss =
  | "tx-failed"
  | "tx-wrong-sender"
  | "tx-not-verifier"
  | "tx-wrong-data"
  | "tx-wrong-chain"
  | "tx-not-zero"
  | "tx-too-early"
  | "tx-too-late";

/**
 * Whether the tx read from the chain proves the challenge. Null when it does.
 * `verifiers` are the addresses the tx may go to (the link verifier and the
 * relayer addresses, as the link redeem accepts).
 */
export function rekeyTxMiss(args: {
  receiptStatus: "success" | "reverted";
  tx: { from: string; to: string | null; input: string; value: bigint; chainId?: number };
  blockTimeMs: number;
  chainId: number;
  address: string;
  challengeId: string;
  challengeCreatedAt: Date;
  challengeExpiresAt: Date;
  verifiers: string[];
}): RekeyTxMiss | null {
  if (args.receiptStatus !== "success") return "tx-failed";
  if (args.tx.from.toLowerCase() !== args.address.toLowerCase()) return "tx-wrong-sender";
  const to = args.tx.to?.toLowerCase();
  if (!to || !args.verifiers.some((v) => v.toLowerCase() === to)) return "tx-not-verifier";
  if (args.tx.chainId !== undefined && args.tx.chainId !== args.chainId) return "tx-wrong-chain";
  if (args.tx.value !== BigInt(0)) return "tx-not-zero";
  // The client may append an ERC-8021 attribution suffix, as with the link
  // tx, so match the payload as a prefix. It is a 32-byte hash of the
  // challenge, so a prefix match cannot be had without it.
  const payload = rekeyPayload(args.chainId, args.address, args.challengeId).toLowerCase();
  if (!args.tx.input.toLowerCase().startsWith(payload)) return "tx-wrong-data";
  if (args.blockTimeMs < args.challengeCreatedAt.getTime() - REKEY_CLOCK_SKEW_MS) {
    return "tx-too-early";
  }
  if (args.blockTimeMs > args.challengeExpiresAt.getTime() + REKEY_CLOCK_SKEW_MS) {
    return "tx-too-late";
  }
  return null;
}
