import { describe, expect, it } from "vitest";
import { dictionaries } from "@/lib/i18nDict";

const en: Record<string, string> = dictionaries.en;
const es: Record<string, string> = dictionaries.es;

// The dashboard is a page for developers, and these two texts are being
// rewritten with the Help and Terms pages.
const exempt = (key: string) =>
  key.startsWith("dashboard.") ||
  key === "about.faq.a2" ||
  key === "terms.noMoney.body";

const offenders = (dict: Record<string, string>, words: RegExp) =>
  Object.keys(dict).filter(
    (key) => !exempt(key) && words.test(dict[key].replace(/\{\w+\}/g, "")),
  );

describe("dictionaries", () => {
  it("has the same keys in English and Spanish", () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  });

  it("uses the same placeholders in both languages", () => {
    const slots = (text: string) =>
      [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
    const different = Object.keys(en).filter(
      (key) => slots(en[key]).join() !== slots(es[key] ?? "").join(),
    );
    expect(different).toEqual([]);
  });

  it("keeps chain jargon out of player copy", () => {
    expect(
      offenders(en, /\b(mint\w*|signatures?|txs?|on-?chain|hexe?s?)\b/i),
    ).toEqual([]);
    expect(
      offenders(es, /\b(mint\w*|firmas?|txs?|on-?chain|hexe?s?|billeteras?)\b/i),
    ).toEqual([]);
  });

  it("says run, never route, in English", () => {
    expect(offenders(en, /\broutes?\b/i)).toEqual([]);
  });
});
