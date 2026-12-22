// Generates lib/onchain/badgeFrame.ts and its fixture from the brand folder (marca: source/ and files/badges/).
// Usage: node scripts/gen-badge-frame.mjs <marcaDir> <repoDir>
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const [marca, repo] = process.argv.slice(2);
const src = path.join(marca, "source");
// The brand source is CommonJS.
const load = createRequire(import.meta.url);
const { GLYPHS, TOP } = load(path.join(src, "badges.js"));
const { TH } = load(path.join(src, "lib.js"));
const D = JSON.parse(fs.readFileSync(path.join(src, "digits.json")));

// Characters any glyph's <text> uses: only those go in the digit table.
const used = new Set();
for (const g of Object.values(GLYPHS)) {
  for (const m of g.matchAll(/<text[^>]*>([^<]+)<\/text>/g)) for (const c of m[1]) used.add(c);
}
const digits = {};
for (const c of [...used].sort()) {
  if (!D.g[c]) throw new Error("no outline for " + JSON.stringify(c));
  digits[c] = { adv: D.g[c].adv, d: D.g[c].d };
}
const ids = Object.keys(GLYPHS).map(Number).sort((a, b) => a - b);
const pick = (t) => ({ orange: t.orange, deep: t.deep, sun: t.sun, ink: t.ink, bg: t.bg });

const lines = [];
lines.push(`// GENERATED from the brand source (marca/source/badges.js, lib.js, digits.json)`);
lines.push(`// by scripts/gen-badge-frame.mjs. Do not edit by hand: change the brand`);
lines.push(`// source and regenerate. badgeFrame.test.ts checks every id against the brand files.`);
lines.push(``);
lines.push(`/** Badge art theme. The on-chain image uses light. */`);
lines.push(`export type BadgeTheme = "light" | "dark";`);
lines.push(``);
lines.push(`const THEMES: Record<BadgeTheme, { orange: string; deep: string; sun: string; ink: string; bg: string }> = ${JSON.stringify({ light: pick(TH.light), dark: pick(TH.dark) })};`);
lines.push(``);
lines.push(`/** Barlow Condensed 800 outlines for the characters the badges use. */`);
lines.push(`const DIGITS: { upm: number; g: Record<string, { adv: number; d: string }> } = ${JSON.stringify({ upm: D.upm, g: digits })};`);
lines.push(``);
lines.push(`/** Top tier of each family: drawn with the sun ring. */`);
lines.push(`export const BADGE_TOP_TIER: ReadonlySet<number> = new Set(${JSON.stringify([...TOP].sort((a, b) => a - b))});`);
lines.push(``);
lines.push(`/** Glyph per id, numbers still as <text> (outlined at render). */`);
lines.push(`const GLYPHS: Record<number, string> = {`);
for (const id of ids) lines.push(`  ${id}: ${JSON.stringify(GLYPHS[id])},`);
lines.push(`};`);
lines.push(``);
lines.push(`export const BADGE_FRAME_IDS: readonly number[] = ${JSON.stringify(ids)};`);
lines.push(``);
lines.push(`function hexPoints(cx: number, cy: number, r: number): string {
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

const TEXT_RE =
  /<text x="([\\d.]+)" y="([\\d.]+)" font-size="([\\d.]+)" font-weight="\\d+" text-anchor="middle" fill="([^"]+)"[^>]*>([^<]+)<\\/text>/g;

/** <text> to outline paths, so a wallet shows the brand font without loading it. */
function outline(svg: string): string {
  return svg.replace(TEXT_RE, (_m, x: string, y: string, sz: string, fill: string, txt: string) => {
    const k = Number(sz) / DIGITS.upm;
    let w = 0;
    for (const c of txt) w += DIGITS.g[c]?.adv ?? 0;
    let cx = Number(x) - (w * k) / 2;
    let out = "";
    for (const c of txt) {
      const g = DIGITS.g[c];
      if (!g) continue;
      out += \`<path transform="translate(\${cx.toFixed(2)} \${y}) scale(\${k.toFixed(4)})" d="\${g.d}"/>\`;
      cx += g.adv * k;
    }
    return \`<g fill="\${fill}">\${out}</g>\`;
  });
}

/**
 * The badge medallion in the brand frame (Tablero): flat orange token, ink
 * edge and drop (light) or deep drop (dark), sun ring on the top tier of each
 * family. At size 256 the output is byte for byte the brand file
 * marca/files/badges/badge-<id>-<theme>.svg.
 */
export function badgeFrameSvg(id: number, size = 256, theme: BadgeTheme = "light"): string {
  const t = THEMES[theme];
  const edge = theme === "dark" ? t.bg : t.ink;
  const drop = theme === "dark" ? t.deep : t.ink;
  const g = outline(GLYPHS[id] ?? "").replace(/#ea580c/g, t.orange);
  const ring = BADGE_TOP_TIER.has(id)
    ? \`<polygon points="\${hexPoints(128, 124, 92)}" fill="none" stroke="\${t.sun}" stroke-width="8" stroke-linejoin="round"/>\`
    : "";
  return \`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="\${size}" height="\${size}"><polygon points="\${hexPoints(128, 136, 110)}" fill="\${drop}"/><polygon points="\${hexPoints(128, 124, 110)}" fill="\${t.orange}" stroke="\${edge}" stroke-width="10" stroke-linejoin="round"/>\${ring}\${g}</svg>\`;
}
`);
fs.writeFileSync(path.join(repo, "lib/onchain/badgeFrame.ts"), lines.join("\n"));

// Fixture: sha256 of every brand file, to pin the port to the brand.
const files = path.join(marca, "files/badges");
const sums = {};
for (const id of ids) for (const th of ["light", "dark"]) {
  const f = path.join(files, `badge-${id}-${th}.svg`);
  sums[`${id}-${th}`] = crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
}
fs.writeFileSync(path.join(repo, "lib/onchain/badgeFrame.fixture.json"), JSON.stringify(sums, null, 1) + "\n");
console.log("ids", ids.length, "chars", Object.keys(digits).join(""));
