import { eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lossNoticeSeen, users } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

/**
 * The raid news card was on screen (B094). Body: { at }, epoch milliseconds
 * of the moment the card asked for the losses (see app/LossNotice.tsx). The
 * mark only moves forward and never past now.
 *
 * Unsigned, like the read: the worst a stranger can do is mark a player's
 * news as seen early, which hides one card and nothing else. Only wallets
 * that already have a users row get a mark, so random addresses cannot
 * fill the table; any other address gets the same 204 and nothing is kept.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(lower)) {
    return NextResponse.json({ error: "bad-address" }, { status: 400 });
  }
  const body = (await request.json().catch(() => ({}))) as { at?: unknown };
  const now = Date.now();
  const at = new Date(
    typeof body.at === "number" && Number.isFinite(body.at) && body.at > 0
      ? Math.min(body.at, now)
      : now,
  );
  const [known] = await db
    .select({ address: users.address })
    .from(users)
    .where(eq(users.address, lower))
    .limit(1);
  if (!known) return new NextResponse(null, { status: 204 });
  await db
    .insert(lossNoticeSeen)
    .values({ address: lower, seenAt: at })
    .onConflictDoUpdate({
      target: lossNoticeSeen.address,
      set: { seenAt: sql`greatest(${lossNoticeSeen.seenAt}, excluded.seen_at)` },
    });
  return new NextResponse(null, { status: 204 });
}
