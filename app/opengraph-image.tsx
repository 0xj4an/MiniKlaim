import { ImageResponse } from "next/og";
import {
  Brand,
  CardFrame,
  Column,
  MapPanel,
  OG,
  OG_SIZE,
  ogFonts,
  sampleMapSvg,
} from "@/lib/og/brand";

export const alt = "MiniKlaim. Cross it. It's yours.";
export const size = OG_SIZE;
export const contentType = "image/png";

const PANEL = { width: 552, height: 534 };

/** The site card (kit template site-og). Exported so a test can render it. */
export function siteCard() {
  return (
    <CardFrame
      left={
        <Column>
          <Brand logo={72} word={56} />
          <div
            style={{
              display: "flex",
              fontFamily: "BarlowC",
              fontWeight: 800,
              fontSize: 120,
              lineHeight: 0.9,
            }}
          >
            Cross it. It&apos;s yours.
          </div>
          <div
            style={{
              display: "flex",
              fontFamily: "Barlow",
              fontSize: 28,
              lineHeight: 1.35,
              color: OG.sub,
            }}
          >
            Walk, ride, drive or fly. Every block you cross stays yours until
            someone crosses it.
          </div>
        </Column>
      }
      right={
        <MapPanel
          svg={sampleMapSvg(PANEL.width - 6, PANEL.height - 6, 24)}
          width={PANEL.width}
          height={PANEL.height}
        />
      }
    />
  );
}

export default async function OpengraphImage() {
  return new ImageResponse(siteCard(), { ...size, fonts: await ogFonts() });
}
