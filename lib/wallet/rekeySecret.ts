/**
 * The one-time secret behind "Prove this phone" (B063c). The phone keeps it
 * in memory only, sends its hash when asking for a challenge, and sends the
 * secret itself with the mined tx, so a tx seen on chain is not enough to
 * take the key: the caller must also hold what only this page generated.
 */

/** 32 random bytes as base64url, 43 chars (the server takes 32 to 200). */
export function newRekeySecret(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Lowercase hex sha256 of the secret string (UTF-8), as the server hashes it. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
