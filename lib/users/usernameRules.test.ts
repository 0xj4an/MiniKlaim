import { describe, expect, it } from "vitest";
import { suggestUsername, usernameIssue } from "./usernameRules";

describe("usernameIssue", () => {
  it("passes a valid name", () => {
    expect(usernameIssue("thapelo_99")).toBeNull();
    expect(usernameIssue("thapelo_99", { final: true })).toBeNull();
  });

  it("reports in order: space, symbols, capitals, long, short", () => {
    expect(usernameIssue("Ana Mar!a")).toEqual({ kind: "space" });
    expect(usernameIssue("Ana@x!")).toEqual({ kind: "symbol", chars: ["@", "!"] });
    expect(usernameIssue("Ana")).toEqual({ kind: "caps" });
    expect(usernameIssue("a".repeat(23))).toEqual({ kind: "long", n: 23 });
    expect(usernameIssue("ab", { final: true })).toEqual({ kind: "short" });
  });

  it("does not call a name short while it is being typed", () => {
    expect(usernameIssue("ab")).toBeNull();
  });

  it("counts accented letters as symbols, at most three, each once", () => {
    expect(usernameIssue("josé")).toEqual({ kind: "symbol", chars: ["é"] });
    expect(usernameIssue("a@@b!c#d$")).toEqual({
      kind: "symbol",
      chars: ["@", "!", "#"],
    });
  });
});

describe("suggestUsername", () => {
  it("fixes the reported case", () => {
    expect(suggestUsername("thapelo james")).toBe("thapelo_james");
    expect(suggestUsername("Thapelo James")).toBe("thapelo_james");
  });

  it("strips accents, maps . and - to _, drops the rest", () => {
    expect(suggestUsername("José.María-López!")).toBe("jose_maria_lopez");
    expect(suggestUsername("__a  b__")).toBe("a_b");
  });

  it("cuts to 20 without a trailing _", () => {
    expect(suggestUsername("abcdefghijklmnopqrs tuvw")).toBe("abcdefghijklmnopqrs");
  });

  it("gives nothing when it would not help", () => {
    expect(suggestUsername("ok_name")).toBeNull();
    expect(suggestUsername("@!")).toBeNull();
    expect(suggestUsername("a b")).toBe("a_b");
  });
});
