import { cellToLatLng } from "h3-js";
import { NextResponse } from "next/server";
import { HEX_ART_VERSION } from "@/lib/onchain/blockArt";
import { blockMeta, keptMeta, missingKind, nftRow } from "@/lib/onchain/hexArtCache";
import { tokenIdToH3 } from "@/lib/onchain/hexes";
import { nftGlobalLimited, nftRateLimited } from "@/lib/onchain/nftRateLimit";

/**
 * ERC-721 metadata for a block. `MiniKlaimHexes.tokenURI(id)` returns
 * `<baseUri><id>`, which points here.
 *
 * The route did not exist until 13 Nov 2026. Indexers had been asking for it
 * all along: 8,413 requests in under five hours that day, every one a 404
 * that rendered the whole not-found page (p50 1.4 s), and no block showed a
 * name or a place in any wallet or marketplace.
 *
 * One read by primary key, reused for a minute (B106: indexers ask in
 * bursts). A block we have never recorded, or one with no ERC-721 token
 * (`tokenURI` reverts for it), is a 404, remembered for a minute (no token
 * yet) or ten (never recorded) so a repeat ask does not reach the database
 * (B106d). The JSON of a block with
 * its city is kept in memory and cached like its image. Callers are limited
 * per IP, and what is not answered from memory also across every caller
 * (lib/onchain/nftRateLimit).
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
// Same as the image: fixed once the block has its city.
const FIXED_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "public, max-age=31536000, immutable",
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const limited = nftRateLimited(request);
  if (limited) return limited;
  const { id } = await params;
  const h3 = tokenIdToH3(id);
  const kept = h3 ? keptMeta(h3) : undefined;
  if (kept) {
    return new Response(kept.body, { headers: FIXED_HEADERS });
  }
  // Past memory, a read: limited across every caller too (B106f).
  const busy = nftGlobalLimited(request);
  if (busy) return busy;
  const row = h3 ? await nftRow(h3) : null;
  if (!h3 || !row) return notFound(h3);

  const meta = blockMeta(h3, row, () => {
    const base = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.miniklaim.fun";
    const [lat, lng] = cellToLatLng(h3);
    const place = [row.city, row.country].filter(Boolean).join(", ");
    return JSON.stringify({
      name: `MiniKlaim block ${h3}`,
      description: place
        ? `A block in ${place}, captured by moving through it in MiniKlaim, the territory game on Celo.`
        : "A block captured by moving through it in MiniKlaim, the territory game on Celo.",
      image: `${base}/api/onchain/hexes/${id}/image?v=${HEX_ART_VERSION}`,
      external_url: base,
      attributes: [
        ...(row.country ? [{ trait_type: "Country", value: row.country }] : []),
        ...(row.city ? [{ trait_type: "City", value: row.city }] : []),
        { trait_type: "Latitude", value: lat.toFixed(5) },
        { trait_type: "Longitude", value: lng.toFixed(5) },
      ],
    });
  });
  return new Response(meta.body, {
    headers: row.city
      ? FIXED_HEADERS
      : { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" },
  });
}
