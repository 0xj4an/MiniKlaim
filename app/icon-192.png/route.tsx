import { ImageResponse } from "next/og";
import { ICON_LIGHT_SVG, svgDataUrl } from "@/lib/brand-app-icons";

export const runtime = "nodejs";

const size = { width: 192, height: 192 };

/** The app icon (brand kit icon-light) at 192, for the manifest. */
export async function GET() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={svgDataUrl(ICON_LIGHT_SVG)} width={192} height={192} alt="" />,
    {
      ...size,
      headers: {
        "content-type": "image/png",
        "cache-control": "public, max-age=86400, immutable",
      },
    },
  );
}
