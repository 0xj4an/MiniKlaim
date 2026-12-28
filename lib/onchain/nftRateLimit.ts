import { NextResponse } from "next/server";
import { clientIp, limitKey } from "@/lib/net/clientIp";
import { createTokenBucket } from "@/lib/net/tokenBucket";
import { processShared } from "@/lib/processShared";

/**
 * Per-IP limit on the block NFT routes, /api/onchain/hexes/<id> and its
 * /image (B106d). Only indexers call them: on 12-24/25 two of them sent 99%
 * of 6,853 calls, in bursts of up to 19 a second, and took 62-82% of all
 * server time in the hours they ran (claims of 26-44 s and a 503 on the
 * challenge card at 03:03-03:06Z). Players never call these routes.
 *
 * About NFT_RATE_PER_S a second per address, with bursts up to NFT_BURST,
 * then 429 with Retry-After. Indexers back off and come again. The address
 * is read from the right of X-Forwarded-For (lib/net/clientIp), never from a
 * header the caller controls. Shared across both routes and their copies of
 * this module (lib/processShared). Per process.
 */
export const NFT_RATE_PER_S = 2;
export const NFT_BURST = 10;

/**
 * The /image route also takes from a second, slower bucket (B106e): a cold
 * card costs a render, and on 12-25 15:54Z an indexer at the shared limit
 * asked for 16 cards in 15 s.
 */
export const NFT_IMAGE_RATE_PER_S = 0.5;
export const NFT_IMAGE_BURST = 4;

const bucket = processShared("nftRateLimit", () =>
  createTokenBucket(NFT_RATE_PER_S, NFT_BURST),
);

const imageBucket = processShared("nftImageRateLimit", () =>
  createTokenBucket(NFT_IMAGE_RATE_PER_S, NFT_IMAGE_BURST),
);

/** A 429 when this caller is over the limit, otherwise null. */
export function nftRateLimited(request: Request, now = Date.now()): Response | null {
  return limited(bucket, request, now);
}

/** The shared limit, then the image one. */
export function nftImageRateLimited(request: Request, now = Date.now()): Response | null {
  return limited(bucket, request, now) ?? limited(imageBucket, request, now);
}

function limited(
  b: ReturnType<typeof createTokenBucket>,
  request: Request,
  now: number,
): Response | null {
  const { ok, retryAfterMs } = b.take(limitKey(clientIp(request)), now);
  if (ok) return null;
  const retryAfter = String(Math.max(1, Math.ceil(retryAfterMs / 1000)));
  return NextResponse.json(
    { error: "rate_limited", retryAfter: Number(retryAfter) },
    { status: 429, headers: { "Retry-After": retryAfter, "Cache-Control": "no-store" } },
  );
}

/** Tests only. */
export function resetNftRateLimit(): void {
  bucket.reset();
  imageBucket.reset();
}
