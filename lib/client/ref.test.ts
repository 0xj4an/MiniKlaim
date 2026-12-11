import { describe, expect, it } from "vitest";
import {
  REF_TTL_MS,
  activeRef,
  minipayBrowseUrl,
  nextStored,
  parseRef,
  withRef,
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

describe("nextStored / activeRef", () => {
  const now = 1_800_000_000_000;

  it("stores the first ref", () => {
    const s = nextStored(null, "ana", now);
    expect(activeRef(s, now)).toBe("ana");
  });

  it("keeps the first ref while it is fresh", () => {
    const first = nextStored(null, "ana", now);
    expect(nextStored(first, "juan", now + 1000)).toBeNull();
  });

  it("lets a new ref in once the old one is 30 days old", () => {
    const first = nextStored(null, "ana", now);
    expect(activeRef(first, now + REF_TTL_MS)).toBeNull();
    const second = nextStored(first, "juan", now + REF_TTL_MS);
    expect(activeRef(second, now + REF_TTL_MS)).toBe("juan");
  });

  it("does nothing without an incoming ref", () => {
    expect(nextStored(null, null, now)).toBeNull();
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

describe("minipayBrowseUrl", () => {
  it("wraps the page URL in MiniPay's browse link", () => {
    expect(minipayBrowseUrl("https://miniklaim.fun/p/ana?ref=ana")).toBe(
      "https://link.minipay.xyz/browse?url=https%3A%2F%2Fminiklaim.fun%2Fp%2Fana%3Fref%3Dana",
    );
  });
});
