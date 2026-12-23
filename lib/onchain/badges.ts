import {
  createPublicClient,
  encodeFunctionData,
  http,
  type Address,
  type Hex,
} from "viem";
import { sendRelayerTx } from "@/lib/onchain/relayerSend";
import {
  type ChainKey,
  DEFAULT_CHAIN_KEY,
  getChain,
  isChainConfigured,
} from "@/lib/onchain/chains";
import { createLogger } from "@/lib/logger";
import { getSignerKey } from "@/lib/onchain/signer";

const log = createLogger("onchain:badges");

const BADGES_ABI = [
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "player", type: "address" },
      { name: "badgeId", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "mintBatch",
    stateMutability: "nonpayable",
    inputs: [
      { name: "player", type: "address" },
      { name: "badgeIds", type: "uint256[]" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [
      { name: "account", type: "address" },
      { name: "id", type: "uint256" },
    ],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "balanceOfBatch",
    stateMutability: "view",
    inputs: [
      { name: "accounts", type: "address[]" },
      { name: "ids", type: "uint256[]" },
    ],
    outputs: [{ type: "uint256[]" }],
  },
] as const;

function signerConfigured(): boolean {
  try {
    const pk = getSignerKey();
    return pk.length === 66 && pk.startsWith("0x");
  } catch {
    return false;
  }
}

function isReady(chainKey: ChainKey): boolean {
  return signerConfigured() && isChainConfigured(chainKey);
}

export function badgesPublicClient(chainKey: ChainKey = DEFAULT_CHAIN_KEY) {
  return createPublicClient({
    chain: getChain(chainKey).chain,
    transport: http(),
  });
}

/**
 * Canonical badge id catalog. Keep in sync with the in-app badge list
 * (see app/me/page.tsx `buildAchievements`). IDs are uint256 on-chain;
 * tracked here as small integers.
 */
// Ids are grouped contiguously by category, each group starting with a "first"
// entry badge (tiers ascending within a group): territory 1-9, runs 10-15,
// single-run 16-19, distance 20-25, streaks 26-33, cities 34-42, conquest
// 43-47, countries 48-55.
export const BADGE_IDS = {
  // Territory owned.
  firstBlock: BigInt(1),
  fiveBlocks: BigInt(2),
  mayor: BigInt(3),
  hundred: BigInt(4),
  baron: BigInt(5),
  duke: BigInt(6),
  kingdom: BigInt(7),
  empire: BigInt(8),
  dominion: BigInt(9),
  // Run volume.
  firstSteps: BigInt(10),
  iron: BigInt(11),
  veteran: BigInt(12),
  relentless: BigInt(13),
  machine: BigInt(14),
  legend: BigInt(15),
  // Single-run feats.
  bigRun: BigInt(16),
  marathon: BigInt(17),
  halfMarathon: BigInt(18),
  fullMarathon: BigInt(19),
  // Lifetime distance.
  pacer: BigInt(20),
  roadrunner: BigInt(21),
  ultra: BigInt(22),
  ironLegs: BigInt(23),
  earthstrider: BigInt(24),
  equator: BigInt(25),
  // Streaks (not yet awarded).
  threeDays: BigInt(26),
  oneWeek: BigInt(27),
  twoWeeks: BigInt(28),
  oneMonth: BigInt(29),
  twoMonths: BigInt(30),
  threeMonths: BigInt(31),
  sixMonths: BigInt(32),
  oneYear: BigInt(33),
  // Exploration (distinct cities = H3 res-5 clusters).
  firstCity: BigInt(34),
  explorer: BigInt(35),
  wanderer: BigInt(36),
  pioneer: BigInt(37),
  cartographer: BigInt(38),
  atlas: BigInt(39),
  voyager: BigInt(40),
  odyssey: BigInt(41),
  worldwalker: BigInt(42),
  // Conquest (hexes captured from rivals).
  firstBlood: BigInt(43),
  raider: BigInt(44),
  warlord: BigInt(45),
  conqueror: BigInt(46),
  overlord: BigInt(47),
  // Distinct countries.
  firstCountry: BigInt(48),
  borderCrosser: BigInt(49),
  globetrotter: BigInt(50),
  worldCitizen: BigInt(51),
  continental: BigInt(52),
  planetary: BigInt(53),
  hemispheric: BigInt(54),
  worldwide: BigInt(55),
  // Crew badges (B019). Closed until crew v1.1 and the T&S sign-off
  // (lib/onchain/crewBadgeGate.ts).
  recruiter: BigInt(56),
  captain: BigInt(57),
  commander: BigInt(58),
  general: BigInt(59),
  squad: BigInt(60),
  company: BigInt(61),
  legion: BigInt(62),
  recruit: BigInt(63),
  // From 64 on, ids are no longer grouped by category: the display groups in
  // badgeCatalog.ts order them.
  tenRuns: BigInt(64),
  twentyFiveRuns: BigInt(65),
  regular: BigInt(66),
  sovereign: BigInt(67),
  tyrant: BigInt(68),
  titan: BigInt(69),
  colossus: BigInt(70),
  behemoth: BigInt(71),
  leviathan: BigInt(72),
  mythic: BigInt(73),
  roadTrip: BigInt(74),
  journey: BigInt(75),
  expedition: BigInt(76),
  crossing: BigInt(77),
  trekker: BigInt(78),
  scourge: BigInt(79),
  unstoppable: BigInt(80),
  sweep: BigInt(81),
  landslide: BigInt(82),
  blitz: BigInt(83),
  neighborhood: BigInt(84),
  skirmish: BigInt(85),
  roamer: BigInt(86),
  fiveK: BigInt(87),
  warmUp: BigInt(88),
  storm: BigInt(89),
  hurricane: BigInt(90),
  downpour: BigInt(91),
  typhoon: BigInt(92),
  cataclysm: BigInt(93),
  stroll: BigInt(94),
  // B060 free weekly track: reviewed weeks completed (1/4/12/26/52).
  challenger: BigInt(95),
  contender: BigInt(96),
  champion: BigInt(97),
  hallOfFame: BigInt(98),
  immortal: BigInt(99),
  // Weekly leagues (B066): top-3 finishes in reviewed league weeks.
  leaguePodium: BigInt(100),
  leaguePodium5: BigInt(101),
  leaguePodium20: BigInt(102),
  // Season 1 "Conquista" (B105): counted only after the season closes and
  // Trust and Safety reviews it (lib/onchain/seasonBadges.ts).
  seasonTop10: BigInt(103),
  cityDuelWinner: BigInt(104),
} as const;

export type MintBadgesResult =
  | { ok: true; txHash: Hex; minted: bigint[] }
  | { ok: false; reason: "not-configured" | "empty" | "error"; error?: string };

/**
 * Send a `mintBatch(player, badgeIds[])` tx. The on-chain `mintBatch` skips
 * any badge the player already holds, so callers can pass the full list of
 * "currently eligible" badges every time without checking on-chain state.
 */
export async function mintBadgesBatch(
  player: Address,
  badgeIds: bigint[],
  chainKey: ChainKey = DEFAULT_CHAIN_KEY,
): Promise<MintBadgesResult> {
  if (!isReady(chainKey)) {
    log.warn("mintBadgesBatch skipped: missing config", { chainKey });
    return { ok: false, reason: "not-configured" };
  }
  if (badgeIds.length === 0) {
    return { ok: false, reason: "empty" };
  }
  try {
    const data = encodeFunctionData({
      abi: BADGES_ABI,
      functionName: "mintBatch",
      args: [player, badgeIds],
    });
    // Serialised: shares the relayer key with the hex capture path, and a
    // finished run fires both close enough together to collide on the nonce.
    // Falls back to the previous key when the primary cannot pay or lacks the role.
    const txHash = await sendRelayerTx(
      getChain(chainKey).chain,
      getChain(chainKey).badgesAddress,
      data,
    );
    log.info("badges mintBatch broadcast", {
      player,
      candidates: badgeIds.map((b) => Number(b)),
      txHash,
    });
    return { ok: true, txHash, minted: badgeIds };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    log.error("badges mintBatch failed", {
      player,
      candidates: badgeIds.map((b) => Number(b)),
      error: error.slice(0, 300),
    });
    return { ok: false, reason: "error", error };
  }
}

export function badgesContractAddress(
  chainKey: ChainKey = DEFAULT_CHAIN_KEY,
): Address | null {
  return isChainConfigured(chainKey) ? getChain(chainKey).badgesAddress : null;
}

/**
 * Read which badges this player currently holds on-chain. Returns the set
 * of badge IDs (as numbers) where the on-chain balance is non-zero.
 *
 * A failed read comes back as "holds none". Use `onchainBadgeIdsHeldOrThrow`
 * where that would be said to the player as a fact.
 */
export async function onchainBadgeIdsHeld(
  player: Address,
  chainKey: ChainKey = DEFAULT_CHAIN_KEY,
): Promise<number[]> {
  try {
    return await onchainBadgeIdsHeldOrThrow(player, chainKey);
  } catch (e) {
    log.warn("onchainBadgeIdsHeld failed", {
      player,
      error: e instanceof Error ? e.message : String(e),
    });
    return [];
  }
}

/** Same read, but a failure is a failure, not an empty list. */
export async function onchainBadgeIdsHeldOrThrow(
  player: Address,
  chainKey: ChainKey = DEFAULT_CHAIN_KEY,
): Promise<number[]> {
  if (!isChainConfigured(chainKey)) return [];
  const allIds = Object.values(BADGE_IDS);
  const accounts: Address[] = Array(allIds.length).fill(player);
  const balances = (await badgesPublicClient(chainKey).readContract({
    address: getChain(chainKey).badgesAddress,
    abi: BADGES_ABI,
    functionName: "balanceOfBatch",
    args: [accounts, allIds],
    // viem 2.50.4's readContract type requires `authorizationList`, but passing
    // an empty array makes the RPC reject the call ("Missing or invalid
    // parameters"), which silently returned no held badges. `undefined`
    // satisfies the type and is ignored at runtime. Do not change to [].
    authorizationList: undefined,
  })) as readonly bigint[];
  const held: number[] = [];
  balances.forEach((bal, i) => {
    if (bal > BigInt(0)) held.push(Number(allIds[i]));
  });
  return held;
}
