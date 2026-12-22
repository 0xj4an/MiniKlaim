import { beforeEach, describe, expect, it, vi } from "vitest";
import { installId, installIdHeaders } from "@/lib/client/installId";

describe("installId", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });

  it("makes one id per phone and keeps it", () => {
    const a = installId();
    expect(a).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(installId()).toBe(a);
    expect(installIdHeaders()).toEqual({ "x-install-id": a });
  });

  it("is null when storage is blocked", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    expect(installId()).toBeNull();
    expect(installIdHeaders()).toEqual({});
  });

  it("replaces a broken stored value", () => {
    localStorage.setItem("mk_install_id", "bad id");
    expect(installId()).not.toBe("bad id");
  });
});
