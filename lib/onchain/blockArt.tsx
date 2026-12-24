// Block NFT art (B074 step 6): the image a wallet shows for a MiniKlaim block.
// Spec: Design, 2026-12-22. A 512 px PNG rendered with next/og, light theme
// only, because wallets show it on their own backgrounds. Place names need a
// real font, so this is a PNG and not an SVG with outlined text.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { placeLabel } from "@/lib/share/runCard";

/**
 * Version of the block art. The metadata points at `/image?v=<version>` and
 * the image is cached as immutable, so bump this on any art change and every
 * cache fetches the new URL. 2 = the brand art (art version 1 was the site's
 * opengraph image).
 */
export const HEX_ART_VERSION = 2;

export const BLOCK_ART_SIZE = { width: 512, height: 512 } as const;

const INK = "#1b2140";
const ORANGE = "#f2541b";
const BG = "#f5f7f9";
const GRID = "#d5dce4";
const MUTED = "#566074";

let fonts: ReturnType<typeof readFonts> | null = null;

/**
 * Barlow 600 and Barlow Condensed 800 as TTF (satori reads no woff2). OFL, see
 * lib/onchain/fonts/OFL.txt. Read once per process: the files never change
 * while it runs, and a burst of image requests read them on every render.
 */
export function blockArtFonts() {
  fonts ??= readFonts().catch((e) => {
    fonts = null;
    throw e;
  });
  return fonts;
}

async function readFonts() {
  const dir = join(process.cwd(), "lib/onchain/fonts");
  const [barlow, condensed] = await Promise.all([
    readFile(join(dir, "Barlow-SemiBold.ttf")),
    readFile(join(dir, "BarlowCondensed-ExtraBold.ttf")),
  ]);
  return [
    { name: "Barlow", data: barlow, weight: 600 as const, style: "normal" as const },
    { name: "Barlow Condensed", data: condensed, weight: 800 as const, style: "normal" as const },
  ];
}

/** Pointy-top hexagon points, same rounding as the brand source (lib.js hp). */
function hexPoints(cx: number, cy: number, r: number): string {
  const s = (r * Math.sqrt(3)) / 2;
  const h = r / 2;
  return [
    [cx, cy - r],
    [cx + s, cy - h],
    [cx + s, cy + h],
    [cx, cy + r],
    [cx - s, cy + h],
    [cx - s, cy - h],
  ]
    .map((p) => p.map((v) => v.toFixed(1)).join(","))
    .join(" ");
}

const R = 66;
const X0 = 256;
const Y0 = 184;

/** The board: a flat grid of pointy hexes with one cell centred on the token. */
const GRID_POINTS: string[] = (() => {
  const w = R * Math.sqrt(3);
  const out: string[] = [];
  for (let row = -4; row < 5; row++) {
    for (let col = -4; col < 5; col++) {
      const cx = X0 + col * w + (Math.abs(row) % 2 ? w / 2 : 0);
      out.push(hexPoints(cx, Y0 + row * R * 1.5, R));
    }
  }
  return out;
})();

/** MK mark, from the brand file files/logo/mark-light.svg. */
const MK_PATH =
  "M376 -700H515Q520 -700 523.5 -696.5Q527 -693 527 -688V-12Q527 -7 523.5 -3.5Q520 0 515 0H373Q368 0 364.5 -3.5Q361 -7 361 -12V-441Q361 -445 359.0 -445.5Q357 -446 355 -443L285 -321Q281 -313 279 -313Q277 -313 272 -321L202 -443Q200 -446 198.0 -446.0Q196 -446 196 -442V-12Q196 -7 192.5 -3.5Q189 0 184 0H42Q37 0 33.5 -3.5Q30 -7 30 -12V-688Q30 -693 33.5 -696.5Q37 -700 42 -700H182Q192 -700 197 -692L277 -547Q280 -543 283 -547L361 -692Q365 -700 376 -700ZM593 -12V-688Q593 -693 596.5 -696.5Q600 -700 605 -700H747Q752 -700 755.5 -696.5Q759 -693 759 -688V-462Q759 -458 761.0 -458.0Q763 -458 765 -461L870 -691Q874 -700 884 -700H1034Q1041 -700 1043.5 -696.5Q1046 -693 1043 -686L898 -392Q897 -388 897 -386L1049 -14Q1050 -12 1050 -8Q1050 0 1040 0H889Q878 0 875 -9L785 -243Q784 -246 782.0 -246.0Q780 -246 778 -243L760 -207Q759 -205 759 -201V-12Q759 -7 755.5 -3.5Q752 0 747 0H605Q600 0 596.5 -3.5Q593 -7 593 -12Z";

function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512">
      <polygon points="256.0,56.3 442.2,163.8 442.2,378.9 256.0,486.4 69.8,378.9 69.8,163.8" fill={INK} />
      <polygon
        points="256.0,30.7 442.2,138.2 442.2,353.3 256.0,460.8 69.8,353.3 69.8,138.2"
        fill={ORANGE}
        stroke={INK}
        strokeWidth="23.04"
        strokeLinejoin="round"
      />
      <path transform="translate(157.71 310.27) scale(0.18493)" d={MK_PATH} fill="#ffffff" />
    </svg>
  );
}

export type BlockArtInput = {
  city: string | null;
  /** ISO 3166-1 alpha-3, as the hexes table keeps it. */
  country: string | null;
  lat: number;
  lng: number;
};

/** What the card prints: no city reads "MiniKlaim block" and hides the country. */
export function blockArtText(b: BlockArtInput): { title: string; country: string | null; coords: string } {
  const country = b.country ? placeLabel(null, b.country, "en") || null : null;
  return {
    title: b.city ?? "MiniKlaim block",
    country: b.city ? country : null,
    coords: `${b.lat.toFixed(5)}, ${b.lng.toFixed(5)}`,
  };
}

/** The 512 x 512 card. No H3 id and no owner: the metadata carries those, and ownership changes. */
export function blockArtCard(b: BlockArtInput) {
  const t = blockArtText(b);
  return (
    <div style={{ width: 512, height: 512, display: "flex", position: "relative", background: BG }}>
      <svg
        width="512"
        height="512"
        viewBox="0 0 512 512"
        style={{ position: "absolute", left: 0, top: 0 }}
      >
        {GRID_POINTS.map((p) => (
          <polygon key={p} points={p} fill="none" stroke={GRID} strokeWidth="2" />
        ))}
        <polygon points={hexPoints(X0, Y0 + 12, R - 4)} fill={INK} />
        <polygon
          points={hexPoints(X0, Y0, R - 4)}
          fill={ORANGE}
          stroke={INK}
          strokeWidth="7"
          strokeLinejoin="round"
        />
      </svg>
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: 512,
          height: 512,
          display: "flex",
          backgroundImage: `linear-gradient(to bottom, rgba(245,247,249,0) 52%, ${BG} 70%)`,
        }}
      />
      <div
        style={{
          position: "absolute",
          left: 32,
          top: 332,
          width: 448,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          style={{
            fontFamily: "Barlow Condensed",
            fontWeight: 800,
            fontSize: 52,
            lineHeight: 1,
            color: INK,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            maxWidth: 440,
          }}
        >
          {t.title}
        </div>
        {t.country ? (
          <div
            style={{
              fontFamily: "Barlow",
              fontWeight: 600,
              fontSize: 24,
              lineHeight: 1.2,
              color: MUTED,
              marginTop: 8,
            }}
          >
            {t.country}
          </div>
        ) : null}
      </div>
      <div
        style={{
          position: "absolute",
          left: 32,
          right: 32,
          bottom: 28,
          display: "flex",
          alignItems: "center",
        }}
      >
        <Mark size={36} />
        <div
          style={{
            fontFamily: "Barlow Condensed",
            fontWeight: 800,
            fontSize: 26,
            color: INK,
            marginLeft: 10,
          }}
        >
          MiniKlaim
        </div>
        <div style={{ flex: 1, display: "flex" }} />
        <div style={{ fontFamily: "Barlow", fontWeight: 600, fontSize: 18, color: MUTED }}>
          {t.coords}
        </div>
      </div>
    </div>
  );
}
