import { ImageResponse } from "next/og";
import { ICON_LIGHT_SVG, svgDataUrl } from "@/lib/brand-app-icons";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** The home-screen icon on iOS: the brand kit's icon-light at 180. */
export default function AppleIcon() {
  return new ImageResponse(
    <img src={svgDataUrl(ICON_LIGHT_SVG)} width={180} height={180} alt="" />,
    { ...size },
  );
}
