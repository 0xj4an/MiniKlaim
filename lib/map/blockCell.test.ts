import { cellToParent, latLngToCell } from "h3-js";
import { describe, expect, it } from "vitest";
import { isBlockCell } from "@/lib/map/blockCell";

describe("isBlockCell", () => {
  const block = latLngToCell(6.24, -75.58, 12);

  it("takes a res-12 cell", () => {
    expect(isBlockCell(block)).toBe(true);
  });

  it("refuses valid cells at other resolutions", () => {
    expect(isBlockCell(cellToParent(block, 9))).toBe(false);
    expect(isBlockCell("8928308280fffff")).toBe(false);
    expect(isBlockCell(cellToParent(block, 0))).toBe(false);
    expect(isBlockCell(latLngToCell(6.24, -75.58, 15))).toBe(false);
  });

  it("refuses other spellings of a real block, so one cell is never two rows", () => {
    expect(block).toMatch(/^[0-9a-f]{15}$/);
    expect(isBlockCell(block.toUpperCase())).toBe(false);
    expect(isBlockCell(`0${block}`)).toBe(false);
    expect(isBlockCell(`${block.slice(0, 5).toUpperCase()}${block.slice(5)}`)).toBe(false);
    expect(isBlockCell(` ${block}`)).toBe(false);
  });

  it("refuses junk", () => {
    for (const junk of ["", "hello", "zzzzzzzzzzzzzzz", `${block}0`, " ".repeat(15), "0".repeat(15), null, undefined, 12, {}, ["x"]]) {
      expect(isBlockCell(junk)).toBe(false);
    }
  });
});
