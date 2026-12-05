import { createLogger } from "@/lib/logger";
import { type Address, type Hex, getAddress, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const log = createLogger("onchain:signer");

let _signerPk: Hex | null = null;
let _validated = false;

function isKeyShape(raw: string): boolean {
  return raw.startsWith("0x") && raw.length === 66;
}

/** The primary key: it signs every voucher and sends first. */
export function getSignerKey(): Hex {
  if (_validated) return _signerPk!;

  const raw = process.env.SERVER_SIGNER_PRIVATE_KEY;

  if (!raw) {
    log.error("SERVER_SIGNER_PRIVATE_KEY not set");
    throw new Error("Server signer not configured");
  }

  if (!isKeyShape(raw)) {
    log.error("SERVER_SIGNER_PRIVATE_KEY invalid format");
    throw new Error("Invalid server signer key format");
  }

  _signerPk = raw as Hex;
  _validated = true;
  log.info("Server signer configured");

  return _signerPk;
}

export function isSignerConfigured(): boolean {
  try {
    getSignerKey();
    return true;
  } catch {
    return false;
  }
}

/**
 * The previous relayer key, kept after a rotation. It holds the same roles on
 * every contract, so a relayer send the primary cannot pay for (no gas, no
 * role) is sent again from it, and the challenges created before the rotation
 * keep their money with it (`challengeWalletAddress`). Null when unset, badly
 * formed, or the same key as the primary.
 */
export function getFallbackSignerKey(): Hex | null {
  const raw = process.env.SERVER_SIGNER_FALLBACK_PRIVATE_KEY?.trim();
  if (!raw) return null;
  if (!isKeyShape(raw)) {
    log.error("SERVER_SIGNER_FALLBACK_PRIVATE_KEY invalid format");
    return null;
  }
  if (isSignerConfigured() && raw.toLowerCase() === getSignerKey().toLowerCase()) return null;
  return raw as Hex;
}

/** Primary first, then the fallback when there is one. */
export function signerKeys(): Hex[] {
  const keys: Hex[] = [];
  if (isSignerConfigured()) keys.push(getSignerKey());
  const fallback = getFallbackSignerKey();
  if (fallback) keys.push(fallback);
  return keys;
}

/** Addresses of `signerKeys()`, same order. */
export function signerAddresses(): Address[] {
  return signerKeys().map((k) => privateKeyToAccount(k).address);
}

/** The configured key that controls `address`, or null. */
export function keyForAddress(address: Address): Hex | null {
  const want = address.toLowerCase();
  return signerKeys().find((k) => privateKeyToAccount(k).address.toLowerCase() === want) ?? null;
}

/**
 * When the relayer key was rotated (`SIGNER_ROTATED_AT`, ISO time). Null when
 * unset or unreadable.
 */
export function signerRotatedAt(): Date | null {
  const raw = process.env.SIGNER_ROTATED_AT?.trim();
  if (!raw) return null;
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) {
    log.error("SIGNER_ROTATED_AT is not a date", { raw });
    return null;
  }
  return at;
}

/**
 * The wallet a challenge's money belongs to: legacy entry transfers land
 * there and its payout tops the contract up from there.
 *
 * `CHALLENGE_DEPOSIT_ADDRESS` wins for every challenge when set. Otherwise a
 * challenge created before `SIGNER_ROTATED_AT` stays with the fallback (old)
 * wallet and every later one goes to the primary. Without a rotation it is
 * the primary, as before. Null when no signer is configured.
 */
export function challengeWalletAddress(createdAt: Date): Address | null {
  const override = process.env.CHALLENGE_DEPOSIT_ADDRESS?.trim();
  if (override && isAddress(override)) return getAddress(override);
  if (!isSignerConfigured()) return null;
  const rotatedAt = signerRotatedAt();
  const fallback = getFallbackSignerKey();
  if (rotatedAt && fallback && createdAt.getTime() < rotatedAt.getTime()) {
    return privateKeyToAccount(fallback).address;
  }
  return privateKeyToAccount(getSignerKey()).address;
}
