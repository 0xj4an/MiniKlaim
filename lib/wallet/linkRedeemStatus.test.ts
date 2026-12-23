import { describe, expect, it } from "vitest";
import { dictionaries as dict } from "@/lib/i18nDict";
import { linkErrorKey, redeemErrorFor } from "@/lib/wallet/linkRedeemStatus";

describe("redeemErrorFor", () => {
  it("gives an expired code its own error", () => {
    expect(redeemErrorFor(410)).toBe("expired");
  });
  it("keeps the other answers as before", () => {
    expect(redeemErrorFor(409)).toBe("same");
    expect(redeemErrorFor(404)).toBe("code");
    expect(redeemErrorFor(400)).toBe("code");
    expect(redeemErrorFor(500)).toBe("server");
    expect(redeemErrorFor(503)).toBe("server");
  });
});

describe("linkErrorKey", () => {
  it("maps every error to a key both languages have", () => {
    for (const e of ["code", "expired", "cancelled", "wallet", "same", "busy", "server"] as const) {
      const key = linkErrorKey(e);
      for (const lang of Object.keys(dict) as (keyof typeof dict)[]) {
        expect((dict[lang] as Record<string, string>)[key], `${lang} ${key}`).toBeTruthy();
      }
    }
  });
  it("says to make a new code when it expired", () => {
    expect((dict.en as Record<string, string>)[linkErrorKey("expired")]).toBe(
      "This code expired. Make a new one in the other app.",
    );
  });
});
