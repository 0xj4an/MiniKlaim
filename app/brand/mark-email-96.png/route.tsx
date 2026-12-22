import { ImageResponse } from "next/og";
import { logoSvg, svgUrl } from "@/lib/og/brand";

export const runtime = "nodejs";

const size = { width: 96, height: 96 };

/**
 * The MK token for the support email (kit files/email/mark-email-96.png):
 * the light mark on a transparent background, which reads in light and
 * dark mail apps. The email links it at miniklaim.fun/brand/.
 */
export async function GET() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={svgUrl(logoSvg(96))} width={96} height={96} alt="" />,
    {
      ...size,
      headers: {
        "content-type": "image/png",
        "cache-control": "public, max-age=86400, immutable",
      },
    },
  );
}
