import { ImageResponse } from "next/og";
import { describe, expect, it } from "vitest";
import {
  BLOCK_ART_SIZE,
  HEX_ART_VERSION,
  blockArtCard,
  blockArtFonts,
  blockArtText,
} from "./blockArt";

/**
 * Satori throws on layouts TypeScript cannot see (a div with several children
 * and no display), and the route then answers 502. Render the card for real,
 * with the real fonts, and check a PNG comes out.
 */
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

async function render(el: React.ReactElement): Promise<Uint8Array> {
  const res = new ImageResponse(el, { ...BLOCK_ART_SIZE, fonts: await blockArtFonts() });
  return new Uint8Array(await res.arrayBuffer());
}

describe("block NFT art", () => {
  it("prints city, country name and 5-decimal coords", () => {
    expect(blockArtText({ city: "Lagos", country: "NGA", lat: 6.524371, lng: 3.379206 })).toEqual({
      title: "Lagos",
      country: "Nigeria",
      coords: "6.52437, 3.37921",
    });
  });

  it("no city: reads MiniKlaim block and hides the country", () => {
    const t = blockArtText({ city: null, country: "COL", lat: 4.6, lng: -74.05 });
    expect(t.title).toBe("MiniKlaim block");
    expect(t.country).toBeNull();
  });

  it("no country: hides that line only", () => {
    expect(blockArtText({ city: "Bogota", country: null, lat: 4.6, lng: -74.05 }).country).toBeNull();
  });

  it("renders a 512 px PNG, with and without a city, and a long name", async () => {
    for (const b of [
      { city: "Bogota", country: "COL", lat: 4.65821, lng: -74.05312 },
      { city: null, country: null, lat: -33.9, lng: 151.2 },
      { city: "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch", country: "GBR", lat: 53.2, lng: -4.2 },
    ]) {
      const png = await render(blockArtCard(b));
      expect([...png.slice(0, 4)]).toEqual(PNG_MAGIC);
      expect(png.byteLength).toBeGreaterThan(2000);
    }
  }, 60000);

  it("art version is 2", () => {
    expect(HEX_ART_VERSION).toBe(2);
  });
});
