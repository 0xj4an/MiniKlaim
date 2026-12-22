import { describe, expect, it } from "vitest";
import { fixedNumber, groupNumber } from "./formatNumber";

describe("grouped counts", () => {
  it("groups four digits in Spanish, which the default does not", () => {
    expect(groupNumber(4001, "es")).toBe("4.001");
    expect(groupNumber(27044, "es")).toBe("27.044");
  });
  it("groups in English", () => {
    expect(groupNumber(4001, "en")).toBe("4,001");
    expect(groupNumber(1234567, "en")).toBe("1,234,567");
  });
  it("leaves small counts alone", () => {
    expect(groupNumber(0, "es")).toBe("0");
    expect(groupNumber(213, "en")).toBe("213");
  });
});

describe("decimals in the player's language", () => {
  it("keeps up to the asked decimals and groups the rest", () => {
    expect(groupNumber(27801.4, "en", 1)).toBe("27,801.4");
    expect(groupNumber(27801.4, "es", 1)).toBe("27.801,4");
    expect(groupNumber(1095594, "en", 1)).toBe("1,095,594");
  });
  it("shows a fixed number of decimals", () => {
    expect(fixedNumber(12.5, "en", 1)).toBe("12.5");
    expect(fixedNumber(12.5, "es", 1)).toBe("12,5");
    expect(fixedNumber(3, "en", 1)).toBe("3.0");
  });
});
