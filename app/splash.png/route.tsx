import { ImageResponse } from "next/og";
import { ICON_LIGHT_SVG, svgDataUrl } from "@/lib/brand-app-icons";

export const runtime = "nodejs";

const size = { width: 200, height: 200 };

/** Farcaster splash: the app icon at 200, on a white splash background. */
export async function GET() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={svgDataUrl(ICON_LIGHT_SVG)} width={200} height={200} alt="" />,
    {
      ...size,
      headers: {
        "content-type": "image/png",
        "cache-control": "public, max-age=86400, immutable",
      },
    },
  );
}
