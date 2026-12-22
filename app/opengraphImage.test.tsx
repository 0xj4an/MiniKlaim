import { ImageResponse } from "next/og";
import { describe, expect, it } from "vitest";
import { ogFonts } from "@/lib/og/brand";
import { siteCard, size } from "./opengraph-image";

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

describe("site OG image", () => {
  it("renders the kit card with the brand fonts", async () => {
    const res = new ImageResponse(siteCard(), { ...size, fonts: await ogFonts() });
    const png = new Uint8Array(await res.arrayBuffer());
    expect([...png.slice(0, 4)]).toEqual(PNG_MAGIC);
    expect(png.byteLength).toBeGreaterThan(1000);
  }, 30000);
});
