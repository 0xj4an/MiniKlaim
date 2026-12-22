import {
  BlockNotFoundError,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  type Hex,
} from "viem";
import { describe, expect, it, vi } from "vitest";

// Only the RPC read is under test; the module also imports the db.
vi.mock("@/lib/db", () => ({ db: {} }));

import { readChainTxFrom, type TxClient } from "./ownerKeyRekey";

const HASH = ("0x" + "ab".repeat(32)) as Hex;

function client(over: Partial<Record<keyof TxClient, () => Promise<unknown>>>): TxClient {
  return {
    getTransactionReceipt: over.getTransactionReceipt ??
      (async () => ({ status: "success", blockNumber: 86024580n })),
    getTransaction: over.getTransaction ??
      (async () => ({
        from: "0xcf16252b2f5c4d1f53fd8788e9ed0420891f8aef",
        to: "0xcf16252b2f5c4d1f53fd8788e9ed0420891f8aef",
        input: "0x",
        value: 0n,
        chainId: 42220,
      })),
    getBlock: over.getBlock ?? (async () => ({ timestamp: 1_766_389_320n })),
  } as unknown as TxClient;
}

describe("readChainTxFrom", () => {
  it("returns the tx with its block time", async () => {
    const res = await readChainTxFrom(client({}), HASH);
    expect(res?.receiptStatus).toBe("success");
    expect(res?.blockTimeMs).toBe(1_766_389_320_000);
  });

  it("is null while the receipt is not there", async () => {
    const res = await readChainTxFrom(
      client({
        getTransactionReceipt: async () =>
          Promise.reject(new TransactionReceiptNotFoundError({ hash: HASH })),
      }),
      HASH,
    );
    expect(res).toBeNull();
  });

  it("is null while the tx is not there", async () => {
    const res = await readChainTxFrom(
      client({ getTransaction: async () => Promise.reject(new TransactionNotFoundError({ hash: HASH })) }),
      HASH,
    );
    expect(res).toBeNull();
  });

  it("throws a network error on the receipt instead of retrying forever", async () => {
    await expect(
      readChainTxFrom(
        client({ getTransactionReceipt: async () => Promise.reject(new Error("fetch failed")) }),
        HASH,
      ),
    ).rejects.toThrow("fetch failed");
  });

  it("is null, not a throw, when the node does not serve the block yet (B086)", async () => {
    const res = await readChainTxFrom(
      client({
        getBlock: async () => Promise.reject(new BlockNotFoundError({ blockNumber: 86024580n })),
      }),
      HASH,
    );
    expect(res).toBeNull();
  });

  it("still throws any other block error", async () => {
    await expect(
      readChainTxFrom(client({ getBlock: async () => Promise.reject(new Error("rpc down")) }), HASH),
    ).rejects.toThrow("rpc down");
  });
});
