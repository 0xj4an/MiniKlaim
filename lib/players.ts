import { randomBytes } from "node:crypto";
import { and, eq, gt, inArray } from "drizzle-orm";
import {
  createPublicClient,
  http,
  keccak256,
  toBytes,
  type Address,
  type Hex,
} from "viem";
import { db } from "@/lib/db";
import { linkCodes, playerWallets, players, users } from "@/lib/db/schema";
import { type ChainKey, getChain } from "@/lib/onchain/chains";
import { signerAddresses } from "@/lib/onchain/signer";
import { createLogger } from "@/lib/logger";
import { rekeyLeagueQuietly } from "@/lib/league/rekey";
import { mergeCrewInto } from "@/lib/crew/merge";

const log = createLogger("players");

/**
 * Resolve the player id for a wallet, creating a fresh player on first sight.
 * Each (address, chainId) maps to exactly one player; linking moves a wallet
 * onto an existing player so identity (username) is shared across chains.
 */
export async function ensurePlayer(
  address: string,
  chainId: number,
): Promise<string> {
  const lower = address.toLowerCase();
  const [w] = await db
    .select({ playerId: playerWallets.playerId })
    .from(playerWallets)
    .where(and(eq(playerWallets.address, lower), eq(playerWallets.chainId, chainId)))
    .limit(1);
  if (w) return w.playerId;

  const [p] = await db.insert(players).values({}).returning({ id: players.id });
  const added = await db
    .insert(playerWallets)
    .values({ address: lower, chainId, playerId: p.id, isPrimary: true })
    .onConflictDoNothing()
    .returning({ address: playerWallets.address });
  // The wallet's league rows were under its address until now.
  if (added.length > 0) await rekeyLeagueQuietly([lower], p.id);
  return p.id;
}

/**
 * Shared username for a wallet, resolved through its player to whichever linked
 * wallet has a username set in `users` (primary first). Lets a linked Soneium
 * smart account inherit the name set on the Celo wallet. Null if none set.
 */
export async function usernameForAddress(
  address: string,
  chainId: number,
): Promise<string | null> {
  const lower = address.toLowerCase();
  const [w] = await db
    .select({ playerId: playerWallets.playerId })
    .from(playerWallets)
    .where(and(eq(playerWallets.address, lower), eq(playerWallets.chainId, chainId)))
    .limit(1);
  if (!w) return null;
  const rows = await db
    .select({ username: users.username, isPrimary: playerWallets.isPrimary })
    .from(playerWallets)
    .innerJoin(users, eq(users.address, playerWallets.address))
    .where(eq(playerWallets.playerId, w.playerId));
  const sorted = rows.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  for (const r of sorted) if (r.username) return r.username;
  return null;
}

/** All wallets (address + chain) attached to a wallet's player. */
export async function walletsForAddress(
  address: string,
  chainId: number,
): Promise<{ address: string; chainId: number }[]> {
  const lower = address.toLowerCase();
  const [w] = await db
    .select({ playerId: playerWallets.playerId })
    .from(playerWallets)
    .where(and(eq(playerWallets.address, lower), eq(playerWallets.chainId, chainId)))
    .limit(1);
  if (!w) return [];
  return db
    .select({ address: playerWallets.address, chainId: playerWallets.chainId })
    .from(playerWallets)
    .where(eq(playerWallets.playerId, w.playerId));
}

/**
 * All distinct wallet addresses attached to this address's player, across
 * every chain. Chain-agnostic: for aggregated reads (stats, runs, badges,
 * leaderboard) where we want the combined view over ALL linked wallets.
 * Falls back to `[address]` if the wallet has no player yet.
 */
export async function addressesForPlayer(address: string): Promise<string[]> {
  const lower = address.toLowerCase();
  // One round trip: the player's id is looked up inside the query. It ran
  // as two queries one after the other, and the claim route pays every round
  // trip twice over when the host stalls (12-24: prefetch was 33% of the
  // time of slow claim batches). Always read fresh: the claim's owner check
  // must see a wallet linked a second ago.
  const owner = db
    .select({ playerId: playerWallets.playerId })
    .from(playerWallets)
    .where(eq(playerWallets.address, lower))
    .limit(1);
  const rows = await db
    .select({ address: playerWallets.address })
    .from(playerWallets)
    .where(inArray(playerWallets.playerId, owner));
  const set = new Set(rows.map((r) => r.address.toLowerCase()));
  set.add(lower);
  return Array.from(set);
}

/**
 * addressesForPlayer for many wallets at once: two queries in all instead of
 * two per wallet. For lists such as a challenge's entrants, where one lookup
 * per entrant showed up as an N+1 on every rebuild of the card (Sentry
 * MINIKLAIM-3G, 3P, 3Q). Keyed by the lowercased address asked for; every
 * value includes that address itself, as addressesForPlayer does.
 */
export async function addressesForPlayers(
  addresses: readonly string[],
): Promise<Map<string, string[]>> {
  const asked = [...new Set(addresses.map((a) => a.toLowerCase()))];
  const out = new Map<string, string[]>(asked.map((a) => [a, [a]]));
  if (asked.length === 0) return out;
  const own = await db
    .select({ address: playerWallets.address, playerId: playerWallets.playerId })
    .from(playerWallets)
    .where(inArray(playerWallets.address, asked));
  const ids = [...new Set(own.map((r) => r.playerId))];
  if (ids.length === 0) return out;
  const all = await db
    .select({ address: playerWallets.address, playerId: playerWallets.playerId })
    .from(playerWallets)
    .where(inArray(playerWallets.playerId, ids));
  const byPlayer = new Map<string, Set<string>>();
  for (const r of all) {
    const set = byPlayer.get(r.playerId) ?? new Set<string>();
    set.add(r.address.toLowerCase());
    byPlayer.set(r.playerId, set);
  }
  for (const r of own) {
    const a = r.address.toLowerCase();
    const set = new Set(byPlayer.get(r.playerId) ?? []);
    set.add(a);
    out.set(a, Array.from(set));
  }
  return out;
}

/**
 * Delete a player row if no wallets point at it anymore. Called after
 * `redeemLinkCode` moves the last wallet off the old player, to keep
 * `players` clean. Its crew ties (who invited it, whom it invited) move to
 * `successor`, the player its wallet joined, first. Returns whether it was
 * deleted.
 */
async function cleanupOrphanPlayer(
  playerId: string,
  successor: string,
): Promise<boolean> {
  const remaining = await db
    .select({ address: playerWallets.address })
    .from(playerWallets)
    .where(eq(playerWallets.playerId, playerId))
    .limit(1);
  if (remaining.length > 0) return false;
  await db.transaction(async (tx) => {
    await mergeCrewInto(tx, playerId, successor);
    // An unused link code of the old player would block the delete (no cascade).
    await tx.delete(linkCodes).where(eq(linkCodes.playerId, playerId));
    await tx.delete(players).where(eq(players.id, playerId));
  });
  log.info("orphan player deleted", { playerId });
  return true;
}

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes

/** Generate a short link code bound to the requesting wallet's player. */
export async function createLinkCode(
  address: string,
  chainId: number,
): Promise<string> {
  const playerId = await ensurePlayer(address, chainId);
  const code = randomBytes(4).toString("hex").toUpperCase(); // 8 hex chars
  await db.insert(linkCodes).values({
    code,
    playerId,
    expiresAt: new Date(Date.now() + CODE_TTL_MS),
  });
  return code;
}

export type RedeemResult = {
  ok: boolean;
  reason?:
    | "bad-code"
    | "bad-tx"
    | "tx-pending"
    | "tx-not-verifier"
    | "tx-wrong-data"
    | "tx-failed"
    | "same-player"
    | "expired"
    | "error";
};

/**
 * Redeem a link code from a new wallet by verifying an on-chain ownership tx.
 *
 * The client sends a 0-value tx to `chain.linkVerifier` with `keccak256(code)`
 * as calldata (see `LinkExisting.tsx` / `LinkWallet.tsx`). We read the tx
 * receipt + tx here, verify the shape, extract `from = B`, and link B to the
 * code's player. Replaces the previous `personal_sign` flow (which failed
 * silently in MiniPay because MiniPay does not support message signing).
 */
async function linkCodePlayer(code: string): Promise<string | null> {
  const [row] = await db
    .select({ playerId: linkCodes.playerId })
    .from(linkCodes)
    .where(and(eq(linkCodes.code, code), gt(linkCodes.expiresAt, new Date())))
    .limit(1);
  return row?.playerId ?? null;
}

/** The code's player and expiry, expired or not. */
async function linkCodeRow(
  code: string,
): Promise<{ playerId: string; expiresAt: Date } | null> {
  const [row] = await db
    .select({ playerId: linkCodes.playerId, expiresAt: linkCodes.expiresAt })
    .from(linkCodes)
    .where(eq(linkCodes.code, code))
    .limit(1);
  return row ?? null;
}

async function walletPlayer(
  address: string,
  chainId: number,
): Promise<string | null> {
  const [row] = await db
    .select({ playerId: playerWallets.playerId })
    .from(playerWallets)
    .where(
      and(
        eq(playerWallets.address, address.toLowerCase()),
        eq(playerWallets.chainId, chainId),
      ),
    )
    .limit(1);
  return row?.playerId ?? null;
}

export type LinkCheckResult = {
  ok: boolean;
  reason?: "bad-code" | "same-player";
};

/**
 * Read-only precheck before the wallet sends the link tx, so a wrong or
 * expired code, or a code made by this same player, fails before the player
 * pays the network fee. `address` is only what the client claims:
 * `redeemLinkCode` repeats both checks against the proven `tx.from`.
 */
export async function checkLinkCode(
  code: string,
  chainKey: ChainKey,
  address: string,
): Promise<LinkCheckResult> {
  const codePlayer = await linkCodePlayer(code);
  if (!codePlayer) return { ok: false, reason: "bad-code" };
  const current = await walletPlayer(address, getChain(chainKey).chainId);
  if (current === codePlayer) return { ok: false, reason: "same-player" };
  return { ok: true };
}

export async function redeemLinkCode(
  code: string,
  chainKey: ChainKey,
  txHash: Hex,
): Promise<RedeemResult> {
  // An expired code still counts when the tx that proves it was mined in
  // time: a player who waits out a rate limit, or a slow confirmation,
  // already paid for that tx. So the expiry is checked against the tx's
  // block time below, not against now. Only a code that does not exist at
  // all is a bad code.
  const row = await linkCodeRow(code);
  if (!row) return { ok: false, reason: "bad-code" };
  const codePlayer = row.playerId;

  const chain = getChain(chainKey);
  const expectedData = keccak256(toBytes(code));
  const client = createPublicClient({ chain: chain.chain, transport: http() });

  try {
    const [receipt, tx] = await Promise.all([
      client.getTransactionReceipt({ hash: txHash }).catch(() => null),
      client.getTransaction({ hash: txHash }).catch(() => null),
    ]);
    if (!receipt || !tx) return { ok: false, reason: "tx-pending" };
    if (receipt.status !== "success") return { ok: false, reason: "tx-failed" };
    // The configured verifier, or any relayer address: after a key rotation
    // the build may still name the old one, and MiniPay lets the link tx
    // through to the address it allowlisted, so both must count.
    const verifiers = new Set(
      [chain.linkVerifier, ...signerAddresses()].map((a) => a.toLowerCase()),
    );
    if (!tx.to || !verifiers.has(tx.to.toLowerCase())) {
      return { ok: false, reason: "tx-not-verifier" };
    }
    // The client appends an ERC-8021 attribution suffix, so we match by
    // prefix. Suffix is fixed-length (see @celo/attribution-tags spec), so
    // `startsWith(expectedData)` is safe: an attacker cannot get a prefix
    // match without knowing the code (32-byte keccak256).
    if (!tx.input.toLowerCase().startsWith(expectedData.toLowerCase())) {
      return { ok: false, reason: "tx-wrong-data" };
    }
    if (row.expiresAt.getTime() <= Date.now()) {
      const block = await client.getBlock({ blockNumber: receipt.blockNumber });
      if (Number(block.timestamp) * 1000 > row.expiresAt.getTime()) {
        return { ok: false, reason: "expired" };
      }
    }

    const lower = tx.from.toLowerCase() as Address;

    // Snapshot the wallet's current player before we move it, so we can
    // clean up the old player row if it becomes orphaned.
    const priorPlayer = await walletPlayer(lower, chain.chainId);

    // Attach the wallet to the code's player (replace any prior mapping).
    // The code was made by this same player. Redeeming it here changes
    // nothing, and answering "linked" sent players round in circles: from 3
    // to 4 Dec 2026 seven players generated and redeemed in one wallet, ten
    // "linked" screens and zero new links, one of them three times in four
    // minutes. Keep the code so it still works from the other wallet.
    if (priorPlayer === codePlayer) {
      return { ok: false, reason: "same-player" };
    }

    await db
      .insert(playerWallets)
      .values({
        address: lower,
        chainId: chain.chainId,
        playerId: codePlayer,
        isPrimary: false,
      })
      .onConflictDoUpdate({
        target: [playerWallets.address, playerWallets.chainId],
        // A wallet that was the primary of its old player joins this one
        // as a secondary: a player has exactly one primary wallet.
        set: { playerId: codePlayer, isPrimary: false },
      });
    await db.delete(linkCodes).where(eq(linkCodes.code, code));

    const orphaned = priorPlayer ? await cleanupOrphanPlayer(priorPlayer, codePlayer) : false;
    // The league rows of the wallet's old key (its address, or a player that
    // is now gone) follow it to the code's player. A prior player that keeps
    // other wallets keeps its rows.
    await rekeyLeagueQuietly(orphaned && priorPlayer ? [lower, priorPlayer] : [lower], codePlayer);

    log.info("wallet linked", { address: lower, chainKey, txHash });
    return { ok: true };
  } catch (e) {
    log.error("redeemLinkCode failed", {
      txHash,
      error: e instanceof Error ? e.message : String(e),
    });
    return { ok: false, reason: "error" };
  }
}
