import { NextResponse } from "next/server";
import { isDatabaseUnavailableError } from "@/lib/db/unavailable";

/** Seconds a client is told to wait when the database is out of reach. */
export const DB_UNAVAILABLE_RETRY_AFTER_S = 3;

/**
 * The answer for a read whose database is out of reach (B087): 503 with
 * Retry-After, which the clients already treat as "ask again", instead of
 * a 500 that reads as a bug. Any other error is not this function's: null.
 */
export function dbUnavailableResponse(err: unknown): NextResponse | null {
  if (!isDatabaseUnavailableError(err)) return null;
  return NextResponse.json(
    { error: "database busy, try again" },
    {
      status: 503,
      headers: {
        "Retry-After": String(DB_UNAVAILABLE_RETRY_AFTER_S),
        "Cache-Control": "no-store",
      },
    },
  );
}
