import { type Chain, createPublicClient, http } from "viem";
import { processShared } from "@/lib/processShared";

/**
 * One read client per chain for the whole server process, with JSON-RPC
 * batching: the reads a request starts in the same tick go to the RPC as
 * one HTTP request.
 *
 * Before, every read built its own client (dropsPublicClient, the hexes,
 * badges and rewards clients, each `createPublicClient` per call), and the
 * challenge card's player half started its chain reads together: the
 * allowance, the balance and the badges held by each linked wallet. Each
 * one took its own connection to forno, and only one of them could reuse
 * the connection already open; the rest paid a TLS handshake. Measured from
 * inside the web container on 2 Jan 2027: a cold call 420 to 1,680 ms, a
 * call on an open connection 70 to 250 ms, an open connection still good
 * after 40 s idle, and forno answers a batch of two in one round trip.
 * The card's funds part had a p95 of 0.56 s at the median minute and
 * 1.27 s at the p90 minute (09-11Z).
 *
 * On globalThis (lib/processShared), so the claim routes, the challenge
 * card and the settle scripts use one instance, not one per server chunk.
 *
 * RPC_BATCH=off sends every read on its own again, without a deploy (the
 * container only needs the env change and a restart).
 */
export const RPC_BATCH_SIZE = 20;

export function rpcBatchOn(): boolean {
  return process.env.RPC_BATCH?.trim().toLowerCase() !== "off";
}

function make(chain: Chain, batch: boolean) {
  return createPublicClient({
    chain,
    transport: http(undefined, batch ? { batch: { batchSize: RPC_BATCH_SIZE, wait: 0 } } : {}),
  });
}

export type SharedPublicClient = ReturnType<typeof make>;

const clients = processShared(
  "onchain.publicClients",
  () => new Map<string, SharedPublicClient>(),
);

/** The process's read client for this chain (keyed by chain id and the switch). */
export function sharedPublicClient(chain: Chain): SharedPublicClient {
  const batch = rpcBatchOn();
  const key = `${chain.id}:${batch ? "batch" : "single"}`;
  let client = clients.get(key);
  if (!client) {
    client = make(chain, batch);
    clients.set(key, client);
  }
  return client;
}

/** Tests only. */
export function clearSharedPublicClients(): void {
  clients.clear();
}
