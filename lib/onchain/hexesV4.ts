import { type ChainKey, getChain, isChainConfigured } from "@/lib/onchain/chains";
import { hexesPublicClient } from "@/lib/onchain/hexes";
import { processShared } from "@/lib/processShared";

/**
 * Whether the stolen-block NFT rule of Hexes v4 is on for `chainKey`: the
 * HEXES_V4 flag is "on", the chain's Hexes contract records captures, and the
 * contract answers MINT_TOKENS_V4_TYPEHASH() (a v3 contract reverts). So the
 * flag can go on before the upgrade and nothing changes until the proxy points
 * at v4. A yes is asked again after 10 minutes, so a rollback to v3 turns it
 * off by itself; a no or a failed read is asked again after a minute. The
 * read waits at most 2 s.
 */
const V4_ABI = [
  {
    type: "function",
    name: "MINT_TOKENS_V4_TYPEHASH",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "bytes32" }],
  },
] as const;

const RETRY_MS = 60_000;
const RECHECK_MS = 10 * 60_000;
const READ_TIMEOUT_MS = 2_000;

const cache = processShared(
  "hexesV4",
  () => new Map<ChainKey, { ok: boolean; at: number }>(),
);

export function hexesV4FlagOn(): boolean {
  return process.env.HEXES_V4 === "on";
}

export async function isHexesV4(chainKey: ChainKey): Promise<boolean> {
  if (!hexesV4FlagOn()) return false;
  if (!isChainConfigured(chainKey) || !getChain(chainKey).hexesRecords) return false;
  const hit = cache.get(chainKey);
  if (hit && Date.now() - hit.at < (hit.ok ? RECHECK_MS : RETRY_MS)) return hit.ok;
  let ok = false;
  try {
    const read = hexesPublicClient(chainKey).readContract({
      address: getChain(chainKey).hexesAddress,
      abi: V4_ABI,
      functionName: "MINT_TOKENS_V4_TYPEHASH",
    });
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), READ_TIMEOUT_MS),
    );
    await Promise.race([read, timeout]);
    ok = true;
  } catch {
    ok = false;
  }
  cache.set(chainKey, { ok, at: Date.now() });
  return ok;
}

/** Tests only. */
export function resetHexesV4Cache(): void {
  cache.clear();
}
