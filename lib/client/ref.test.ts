import { describe, expect, it } from "vitest";
import {
  isHandoff,
  withHandoff,
  withoutHandoff,
  REF_TTL_MS,
  activeRef,
  activeVisit,
  minipayBrowseUrl,
  nextStored,
  parseIncoming,
  parseRef,
  withRef,
  withSrc,
} from "./ref";

describe("parseRef", () => {
  it("reads a username-shaped ref, case folded", () => {
    expect(parseRef("?ref=Ana_99")).toBe("ana_99");
    expect(parseRef("?x=1&ref=juan")).toBe("juan");
  });

  it("ignores anything that cannot be a username", () => {
    expect(parseRef("")).toBeNull();
    expect(parseRef("?ref=")).toBeNull();
    expect(parseRef("?ref=ab")).toBeNull();
    expect(parseRef("?ref=a-b-c")).toBeNull();
    expect(parseRef(`?ref=${"a".repeat(21)}`)).toBeNull();
    expect(parseRef("?ref=%3Cscript%3E")).toBeNull();
  });
});

describe("parseIncoming", () => {
  it("reads src next to ref", () => {
    expect(parseIncoming("?ref=ana&src=x")).toEqual({ ref: "ana", src: "x" });
    expect(parseIncoming("?ref=ana&src=WA")).toEqual({ ref: "ana", src: "wa" });
    expect(parseIncoming("?src=fb&ref=ana")).toEqual({ ref: "ana", src: "fb" });
    expect(parseIncoming("?ref=ana&src=tg")).toEqual({ ref: "ana", src: "tg" });
    expect(parseIncoming("?ref=ana&src=copy")).toEqual({ ref: "ana", src: "copy" });
  });

  it("counts a missing or unknown src as other", () => {
    expect(parseIncoming("?ref=ana")).toEqual({ ref: "ana", src: "other" });
    expect(parseIncoming("?ref=ana&src=tiktok")).toEqual({
      ref: "ana",
      src: "other",
    });
  });

  it("needs a ref", () => {
    expect(parseIncoming("?src=x")).toBeNull();
  });
});

describe("nextStored / activeRef", () => {
  const now = 1_800_000_000_000;

  it("stores the first ref", () => {
    const s = nextStored(null, { ref: "ana", src: "x" }, now);
    expect(activeRef(s, now)).toBe("ana");
  });

  it("keeps the first ref while it is fresh", () => {
    const first = nextStored(null, { ref: "ana", src: "x" }, now);
    expect(nextStored(first, { ref: "juan", src: "wa" }, now + 1000)).toBeNull();
  });

  it("lets a new ref in once the old one is 7 days old", () => {
    const first = nextStored(null, { ref: "ana", src: "x" }, now);
    expect(activeRef(first, now + REF_TTL_MS)).toBeNull();
    const second = nextStored(first, { ref: "juan", src: "wa" }, now + REF_TTL_MS);
    expect(activeRef(second, now + REF_TTL_MS)).toBe("juan");
  });

  it("does nothing without an incoming ref", () => {
    expect(nextStored(null, null, now)).toBeNull();
  });

  it("keeps src and the click time with the first ref", () => {
    const s = nextStored(null, { ref: "ana", src: "fb" }, now);
    expect(activeVisit(s, now + 5000)).toEqual({
      ref: "ana",
      src: "fb",
      clickedAt: new Date(now).toISOString(),
    });
  });

  it("reads a ref stored before src existed as other", () => {
    const old = JSON.stringify({ ref: "ana", at: now });
    expect(activeVisit(old, now)?.src).toBe("other");
  });

  it("treats junk in storage as empty", () => {
    expect(activeRef("not json", now)).toBeNull();
    expect(activeRef(JSON.stringify({ ref: "x" }), now)).toBeNull();
    expect(activeRef(JSON.stringify({ ref: "A B", at: now }), now)).toBeNull();
  });
});

describe("withRef", () => {
  it("adds the sharer to a page URL", () => {
    expect(withRef("https://miniklaim.fun/r/abc", "ana")).toBe(
      "https://miniklaim.fun/r/abc?ref=ana",
    );
  });

  it("replaces a ref the page was opened with", () => {
    expect(withRef("https://miniklaim.fun/p/ana?ref=juan", "ana")).toBe(
      "https://miniklaim.fun/p/ana?ref=ana",
    );
  });

  it("leaves the URL alone without a sharer", () => {
    expect(withRef("https://miniklaim.fun/r/abc", null)).toBe(
      "https://miniklaim.fun/r/abc",
    );
  });
});

describe("withSrc", () => {
  it("tags a ref link with where it goes", () => {
    expect(withSrc("https://miniklaim.fun/r/abc?ref=ana", "wa")).toBe(
      "https://miniklaim.fun/r/abc?ref=ana&src=wa",
    );
  });

  it("tags a link with no ref too, without adding a ref", () => {
    expect(withSrc("https://miniklaim.fun/r/abc", "x")).toBe(
      "https://miniklaim.fun/r/abc?src=x",
    );
  });

  it("src alone is not stored as a ref", () => {
    expect(parseIncoming("?src=wa")).toBeNull();
  });
});

describe("minipayBrowseUrl", () => {
  it("wraps the page URL in MiniPay's browse link", () => {
    expect(minipayBrowseUrl("https://miniklaim.fun/p/ana?ref=ana")).toBe(
      "https://link.minipay.xyz/browse?url=https%3A%2F%2Fminiklaim.fun%2Fp%2Fana%3Fref%3Dana",
    );
  });
});

describe("handoff", () => {
  it("marks, reads and drops via=handoff, keeping ref and src", () => {
    const url = withHandoff("https://miniklaim.fun/c/ada?ref=ada&src=wa");
    expect(new URL(url).searchParams.get("ref")).toBe("ada");
    expect(new URL(url).searchParams.get("src")).toBe("wa");
    expect(isHandoff(new URL(url).search)).toBe(true);
    expect(withoutHandoff(url)).toBe("https://miniklaim.fun/c/ada?ref=ada&src=wa");
  });

  it("is not a handoff without the mark", () => {
    expect(isHandoff("?ref=ada")).toBe(false);
    expect(isHandoff("?via=other")).toBe(false);
  });
});
