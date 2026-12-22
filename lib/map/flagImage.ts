import type * as maplibregl from "maplibre-gl";
import { BLOCK_EDGE, FLAG_SUN } from "@/lib/map/hexColors";
import type { ResolvedTheme } from "@/lib/themeShared";

export const FLAG_IMAGE = "mk-flag";

/** The flag drawn at 2x: 28 x 28 CSS pixels, pole foot at the bottom left. */
const SIZE = 56;

/** Pole and edge: ink in light, light on the dark map. */
export function flagEdge(theme: ResolvedTheme): string {
  return theme === "dark" ? "#EEF1F7" : BLOCK_EDGE;
}

/**
 * Draw the flag on a 2D context in a 24-unit box (the kit icon's grid),
 * scaled by `scale`, with the pole foot at (x, y).
 */
export function drawFlag(
  ctx: Pick<
    CanvasRenderingContext2D,
    | "beginPath"
    | "moveTo"
    | "lineTo"
    | "closePath"
    | "fill"
    | "stroke"
    | "fillStyle"
    | "strokeStyle"
    | "lineWidth"
  > & { lineJoin?: CanvasLineJoin; lineCap?: CanvasLineCap },
  x: number,
  y: number,
  scale: number,
  theme: ResolvedTheme,
): void {
  // Kit flag.svg: pole M6 21V4, pennant M6 4 l12 4 -12 5.
  const px = (u: number) => x + (u - 6) * scale;
  const py = (u: number) => y + (u - 21) * scale;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.lineWidth = 2 * scale;
  // Pennant edge: ink in light, sun-deep in dark (kit templates).
  ctx.strokeStyle = theme === "dark" ? "#A87A0C" : BLOCK_EDGE;
  ctx.fillStyle = FLAG_SUN;
  ctx.beginPath();
  ctx.moveTo(px(6), py(4));
  ctx.lineTo(px(18), py(8));
  ctx.lineTo(px(6), py(13));
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = flagEdge(theme);
  ctx.beginPath();
  ctx.moveTo(px(6), py(21));
  ctx.lineTo(px(6), py(4));
  ctx.stroke();
}

function flagImageData(theme: ResolvedTheme): ImageData | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  // Pole foot at the bottom left, with room for the stroke.
  drawFlag(ctx, 8, SIZE - 4, 2, theme);
  return ctx.getImageData(0, 0, SIZE, SIZE);
}

/** Add the flag image, or redraw it for a new theme. */
export function setFlagImage(map: maplibregl.Map, theme: ResolvedTheme): void {
  const data = flagImageData(theme);
  if (!data) return;
  try {
    if (map.hasImage(FLAG_IMAGE)) map.updateImage(FLAG_IMAGE, data);
    else map.addImage(FLAG_IMAGE, data, { pixelRatio: 2 });
  } catch {
    // The style is being replaced; the next load adds it again.
  }
}
