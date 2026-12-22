import { describe, expect, it } from "vitest";
import { isThemePick, resolveTheme } from "./themeShared";

describe("resolveTheme", () => {
  it("follows the phone on auto", () => {
    expect(resolveTheme("auto", true)).toBe("dark");
    expect(resolveTheme("auto", false)).toBe("light");
  });
  it("lets a forced pick override the phone", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
  it("only accepts the three picks", () => {
    expect(isThemePick("dark")).toBe(true);
    expect(isThemePick("system")).toBe(false);
    expect(isThemePick(null)).toBe(false);
  });
});
