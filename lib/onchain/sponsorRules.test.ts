import { afterEach, describe, expect, it } from "vitest";
import {
  badgesWithinBudget,
  dailyBadgeCap,
  dailyHexCap,
  estimateBadgeMintGas,
  dailyTokenCap,
  estimateClaimGas,
  estimateMintTokensGas,
  MINT_TOKENS_MAX,
  parseMintLimit,
  playerTxMaxHexes,
  feeInToken,
  feeWithBuffer,
  hashRunToken,
  newRunToken,
  remainingHexAllowance,
  runTokenMatches,
  hexesWithinBudget,
  receiptFeeWei,
  sponsorBadgeDailyCeloCap,
  sponsorDailyCeloCap,
  SPONSOR_PLAYER_SHARE,
} from "@/lib/onchain/sponsorRules";

// FeeCurrencyDirectory rate for USDm/USDT adapters on Celo, Oct 2026:
// 0.098149 token per CELO, both sides scaled by 1e24.
const RATE = {
  numerator: 98_149_010_000_000_000_000_000n,
  denominator: 1_000_000_000_000_000_000_000_000n,
};

describe("estimateClaimGas", () => {
  it("grows per hex and per badge", () => {
    expect(estimateClaimGas(0)).toBe(200_000n);
    expect(estimateClaimGas(10)).toBe(550_000n);
    expect(estimateClaimGas(10, 2)).toBe(750_000n);
  });

  it("is far cheaper once Hexes records (v2)", () => {
    expect(estimateClaimGas(10, 0, true)).toBe(240_000n);
    // The largest real run (8,463 hexes) measured ~26.6M; 8,000 must stay
    // under the 30M block even with this high per-hex estimate.
    expect(estimateClaimGas(playerTxMaxHexes(true), 0, true)).toBeLessThan(
      33_000_000n,
    );
  });
});

describe("playerTxMaxHexes", () => {
  it("lifts the one-tx limit from 700 to 8,000 hexes on v2", () => {
    expect(playerTxMaxHexes(false)).toBe(700);
    expect(playerTxMaxHexes(true)).toBe(8000);
  });
});

describe("estimateMintTokensGas", () => {
  it("keeps a full mint batch near 21M gas", () => {
    expect(estimateMintTokensGas(MINT_TOKENS_MAX)).toBe(21_200_000n);
  });
});

describe("feeInToken", () => {
  it("converts a CELO fee into USDT units and rounds up", () => {
    // 100 hexes at 202.5 gwei with the 30% buffer.
    const fee = feeWithBuffer(estimateClaimGas(100), 202_500_000_000n);
    const usdt = feeInToken(fee, RATE, 6);
    // 3.7M gas * 202.5 gwei * 1.3 = ~0.974 CELO, * 0.098 = ~0.0956 USDT.
    expect(usdt).toBeGreaterThan(90_000n);
    expect(usdt).toBeLessThan(100_000n);
  });

  it("keeps 18-decimal tokens in 18 decimals", () => {
    const usdm = feeInToken(10n ** 18n, RATE, 18);
    expect(usdm).toBe(98_149_010_000_000_000n);
  });

  it("returns zero for a broken rate instead of throwing", () => {
    expect(feeInToken(10n ** 18n, { numerator: 1n, denominator: 0n }, 6)).toBe(
      0n,
    );
  });
});

describe("remainingHexAllowance", () => {
  afterEach(() => {
    delete process.env.SPONSOR_DAILY_HEX_CAP;
  });

  it("defaults to 1000 hexes a day", () => {
    // Raised from 200 on 4 Nov 2026, when claiming became free: at 200 the
    // claim was free end to end on 88.4% of playing days, at 1000 on 96.4%,
    // for 32 US cents a day more.
    expect(dailyHexCap()).toBe(1000);
    expect(remainingHexAllowance(0)).toBe(1000);
    expect(remainingHexAllowance(150)).toBe(850);
    expect(remainingHexAllowance(1400)).toBe(0);
  });

  it("reads the cap from the environment", () => {
    process.env.SPONSOR_DAILY_HEX_CAP = "50";
    expect(remainingHexAllowance(20)).toBe(30);
  });
});

describe("badge and NFT allowances", () => {
  afterEach(() => {
    delete process.env.SPONSOR_DAILY_BADGE_CAP;
    delete process.env.SPONSOR_DAILY_TOKEN_CAP;
    delete process.env.SPONSOR_DAILY_BADGE_TX_CAP;
  });

  it("defaults to 3 badges and 100 NFTs a day", () => {
    expect(dailyBadgeCap()).toBe(3);
    expect(dailyTokenCap()).toBe(100);
  });

  it("ignores the old per-transaction badge setting", () => {
    // Production still carries SPONSOR_DAILY_BADGE_TX_CAP=2; it counted
    // transactions and must not become a cap of 2 badges.
    process.env.SPONSOR_DAILY_BADGE_TX_CAP = "2";
    expect(dailyBadgeCap()).toBe(3);
  });

  it("reads both caps from the environment", () => {
    process.env.SPONSOR_DAILY_BADGE_CAP = "5";
    process.env.SPONSOR_DAILY_TOKEN_CAP = "40";
    expect(dailyBadgeCap()).toBe(5);
    expect(dailyTokenCap()).toBe(40);
  });
});

describe("run tokens", () => {
  it("accepts only the token that produced the hash", () => {
    const token = newRunToken();
    const stored = hashRunToken(token);
    expect(runTokenMatches(stored, token)).toBe(true);
    expect(runTokenMatches(stored, newRunToken())).toBe(false);
    expect(runTokenMatches(stored, null)).toBe(false);
    expect(runTokenMatches(null, token)).toBe(false);
  });
});

describe("parseMintLimit", () => {
  it("takes a sensible batch and floors a fractional one", () => {
    expect(parseMintLimit({ limit: 100 })).toBe(100);
    expect(parseMintLimit({ limit: 100.9 })).toBe(100);
  });

  it("clamps above the per-tx maximum", () => {
    expect(parseMintLimit({ limit: 5000 })).toBe(MINT_TOKENS_MAX);
  });

  it("falls back to the maximum for anything else", () => {
    for (const body of [
      null,
      {},
      { limit: 0 },
      { limit: -5 },
      { limit: "100" },
      { limit: Number.NaN },
      { limit: Number.POSITIVE_INFINITY },
      "not an object",
    ]) {
      expect(parseMintLimit(body)).toBeNull();
    }
  });
});

describe("daily CELO ceiling (B021)", () => {
  const CELO = 10n ** 18n;
  // 25 gwei: 0.0001 CELO per recorded hex, 0.005 CELO base per tx.
  const GWEI25 = 25_000_000_000n;
  const prev = process.env.SPONSOR_DAILY_CELO_CAP;
  afterEach(() => {
    if (prev === undefined) delete process.env.SPONSOR_DAILY_CELO_CAP;
    else process.env.SPONSOR_DAILY_CELO_CAP = prev;
  });

  it("is off unless set to a positive number", () => {
    delete process.env.SPONSOR_DAILY_CELO_CAP;
    expect(sponsorDailyCeloCap()).toBeNull();
    for (const v of ["", " ", "0", "-3", "abc"]) {
      process.env.SPONSOR_DAILY_CELO_CAP = v;
      expect(sponsorDailyCeloCap()).toBeNull();
    }
    process.env.SPONSOR_DAILY_CELO_CAP = "12.5";
    expect(sponsorDailyCeloCap()).toBe(12.5);
  });

  it("fits what is left of the day after the base cost", () => {
    const fit = hexesWithinBudget({
      capWei: 10n * CELO,
      spentWei: 0n,
      playerSpentWei: 0n,
      gasPrice: GWEI25,
      recorded: true,
    });
    // Player share binds first: 2.5 CELO, minus 0.005 base, at 0.0001 each.
    expect(SPONSOR_PLAYER_SHARE).toBe(0.25);
    expect(fit).toEqual({ hexes: 24_950, by: "player" });
  });

  it("stops at the day's ceiling whoever spent it", () => {
    const fit = hexesWithinBudget({
      capWei: 10n * CELO,
      spentWei: 10n * CELO,
      playerSpentWei: 0n,
      gasPrice: GWEI25,
      recorded: true,
    });
    expect(fit).toEqual({ hexes: 0, by: "global" });
  });

  it("stops one player at 25% while the day still has room", () => {
    const fit = hexesWithinBudget({
      capWei: 10n * CELO,
      spentWei: 3n * CELO,
      playerSpentWei: (10n * CELO) / 4n,
      gasPrice: GWEI25,
      recorded: true,
    });
    expect(fit).toEqual({ hexes: 0, by: "player" });
  });

  it("fits nothing when the room does not cover the base cost or the gas price is unknown", () => {
    const base = {
      capWei: CELO,
      spentWei: CELO - 1_000_000_000_000_000n,
      playerSpentWei: 0n,
      recorded: true,
    };
    expect(hexesWithinBudget({ ...base, gasPrice: GWEI25 }).hexes).toBe(0);
    expect(hexesWithinBudget({ ...base, spentWei: 0n, gasPrice: 0n }).hexes).toBe(0);
  });

  it("prices unrecorded hexes at the mint rate", () => {
    const fit = hexesWithinBudget({
      capWei: 4n * CELO,
      spentWei: 0n,
      playerSpentWei: 0n,
      gasPrice: GWEI25,
      recorded: false,
    });
    // 1 CELO share - 0.005 base, at 35k gas x 25 gwei = 0.000875 CELO each.
    expect(fit.hexes).toBe(1137);
  });

  it("reads a tx's cost from its receipt, with any L1 fee", () => {
    expect(receiptFeeWei({ gasUsed: 100_000n, effectiveGasPrice: GWEI25 })).toBe(
      2_500_000_000_000_000n,
    );
    expect(
      receiptFeeWei({ gasUsed: 100_000n, effectiveGasPrice: GWEI25, l1Fee: 7n }),
    ).toBe(2_500_000_000_000_007n);
    expect(
      receiptFeeWei({ gasUsed: 1n, effectiveGasPrice: 1n, l1Fee: "0x10" }),
    ).toBe(17n);
    expect(receiptFeeWei({ gasUsed: 5n, effectiveGasPrice: null, l1Fee: null })).toBe(0n);
  });
});

describe("daily CELO ceiling on sponsored badges", () => {
  const CELO = 10n ** 18n;
  // 25 gwei: 0.005 CELO base per tx, 0.0025 CELO per badge.
  const GWEI25 = 25_000_000_000n;
  const prev = process.env.SPONSOR_BADGE_DAILY_CELO_CAP;
  afterEach(() => {
    if (prev === undefined) delete process.env.SPONSOR_BADGE_DAILY_CELO_CAP;
    else process.env.SPONSOR_BADGE_DAILY_CELO_CAP = prev;
  });

  it("is off unless set to a positive number, apart from the claim ceiling", () => {
    delete process.env.SPONSOR_BADGE_DAILY_CELO_CAP;
    expect(sponsorBadgeDailyCeloCap()).toBeNull();
    for (const v of ["", " ", "0", "-5", "five"]) {
      process.env.SPONSOR_BADGE_DAILY_CELO_CAP = v;
      expect(sponsorBadgeDailyCeloCap()).toBeNull();
    }
    process.env.SPONSOR_BADGE_DAILY_CELO_CAP = "5";
    expect(sponsorBadgeDailyCeloCap()).toBe(5);
    const claims = process.env.SPONSOR_DAILY_CELO_CAP;
    delete process.env.SPONSOR_DAILY_CELO_CAP;
    expect(sponsorDailyCeloCap()).toBeNull();
    if (claims !== undefined) process.env.SPONSOR_DAILY_CELO_CAP = claims;
  });

  it("estimates a batch the same way as the claim fee", () => {
    expect(estimateBadgeMintGas(3)).toBe(500_000n);
    expect(estimateBadgeMintGas(3)).toBe(estimateClaimGas(0, 3));
    expect(estimateBadgeMintGas(-1)).toBe(200_000n);
  });

  it("fits what is left of the day after the base cost", () => {
    // 5 CELO, nothing spent: (5 - 0.005) / 0.0025 = 1,998 badges.
    expect(badgesWithinBudget({ capWei: 5n * CELO, spentWei: 0n, gasPrice: GWEI25 })).toBe(1_998);
    // 0.0125 CELO left: (0.0125 - 0.005) / 0.0025 = 3.
    expect(
      badgesWithinBudget({ capWei: 5n * CELO, spentWei: 5n * CELO - 12_500_000_000_000_000n, gasPrice: GWEI25 }),
    ).toBe(3);
  });

  it("fits nothing once spent, over, or when the price is unknown", () => {
    expect(badgesWithinBudget({ capWei: 5n * CELO, spentWei: 5n * CELO, gasPrice: GWEI25 })).toBe(0);
    expect(badgesWithinBudget({ capWei: 5n * CELO, spentWei: 6n * CELO, gasPrice: GWEI25 })).toBe(0);
    expect(badgesWithinBudget({ capWei: 5n * CELO, spentWei: 0n, gasPrice: 0n })).toBe(0);
    expect(badgesWithinBudget({ capWei: 0n, spentWei: 0n, gasPrice: GWEI25 })).toBe(0);
  });
});
