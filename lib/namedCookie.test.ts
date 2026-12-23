import { describe, expect, it } from "vitest";
import { noticeHeightFromCookie } from "./namedCookie";

describe("noticeHeightFromCookie", () => {
  it("reads a stored height", () => {
    expect(noticeHeightFromCookie("67")).toBe(67);
    expect(noticeHeightFromCookie("66.6")).toBe(67);
  });
  it("holds nothing for a missing, empty or odd value", () => {
    expect(noticeHeightFromCookie(undefined)).toBe(0);
    expect(noticeHeightFromCookie("")).toBe(0);
    expect(noticeHeightFromCookie("0")).toBe(0);
    expect(noticeHeightFromCookie("-5")).toBe(0);
    expect(noticeHeightFromCookie("abc")).toBe(0);
    expect(noticeHeightFromCookie("9000")).toBe(0);
  });
});
