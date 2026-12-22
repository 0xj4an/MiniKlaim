import { ImageResponse } from "next/og";
import { ICON_LIGHT_SVG, svgDataUrl } from "@/lib/brand-app-icons";

export const runtime = "nodejs";

const size = { width: 512, height: 512 };

/** The app icon (brand kit icon-light) at 512, for the manifest and Farcaster. */
export async function GET() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={svgDataUrl(ICON_LIGHT_SVG)} width={512} height={512} alt="" />,
    {
      ...size,
      headers: {
        "content-type": "image/png",
        "cache-control": "public, max-age=86400, immutable",
      },
    },
  );
}
