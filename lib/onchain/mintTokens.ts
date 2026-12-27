import { randomBytes } from "node:crypto";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import {
  type Address,
  type Hex,
  type Log,
  parseEventLogs,
  zeroAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hexes } from "@/lib/db/schema";
import { createLogger } from "@/lib/logger";
import { type ChainKey, getChain, isChainConfigured } from "@/lib/onchain/chains";
import { h3ToTokenId, hexesPublicClient } from "@/lib/onchain/hexes";
import { getSignerKey, isSignerConfigured } from "@/lib/onchain/signer";

const log = createLogger("onchain:mintTokens");

/**
 * Hexes v2 records captures instead of minting a token per hex. A player turns
 * their recorded hexes into ERC-721 tokens later, when they choose, with
 * `mintTokens`, paying the fee themselves. The backend signs a voucher only for
 * hexes the player owns right now in the database (the canonical owner list)
 * and that have no token yet on-chain.
 */

/** A voucher is good for this long. Keeps the window short in which someone
 *  else could recapture a hex before the player's mint lands. */
export const MINT_VOUCHER_TTL_SEC = 15 * 60;

/** A v4 voucher also moves NFTs out of other wallets, so it lives shorter: a
 *  voucher used late could still pull the NFT from a player who has just
 *  retaken the block (the contract only checks the holder named at signing).
 *  Phone signing takes p99 77 s, max 241 s (PostHog, 30 days, 521 mints). */
export const MINT_VOUCHER_V4_TTL_SEC = 5 * 60;

// EIP-712 type matching MiniKlaimHexes.MINT_TOKENS_TYPEHASH.
const MINT_TOKENS_TYPES = {
  MintTokens: [
    { name: "player", type: "address" },
    { name: "h3Ids", type: "uint256[]" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

// EIP-712 type matching MiniKlaimHexes.MINT_TOKENS_V4_TYPEHASH (Hexes v4).
// holders[i] is who holds h3Ids[i] when the voucher is signed (zero when it
// has no token); the contract skips any hex whose holder changed since.
const MINT_TOKENS_V4_TYPES = {
  MintTokensV4: [
    { name: "player", type: "address" },
    { name: "h3Ids", type: "uint256[]" },
    { name: "holders", type: "address[]" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const HEXES_TOKEN_ABI = [
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ type: "address" }],
  },
  {
    type: "event",
    name: "Transfer",
    inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "tokenId", type: "uint256", indexed: true },
    ],
  },
] as const;

export type MintTokensVoucher = {
  h3Ids: string[]; // uint256 as decimal strings
  nonce: string;
  deadline: string;
  signature: Hex;
  contract: Address;
  chainId: number;
};

export type MintTokensV4Voucher = MintTokensVoucher & {
  version: 4;
  holders: Address[];
};

export function tokenIdToH3(id: bigint): string {
  return id.toString(16).padStart(15, "0");
}

export async function signMintTokensVoucher(
  player: Address,
  h3Ids: string[],
  chainKey: ChainKey,
  now = Date.now(),
): Promise<MintTokensVoucher | null> {
  if (!isSignerConfigured() || !isChainConfigured(chainKey) || h3Ids.length === 0) {
    return null;
  }
  const { hexesAddress, chainId } = getChain(chainKey);
  const tokenIds = h3Ids.map(h3ToTokenId);
  const nonce = BigInt(`0x${randomBytes(32).toString("hex")}`);
  const deadline = BigInt(Math.floor(now / 1000) + MINT_VOUCHER_TTL_SEC);
  const account = privateKeyToAccount(getSignerKey());
  const signature = await account.signTypedData({
    domain: {
      name: "MiniKlaimHexes",
      version: "1",
      chainId,
      verifyingContract: hexesAddress,
    },
    types: MINT_TOKENS_TYPES,
    primaryType: "MintTokens",
    message: { player, h3Ids: tokenIds, nonce, deadline },
  });
  return {
    h3Ids: tokenIds.map((t) => t.toString()),
    nonce: nonce.toString(),
    deadline: deadline.toString(),
    signature,
    contract: hexesAddress,
    chainId,
  };
}

/**
 * v4 voucher: mint the tokenless hexes and move the others from the holder
 * named for each (Hexes v4 `mintTokens(h3Ids, holders, nonce, deadline, sig)`).
 * Sign right after reading the holders: the contract skips a hex whose holder
 * changed, so a stale holder only costs the player that hex.
 */
export async function signMintTokensV4Voucher(
  player: Address,
  h3Ids: string[],
  holders: Address[],
  chainKey: ChainKey,
  now = Date.now(),
): Promise<MintTokensV4Voucher | null> {
  if (
    !isSignerConfigured() ||
    !isChainConfigured(chainKey) ||
    h3Ids.length === 0 ||
    holders.length !== h3Ids.length
  ) {
    return null;
  }
  const { hexesAddress, chainId } = getChain(chainKey);
  const tokenIds = h3Ids.map(h3ToTokenId);
  const nonce = BigInt(`0x${randomBytes(32).toString("hex")}`);
  const deadline = BigInt(Math.floor(now / 1000) + MINT_VOUCHER_V4_TTL_SEC);
  const account = privateKeyToAccount(getSignerKey());
  const signature = await account.signTypedData({
    domain: {
      name: "MiniKlaimHexes",
      version: "1",
      chainId,
      verifyingContract: hexesAddress,
    },
    types: MINT_TOKENS_V4_TYPES,
    primaryType: "MintTokensV4",
    message: { player, h3Ids: tokenIds, holders, nonce, deadline },
  });
  return {
    version: 4,
    h3Ids: tokenIds.map((t) => t.toString()),
    holders,
    nonce: nonce.toString(),
    deadline: deadline.toString(),
    signature,
    contract: hexesAddress,
    chainId,
  };
}

/**
 * Split `h3Ids` into those with no token on-chain and those that already have
 * one (with its owner). `ownerOf` reverts for a hex without a token.
 */
export async function splitByToken(
  h3Ids: string[],
  chainKey: ChainKey,
): Promise<{ tokenless: string[]; existing: Array<{ h3: string; owner: Address }> }> {
  if (h3Ids.length === 0) return { tokenless: [], existing: [] };
  const client = hexesPublicClient(chainKey);
  const { hexesAddress } = getChain(chainKey);
  const results = await client.multicall({
    allowFailure: true,
    batchSize: 1024 * 64,
    // Same viem typing quirk as badges.ts: undefined, never [].
    authorizationList: undefined,
    contracts: h3Ids.map((h3) => ({
      address: hexesAddress,
      abi: HEXES_TOKEN_ABI,
      functionName: "ownerOf" as const,
      args: [h3ToTokenId(h3)] as const,
    })),
  });
  const tokenless: string[] = [];
  const existing: Array<{ h3: string; owner: Address }> = [];
  results.forEach((r, i) => {
    if (r.status === "success" && r.result !== zeroAddress) {
      existing.push({ h3: h3Ids[i], owner: r.result as Address });
    } else {
      tokenless.push(h3Ids[i]);
    }
  });
  return { tokenless, existing };
}

/** Hexes minted (Transfer from zero) to `to` by the Hexes contract in `logs`. */
export function mintedTo(
  logs: Log[],
  hexesAddress: Address,
  to: Address,
): string[] {
  const own = logs.filter(
    (l) => l.address.toLowerCase() === hexesAddress.toLowerCase(),
  );
  return parseEventLogs({ abi: HEXES_TOKEN_ABI, logs: own, eventName: "Transfer" })
    .filter(
      (e) =>
        e.args.from === zeroAddress &&
        e.args.to.toLowerCase() === to.toLowerCase(),
    )
    .map((e) => tokenIdToH3(e.args.tokenId));
}

/**
 * Every token the Hexes contract sent to `to` in `logs`: new ones (from the
 * zero address) and, on v4, ones moved from another wallet by a convert.
 */
export function receivedBy(
  logs: Log[],
  hexesAddress: Address,
  to: Address,
): { minted: string[]; moved: Array<{ h3: string; from: Address }> } {
  const own = logs.filter(
    (l) => l.address.toLowerCase() === hexesAddress.toLowerCase(),
  );
  const minted: string[] = [];
  const moved: Array<{ h3: string; from: Address }> = [];
  for (const e of parseEventLogs({
    abi: HEXES_TOKEN_ABI,
    logs: own,
    eventName: "Transfer",
  })) {
    if (e.args.to.toLowerCase() !== to.toLowerCase()) continue;
    const h3 = tokenIdToH3(e.args.tokenId);
    if (e.args.from === zeroAddress) minted.push(h3);
    else moved.push({ h3, from: e.args.from.toLowerCase() as Address });
  }
  return { minted, moved };
}

/** Hexes this wallet owns, settled on-chain, with no token yet (DB view). */
export function tokenlessOwnedWhere(lower: string) {
  return and(
    eq(hexes.ownerAddress, lower),
    isNotNull(hexes.mintedAt),
    isNull(hexes.tokenAt),
  );
}

export { log as mintTokensLog };
