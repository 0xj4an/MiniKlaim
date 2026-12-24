import { cellToLatLng } from "h3-js";
import { ImageResponse } from "next/og";
import { NextResponse } from "next/server";
import {
  BLOCK_ART_SIZE,
  blockArtCard,
  blockArtFonts,
} from "@/lib/onchain/blockArt";
import { blockArtPng } from "@/lib/onchain/hexArtCache";
import { tokenIdToH3 } from "@/lib/onchain/hexes";

/**
 * The block NFT image (B074 step 6). The metadata route points here with
 * `?v=<HEX_ART_VERSION>`. Same lookup as the metadata: a block we have never
 * recorded is a 404.
 *
 * Immutable only once the block has its city: city resolution can still be
 * pending at capture, and an immutable "MiniKlaim block" card would then stay
 * in caches after the city is known.
 *
 * The PNG is rendered once per block, art version and place, kept in memory
 * (B106) and, once the block has its city, in the hex_art table (B106b), so
 * a deploy does not start cold. Cold fetches go through a small gate, so a
 * burst waits its turn instead of starving every other request
 * (lib/onchain/hexArtCache).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const h3 = tokenIdToH3(id);
  if (!h3) {
    return NextResponse.json({ error: "unknown block" }, { status: 404 });
  }
  const art = await blockArtPng(h3, async (place) => {
    const [lat, lng] = cellToLatLng(h3);
    const res = new ImageResponse(
      blockArtCard({ city: place.city, country: place.country, lat, lng }),
      { ...BLOCK_ART_SIZE, fonts: await blockArtFonts() },
    );
    return new Uint8Array(await res.arrayBuffer());
  });
  if (!art) {
    return NextResponse.json({ error: "unknown block" }, { status: 404 });
  }

  return new Response(art.png as BodyInit, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": art.city
        ? "public, max-age=31536000, immutable"
        : "public, max-age=3600",
    },
  });
}
