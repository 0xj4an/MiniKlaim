import { BlockNotFoundError } from "viem";
import { describe, expect, it, vi } from "vitest";
import { BLOCK_RETRY_MS, withBlockRetry } from "./blockRetry";

const notFound = () => new BlockNotFoundError({ blockNumber: 5n });

describe("withBlockRetry", () => {
  it("returns the first answer without waiting", async () => {
    const wait = vi.fn(async () => {});
    expect(await withBlockRetry(async () => 7, wait)).toBe(7);
    expect(wait).not.toHaveBeenCalled();
  });

  it("retries once after the backoff when the block is not found", async () => {
    const wait = vi.fn(async () => {});
    const read = vi.fn().mockRejectedValueOnce(notFound()).mockResolvedValueOnce(9);
    expect(await withBlockRetry(read, wait)).toBe(9);
    expect(read).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(BLOCK_RETRY_MS);
  });

  it("throws on a second miss", async () => {
    const read = vi.fn().mockRejectedValue(notFound());
    await expect(withBlockRetry(read, async () => {})).rejects.toBeInstanceOf(BlockNotFoundError);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("does not retry other errors", async () => {
    const read = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(withBlockRetry(read, async () => {})).rejects.toThrow("boom");
    expect(read).toHaveBeenCalledTimes(1);
  });
});
