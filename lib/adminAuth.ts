import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Whether a request to /api/admin/* carries the admin secret as a bearer
 * token. Closed when the secret is not set: there is no default. Both sides
 * are hashed first, so the comparison takes the same time whatever the
 * length or content of what was sent.
 */
export function isAdminRequest(
  request: Request,
  secret: string | undefined = process.env.ADMIN_SECRET,
): boolean {
  if (!secret) return false;
  const presented = request.headers.get("authorization")?.replace("Bearer ", "");
  if (!presented) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(presented), digest(secret));
}
