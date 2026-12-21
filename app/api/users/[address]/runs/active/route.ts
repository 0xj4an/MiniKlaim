import { and, desc, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { runs } from "@/lib/db/schema";
import { createLogger } from "@/lib/logger";
import { ACTIVE_IDLE_HOURS, closeIdleRuns } from "@/lib/runs/autoClose";

const log = createLogger("api:runs:active");

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();

  // Close the player's runs with no block for ACTIVE_IDLE_HOURS: sessions
  // they abandoned (closed tab, lost wallet, etc.). A long run that is still
  // capturing stays open.
  const cleaned = await closeIdleRuns(db, { idleHours: ACTIVE_IDLE_HOURS, userAddress: lower });

  if (cleaned.length > 0) {
    log.info("idle runs auto-closed", {
      address: lower,
      count: cleaned.length,
      runs: cleaned.map((r) => ({
        id: r.id,
        blocks: r.hexesClaimed,
        lastClaimAt: r.lastClaimAt?.toISOString() ?? "never",
      })),
    });
  }

  const [active] = await db
    .select({
      id: runs.id,
      startedAt: runs.startedAt,
      endedAt: runs.endedAt,
      hexesClaimed: runs.hexesClaimed,
    })
    .from(runs)
    .where(and(eq(runs.userAddress, lower), isNull(runs.endedAt)))
    .orderBy(desc(runs.startedAt))
    .limit(1);

  return NextResponse.json({ active: active ?? null });
}
