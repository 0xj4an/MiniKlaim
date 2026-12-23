import { and, eq, isNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { runs } from "@/lib/db/schema";
import { seatAfterRun } from "@/lib/league/read";
import { forgetPlayerStats } from "@/lib/profile/forgetStats";
import { grantFirstCapture } from "@/lib/runs/firstCapture";
import { parseStartCells, type StartCell } from "@/lib/runs/firstCaptureRules";
import { createLogger } from "@/lib/logger";
import { RUN_TOKEN_HEADER, runTokenMatches } from "@/lib/onchain/sponsorRules";
import { declaredPending } from "@/lib/runs/lateClaims";
import { labelEndedRun } from "@/lib/runs/labelRun";
import { leftoverDistance } from "@/lib/runs/validation";

const log = createLogger("api:runs:finish");

export const dynamic = "force-dynamic";

const FINISHED_FIELDS = {
  id: runs.id,
  userAddress: runs.userAddress,
  startedAt: runs.startedAt,
  endedAt: runs.endedAt,
  hexesClaimed: runs.hexesClaimed,
  hexesReinforced: runs.hexesReinforced,
  hexesDamaged: runs.hexesDamaged,
  // Blocks the speed checks refused in this run, for the summary to explain.
  // The claim route counts them; blocks refused in the air are not in it.
  hexesTooFast: runs.rejectedHexes,
  distanceMeters: runs.distanceMeters,
  serverDistanceMeters: runs.serverDistanceMeters,
  declaredMode: runs.declaredMode,
  maxSustainedKmh: runs.maxSustainedKmh,
};

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const text = await request.text();
  let extra = 0;
  // Blocks still queued on the phone: the most this run may take late.
  let pending: number | null = null;
  // B104: the blocks of a first run's fixes, used once and never kept.
  let startCells: StartCell[] | null = null;
  if (text) {
    try {
      const body = JSON.parse(text) as {
        distanceMeters?: unknown;
        pending?: unknown;
        startCells?: unknown;
      };
      extra = leftoverDistance(body.distanceMeters);
      pending = declaredPending(body.pending);
      startCells = parseStartCells(body.startCells);
    } catch {
      extra = 0;
    }
  }

  const [run] = await db
    .select({ claimTokenHash: runs.claimTokenHash })
    .from(runs)
    .where(eq(runs.id, id))
    .limit(1);
  if (!run) {
    return NextResponse.json({ error: "run not found" }, { status: 404 });
  }
  // Run ids are public, so the id alone let anyone end someone else's run
  // mid-way. Only the client that started the run holds its token.
  if (!runTokenMatches(run.claimTokenHash, request.headers.get(RUN_TOKEN_HEADER))) {
    log.warn("finish without the run token", { id });
    return NextResponse.json({ error: "not your run" }, { status: 403 });
  }

  // Only a run still open is ended, so a repeated finish cannot move the end
  // time or add the leftover distance again. A retry whose first answer was
  // lost gets the run as it already stands.
  const [updated] = await db
    .update(runs)
    .set({
      endedAt: sql`now()`,
      ...(pending !== null ? { lateAllowance: pending } : {}),
      ...(extra > 0
        ? { distanceMeters: sql`${runs.distanceMeters} + ${extra}` }
        : {}),
    })
    .where(and(eq(runs.id, id), isNull(runs.endedAt)))
    .returning(FINISHED_FIELDS);

  if (!updated) {
    const [current] = await db
      .select({ ...FINISHED_FIELDS, moveMode: runs.moveMode })
      .from(runs)
      .where(eq(runs.id, id))
      .limit(1);
    if (!current || !current.endedAt) {
      return NextResponse.json({ error: "run not found" }, { status: 404 });
    }
    log.info("finish repeated on an ended run", { id });
    return NextResponse.json(current);
  }
  if (!updated.endedAt) {
    return NextResponse.json({ error: "run not found" }, { status: 404 });
  }

  const mode = await labelEndedRun(db, updated, "finish");

  // A first run that captured nothing gets its start block (B104), before
  // the answer so the phone settles it with the rest of the run.
  const firstCapture = await grantFirstCapture(
    { ...updated, endedAt: updated.endedAt },
    startCells,
  );
  if (firstCapture?.granted) updated.hexesClaimed += 1;

  // The home, profile and challenge card show this run on their next read,
  // not up to a minute later (B090b keeps those stats a minute per player).
  // The wallet that ran is cleared before this answer; its linked wallets
  // right after (forgetPlayerStats never throws).
  void forgetPlayerStats(updated.userAddress);

  // Seat a first run of the week in the league without holding the answer;
  // seatAfterRun never throws.
  void seatAfterRun(updated.userAddress);

  log.info("run finished", {
    id: updated.id,
    hexesClaimed: updated.hexesClaimed,
    moveMode: mode,
  });

  // On-chain minting is client-driven after finish so the player is the on-chain
  // msg.sender when they confirm. The relayer mints when they cannot pay or
  // the attempt fails for a reason other than a declined signature. The
  // retry cron still mints runs left unminted.

  return NextResponse.json({
    ...updated,
    moveMode: mode,
    ...(firstCapture ? { firstCapture } : {}),
  });
}
