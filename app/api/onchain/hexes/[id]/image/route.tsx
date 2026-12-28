import * as Sentry from "@sentry/nextjs";
import { cellToLatLng } from "h3-js";
import { NextResponse } from "next/server";
import { BUSY_RETRY_AFTER_S, RenderBusyError } from "@/lib/onchain/artRenderPool";
import { renderBlockArt } from "@/lib/onchain/blockArtRender";
import { blockArtPng, keptArt, missingKind } from "@/lib/onchain/hexArtCache";
import { tokenIdToH3 } from "@/lib/onchain/hexes";
import { nftGlobalImageLimited, nftImageRateLimited } from "@/lib/onchain/nftRateLimit";
import { createLogger } from "@/lib/logger";

const log = createLogger("hexImage");

/**
 * A failed render (the worker died mid-card, a font or DB read failed) is not
 * an image: answer 503 with Retry-After and no-store, so no browser, CDN or NFT
 * indexer keeps the failure, and they ask again. Indexers such as Blockscout
 * retry a 5xx later; a 200 placeholder would be cached as the NFT's image.
 */
export const FAILED_RETRY_AFTER_S = 60;

function tryLater(error: string, retryAfterS: number) {
  return NextResponse.json(
    { error, retryAfter: retryAfterS },
    { status: 503, headers: { "Retry-After": String(retryAfterS), "Cache-Control": "no-store" } },
  );
}

/**
 * The block NFT image (B074 step 6). The metadata route points here with
 * `?v=<HEX_ART_VERSION>`. Same lookup as the metadata: a block we have never
 * recorded, or one with no ERC-721 token, is a 404 and is not rendered
 * (B106d). Callers are limited per IP (lib/onchain/nftRateLimit).
 *
 * Immutable only once the block has its city: city resolution can still be
 * pending at capture, and an immutable "MiniKlaim block" card would then stay
 * in caches after the city is known.
 *
 * The PNG is rendered once per block, art version and place, kept in memory
 * (B106) and, once the block has its city, in the hex_art table (B106b), so
 * a deploy does not start cold. Cold renders run in a worker thread, one at
 * a time with a short queue, and a full queue answers 503 with Retry-After
 * (lib/onchain/artRenderPool, B106e). Any other render failure answers 503
 * too, never a cacheable error (B112). Callers also take from a slower image
 * bucket on top of the shared NFT one.
 */
/**
 * A block with no token yet can be minted any minute, and an indexer that
 * kept the 404 would show nothing for the new NFT: a minute. A block never
 * recorded: an hour.
 */
function notFound(h3: string | null) {
  const soon = h3 !== null && missingKind(h3) === "noToken";
  return NextResponse.json(
    { error: "unknown block" },
    { status: 404, headers: { "Cache-Control": soon ? "public, max-age=60" : "public, max-age=3600" } },
  );
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const limited = nftImageRateLimited(request);
  if (limited) return limited;
  const { id } = await params;
  const h3 = tokenIdToH3(id);
  if (!h3) return notFound(null);
  // A kept card costs nothing: answer it before the global limit (B106f).
  const kept = keptArt(h3);
  if (kept) return pngResponse(kept.png, true);
  const busy = nftGlobalImageLimited(request);
  if (busy) return busy;
  let art;
  try {
    art = await blockArtPng(h3, (place) => {
      const [lat, lng] = cellToLatLng(h3);
      return renderBlockArt({ city: place.city, country: place.country, lat, lng });
    });
  } catch (e) {
    if (e instanceof RenderBusyError) return tryLater("busy", BUSY_RETRY_AFTER_S);
    Sentry.captureException(e, {
      tags: { flow: "hex-image", step: "render" },
      fingerprint: ["hex-image-render-failed"],
    });
    log.error("render failed", { h3, error: e instanceof Error ? e.message : String(e) });
    return tryLater("render failed", FAILED_RETRY_AFTER_S);
  }
  if (!art) return notFound(h3);

  return pngResponse(art.png, !!art.city);
}

function pngResponse(png: Uint8Array, fixed: boolean): Response {
  return new Response(png as BodyInit, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": fixed ? "public, max-age=31536000, immutable" : "public, max-age=3600",
    },
  });
}
