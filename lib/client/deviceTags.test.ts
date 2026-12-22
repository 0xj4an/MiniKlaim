import { describe, expect, it } from "vitest";
import { deviceTags } from "./deviceTags";

describe("deviceTags", () => {
  it("buckets a small phone on a slow network", () => {
    expect(
      deviceTags({
        width: 360,
        height: 640,
        nav: { deviceMemory: 2, onLine: true, connection: { effectiveType: "3g", saveData: true } },
      }),
    ).toEqual({
      screen_width: "360-399",
      screen_height: "640-759",
      network: "3g",
      save_data: "on",
      device_memory: "2gb",
    });
  });

  it("says unknown where the browser does not tell (iOS)", () => {
    expect(deviceTags({ width: 390, height: 844, nav: {} })).toMatchObject({
      network: "unknown",
      device_memory: "unknown",
      save_data: "off",
    });
  });
});
