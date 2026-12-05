import type { Address } from "viem";
import { addressesForPlayer } from "@/lib/players";
import {
  onchainBadgeIdsHeld,
  onchainBadgeIdsHeldOrThrow,
} from "@/lib/onchain/badges";
import {
  type ChainKey,
  DEFAULT_CHAIN_KEY,
  getChain,
  isChainConfigured,
  SUPPORTED_CHAIN_KEYS,
} from "@/lib/onchain/chains";
import {
  badgePeerChains,
  type BadgeHoldingsReader,
  heldOnAnyBadgeChain,
} from "@/lib/onchain/badgeHoldings";

/**
 * Badges this player already holds on any linked wallet, on this chain.
 * The finish card and the claim voucher have to use this set. Checking only
 * the connected address offers badges the player already has on another
 * wallet, which is what MiniPay shows again after a cache clear.
 *
 * This is the "what does this chain show" read. Anything that decides whether
 * a badge may be minted uses `badgeIdsHeldByPlayerAnyChain` instead.
 */
export async function badgeIdsHeldByPlayer(
  address: string,
  chainKey: ChainKey = DEFAULT_CHAIN_KEY,
): Promise<number[]> {
  const linked = await addressesForPlayer(address);
  const lists = await Promise.all(
    linked.map((wallet) => onchainBadgeIdsHeld(wallet as Address, chainKey)),
  );
  return Array.from(new Set(lists.flat())).sort((a, b) => a - b);
}

/**
 * Badges this player holds on any linked wallet on any chain that has a Badges
 * contract (same network class as `chainKey`: mainnet with mainnet). A badge
 * is minted once, on one chain: one already held on Soneium must not be minted
 * again on Celo, or the other way round.
 *
 * Throws `BadgeHoldingsUnavailable` when another chain cannot be read, so a
 * caller deciding a mint fails closed instead of treating an RPC outage as
 * "holds nothing there".
 */
export async function badgeIdsHeldByPlayerAnyChain(
  address: string,
  chainKey: ChainKey = DEFAULT_CHAIN_KEY,
): Promise<number[]> {
  const wallets = await addressesForPlayer(address);
  const chains = badgePeerChains(chainKey, SUPPORTED_CHAIN_KEYS, (k) => ({
    configured: isChainConfigured(k),
    testnet: !!getChain(k).chain.testnet,
  }));
  const reader: BadgeHoldingsReader<ChainKey> = {
    lenient: (wallet, key) => onchainBadgeIdsHeld(wallet as Address, key),
    strict: (wallet, key) => onchainBadgeIdsHeldOrThrow(wallet as Address, key),
  };
  return heldOnAnyBadgeChain(wallets, chainKey, chains, reader);
}
