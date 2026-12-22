import { ImageResponse } from "next/og";
import { ICON_MASKABLE_SVG, svgDataUrl } from "@/lib/brand-app-icons";

export const runtime = "nodejs";

const size = { width: 512, height: 512 };

/** The maskable app icon (brand kit icon-maskable): the mark inside the safe zone. */
export async function GET() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={svgDataUrl(ICON_MASKABLE_SVG)} width={512} height={512} alt="" />,
    {
      ...size,
      headers: {
        "content-type": "image/png",
        "cache-control": "public, max-age=86400, immutable",
      },
    },
  );
}
