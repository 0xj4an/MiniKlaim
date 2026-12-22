import { eq } from "drizzle-orm";
import { cellToLatLng } from "h3-js";
import { ImageResponse } from "next/og";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hexes } from "@/lib/db/schema";
import { BLOCK_ART_SIZE, blockArtCard, blockArtFonts } from "@/lib/onchain/blockArt";
import { tokenIdToH3 } from "@/lib/onchain/hexes";

export const dynamic = "force-dynamic";

/**
 * The block NFT image (B074 step 6). The metadata route points here with
 * `?v=<HEX_ART_VERSION>`. Same lookup as the metadata: a block we have never
 * recorded is a 404.
 *
 * Immutable only once the block has its city: city resolution can still be
 * pending at capture, and an immutable "MiniKlaim block" card would then stay
 * in caches after the city is known.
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
  const [row] = await db
    .select({ country: hexes.country, city: hexes.city })
    .from(hexes)
    .where(eq(hexes.h3Id, h3))
    .limit(1);
  if (!row) {
    return NextResponse.json({ error: "unknown block" }, { status: 404 });
  }

  const [lat, lng] = cellToLatLng(h3);
  return new ImageResponse(blockArtCard({ city: row.city, country: row.country, lat, lng }), {
    ...BLOCK_ART_SIZE,
    fonts: await blockArtFonts(),
    headers: {
      "Cache-Control": row.city
        ? "public, max-age=31536000, immutable"
        : "public, max-age=3600",
    },
  });
}
