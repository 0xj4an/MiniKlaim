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

/**
 * One bucket for every caller together (B106f). On 12-27/28 an indexer
 * rotated addresses, so the per-IP limit no longer held it back: the
 * metadata route went from 110 to 6,603 calls in 24 h, and player p95 rose
 * from 1.05 to 1.89 s in those hours. Answers served from memory (a block's
 * kept JSON or card) do not take from it, so a repeat ask stays cheap and is
 * never refused by it. Only the reads and renders behind them do.
 */
export const NFT_GLOBAL_RATE_PER_S = 4;
export const NFT_GLOBAL_BURST = 40;
/** Cold renders across every caller: the card costs a worker render. */
export const NFT_GLOBAL_IMAGE_RATE_PER_S = 1;
export const NFT_GLOBAL_IMAGE_BURST = 8;
/**
 * Requests a browser marks as coming from our own pages (Sec-Fetch-Site
 * same-origin) take from their own global bucket, so an indexer flood can
 * never starve the app. The header is set by the browser, not by page code;
 * a script could fake it, which only moves it to this bucket, still limited
 * per IP.
 */
export const NFT_OWN_RATE_PER_S = 10;
export const NFT_OWN_BURST = 50;

const GLOBAL_KEY = "all";

const bucket = processShared("nftRateLimit", () =>
  createTokenBucket(NFT_RATE_PER_S, NFT_BURST),
);

const imageBucket = processShared("nftImageRateLimit", () =>
  createTokenBucket(NFT_IMAGE_RATE_PER_S, NFT_IMAGE_BURST),
);

const globalBucket = processShared("nftGlobalRateLimit", () =>
  createTokenBucket(NFT_GLOBAL_RATE_PER_S, NFT_GLOBAL_BURST),
);
const globalImageBucket = processShared("nftGlobalImageRateLimit", () =>
  createTokenBucket(NFT_GLOBAL_IMAGE_RATE_PER_S, NFT_GLOBAL_IMAGE_BURST),
);
const ownBucket = processShared("nftOwnRateLimit", () =>
  createTokenBucket(NFT_OWN_RATE_PER_S, NFT_OWN_BURST),
);

/** Whether the browser says this request came from one of our own pages. */
export function fromOwnPage(request: Request): boolean {
  return request.headers.get("sec-fetch-site") === "same-origin";
}

/**
 * The shared limit across every caller, checked after the per-IP one and
 * after any answer from memory: a 429 when the server is already doing as
 * many of these reads as it should, otherwise null.
 */
export function nftGlobalLimited(request: Request, now = Date.now()): Response | null {
  if (fromOwnPage(request)) return refuse(ownBucket.take(GLOBAL_KEY, now));
  return refuse(globalBucket.take(GLOBAL_KEY, now));
}

/** The global limit, then the global one for cold renders. */
export function nftGlobalImageLimited(request: Request, now = Date.now()): Response | null {
  if (fromOwnPage(request)) return refuse(ownBucket.take(GLOBAL_KEY, now));
  return refuse(globalBucket.take(GLOBAL_KEY, now)) ?? refuse(globalImageBucket.take(GLOBAL_KEY, now));
}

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
  return refuse(b.take(limitKey(clientIp(request)), now));
}

function refuse({ ok, retryAfterMs }: { ok: boolean; retryAfterMs: number }): Response | null {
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
  globalBucket.reset();
  globalImageBucket.reset();
  ownBucket.reset();
}
