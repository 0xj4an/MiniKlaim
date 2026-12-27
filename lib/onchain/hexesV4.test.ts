import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readContract = vi.fn();
const chain = { hexesRecords: true, hexesAddress: "0x0000000000000000000000000000000000000001" };

vi.mock("@/lib/onchain/hexes", () => ({
  hexesPublicClient: () => ({ readContract }),
}));
vi.mock("@/lib/onchain/chains", () => ({
  DEFAULT_CHAIN_KEY: "celo",
  getChain: () => chain,
}));

import { isHexesV4 } from "@/lib/onchain/hexesV4";
import { processShared } from "@/lib/processShared";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("HEXES_V4", "on");
  chain.hexesRecords = true;
  readContract.mockReset().mockResolvedValue("0x01");
  processShared("hexesV4", () => new Map()).clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("isHexesV4", () => {
  it("is off without the exact switch, and does not ask the chain", async () => {
    for (const value of ["", "off", "true", "1", "ON"]) {
      vi.stubEnv("HEXES_V4", value);
      expect(await isHexesV4("celo")).toBe(false);
    }
    expect(readContract).not.toHaveBeenCalled();
  });

  it("is off on a chain that does not record captures", async () => {
    chain.hexesRecords = false;
    expect(await isHexesV4("celo")).toBe(false);
    expect(readContract).not.toHaveBeenCalled();
  });

  it("asks a v4 contract once", async () => {
    expect(await isHexesV4("celo")).toBe(true);
    vi.advanceTimersByTime(86_400_000);
    expect(await isHexesV4("celo")).toBe(true);
    expect(readContract).toHaveBeenCalledTimes(1);
  });

  it("stays off before the upgrade and asks again after a minute", async () => {
    readContract.mockRejectedValueOnce(new Error("reverted"));
    expect(await isHexesV4("celo")).toBe(false);
    expect(await isHexesV4("celo")).toBe(false);
    expect(readContract).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_001);
    expect(await isHexesV4("celo")).toBe(true);
  });

  it("does not wait on a node that never answers", async () => {
    readContract.mockReturnValueOnce(new Promise(() => {}));
    const answer = isHexesV4("celo");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await answer).toBe(false);
  });
});
