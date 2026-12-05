import { describe, expect, it, vi } from "vitest";
import {
  BadgeHoldingsUnavailable,
  badgePeerChains,
  type BadgeHoldingsReader,
  heldOnAnyBadgeChain,
} from "@/lib/onchain/badgeHoldings";
import { withoutHeld } from "@/lib/onchain/badgeSet";

type Key = "celo" | "celoSepolia" | "soneium" | "third";

const INFO: Record<Key, { configured: boolean; testnet: boolean }> = {
  celo: { configured: true, testnet: false },
  celoSepolia: { configured: true, testnet: true },
  soneium: { configured: true, testnet: false },
  third: { configured: false, testnet: false },
};
const ALL: Key[] = ["celo", "celoSepolia", "soneium", "third"];

const CELO_WALLET = "0x1111111111111111111111111111111111111111";
const SONEIUM_WALLET = "0x2222222222222222222222222222222222222222";

function readerFrom(
  holdings: Record<string, Record<string, number[]>>,
  failing: string[] = [],
): BadgeHoldingsReader {
  const read = async (wallet: string, chain: string) => {
    if (failing.includes(chain)) throw new Error(`rpc down on ${chain}`);
    return holdings[chain]?.[wallet] ?? [];
  };
  return {
    lenient: vi.fn(async (w: string, c: string) => {
      try {
        return await read(w, c);
      } catch {
        return [];
      }
    }),
    strict: vi.fn(read),
  };
}

describe("badgePeerChains", () => {
  it("puts the target first and adds configured chains of the same network", () => {
    expect(badgePeerChains<Key>("celo", ALL, (k) => INFO[k])).toEqual([
      "celo",
      "soneium",
    ]);
    expect(badgePeerChains<Key>("soneium", ALL, (k) => INFO[k])).toEqual([
      "soneium",
      "celo",
    ]);
  });

  it("keeps testnet and mainnet apart", () => {
    expect(badgePeerChains<Key>("celoSepolia", ALL, (k) => INFO[k])).toEqual([
      "celoSepolia",
    ]);
  });

  it("picks up a new chain once its Badges contract is configured", () => {
    const info = (k: Key) =>
      k === "third" ? { configured: true, testnet: false } : INFO[k];
    expect(badgePeerChains<Key>("celo", ALL, info)).toEqual([
      "celo",
      "soneium",
      "third",
    ]);
  });
});

describe("heldOnAnyBadgeChain", () => {
  it("counts a badge held on another chain by a linked wallet", async () => {
    // Badge 1 on Celo (MiniPay wallet), badge 10 on Soneium (smart account).
    const reader = readerFrom({
      celo: { [CELO_WALLET]: [1] },
      soneium: { [SONEIUM_WALLET]: [10] },
    });
    const held = await heldOnAnyBadgeChain(
      [CELO_WALLET, SONEIUM_WALLET],
      "celo",
      ["celo", "soneium"],
      reader,
    );
    expect(held).toEqual([1, 10]);
    // The Celo voucher must not offer badge 10 again.
    expect(withoutHeld([1n, 2n, 10n], held)).toEqual([2n]);
  });

  it("reads every linked wallet on every chain", async () => {
    const reader = readerFrom({
      soneium: { [CELO_WALLET]: [3] },
    });
    const held = await heldOnAnyBadgeChain(
      [CELO_WALLET, SONEIUM_WALLET],
      "celo",
      ["celo", "soneium"],
      reader,
    );
    expect(held).toEqual([3]);
    expect(reader.lenient).toHaveBeenCalledTimes(2);
    expect(reader.strict).toHaveBeenCalledTimes(2);
  });

  it("fails closed when another chain cannot be read", async () => {
    const reader = readerFrom({ celo: { [CELO_WALLET]: [1] } }, ["soneium"]);
    await expect(
      heldOnAnyBadgeChain([CELO_WALLET], "celo", ["celo", "soneium"], reader),
    ).rejects.toBeInstanceOf(BadgeHoldingsUnavailable);
  });

  it("keeps the target chain lenient, as the contract dedups there", async () => {
    const reader = readerFrom({ soneium: { [CELO_WALLET]: [4] } }, ["celo"]);
    await expect(
      heldOnAnyBadgeChain([CELO_WALLET], "celo", ["celo", "soneium"], reader),
    ).resolves.toEqual([4]);
  });

  it("matches the single-chain result when there is only one chain", async () => {
    const reader = readerFrom({ celo: { [CELO_WALLET]: [5, 2, 5] } });
    await expect(
      heldOnAnyBadgeChain([CELO_WALLET], "celo", ["celo"], reader),
    ).resolves.toEqual([2, 5]);
    expect(reader.strict).not.toHaveBeenCalled();
  });
});
