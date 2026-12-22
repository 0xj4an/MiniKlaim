import { describe, expect, it } from "vitest";
import { swapBlockValue } from "@/lib/map/blockTheme";
import {
  BLOCK_EDGE,
  BLOCK_EDGE_DARK,
  OTHERS_FILL,
  OTHERS_FILL_DARK,
  RIVAL_DARK,
  HEX_COLORS,
  levelValue,
} from "@/lib/map/hexColors";

describe("swapBlockValue", () => {
  it("moves the own-block edge and rival fill to dark and back", () => {
    const line = ["case", ["get", "isMine"], BLOCK_EDGE, "#123456"];
    const fill = ["case", ["get", "isRun"], 0.5, levelValue(OTHERS_FILL, 0.6)];
    const dLine = swapBlockValue(line, "dark");
    const dFill = swapBlockValue(fill, "dark");
    expect(dLine).toEqual(["case", ["get", "isMine"], BLOCK_EDGE_DARK, "#123456"]);
    expect(dFill).toEqual(["case", ["get", "isRun"], 0.5, levelValue(OTHERS_FILL_DARK, 0.6)]);
    expect(swapBlockValue(dLine, "light")).toEqual(line);
    expect(swapBlockValue(dFill, "light")).toEqual(fill);
  });

  it("moves the rival pink to dark and back", () => {
    expect(swapBlockValue(HEX_COLORS.others, "dark")).toBe(RIVAL_DARK);
    expect(swapBlockValue(RIVAL_DARK, "light")).toBe(HEX_COLORS.others);
  });

  it("leaves other values alone", () => {
    expect(swapBlockValue(0.55, "dark")).toBe(0.55);
    expect(swapBlockValue("#F2541B", "dark")).toBe("#F2541B");
    expect(swapBlockValue(BLOCK_EDGE, "light")).toBe(BLOCK_EDGE);
  });
});
