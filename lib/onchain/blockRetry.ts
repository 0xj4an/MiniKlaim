import { BlockNotFoundError } from "viem";

/** How long to wait before the one retry. RPC nodes behind a load balancer can lag the head by a block or two. */
export const BLOCK_RETRY_MS = 1_500;

type Sleep = (ms: number) => Promise<void>;
const sleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Run a block read and retry it once if the node answered "block not found".
 * That happens when one node gave us the head and the next call lands on a node
 * that has not seen that block yet. Any other error, or a second miss, is thrown.
 */
export async function withBlockRetry<T>(read: () => Promise<T>, wait: Sleep = sleep): Promise<T> {
  try {
    return await read();
  } catch (e) {
    if (!(e instanceof BlockNotFoundError)) throw e;
    await wait(BLOCK_RETRY_MS);
    return read();
  }
}
