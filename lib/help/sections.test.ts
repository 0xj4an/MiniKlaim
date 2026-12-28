import { describe, expect, it } from "vitest";
import { helpSections, helpValues } from "@/lib/help/sections";
import { dictionaries } from "@/lib/i18nDict";

const keys = (v4: boolean) =>
  helpSections(v4).flatMap((s) => s.items.flatMap((i) => [i.q, i.a]));

describe("helpSections", () => {
  it("shows the NFT rules of the live contract only", () => {
    expect(keys(false)).toContain("about.faq.nftTaken.a");
    expect(keys(false).filter((k) => /v4|nftWait/.test(k))).toEqual([]);
    expect(keys(true)).toContain("about.faq.nftTaken.v4.a");
    expect(keys(true)).toContain("about.faq.nftWait.a");
    expect(keys(true)).not.toContain("about.faq.nftTaken.a");
  });

  it("uses every Help answer in the dictionary", () => {
    const used = new Set<string>([...keys(false), ...keys(true)]);
    const written = Object.keys(dictionaries.en).filter((k) =>
      /^about\.faq\..+\.(q|a)$/.test(k),
    );
    expect(written.filter((k) => !used.has(k))).toEqual([]);
  });

  it("has a number for every placeholder", () => {
    const values = helpValues({ cap: 1, nfts: 1, badges: 1, planeKm: 1 });
    const slots = [...keys(false), ...keys(true)].flatMap(
      (k) => dictionaries.en[k].match(/\{\w+\}/g) ?? [],
    );
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.filter((s) => !(s.slice(1, -1) in values))).toEqual([]);
  });
});
