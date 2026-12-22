import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The share cards (site, run, profile) in the brand kit's "Tablero" look:
 * marca/files/templates (site-og, run-card, profile-card). Light theme, the
 * kit's first; 1200 x 630.
 */

export const OG_SIZE = { width: 1200, height: 630 };

/** Kit tokens, light (marca/files/tokens). */
export const OG = {
  bg: "#F5F7F9",
  surface: "#FFFFFF",
  ink: "#1B2140",
  sub: "#566074",
  orange: "#F2541B",
  orangeText: "#B83C0C",
  sun: "#FFC233",
  rival: "#D83A78",
  map: "#EEF1F4",
  grid: "#D5DCE4",
  road: "#FFFFFF",
} as const;

type OgFont = {
  name: string;
  data: Buffer;
  weight: 400 | 600 | 800;
  style: "normal";
};

let fontsLoad: Promise<OgFont[]> | null = null;

/**
 * Barlow 400/600 and Barlow Condensed 800, the app's type. TTF, because
 * next/og cannot read the app's woff2. They live under lib/ because the
 * production image copies lib/ and not app/ (Dockerfile). Read once.
 */
export function ogFonts(): Promise<OgFont[]> {
  fontsLoad ??= (async (): Promise<OgFont[]> => {
    const dir = join(process.cwd(), "lib/og/fonts");
    const [regular, semi, condensed] = await Promise.all([
      readFile(join(dir, "Barlow-Regular.ttf")),
      readFile(join(dir, "Barlow-SemiBold.ttf")),
      readFile(join(dir, "BarlowCondensed-ExtraBold.ttf")),
    ]);
    return [
      { name: "Barlow", data: regular, weight: 400, style: "normal" },
      { name: "Barlow", data: semi, weight: 600, style: "normal" },
      { name: "BarlowC", data: condensed, weight: 800, style: "normal" },
    ];
  })().catch((e: unknown) => {
    fontsLoad = null;
    throw e;
  });
  return fontsLoad;
}

const S3 = Math.sqrt(3);

/** A pointy-top hexagon's points around (cx, cy). */
export function hexPoints(cx: number, cy: number, r: number): string {
  const s = (r * S3) / 2;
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

/** "MK" in Barlow Condensed 800, as outlines (1000 units to the em). */
const MK_PATH =
  "M376 -700H515Q520 -700 523.5 -696.5Q527 -693 527 -688V-12Q527 -7 523.5 -3.5Q520 0 515 0H373Q368 0 364.5 -3.5Q361 -7 361 -12V-441Q361 -445 359.0 -445.5Q357 -446 355 -443L285 -321Q281 -313 279 -313Q277 -313 272 -321L202 -443Q200 -446 198.0 -446.0Q196 -446 196 -442V-12Q196 -7 192.5 -3.5Q189 0 184 0H42Q37 0 33.5 -3.5Q30 -7 30 -12V-688Q30 -693 33.5 -696.5Q37 -700 42 -700H182Q192 -700 197 -692L277 -547Q280 -543 283 -547L361 -692Q365 -700 376 -700ZM593 -12V-688Q593 -693 596.5 -696.5Q600 -700 605 -700H747Q752 -700 755.5 -696.5Q759 -693 759 -688V-462Q759 -458 761.0 -458.0Q763 -458 765 -461L870 -691Q874 -700 884 -700H1034Q1041 -700 1043.5 -696.5Q1046 -693 1043 -686L898 -392Q897 -388 897 -386L1049 -14Q1050 -12 1050 -8Q1050 0 1040 0H889Q878 0 875 -9L785 -243Q784 -246 782.0 -246.0Q780 -246 778 -243L760 -207Q759 -205 759 -201V-12Q759 -7 755.5 -3.5Q752 0 747 0H605Q600 0 596.5 -3.5Q593 -7 593 -12Z";

/** The MK token (kit logoMK, light): orange hex on an ink edge and drop. */
export function logoSvg(sz: number): string {
  const c = sz / 2;
  const r = sz * 0.42;
  const e = sz * 0.05;
  const sw = sz * 0.045;
  const top = c - e * 0.4;
  const scale = (r * 0.86) / 1000;
  const x = c - (1050 * scale) / 2;
  const y = top + r * 0.3;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sz} ${sz}" width="${sz}" height="${sz}"><polygon points="${hexPoints(c, c + e * 0.6, r)}" fill="${OG.ink}"/><polygon points="${hexPoints(c, top, r)}" fill="${OG.orange}" stroke="${OG.ink}" stroke-width="${sw}" stroke-linejoin="round"/><path transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${scale.toFixed(5)})" d="${MK_PATH}" fill="#ffffff"/></svg>`;
}

export function svgUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/** The kit flag at (x, y) for a block of radius r (templates/lib.js flagAt). */
export function flagSvg(x: number, y: number, r: number): string {
  return `<path d="M${x - r * 0.18} ${y + r * 0.35} L${x - r * 0.18} ${y - r * 1.25}" stroke="${OG.ink}" stroke-width="${r * 0.16}" stroke-linecap="round"/><path d="M${x - r * 0.18} ${y - r * 1.25} L${x + r * 0.85} ${y - r * 0.9} L${x - r * 0.18} ${y - r * 0.5} Z" fill="${OG.sun}" stroke="${OG.ink}" stroke-width="${r * 0.11}" stroke-linejoin="round"/>`;
}

/** Three soft streets under the blocks, as in the kit's map panel. */
function roads(w: number, h: number, r: number): string {
  return `<g stroke="${OG.road}" stroke-width="${r * 0.5}" fill="none" stroke-linecap="round"><path d="M-20 ${h * 0.68} C ${w * 0.3} ${h * 0.6}, ${w * 0.6} ${h * 0.78}, ${w + 20} ${h * 0.56}"/><path d="M${w * 0.22} -20 L ${w * 0.3} ${h + 20}"/><path d="M${w * 0.82} -20 C ${w * 0.74} ${h * 0.4}, ${w * 0.92} ${h * 0.6}, ${w * 0.84} ${h + 20}"/></g>`;
}

/** The kit's sample route and the rival blocks around it, in axial cells. */
const TRAIL: Array<[number, number]> = (() => {
  let q = 0;
  let r = 0;
  const out: Array<[number, number]> = [[0, 0]];
  for (const c of "UURUUURUUUU") {
    if (c === "U") {
      q++;
      r--;
    } else q++;
    out.push([q, r]);
  }
  return out;
})();
const RIVALS: Array<[number, number]> = [
  [4, -1], [5, -1], [5, -2], [1, -5], [0, -5], [9, -7], [10, -8], [6, -9], [5, -9], [2, -1],
];

/**
 * The kit's map panel with its sample route (site and profile cards), or
 * the same board with no route on it (`withRoute` false).
 */
export function sampleMapSvg(w: number, h: number, r: number, withRoute = true): string {
  const ax = (q: number, rr: number): [number, number] => [r * S3 * (q + rr / 2), r * 1.5 * rr];
  const pts = TRAIL.map(([q, rr]) => ax(q, rr));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const ox = w / 2 - (Math.min(...xs) + Math.max(...xs)) / 2;
  const oy = h / 2 - (Math.min(...ys) + Math.max(...ys)) / 2;
  const at = (q: number, rr: number): [number, number] => {
    const [x, y] = ax(q, rr);
    return [x + ox, y + oy];
  };
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${OG.map}"/>${roads(w, h, r)}`;
  const rows = Math.ceil(h / (r * 1.5)) + 6;
  const cols = Math.ceil(w / (r * S3)) + rows + 6;
  const r0 = -Math.ceil(oy / (r * 1.5)) - 3;
  for (let rr = r0; rr < r0 + rows + 3; rr++) {
    for (let q = -cols; q < cols; q++) {
      const [x, y] = at(q, rr);
      if (x < -r || x > w + r || y < -r || y > h + r) continue;
      s += `<polygon points="${hexPoints(x, y, r - 0.8)}" fill="none" stroke="${OG.grid}" stroke-width="${Math.max(1, r * 0.06)}"/>`;
    }
  }
  for (const [q, rr] of RIVALS) {
    const [x, y] = at(q, rr);
    s += `<polygon points="${hexPoints(x, y, r - 1)}" fill="${OG.rival}" fill-opacity="0.22" stroke="${OG.rival}" stroke-width="${r * 0.08}" stroke-linejoin="round"/>`;
  }
  if (!withRoute) return `${s}</svg>`;
  const e = r * 0.16;
  const sw = r * 0.11;
  for (const [q, rr] of TRAIL) {
    const [x, y] = at(q, rr);
    s += `<polygon points="${hexPoints(x, y + e, r - 1)}" fill="${OG.ink}"/>`;
  }
  for (const [q, rr] of TRAIL) {
    const [x, y] = at(q, rr);
    s += `<polygon points="${hexPoints(x, y, r - 1)}" fill="${OG.orange}" stroke="${OG.ink}" stroke-width="${sw}" stroke-linejoin="round"/>`;
  }
  const [sx, sy] = at(...TRAIL[0]);
  s += `<circle cx="${sx}" cy="${sy}" r="${r * 0.3}" fill="#fff" stroke="${OG.ink}" stroke-width="${sw}"/>`;
  const [fx, fy] = at(...TRAIL[TRAIL.length - 1]);
  s += flagSvg(fx, fy, r);
  return `${s}</svg>`;
}

/** A run's own blocks on the kit map: drop, orange token, start dot, flag. */
export function runMapSvg(
  w: number,
  h: number,
  shape: {
    cells: string;
    grid: string;
    start: [number, number] | null;
    end: [number, number] | null;
    cellPx: number;
  },
): string {
  const r = Math.max(4, shape.cellPx / 2);
  const e = Math.max(1.5, r * 0.16);
  const sw = Math.max(1.2, r * 0.11);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${OG.map}"/>${roads(w, h, Math.max(r, 12))}`;
  if (shape.grid)
    s += `<path d="${shape.grid}" fill="none" stroke="${OG.grid}" stroke-width="${Math.max(1, r * 0.06)}"/>`;
  // A long drive drawn small: an ink edge would swallow the blocks, so the
  // route gets an orange line of its own, on the ink drop.
  const thin = shape.cellPx < 12;
  const line = thin ? Math.max(3, 10 - shape.cellPx) : sw;
  s += `<path transform="translate(0 ${e.toFixed(1)})" d="${shape.cells}" fill="${OG.ink}" stroke="${OG.ink}" stroke-width="${line}" stroke-linejoin="round"/>`;
  s += `<path d="${shape.cells}" fill="${OG.orange}" stroke="${thin ? OG.orange : OG.ink}" stroke-width="${line}" stroke-linejoin="round"/>`;
  const mark = Math.max(9, r);
  if (shape.start)
    s += `<circle cx="${shape.start[0]}" cy="${shape.start[1]}" r="${mark * 0.32}" fill="#fff" stroke="${OG.ink}" stroke-width="${Math.max(2, mark * 0.11)}"/>`;
  if (shape.end) s += flagSvg(shape.end[0], shape.end[1], Math.max(14, r));
  return `${s}</svg>`;
}

/** The map panel: an ink-edged card on its drop (kit "panel"). */
export function MapPanel({ svg, width, height }: { svg: string; width: number; height: number }) {
  return (
    <div
      style={{
        display: "flex",
        width,
        height,
        borderRadius: 28,
        border: `3px solid ${OG.ink}`,
        boxShadow: `0 8px 0 ${OG.ink}`,
        overflow: "hidden",
        background: OG.map,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={svgUrl(svg)} width={width - 6} height={height - 6} alt="" />
    </div>
  );
}

/** Logo token and wordmark. */
export function Brand({ logo, word }: { logo: number; word: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={svgUrl(logoSvg(logo))} width={logo} height={logo} alt="" />
      <div
        style={{
          display: "flex",
          marginLeft: 12,
          fontFamily: "BarlowC",
          fontWeight: 800,
          fontSize: word,
          lineHeight: 1,
          color: OG.ink,
        }}
      >
        MiniKlaim
      </div>
    </div>
  );
}

/** A row of figures under an ink rule (kit run-card and profile-card). */
export function StatRow({
  items,
  size,
}: {
  items: Array<{ value: string; label: string; orange?: boolean }>;
  size: number;
}) {
  return (
    <div
      style={{
        display: "flex",
        borderTop: `2px solid ${OG.ink}`,
        paddingTop: 20,
      }}
    >
      {items.map((it) => (
        <div
          key={it.label}
          style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}
        >
          <div
            style={{
              display: "flex",
              fontFamily: "BarlowC",
              fontWeight: 800,
              fontSize: size,
              lineHeight: 1,
              color: it.orange ? OG.orange : OG.ink,
            }}
          >
            {it.value}
          </div>
          <div
            style={{
              display: "flex",
              fontFamily: "Barlow",
              fontWeight: 400,
              fontSize: 20,
              lineHeight: 1,
              color: OG.sub,
              marginTop: 6,
            }}
          >
            {it.label}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The text column of a card. Satori does not flatten a fragment into its
 * parent's flex, so the column is its own element.
 */
export function Column({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: 504,
        marginRight: 48,
      }}
    >
      {children}
    </div>
  );
}

/** The 1200 x 630 frame: text column (a Column) left, map panel right. */
export function CardFrame({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        background: OG.bg,
        padding: 48,
        fontFamily: "Barlow",
        color: OG.ink,
      }}
    >
      {left}
      {right}
    </div>
  );
}

/** Not found: the same frame with one line, no map. */
export function NotFound({ label }: { label: string }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: OG.bg,
        padding: 48,
        color: OG.ink,
      }}
    >
      <Brand logo={56} word={40} />
      <div style={{ display: "flex", fontFamily: "BarlowC", fontWeight: 800, fontSize: 96, lineHeight: 0.9 }}>
        {label}
      </div>
      <div style={{ display: "flex", fontFamily: "Barlow", fontSize: 28, color: OG.sub }}>miniklaim.fun</div>
    </div>
  );
}
