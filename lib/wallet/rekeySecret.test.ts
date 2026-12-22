import { describe, expect, it } from "vitest";
import { hashRekeySecret, rekeySecretMatches } from "@/lib/ownerKeyRekeyRules";
import { newRekeySecret, sha256Hex } from "./rekeySecret";

describe("rekey secret", () => {
  it("is 43 base64url chars and different every time", () => {
    const a = newRekeySecret();
    const b = newRekeySecret();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it("hashes exactly like the server", async () => {
    const s = newRekeySecret();
    const hash = await sha256Hex(s);
    expect(hash).toBe(hashRekeySecret(s));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rekeySecretMatches(hash, s)).toBe(true);
  });
});
