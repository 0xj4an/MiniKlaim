import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BADGE_ART_VERSION, badgeSvg } from "./badgeArt";
import { BADGE_FRAME_IDS, BADGE_TOP_TIER, badgeFrameSvg } from "./badgeFrame";
import fixture from "./badgeFrame.fixture.json";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const sums = fixture as Record<string, string>;

describe("badge frame (brand art)", () => {
  it("covers ids 1-102", () => {
    expect(BADGE_FRAME_IDS).toEqual(Array.from({ length: 102 }, (_, i) => i + 1));
  });

  it.each(BADGE_FRAME_IDS)("id %i matches the brand files, light and dark", (id) => {
    expect(sha(badgeFrameSvg(id, 256, "light"))).toBe(sums[`${id}-light`]);
    expect(sha(badgeFrameSvg(id, 256, "dark"))).toBe(sums[`${id}-dark`]);
  });

  it("badgeSvg is the light brand art and keeps the size param", () => {
    expect(badgeSvg(7)).toBe(badgeFrameSvg(7, 256, "light"));
    const small = badgeSvg(7, 28);
    expect(small).toContain('width="28" height="28"');
    expect(small).toContain('viewBox="0 0 256 256"');
  });

  it("draws the sun ring only on top tiers and outlines every number", () => {
    for (const id of BADGE_FRAME_IDS) {
      const svg = badgeSvg(id);
      expect(svg.includes('stroke="#ffc233"')).toBe(BADGE_TOP_TIER.has(id));
      expect(svg).not.toContain("<text");
    }
  });

  it("art version is 2 (the metadata image URL carries ?v=)", () => {
    expect(BADGE_ART_VERSION).toBe(2);
  });
});
