import { and, eq, gt, inArray, notInArray, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hexLosses, users } from "@/lib/db/schema";
import { addressesForPlayer } from "@/lib/players";

export const dynamic = "force-dynamic";

const DAY_MS = 86_400_000;
/** Looked back when the caller does not say since when. */
const DEFAULT_WINDOW_MS = 3 * DAY_MS;
/** Rows are pruned after two weeks, so asking further back finds nothing. */
const MAX_WINDOW_MS = 14 * DAY_MS;
const MAX_ACTORS = 5;

/**
 * What other players did to this player's blocks since a moment in time:
 * blocks taken, blocks knocked down a level, and who did it. Both counts
 * are distinct blocks.
 *
 * `since` is epoch milliseconds, the last time the player saw this notice.
 * Every wallet linked to the player counts as theirs, and what one of their
 * own wallets did to another is not a loss.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(lower)) {
    return NextResponse.json({ error: "bad-address" }, { status: 400 });
  }

  const now = Date.now();
  const asked = Number(new URL(request.url).searchParams.get("since"));
  const since = new Date(
    Number.isFinite(asked) && asked > 0
      ? Math.min(now, Math.max(asked, now - MAX_WINDOW_MS))
      : now - DEFAULT_WINDOW_MS,
  );

  const mine = await addressesForPlayer(lower);
  const inWindow = and(
    inArray(hexLosses.victim, mine),
    notInArray(hexLosses.actor, mine),
    gt(hexLosses.createdAt, since),
  );
  // Counted in blocks, so "levels" reads as blocks that went down a level
  // (0xj4an, 2 Dec 2026: "You lost 82 levels" read as 82 levels off one
  // total). A block knocked down and then taken in the same window is only
  // in the taken count; a block knocked down twice counts once.
  const taken = db
    .select({ h3: hexLosses.h3Id })
    .from(hexLosses)
    .where(and(inWindow, eq(hexLosses.kind, "capture")));
  const counted = and(
    inWindow,
    or(eq(hexLosses.kind, "capture"), notInArray(hexLosses.h3Id, taken)),
  );
  const [rows, totals] = await Promise.all([
    db
      .select({
        actor: hexLosses.actor,
        kind: hexLosses.kind,
        n: sql<number>`count(distinct ${hexLosses.h3Id})::int`,
      })
      .from(hexLosses)
      .where(counted)
      .groupBy(hexLosses.actor, hexLosses.kind),
    db
      .select({
        captured: sql<number>`count(distinct ${hexLosses.h3Id}) filter (where ${hexLosses.kind} = 'capture')::int`,
        attacked: sql<number>`count(distinct ${hexLosses.h3Id}) filter (where ${hexLosses.kind} <> 'capture')::int`,
      })
      .from(hexLosses)
      .where(counted),
  ]);

  const byActor = new Map<string, { captured: number; attacked: number }>();
  for (const row of rows) {
    const entry = byActor.get(row.actor) ?? { captured: 0, attacked: 0 };
    if (row.kind === "capture") entry.captured += row.n;
    else entry.attacked += row.n;
    byActor.set(row.actor, entry);
  }
  const captured = totals[0]?.captured ?? 0;
  const attacked = totals[0]?.attacked ?? 0;

  const top = [...byActor.entries()]
    .sort(
      (a, b) => b[1].captured + b[1].attacked - (a[1].captured + a[1].attacked),
    )
    .slice(0, MAX_ACTORS);
  const names = new Map<string, string | null>();
  if (top.length > 0) {
    const found = await db
      .select({ address: users.address, username: users.username })
      .from(users)
      .where(
        inArray(
          users.address,
          top.map(([actor]) => actor),
        ),
      );
    for (const u of found) names.set(u.address, u.username);
  }

  return NextResponse.json({
    since: since.toISOString(),
    captured,
    attacked,
    by: top.map(([actor, counts]) => ({
      address: actor,
      username: names.get(actor) ?? null,
      ...counts,
    })),
  });
}
