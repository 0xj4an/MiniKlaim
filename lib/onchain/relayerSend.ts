import { type Address, type Chain, type Hex, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createLogger } from "@/lib/logger";
import { withAttribution } from "@/lib/onchain/attribution";
import { sendWithFallback } from "@/lib/onchain/relayerQueue";
import { signerKeys } from "@/lib/onchain/signer";

const log = createLogger("onchain:relayer");

/**
 * Send one relayer transaction through the shared queue: from the primary
 * key, and from the fallback key when the primary cannot pay the fee or lacks
 * the role (lib/onchain/relayerQueue `isFallbackError`). `data` is the plain
 * calldata: the Celo attribution tag is added here, once, so no relayer send
 * can leave without it. `keys` pins the senders, for a send that must come
 * from one wallet (a token transfer out of it).
 */
export function sendRelayerTx(
  chain: Chain,
  to: Address,
  data: Hex,
  keys: readonly Hex[] = signerKeys(),
): Promise<Hex> {
  return sendWithFallback(
    keys,
    (key) => {
      const account = privateKeyToAccount(key);
      return createWalletClient({ account, chain, transport: http() }).sendTransaction({
        to,
        data: withAttribution(data),
        chain,
        account,
        kzg: undefined,
      });
    },
    (from, next, error) => {
      log.warn("relayer send moved to the fallback key", {
        chainId: chain.id,
        to,
        from: privateKeyToAccount(from).address,
        next: privateKeyToAccount(next).address,
        error: (error instanceof Error ? error.message : String(error)).slice(0, 200),
      });
    },
  );
}
