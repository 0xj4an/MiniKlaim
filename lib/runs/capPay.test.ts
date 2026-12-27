import { describe, expect, it } from "vitest";
import type { FeeCurrency } from "@/lib/onchain/chains";
import { TOKENS } from "@/lib/tokens";
import { PLAYER_TX_MAX_HEXES_RECORDED } from "@/lib/onchain/sponsorRules";
import { CAP_PAY_MAX_HEXES, formatCapPay, pickCapPay } from "./capPay";

const usdt: FeeCurrency = {
  symbol: "USDT",
  token: TOKENS.USDT.address,
  adapter: TOKENS.USDT.feeAdapter,
};
const usdm: FeeCurrency = {
  symbol: "USDm",
  token: TOKENS.USDm.address,
  adapter: TOKENS.USDm.feeAdapter,
};
// 0.05 USD per CELO, 18-decimal scaled.
const rate = { numerator: 5n * 10n ** 16n, denominator: 10n ** 18n };
const oneCelo = 10n ** 18n;

describe("pickCapPay", () => {
  it("picks the first held stablecoin that covers the fee", () => {
    const pay = pickCapPay({
      feeWei: oneCelo,
      rate,
      held: [usdt, usdm],
      balances: { USDT: { value: 1_000_000n }, USDm: { value: 10n ** 18n } },
      celo: null,
    });
    expect(pay?.symbol).toBe("USDT");
    expect(pay?.amount).toBe(50_000n);
    expect(pay?.adapter).toBe(TOKENS.USDT.feeAdapter);
  });

  it("skips a dust balance for the next token", () => {
    const pay = pickCapPay({
      feeWei: oneCelo,
      rate,
      held: [usdt, usdm],
      balances: { USDT: { value: 10n }, USDm: { value: 10n ** 18n } },
      celo: null,
    });
    expect(pay?.symbol).toBe("USDm");
  });

  it("falls back to CELO, also for a wallet that cannot pay gas in a token", () => {
    const pay = pickCapPay({ feeWei: oneCelo, rate, held: [], balances: {}, celo: 2n * oneCelo });
    expect(pay).toEqual({ symbol: "CELO", amount: oneCelo, decimals: 18, adapter: null });
  });

  it("is null when nothing covers the fee", () => {
    expect(
      pickCapPay({
        feeWei: oneCelo,
        rate,
        held: [usdt],
        balances: { USDT: { value: 1n } },
        celo: oneCelo - 1n,
      }),
    ).toBeNull();
  });

  it("uses CELO only when the rate is unknown", () => {
    const pay = pickCapPay({
      feeWei: oneCelo,
      rate: null,
      held: [usdt],
      balances: { USDT: { value: 10n ** 9n } },
      celo: oneCelo,
    });
    expect(pay?.symbol).toBe("CELO");
  });
});

describe("formatCapPay", () => {
  it("rounds up to the cent and never shows zero", () => {
    expect(formatCapPay({ symbol: "USDT", amount: 50_001n, decimals: 6, adapter: null }, "en")).toBe(
      "0.06 USDT",
    );
    expect(formatCapPay({ symbol: "USDT", amount: 1n, decimals: 6, adapter: null }, "es")).toBe(
      "0,01 USDT",
    );
    expect(formatCapPay({ symbol: "CELO", amount: 1_110_000_000_000_000_000n, decimals: 18, adapter: null }, "es")).toBe(
      "1,11 CELO",
    );
  });
});

describe("CAP_PAY_MAX_HEXES", () => {
  it("matches the server's limit for one player tx", () => {
    expect(CAP_PAY_MAX_HEXES).toBe(PLAYER_TX_MAX_HEXES_RECORDED);
  });
});
