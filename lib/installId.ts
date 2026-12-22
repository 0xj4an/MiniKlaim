import { createHash } from "node:crypto";

/** Header the client sends with its install id (lib/client/installId.ts). */
export const INSTALL_ID_HEADER = "x-install-id";

/**
 * The stored form of an install id: a SHA-256, never the id itself. Anything
 * that is not 16-64 letters, digits, "-" or "_" is ignored (null).
 */
export function installHash(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(raw)) return null;
  return createHash("sha256").update(`mk-install:${raw}`).digest("hex");
}
