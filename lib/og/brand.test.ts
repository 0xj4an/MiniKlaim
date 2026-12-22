import { describe, expect, it } from "vitest";
import { hexPoints, logoSvg, ogFonts, sampleMapSvg } from "@/lib/og/brand";

describe("og brand", () => {
  it("loads Barlow 400, 600 and Barlow Condensed 800 from lib/og/fonts", async () => {
    const fonts = await ogFonts();
    expect(fonts.map((f) => `${f.name} ${f.weight}`)).toEqual([
      "Barlow 400",
      "Barlow 600",
      "BarlowC 800",
    ]);
    for (const f of fonts) expect(f.data.byteLength).toBeGreaterThan(10000);
  });

  it("draws the kit shapes", () => {
    expect(hexPoints(0, 0, 10).split(" ")).toHaveLength(6);
    expect(logoSvg(56)).toContain('fill="#F2541B"');
    const map = sampleMapSvg(400, 300, 20);
    expect(map).toContain("#FFC233");
    expect(map.startsWith("<svg")).toBe(true);
    // The board alone: no route, no start dot, no flag.
    const board = sampleMapSvg(400, 300, 20, false);
    expect(board).not.toContain("#F2541B");
    expect(board).not.toContain("#FFC233");
  });
});
