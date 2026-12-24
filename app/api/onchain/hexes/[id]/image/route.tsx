import { cellToLatLng } from "h3-js";
import { ImageResponse } from "next/og";
import { NextResponse } from "next/server";
import { BLOCK_ART_SIZE, HEX_ART_VERSION, blockArtCard, blockArtFonts } from "@/lib/onchain/blockArt";
import { hexArt, hexRow } from "@/lib/onchain/hexArtCache";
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
 * The PNG is rendered once per block, art version and place, and kept in
 * memory (B106): indexers fetch these in bursts and each render took the
 * event loop for a while. Cold renders go through a small gate, so a burst
 * waits its turn instead of starving every other request.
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
  const row = await hexRow(h3);
  if (!row) {
    return NextResponse.json({ error: "unknown block" }, { status: 404 });
  }

  const key = `${h3}|${HEX_ART_VERSION}|${row.city ?? ""}|${row.country ?? ""}`;
  const png = await hexArt(key, async () => {
    const [lat, lng] = cellToLatLng(h3);
    const res = new ImageResponse(
      blockArtCard({ city: row.city, country: row.country, lat, lng }),
      { ...BLOCK_ART_SIZE, fonts: await blockArtFonts() },
    );
    return new Uint8Array(await res.arrayBuffer());
  });

  return new Response(png as BodyInit, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": row.city
        ? "public, max-age=31536000, immutable"
        : "public, max-age=3600",
    },
  });
}
