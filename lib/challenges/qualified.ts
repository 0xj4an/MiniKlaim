/**
 * Who, of the players that entered, meets everything the challenge asks
 * for. One rule, used by the draw (scripts/challenges.ts) and by the count
 * the challenge card shows, so the number a player sees during the week is
 * the number the draw would use if it ran now.
 *
 * - Holding the badge is what counts, on any of the player's linked wallets,
 *   whenever it was minted.
 * - Missions (lib/challenges/missions) are counted over the same wallets.
 * - One ticket per person: linked wallets that each entered count once.
 *
 * The reads run a few entrants at a time (READ_CONCURRENCY). One entrant
 * after another, each with a wallet lookup, a chain read and a runs query,
 * took 2.3 s for five entrants on a cold cache (Sentry MINIKLAIM-3G, N+1).
 * Who gets the ticket of a person with several entries does not depend on
 * read order: it is still the first of them in `entrants`.
 */
export type QualifiedDeps = {
  /** Every wallet of the player that owns `address`, itself included. */
  walletsOf: (address: string) => Promise<string[]>;
  /**
   * The same for every entrant in one go (lib/players addressesForPlayers).
   * Used instead of walletsOf when given: one lookup per entrant was the
   * N+1 Sentry kept flagging on the card (MINIKLAIM-3G, 3P, 3Q).
   */
  walletsOfAll?: (addresses: readonly string[]) => Promise<Map<string, string[]>>;
  /** Badge ids `wallet` holds onchain. */
  heldOf: (wallet: string) => Promise<number[]>;
  /**
   * Whether the player behind `wallets` met every mission of the challenge.
   * Left out for a challenge that has none.
   */
  missionsMet?: (wallets: string[]) => Promise<boolean>;
  /**
   * The same for every counted entrant in one go, in the order given. Used
   * instead of missionsMet when given: one runs query per entrant was the
   * next N+1 on the card after the wallet lookups (B090c).
   */
  missionsMetAll?: (walletLists: string[][]) => Promise<boolean[]>;
};

export type QualifiedResult = {
  qualified: string[];
  /** `missions` is only present when the challenge has missions. */
  detail: Array<{ player: string; held: number[]; missions?: boolean }>;
};

/** Entrants read at once. Small, so the draw does not flood the RPC. */
export const READ_CONCURRENCY = 4;

/** `fn` over `items`, at most `limit` at once, results in input order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function resolveQualified(
  entrants: readonly string[],
  badgeIds: readonly number[],
  deps: QualifiedDeps,
): Promise<QualifiedResult> {
  const walletsByEntrant = deps.walletsOfAll
    ? await deps.walletsOfAll(entrants).then((m) =>
        entrants.map((p) => m.get(p.toLowerCase()) ?? [p.toLowerCase()]),
      )
    : await mapLimit(entrants, READ_CONCURRENCY, (p) => deps.walletsOf(p));

  // Pick one entrant per person, in entry order, before any chain read.
  const seenPlayers = new Set<string>();
  const counted: boolean[] = entrants.map((player, i) => {
    const person = [player, ...walletsByEntrant[i]].map((w) => w.toLowerCase()).sort()[0];
    if (seenPlayers.has(person)) return false;
    seenPlayers.add(person);
    return true;
  });

  const hasMissions = !!(deps.missionsMetAll || deps.missionsMet);
  const countedIdx = entrants.map((_, i) => i).filter((i) => counted[i]);
  const metAll = deps.missionsMetAll
    ? await deps.missionsMetAll(countedIdx.map((i) => walletsByEntrant[i]))
    : null;
  const metOf = new Map(countedIdx.map((i, k) => [i, metAll?.[k] ?? false]));

  const reads = await mapLimit(entrants.map((_, i) => i), READ_CONCURRENCY, async (i) => {
    if (!counted[i]) return null;
    const wallets = walletsByEntrant[i];
    const owned = new Set<number>();
    for (const w of wallets) for (const b of await deps.heldOf(w)) owned.add(b);
    const missions = metAll
      ? metOf.get(i)
      : deps.missionsMet
        ? await deps.missionsMet(wallets)
        : undefined;
    return { owned, missions };
  });

  const qualified: string[] = [];
  const detail: QualifiedResult["detail"] = [];
  entrants.forEach((player, i) => {
    const r = reads[i];
    if (!r) {
      detail.push(hasMissions ? { player, held: [], missions: false } : { player, held: [] });
      return;
    }
    const held = badgeIds.filter((b) => r.owned.has(b));
    detail.push(r.missions === undefined ? { player, held } : { player, held, missions: r.missions });
    if (held.length === badgeIds.length && r.missions !== false) qualified.push(player);
  });
  return { qualified, detail };
}
