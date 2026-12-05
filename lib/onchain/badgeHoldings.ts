/**
 * Cross-chain badge holdings, with the I/O passed in so the rule can be tested.
 *
 * A badge is minted once per player, on whichever chain they claim it first.
 * The Badges contract only knows its own chain, so nothing onchain stops the
 * same player from claiming the same badge again on another chain through a
 * linked wallet (a Celo MiniPay wallet and a Soneium smart account, say). The
 * backend is the only place that sees both, so every mint path subtracts what
 * the player holds on every badge chain, not just the one being minted on.
 *
 * Adding a chain needs nothing here: any chain in `lib/onchain/chains.ts` with
 * a Badges contract configured is read.
 */

export type BadgeChainInfo = { configured: boolean; testnet: boolean };

export type BadgeHoldingsReader<K extends string = string> = {
  /** Read that turns a failure into "holds none". */
  lenient: (wallet: string, chainKey: K) => Promise<number[]>;
  /** Read that throws on failure. */
  strict: (wallet: string, chainKey: K) => Promise<number[]>;
};

export class BadgeHoldingsUnavailable extends Error {
  constructor(
    readonly chainKey: string,
    cause: unknown,
  ) {
    super(
      `badge holdings on ${chainKey} could not be read: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
    );
    this.name = "BadgeHoldingsUnavailable";
  }
}

/**
 * Chains whose badges count against a mint on `target`: every configured chain
 * on the same side of the mainnet/testnet line, target first. A testnet badge
 * says nothing about a mainnet one, so the two never block each other.
 */
export function badgePeerChains<K extends string>(
  target: K,
  all: readonly K[],
  info: (key: K) => BadgeChainInfo,
): K[] {
  const testnet = info(target).testnet;
  const peers = all.filter(
    (k) => k !== target && info(k).configured && info(k).testnet === testnet,
  );
  return [target, ...peers];
}

/**
 * Union of badge ids held by any of `wallets` on any of `chains`.
 *
 * The target chain is read leniently, as before: its contract already skips a
 * badge the minting wallet holds, so a failed read there costs at most a
 * wasted entry in the voucher. Every other chain is read strictly, because
 * there nothing else would catch a duplicate.
 */
export async function heldOnAnyBadgeChain<K extends string>(
  wallets: readonly string[],
  target: K,
  chains: readonly K[],
  reader: BadgeHoldingsReader<K>,
): Promise<number[]> {
  const reads = chains.flatMap((chainKey) =>
    wallets.map(async (wallet) => {
      if (chainKey === target) return reader.lenient(wallet, chainKey);
      try {
        return await reader.strict(wallet, chainKey);
      } catch (e) {
        throw new BadgeHoldingsUnavailable(chainKey, e);
      }
    }),
  );
  const lists = await Promise.all(reads);
  return Array.from(new Set(lists.flat())).sort((a, b) => a - b);
}
