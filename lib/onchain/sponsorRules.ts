import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Pure rules for when the relayer pays for a player's mint. No I/O here so
 * the numbers can be tested and tuned in one place. `sponsor.ts` does the
 * chain and database reads around them.
 */

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

/**
 * Hexes the relayer mints for one wallet in a rolling 24h window.
 *
 * This is a policy dial, not a chain limit: it exists so one wallet cannot
 * drain the relayer in an afternoon. It was 200, chosen before there was any
 * data. Measured over 14 days across 1,022 wallet-days of capture, raising it
 * to 1,000 takes the share of playing days whose claim is free from end to
 * end from 88.4% to 96.4%, and costs 32 US cents a day more at the gas price
 * and traffic of 4 Nov 2026. The days still above it are the extremes, up to
 * 10,285 blocks in one day; those get the allowance sponsored and pay for the
 * remainder, which the partial-sponsor path already reports as `capped`.
 */
export function dailyHexCap(): number {
  return intFromEnv("SPONSOR_DAILY_HEX_CAP", 1000);
}

/**
 * Badges the relayer mints for one wallet in a rolling 24h window, counted
 * one by one. It used to count transactions (SPONSOR_DAILY_BADGE_TX_CAP, 2),
 * and each sponsored transaction carried every badge pending, so the real
 * figure was 3.3 badges a transaction on average and up to 14. Set to 3
 * badges on 17 Nov 2026; past it the player pays or comes back tomorrow.
 */
export function dailyBadgeCap(): number {
  return intFromEnv("SPONSOR_DAILY_BADGE_CAP", 3);
}

/**
 * NFTs the relayer mints for one wallet in a rolling 24h window (17 Nov
 * 2026). About $0.04 of gas per 100 at the price of that day.
 */
export function dailyTokenCap(): number {
  return intFromEnv("SPONSOR_DAILY_TOKEN_CAP", 100);
}

/** Below this the relayer raises an alert. In CELO. */
export function relayerLowBalanceCelo(): number {
  return intFromEnv("RELAYER_LOW_BALANCE_CELO", 5);
}

/**
 * Balance above which the relayer pays every claim, instead of only the
 * claims of players who cannot pay for themselves.
 *
 * Claiming a run used to be the player's own transaction and their own fee:
 * over 7 days, 423 claims were signed and paid by players against 106
 * sponsored. Making the claim free is a decision about money, so it is tied
 * to the money. Above this floor the relayer pays and the screen can promise
 * a free claim; below it the old rule returns on its own, and players pay
 * again instead of the game refusing to claim their runs.
 *
 * Sized against the measured burn: sponsoring claims costs about 7 CELO a day
 * on top of the usual 3.5, so 25 leaves about two days of warning between
 * crossing the floor and the alert at `relayerLowBalanceCelo`.
 */
export function sponsorClaimsFloorCelo(): number {
  return intFromEnv("SPONSOR_CLAIMS_FLOOR_CELO", 25);
}

// Measured on mainnet: about 28k gas per hex in large captureBatch txs, more
// in small ones. The player path goes through the router and a voucher check,
// so this leans high. A high estimate only makes us sponsor more often, never
// refuse a player who could not actually pay.
const GAS_PER_HEX = 35_000n;
// Hexes v2 records instead of minting: about 3k gas per hex through the router
// (8,000 hexes measured at 24.1M execution plus 1.8M calldata). Leans high too.
const GAS_PER_HEX_RECORDED = 4_000n;
const GAS_BASE = 200_000n;
const GAS_PER_BADGE = 100_000n;

/**
 * Above this many hexes the player's single claim tx no longer fits a 30M gas
 * block, so they cannot pay for the run however much they hold.
 */
export const PLAYER_TX_MAX_HEXES = 700;
/** Same limit once the chain's Hexes contract records (v2): ~26M gas. */
export const PLAYER_TX_MAX_HEXES_RECORDED = 8_000;

export function playerTxMaxHexes(recorded: boolean): number {
  return recorded ? PLAYER_TX_MAX_HEXES_RECORDED : PLAYER_TX_MAX_HEXES;
}

export function estimateClaimGas(
  hexCount: number,
  badgeCount = 0,
  recorded = false,
): bigint {
  return (
    GAS_BASE +
    (recorded ? GAS_PER_HEX_RECORDED : GAS_PER_HEX) *
      BigInt(Math.max(0, hexCount)) +
    GAS_PER_BADGE * BigInt(Math.max(0, badgeCount))
  );
}

/**
 * Hexes a player may turn into tokens in one `mintTokens` tx. Each mint is a
 * real ERC-721 mint (~28k gas), so this keeps the tx near 20M gas.
 */
export const MINT_TOKENS_MAX = 700;

/**
 * The smaller batch offered beside "mint everything". The fee is the player's
 * own and grows with the count, so a wallet that cannot afford 700 can still
 * mint something: 100 costs roughly a seventh.
 */
export const MINT_TOKENS_SMALL_BATCH = 100;

/**
 * Batch size asked for by the client, clamped. The player picks between the
 * whole lot and a smaller one, so a bad or missing value must mean "the
 * maximum" rather than a zero-length voucher or a tx the contract refuses.
 */
export function parseMintLimit(body: unknown): number | null {
  if (!body || typeof body !== "object") return null;
  const raw = (body as { limit?: unknown }).limit;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  const n = Math.floor(raw);
  if (n < 1) return null;
  return Math.min(n, MINT_TOKENS_MAX);
}

/** Gas for one `mintTokens` tx of `count` hexes. */
export function estimateMintTokensGas(count: number): bigint {
  return GAS_BASE + 30_000n * BigInt(Math.max(0, count));
}

/**
 * Network fee in CELO wei with a 30% buffer. Paying in a fee currency adds
 * its own debit/credit gas on Celo, and the base fee can move between our
 * read and the player's tx.
 */
export function feeWithBuffer(gas: bigint, gasPrice: bigint): bigint {
  return (gas * gasPrice * 13n) / 10n;
}

/**
 * Convert a CELO-wei fee into the token's own units using the
 * FeeCurrencyDirectory rate (token per CELO, both 18-decimal scaled).
 */
export function feeInToken(
  feeWei: bigint,
  rate: { numerator: bigint; denominator: bigint },
  tokenDecimals: number,
): bigint {
  if (rate.denominator === 0n) return 0n;
  const in18 = (feeWei * rate.numerator) / rate.denominator;
  if (tokenDecimals >= 18) return in18 * 10n ** BigInt(tokenDecimals - 18);
  const scale = 10n ** BigInt(18 - tokenDecimals);
  // Round up so a balance one unit short does not count as enough.
  return (in18 + scale - 1n) / scale;
}

/** How many hexes the relayer may still mint for this wallet today. */
export function remainingHexAllowance(
  usedLast24h: number,
  cap = dailyHexCap(),
): number {
  return Math.max(0, cap - Math.max(0, usedLast24h));
}

/**
 * Daily ceiling, in CELO, on what the relayer spends minting claimed blocks:
 * sponsored claims and the backlog, counted per UTC day from the fee of each
 * confirmed tx (`sponsored_mints.fee_wei`). Unset, empty, zero or not a
 * number means no ceiling, which is how it behaved before (B021). Only
 * block claims count: badges have their own ceiling
 * (`SPONSOR_BADGE_DAILY_CELO_CAP`), and NFTs and challenge txs have caps of
 * their own.
 *
 * Over the ceiling a claim is deferred, never charged: the blocks stay
 * unminted and the backlog mints them once a new day has room, oldest first.
 *
 * A soft ceiling: a fee is recorded only once its receipt is in, so txs
 * still in flight (a few tenths of a CELO each, the backlog's included) are
 * not yet counted and the day can end slightly over. Set it with that margin.
 */
export function sponsorDailyCeloCap(): number | null {
  const raw = process.env.SPONSOR_DAILY_CELO_CAP?.trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * A separate daily ceiling, in CELO, on the gas of sponsored badge mints
 * (`SPONSOR_BADGE_DAILY_CELO_CAP`). The claim ceiling above counts only
 * blocks; this one keeps a wave of badges (a new catalog makes thousands
 * claimable at once from what players already did) from draining the relayer
 * below the floor, which would stop free claims for everyone. Unset, empty,
 * zero or not a number means no ceiling, which is how it behaved before.
 *
 * Over it the player is told the free badges are done for today: the badge
 * stays earned, and they can claim it free tomorrow or pay for it now. Soft
 * in the same way as the claim ceiling: a mint still in flight is counted at
 * its estimate until its receipt replaces it.
 */
export function sponsorBadgeDailyCeloCap(): number | null {
  const raw = process.env.SPONSOR_BADGE_DAILY_CELO_CAP?.trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Gas of one relayer mintBatch of `count` badges, the same estimate as the claim fee. */
export function estimateBadgeMintGas(count: number): bigint {
  return GAS_BASE + GAS_PER_BADGE * BigInt(Math.max(0, count));
}

/**
 * How many badges still fit in what is left of today's badge ceiling. No
 * per-player share: the per-player limit is already `dailyBadgeCap` badges a
 * day. A gas price of zero or below fits nothing, as for blocks.
 */
export function badgesWithinBudget(o: {
  capWei: bigint;
  spentWei: bigint;
  gasPrice: bigint;
}): number {
  if (o.gasPrice <= 0n || o.capWei <= 0n) return 0;
  const room = o.capWei - o.spentWei;
  const base = GAS_BASE * o.gasPrice;
  if (room <= base) return 0;
  const n = (room - base) / (GAS_PER_BADGE * o.gasPrice);
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  return Number(n > max ? max : n);
}

/**
 * Share of the daily ceiling one player may take, across linked wallets.
 * On 21 Dec 2026 three players took 65% of the day's claim gas; this keeps
 * one long ride from spending everyone's day.
 */
export const SPONSOR_PLAYER_SHARE = 0.25;

export type BudgetFit = {
  /** Hexes that fit in what is left of today's ceiling. */
  hexes: number;
  /** Which room ran out first: the whole day's or this player's share. */
  by: "global" | "player";
};

/**
 * How many hexes still fit today, given what was already spent. Uses the
 * same per-hex gas estimate as the claim fee, which leans high, so the
 * ceiling is undershot rather than overshot. A gas price of zero or below
 * fits nothing: the caller defers instead of spending against a number
 * nobody could read.
 */
export function hexesWithinBudget(o: {
  capWei: bigint;
  spentWei: bigint;
  playerSpentWei: bigint;
  gasPrice: bigint;
  recorded: boolean;
  share?: number;
}): BudgetFit {
  const shareBp = BigInt(Math.round((o.share ?? SPONSOR_PLAYER_SHARE) * 10_000));
  const globalRoom = o.capWei - o.spentWei;
  const playerRoom = (o.capWei * shareBp) / 10_000n - o.playerSpentWei;
  const by = playerRoom < globalRoom ? "player" : "global";
  const room = by === "player" ? playerRoom : globalRoom;
  if (o.gasPrice <= 0n || o.capWei <= 0n) return { hexes: 0, by };
  const base = GAS_BASE * o.gasPrice;
  if (room <= base) return { hexes: 0, by };
  const perHex = (o.recorded ? GAS_PER_HEX_RECORDED : GAS_PER_HEX) * o.gasPrice;
  const n = (room - base) / perHex;
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  return { hexes: Number(n > max ? max : n), by };
}

/**
 * What a confirmed tx cost the relayer, in CELO wei: execution gas at the
 * effective price, plus the L1 data fee when the receipt carries one.
 */
export function receiptFeeWei(r: {
  gasUsed: bigint;
  effectiveGasPrice?: bigint | null;
  l1Fee?: unknown;
}): bigint {
  const l2 = r.gasUsed * (r.effectiveGasPrice ?? 0n);
  const raw = r.l1Fee;
  const l1 =
    typeof raw === "bigint"
      ? raw
      : typeof raw === "string" && /^0x[0-9a-f]+$/i.test(raw)
        ? BigInt(raw)
        : 0n;
  return l2 + l1;
}

export function newRunToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashRunToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Constant-time check of a presented token against the stored hash. */
export function runTokenMatches(
  storedHash: string | null | undefined,
  presented: string | null | undefined,
): boolean {
  if (!storedHash || !presented) return false;
  const a = Buffer.from(storedHash, "hex");
  const b = Buffer.from(hashRunToken(presented), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export const RUN_TOKEN_HEADER = "x-run-token";

/**
 * How long the run sponsor route waits for the receipt once the relayer has
 * sent the first tx, before it answers 202 with the tx hash and finishes in
 * the background (B081). A client that drops the connection during a long
 * wait otherwise shows an error for a claim that was mined (#7008C187).
 */
export function sponsorSentWaitMs(): number {
  return intFromEnv("SPONSOR_SENT_WAIT_MS", 5000);
}

/** Visits that must show an unminted run before the relayer steps in. */
export const OFFERS_BEFORE_SPONSOR = 3;
/** Two prompts closer together than this count as one visit. */
export const OFFER_COOLDOWN_HOURS = 6;

export type MintStatus =
  | "claimed"
  | "declined"
  | "sponsored"
  | "sponsor_denied"
  | "sponsor_capped"
  | "sponsor_failed"
  | "sponsor_deferred";
