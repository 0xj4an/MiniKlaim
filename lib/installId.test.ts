import { describe, expect, it } from "vitest";
import { installHash } from "@/lib/installId";

describe("installHash", () => {
  it("hashes a well-formed id, the same way every time", () => {
    const id = "3f2a9c1e-7b4d-4e8a-9c1f-0a1b2c3d4e5f";
    expect(installHash(id)).toMatch(/^[0-9a-f]{64}$/);
    expect(installHash(id)).toBe(installHash(id));
    expect(installHash(id)).not.toBe(installHash(`${id}x`));
    expect(installHash(id)).not.toContain(id);
  });

  it("ignores anything else", () => {
    for (const bad of [undefined, null, 42, "", "short", "has space in it 123456", "x".repeat(65), "<script>alert(1)</script>"]) {
      expect(installHash(bad)).toBeNull();
    }
  });
});
