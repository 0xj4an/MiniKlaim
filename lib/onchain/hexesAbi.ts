import type { Address } from "viem";
import {
  type ChainKey,
  DEFAULT_CHAIN_KEY,
  getChain,
  isChainConfigured,
} from "@/lib/onchain/chains";

/// Client-safe ABI fragment + address for the Hexes contract. No server key
/// imports, so this is safe to bundle into the browser for the player-submitted
/// `claimRun` flow.
export const HEXES_CLAIM_ABI = [
  {
    type: "function",
    name: "claimRun",
    stateMutability: "nonpayable",
    inputs: [
      { name: "h3Ids", type: "uint256[]" },
      { name: "nonce", type: "uint256" },
      { name: "sig", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

/// `mintTokens` (Hexes v2): the player turns recorded hexes into ERC-721 tokens,
/// gated by a backend voucher. Client-safe.
export const HEXES_MINT_TOKENS_ABI = [
  {
    type: "function",
    name: "mintTokens",
    stateMutability: "nonpayable",
    inputs: [
      { name: "h3Ids", type: "uint256[]" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
      { name: "sig", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

/// `mintTokens` (Hexes v4, B116): same as above, plus `holders[i]`, who held
/// `h3Ids[i]` when the voucher was signed (zero for no token). Use it only for a
/// voucher with `version: 4`; a v2 voucher goes to HEXES_MINT_TOKENS_ABI.
/// Separate constant, not an overload, so the call site picks it explicitly.
/// Clients send `{ voucherVersion: 4 }` to tokens/voucher to get one.
export const HEXES_MINT_TOKENS_V4_ABI = [
  {
    type: "function",
    name: "mintTokens",
    stateMutability: "nonpayable",
    inputs: [
      { name: "h3Ids", type: "uint256[]" },
      { name: "holders", type: "address[]" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
      { name: "sig", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

export const MINT_VOUCHER_CLIENT_VERSION = 4;

export function hexesAddress(
  chainKey: ChainKey = DEFAULT_CHAIN_KEY,
): Address | null {
  return isChainConfigured(chainKey) ? getChain(chainKey).hexesAddress : null;
}
