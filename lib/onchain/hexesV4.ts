import { parseAbi } from "viem";
import { createLogger } from "@/lib/logger";
import { type ChainKey, DEFAULT_CHAIN_KEY, getChain } from "@/lib/onchain/chains";
import { hexesPublicClient } from "@/lib/onchain/hexes";
import { processShared } from "@/lib/processShared";

const log = createLogger("onchain:hexesV4");

/**
 * Whether a chain runs Hexes v4: recording a run moves no NFT, and the NFT of
 * a taken block moves when its new owner makes it theirs. Server only.
 *
 * Three things must hold: the HEXES_V4 switch is exactly "on", the chain's
 * contract records captures, and the contract itself answers with the v4
 * voucher type. The last one keeps the v4 texts and vouchers off when the
 * switch is set before the upgrade is live.
 *
 * A yes is kept for the life of the process, since turning the switch off is
 * how to go back. A no, or a read that failed, is asked again after a minute.
 */
const HEXES_V4_ABI = parseAbi([
  "function MINT_TOKENS_V4_TYPEHASH() view returns (bytes32)",
]);
const RETRY_MS = 60_000;
/** The Help page waits for this read: past it, today's texts are shown. */
const READ_TIMEOUT_MS = 2_000;

type Answer = { v4: Promise<boolean>; until: number };

const answers = processShared("hexesV4", () => new Map<ChainKey, Answer>());

async function contractIsV4(chainKey: ChainKey): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      hexesPublicClient(chainKey).readContract({
        address: getChain(chainKey).hexesAddress,
        abi: HEXES_V4_ABI,
        functionName: "MINT_TOKENS_V4_TYPEHASH",
        authorizationList: undefined,
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("read timed out")), READ_TIMEOUT_MS);
      }),
    ]);
    return true;
  } catch (e) {
    log.warn("HEXES_V4 is on but the contract did not answer as v4", {
      chain: chainKey,
      error: e instanceof Error ? e.message.slice(0, 180) : String(e),
    });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function isHexesV4(chainKey: ChainKey = DEFAULT_CHAIN_KEY): Promise<boolean> {
  if (process.env.HEXES_V4 !== "on" || !getChain(chainKey).hexesRecords) return false;
  const known = answers.get(chainKey);
  if (known && Date.now() < known.until) return known.v4;
  const answer: Answer = { v4: contractIsV4(chainKey), until: Date.now() + RETRY_MS };
  answers.set(chainKey, answer);
  if (await answer.v4) answer.until = Number.POSITIVE_INFINITY;
  return answer.v4;
}
