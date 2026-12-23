import { describe, expect, it } from "vitest";
import { formatPrize, roundTokenAmount } from "./format";

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const ENTRY = BigInt(1_000_000);

function shortLine(balance: bigint) {
  const have = roundTokenAmount(USDT, balance, "down");
  const missing = roundTokenAmount(USDT, ENTRY - balance, "up");
  return [formatPrize(USDT, have.toString(), "es"), formatPrize(USDT, missing.toString(), "es")];
}

describe("roundTokenAmount", () => {
  it("never shows a short balance as the full entry", () => {
    expect(shortLine(BigInt(996_000))).toEqual(["0,99 USDT", "0,01 USDT"]);
    expect(shortLine(BigInt(999_999))).toEqual(["0,99 USDT", "0,01 USDT"]);
  });

  it("leaves whole cents alone", () => {
    expect(shortLine(BigInt(420_000))).toEqual(["0,42 USDT", "0,58 USDT"]);
    expect(shortLine(BigInt(0))).toEqual(["0 USDT", "1 USDT"]);
  });

  it("returns an unknown token amount as is", () => {
    expect(roundTokenAmount("0x0000000000000000000000000000000000000009", BigInt(123), "up")).toBe(BigInt(123));
  });
});
