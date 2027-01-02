import { and, desc, eq, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { challenges, hexActions, hexes, runs, users } from "@/lib/db/schema";
import { cellToLatLng, isValidCell } from "h3-js";
import { isBlockCell } from "@/lib/map/blockCell";
import { planeGroundAllowed } from "@/lib/runs/airportNear";
import { checkAirborneBatch, snapshotGround, type FlightProof } from "@/lib/runs/flightCheck";
import { BEARING_MIN_KM, bearingDeg, distanceKm, phoneAltitudeOf } from "@/lib/runs/flightMatch";
import { flightCallsToday } from "@/lib/runs/flightSources";
import { cityForHex } from "@/lib/geo/city";
import { countryForHex } from "@/lib/geo/country";
import { detectDrops, type FoundDrop } from "@/lib/drops/detect";
import { createLogger } from "@/lib/logger";
import { hexClaimAction } from "@/lib/runs/claimDecision";
import { LATE_MAX_BLOCKS, lateCrossingMiss, lateVerdict, type LateCrossingMiss } from "@/lib/runs/lateClaims";
import { isHexStrengthEnabled, playerKey } from "@/lib/runs/hexStrength";
import { isMoveMode, tooFastForMode } from "@/lib/runs/moveMode";
import { applyStrengthBatch } from "@/lib/runs/strengthClaim";
import { addressesForPlayer } from "@/lib/players";
import { forgetDisplayBadgeStats } from "@/lib/onchain/displayBadgeStats";
import { RUN_TOKEN_HEADER, runTokenMatches } from "@/lib/onchain/sponsorRules";
import { claimGate } from "@/lib/runs/claimGate";
import { validateClaim } from "@/lib/runs/validation";
import {
  airborneStep,
  checkChain,
  crossedAt,
  pathFitsReported,
  reachableFromPrevious,
} from "@/lib/runs/movementGuard";
import {
  phaseTimer,
  watchClaim,
  type PhaseTimer,
} from "@/lib/runs/claimTiming";
import { appendPhaseTiming, withServerTiming } from "@/lib/server/serverTiming";

const log = createLogger("api:runs:claim");

export const dynamic = "force-dynamic";

/** A batch slower than this is logged with where its time went. */
const SLOW_CLAIM_MS = 5_000;

/**
 * Claim one or more hexes for a run. Accepts two body shapes:
 *   - Legacy: { h3, distanceMeters?, accuracy? }, one hex per request.
 *   - Batch:  { hexes: [{ h3, distanceMeters?, accuracy? }, ...] }, one round
 *     trip per GPS ping, no matter how many hexes the player crossed in that
 *     interval (matters at car / bike / plane speed where a single ping may
 *     span 5-40 hexes).
 *
 * Response for batch:
 *   { ok: true, results: [{ h3, alreadyOwned?, rejected?: { reason, detail },
 *     action?, strength? }, ...] }
 * `action` and `strength` come with hex strength on (NEXT_PUBLIC_HEX_STRENGTH):
 * new | capture | reinforce | attack | repeat, and the level after the pass.
 * Response for legacy: preserved as { ok: true, alreadyOwned }.
 */
async function claimRun(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const timing = phaseTimer();
  // A request that is cut off or hangs never reaches the "slow claim batch"
  // line below; the watch speaks for it (lib/runs/claimTiming.ts).
  const stopWatch = watchClaim(
    timing,
    id,
    (message, data) => log.warn(message, data),
    request.signal,
  );
  const lateLedger: LateLedger = { granted: 0, kept: 0 };
  try {
    // At most CLAIM_BATCH_CONCURRENCY batches per container hold DB
    // connections at once; a burst waits here instead (lib/runs/claimGate.ts).
    const res = await claimGate().run(
      () => {
        timing.mark("queue");
        return claimBatch(request, id, timing, lateLedger);
      },
      (waitedMs, forced) => {
        if (waitedMs >= 2_000 || forced) {
          log.warn("claim batch waited", { runId: id, waitedMs, forced });
        }
      },
    );
    // Each phase in Server-Timing, for the phone's slow-call split.
    return appendPhaseTiming(res, timing.phases());
  } finally {
    stopWatch();
    // Late blocks reserved for this batch that did not land go back to the
    // run's cap, also when the batch failed (5xx) or the phone gave up
    // waiting, so an honest retry of the same blocks is not refused as
    // late-cap. If the batch failed after some blocks landed and before they
    // were counted, the refund is a few blocks generous; never short.
    const refund = lateLedger.granted - Math.min(lateLedger.granted, lateLedger.kept);
    if (refund > 0) {
      try {
        await db
          .update(runs)
          .set({ lateClaims: sql`greatest(0, ${runs.lateClaims} - ${refund})` })
          .where(eq(runs.id, id));
      } catch (e) {
        log.error("late cap refund failed", {
          runId: id,
          refund,
          error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
        });
      }
    }
  }
}

/**
 * Late blocks this batch took from the run's cap (`granted`, by reserveLate)
 * and how many of them landed (`kept`). The difference is refunded when the
 * request ends, so late_claims counts the late blocks that landed plus any
 * still held by a batch in progress.
 */
type LateLedger = { granted: number; kept: number };

/**
 * Take up to `want` late blocks from the run's cap (late_allowance, bounded
 * by LATE_MAX_BLOCKS; see lateCap) and count them in late_claims, in one
 * statement under the row lock. Returns how many were granted. Two late
 * batches sent at once used to read the same late_claims and both pass.
 */
async function reserveLate(runId: string, want: number): Promise<number> {
  const rows = (await db.execute(sql`
    WITH cur AS (SELECT late_claims AS before FROM runs WHERE id = ${runId} FOR UPDATE)
    UPDATE runs
    SET late_claims = greatest(
      cur.before,
      least(least(${LATE_MAX_BLOCKS}, greatest(0, coalesce(runs.late_allowance, 0))), cur.before + ${want})
    )
    FROM cur
    WHERE runs.id = ${runId}
    RETURNING cur.before AS before, runs.late_claims AS after
  `)) as unknown as Array<{ before: number; after: number }>;
  const row = rows[0];
  return row ? Math.max(0, Number(row.after) - Number(row.before)) : 0;
}

async function claimBatch(request: Request, id: string, timing: PhaseTimer, lateLedger: LateLedger) {
  // Where a slow batch spends its time. Up to 34 s had been seen with every
  // query fast (pg_stat_statements, 16 Nov 2026), so the time is either in
  // reading the body off a slow phone or somewhere in here. "body" is the
  // first: it covers the upload.
  const body = (await request.json()) as {
    h3?: string;
    distanceMeters?: number;
    accuracy?: number;
    hexes?: Array<{
      h3: string;
      distanceMeters?: number;
      accuracy?: number;
      /** How long the block waited on the phone before this upload, ms. */
      ageMs?: number;
      /** Plane runs only (B025b): coords.altitude and altitudeAccuracy, metres. Not stored. */
      altitude?: unknown;
      altitudeAccuracy?: unknown;
    }>;
  };

  const items: NonNullable<typeof body.hexes> = Array.isArray(body.hexes)
    ? body.hexes
    : body.h3
      ? [{ h3: body.h3, distanceMeters: body.distanceMeters, accuracy: body.accuracy }]
      : [];

  if (items.length === 0) {
    return NextResponse.json({ error: "no hexes provided" }, { status: 400 });
  }

  const [run] = await db
    .select({
      id: runs.id,
      userAddress: runs.userAddress,
      endedAt: runs.endedAt,
      autoClosedAt: runs.autoClosedAt,
      lateAllowance: runs.lateAllowance,
      lateClaims: runs.lateClaims,
      startedAt: runs.startedAt,
      distanceMeters: runs.distanceMeters,
      lastH3: runs.lastH3,
      lastClaimAt: runs.lastClaimAt,
      serverDistanceMeters: runs.serverDistanceMeters,
      airAnchorH3: runs.airAnchorH3,
      airAnchorAt: runs.airAnchorAt,
      airborne: runs.airborne,
      airAnchorMeters: runs.airAnchorMeters,
      maxSustainedKmh: runs.maxSustainedKmh,
      declaredMode: runs.declaredMode,
      footTooFast: runs.footTooFast,
      claimTokenHash: runs.claimTokenHash,
      flightProof: runs.flightProof,
    })
    .from(runs)
    .where(eq(runs.id, id))
    .limit(1);

  if (!run) {
    return NextResponse.json({ error: "run not found" }, { status: 404 });
  }
  // Run ids are public (the activity feed, a player's active run), so the id
  // alone let anyone put blocks on someone else's run and move its position,
  // which then failed the owner's real blocks as "too fast". Only the client
  // that started the run holds its token.
  if (!runTokenMatches(run.claimTokenHash, request.headers.get(RUN_TOKEN_HEADER))) {
    log.warn("claim without the run token", { runId: id });
    return NextResponse.json({ error: "not your run" }, { status: 403 });
  }
  // An ended run still takes the blocks the phone had queued, within the
  // late window and cap (lib/runs/lateClaims.ts), through the same guard.
  // They land unminted; the settle backlog mints them.
  const late = run.endedAt
    ? lateVerdict(
        {
          endedAt: run.endedAt,
          autoClosedAt: run.autoClosedAt,
          lastClaimAt: run.lastClaimAt,
          startedAt: run.startedAt,
          declaredMode: run.declaredMode,
          lateAllowance: run.lateAllowance,
          lateClaims: run.lateClaims,
        },
        new Date(),
      )
    : null;
  if (late && late.ok === false) {
    log.info("late batch refused", { runId: id, reason: late.reason, hexes: items.length });
    return NextResponse.json({ error: "late window closed", reason: late.reason }, { status: 410 });
  }
  // Late blocks are judged one by one: those crossed outside the run come
  // back with a reason and the rest go on. Only a closed window (or a spent
  // cap) refuses the whole batch, because the phone then drops its queue.
  const lateMisses: Array<{ h3: string; miss: LateCrossingMiss }> = [];
  let overCap: typeof items = [];
  if (late?.ok) {
    const lateNow = new Date();
    const lateLastAt = run.lastClaimAt ?? run.startedAt;
    const inside = items.filter((raw) => {
      const miss = lateCrossingMiss({ ageMs: raw.ageMs, now: lateNow, lastAt: lateLastAt, limitAt: late.limitAt });
      if (miss) lateMisses.push({ h3: typeof raw.h3 === "string" ? raw.h3 : "", miss });
      return miss === null;
    });
    items.splice(0, items.length, ...inside);
    if (lateMisses.length > 0) {
      // Kept per run so Trust and Safety can sum it per wallet (B061).
      await db
        .update(runs)
        .set({ lateRefused: sql`${runs.lateRefused} + ${lateMisses.length}` })
        .where(eq(runs.id, id));
      log.warn("late blocks crossed outside the run", {
        runId: id,
        refused: lateMisses.length,
        taken: inside.length,
        limitAt: late.limitAt.toISOString(),
      });
    }
    // Reserve the cap in one locked statement, so two late batches sent at
    // once cannot both see the same room and overshoot it. Past the cap the
    // rest of the batch is refused; the phone drops it.
    const granted = items.length > 0 ? await reserveLate(id, items.length) : 0;
    lateLedger.granted = granted;
    overCap = items.splice(granted);
  }

  timing.mark("body+run");

  // Prefetch existing rows in a single query. Avoids N sequential SELECTs when
  // a plane-speed ping submits 30+ hexes at once.
  const h3Ids = Array.from(new Set(items.map((h) => h.h3).filter(Boolean)));
  // The two reads that need only the run go together: on 12-24 the prefetch
  // was a third of the time of slow claim batches, each round trip waiting
  // out the same host stall one after another. At most two at once per
  // batch, so the claim gate (4) times two stays under the pool of 10
  // (Reviewer on 784; the starvation 771 stops). The linked wallets are
  // read fresh, never from a copy: the owner check below must see a wallet
  // the player linked a second ago.
  const strengthOnForGuard = isHexStrengthEnabled();
  const [existingRows, linkedWallets] = await Promise.all([
    h3Ids.length > 0
      ? db
          .select({
            h3Id: hexes.h3Id,
            ownerAddress: hexes.ownerAddress,
            runId: hexes.runId,
          })
          .from(hexes)
          .where(inArray(hexes.h3Id, h3Ids))
      : Promise.resolve([]),
    addressesForPlayer(run.userAddress),
  ]);
  // The day a reinforce or attack counts for (applyStrengthBatch).
  const actorZone =
    strengthOnForGuard && h3Ids.length > 0
      ? ((
          await db
            .select({ timeZone: users.timeZone })
            .from(users)
            .where(eq(users.address, run.userAddress))
            .limit(1)
        )[0]?.timeZone ?? null)
      : null;
  const existingByH3 = new Map(existingRows.map((r) => [r.h3Id, r]));
  const playerAddresses = new Set(linkedWallets.map((address) => address.toLowerCase()));

  // Movement guard: the batch must be a path the phone could travel since
  // the run's last capture, and the hex path must roughly match the distance
  // the client reports. See lib/runs/movementGuard.ts.
  const now = new Date();
  // Blocks this run has already acted on. A batch whose answer was lost on
  // the way back is sent again, and walking the guard back over it moved
  // the run's position behind the player and failed most of the batch as
  // "too fast", along with the fresh blocks that followed. They are no
  // movement: they skip the guard and get their "repeat" below.
  const doneThisRun = new Set<string>();
  if (strengthOnForGuard && h3Ids.length > 0) {
    const done = await db
      .select({ h3Id: hexActions.h3Id })
      .from(hexActions)
      .where(
        and(
          inArray(hexActions.h3Id, h3Ids),
          eq(hexActions.playerKey, playerKey(playerAddresses, run.userAddress)),
          gte(hexActions.createdAt, run.startedAt),
        ),
      );
    for (const row of done) doneThisRun.add(row.h3Id);
  }
  // Only real blocks move the run: an id that is not one is refused below
  // and must not bend the speed and path checks either.
  const moving = items.filter((raw) => isBlockCell(raw.h3) && !doneThisRun.has(raw.h3));
  const ordered = moving.map((raw) => raw.h3);
  // Timed at when the phone crossed the batch, not at when it could finally
  // upload it. See crossedAt in lib/runs/movementGuard.ts.
  const lastAt = run.lastClaimAt ?? run.startedAt;
  const crossed = crossedAt({ now, lastAt, ages: moving.map((raw) => raw.ageMs) });
  const queuedSec = Math.round((now.getTime() - crossed.getTime()) / 1000);
  if (queuedSec >= 60) {
    log.warn("late batch: timed at when it was crossed", {
      runId: id,
      hexes: ordered.length,
      queuedSec,
    });
  }
  timing.mark("prefetch");
  let chain = checkChain({
    lastH3: run.lastH3,
    lastAt,
    now: crossed,
    hexes: ordered,
  });
  // No position in this run yet: the first hex must be reachable from where
  // the player's previous run left off, or a new run is a free teleport.
  if (!run.lastH3 && chain.accepted.length > 0) {
    const [prev] = await db
      .select({ lastH3: runs.lastH3, lastClaimAt: runs.lastClaimAt })
      .from(runs)
      .where(
        and(
          inArray(runs.userAddress, [run.userAddress, ...playerAddresses]),
          ne(runs.id, id),
          isNotNull(runs.lastH3),
          isNotNull(runs.lastClaimAt),
        ),
      )
      .orderBy(desc(runs.lastClaimAt))
      .limit(1);
    if (
      prev &&
      !reachableFromPrevious({
        prevH3: prev.lastH3,
        prevAt: prev.lastClaimAt,
        now: crossed,
        firstH3: chain.accepted[0],
      })
    ) {
      log.warn("movement guard: run starts out of reach of previous run", {
        runId: id,
        prevH3: prev.lastH3,
        firstH3: chain.accepted[0],
      });
      chain = { accepted: [], rejected: ordered, meters: 0, endH3: null };
    }
  }
  const reportedInBatch = items.reduce(
    (sum, raw) =>
      sum +
      (typeof raw.distanceMeters === "number" && Number.isFinite(raw.distanceMeters) && raw.distanceMeters > 0
        ? Math.min(raw.distanceMeters, 10_000)
        : 0),
    0,
  );
  // Logged, not enforced. Until 13 Oct the client dropped most of a walk's
  // distance (fix-to-fix steps under its 2 m jitter floor), so honest
  // walkers report a few metres for hundreds of blocks. Enforce once clients
  // on the anchored distance have been out long enough.
  const pathFits = pathFitsReported(
    run.serverDistanceMeters + chain.meters,
    run.distanceMeters + reportedInBatch,
  );
  if (!pathFits) {
    log.info("movement guard: path longer than reported (not enforced)", {
      runId: id,
      serverMeters: Math.round(run.serverDistanceMeters + chain.meters),
      reportedMeters: Math.round(run.distanceMeters + reportedInBatch),
    });
  }
  const pathOk = true;
  const blocked = new Set(pathOk ? chain.rejected : ordered);
  const blockedReason = pathOk ? "too-fast" : "path-mismatch";
  let rejectedByGuard = 0;
  // In the air: the position moves on, the blocks are not captured, unless
  // the player picked plane before Start (0xj4an, 11 Dec 2026: plane is a mode
  // the app offers, so a declared flight captures). Speed is judged over a
  // window of 30 s or more, never one batch (see airborneStep).
  const air = chain.accepted.length > 0
    ? airborneStep({
        state: {
          anchorH3: run.airAnchorH3,
          anchorAt: run.airAnchorAt,
          airborne: run.airborne,
          anchorMeters: run.airAnchorMeters,
        },
        endH3: chain.endH3,
        now: crossed,
        pathMeters: run.serverDistanceMeters + Math.round(chain.meters),
        // The run's first batch is measured from its first block, with the
        // window open since the server started the run.
        start: {
          h3: chain.accepted[0],
          at: run.startedAt,
          meters: run.serverDistanceMeters,
        },
      })
    : null;
  const airborne = air?.airborne === true;
  const declaredFlight = run.declaredMode === "plane";
  // A declared flight captures in the air only next to a real aircraft
  // (0xj4an, 11 Dec 2026: compare with live air traffic, drop what does not
  // match). See lib/runs/flightCheck.ts.
  let flightProof = (run.flightProof as FlightProof | null) ?? null;
  let flightProofChanged = false;
  let flightCaptures = true;
  if (airborne && declaredFlight && chain.endH3) {
    const [lat, lon] = cellToLatLng(chain.endH3);
    const from = run.lastH3 ? cellToLatLng(run.lastH3) : null;
    const bearing =
      from && distanceKm({ lat: from[0], lon: from[1] }, { lat, lon }) >= BEARING_MIN_KM
        ? bearingDeg({ lat: from[0], lon: from[1] }, { lat, lon })
        : null;
    const decision = await checkAirborneBatch(db, {
      runId: id,
      proof: flightProof,
      end: { lat, lon },
      crossed,
      now,
      // The server's measured speed: with none, a first proof is refused (B025 rule 1).
      kmh: typeof air?.kmh === "number" ? air.kmh : null,
      bearing,
      // Rule 7 looks at the runs of every linked wallet of the player.
      player: [...playerAddresses],
      // Rule 5: the phone's altitude at the batch end, metres to feet. Used
      // for this check only, never stored; missing or junk skips the rule.
      phone: phoneAltitudeOf(items),
    }).catch((e: unknown) => {
      log.error("declared flight check failed", {
        runId: id,
        error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
      });
      return null;
    });
    flightCaptures = decision?.capture === true;
    if (decision && JSON.stringify(decision.proof) !== JSON.stringify(flightProof)) {
      flightProof = decision.proof;
      flightProofChanged = true;
    }
    log[flightCaptures ? "info" : "warn"](
      `declared flight: ${flightCaptures ? "proved" : "discarded"} by ${decision?.by ?? "none"}`,
      {
        runId: id,
        hexes: chain.accepted.length,
        reason: decision?.reason ?? "error",
        hex: decision?.proof?.hex ?? null,
        source: decision?.source ?? null,
        aircraft: decision?.aircraft ?? null,
        candidates: decision?.candidates ?? null,
        queuedSec,
        lat: Math.round(lat * 100) / 100,
        lon: Math.round(lon * 100) / 100,
        calls: flightCallsToday(),
      },
    );
  } else if (declaredFlight && !airborne && chain.endH3) {
    const [lat, lon] = cellToLatLng(chain.endH3);
    await snapshotGround(db, { runId: id, lat, lon, now }).catch((e: unknown) => {
      log.warn("declared flight: ground snapshot failed", {
        runId: id,
        error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
      });
    });
  }
  const inFlight = new Set(airborne && !(declaredFlight && flightCaptures) ? chain.accepted : []);
  if (airborne && !declaredFlight) {
    log.warn("fast travel: airborne batch not captured", {
      runId: id,
      hexes: inFlight.size,
      kmh: air?.kmh === null || air?.kmh === undefined ? "held" : Math.round(air.kmh),
      early: air?.early === true,
    });
  }

  // Faster than the declared mode can go (a car at 200, a walk at 60) over
  // the same 30 s+ window the air check uses: the position moves on, the
  // blocks are not captured. Between measurements the last decision holds
  // (the window restarts every 90 s, and a bus must not keep a third of its
  // blocks). In the air it is the air check's business. The run is
  // relabelled by its speed at finish (finalMoveMode). Every mode counts,
  // a train and a plane on the ground too (B024). The flag keeps its
  // historical column name, foot_too_fast. Inside the first window there is
  // no measurement yet: the straight line so far over a full window (a lower
  // bound, never one batch's speed) can already show the mode is wrong.
  const footMeasured = !airborne && air !== null && air.pathKmh !== null;
  const footTooFast =
    !airborne &&
    (footMeasured
      ? tooFastForMode(run.declaredMode, air?.pathKmh)
      : run.footTooFast || tooFastForMode(run.declaredMode, air?.earlyKmh));
  const overFoot = new Set(footTooFast ? chain.accepted : []);
  let rejectedOnFoot = 0;
  // A declared plane on the ground captures only near an airport (B114,
  // 0xj4an 26 Dec 2026): taxi, takeoff and landing. Elsewhere it is a road
  // trip with the plane's ceiling. Each block is judged on its own centre,
  // forward only: blocks already held are not touched.
  const groundPlane = declaredFlight && !airborne;
  let rejectedPlaneFar = 0;

  const results: Array<{
    h3: string;
    alreadyOwned?: boolean;
    rejected?: { reason: string; detail?: string };
    action?: string;
    strength?: number;
  }> = [];
  // Hex strength: every accepted block goes to applyStrengthBatch after the
  // loop, and its result row is filled in there.
  const strengthOn = isHexStrengthEnabled();
  const strengthRows: Array<{ h3: string; row: (typeof results)[number] }> = [];
  let reinforcedDelta = 0;
  let damagedDelta = 0;
  let newlyCaptured = 0;
  let distanceDelta = 0;
  let conquestDelta = 0;
  // Written in one statement after the loop. One INSERT per hex was the
  // N+1 Sentry flagged (MINIKLAIM-V). The in-memory map below keeps a
  // repeated h3 out of this list, which ON CONFLICT requires.
  const toWrite: Array<typeof hexes.$inferInsert> = [];
  // Blocks that passed the guard and validation, for treasure detection.
  const dropCandidates: Array<{ h3: string; accuracy: number | null }> = [];

  for (const raw of items) {
    const h3 = raw.h3;
    if (!isBlockCell(h3)) {
      // Not a res-12 cell: never written. The id is echoed (capped) so the
      // phone can drop it from its queue.
      const shown: unknown = raw.h3;
      results.push({ h3: typeof shown === "string" ? shown.slice(0, 32) : "", rejected: { reason: "invalid-h3" } });
      continue;
    }

    if (blocked.has(h3)) {
      rejectedByGuard += 1;
      results.push({ h3, rejected: { reason: blockedReason } });
      continue;
    }

    if (inFlight.has(h3)) {
      results.push({ h3, rejected: { reason: "in-flight" } });
      continue;
    }

    if (overFoot.has(h3)) {
      rejectedOnFoot += 1;
      results.push({
        h3,
        rejected: {
          reason: run.declaredMode === "foot" ? "too-fast-on-foot" : "too-fast-for-mode",
          detail: run.declaredMode ?? undefined,
        },
      });
      continue;
    }

    if (groundPlane && isValidCell(h3)) {
      const [lat, lng] = cellToLatLng(h3);
      if (!planeGroundAllowed(lat, lng)) {
        rejectedPlaneFar += 1;
        results.push({ h3, rejected: { reason: "plane-ground-far" } });
        continue;
      }
    }

    const distanceMeters =
      typeof raw.distanceMeters === "number" &&
      Number.isFinite(raw.distanceMeters) &&
      raw.distanceMeters > 0
        ? Math.round(raw.distanceMeters)
        : 0;
    const accuracy =
      typeof raw.accuracy === "number" && Number.isFinite(raw.accuracy)
        ? raw.accuracy
        : null;

    const validation = validateClaim({ distanceMeters, accuracy });
    if (validation.ok === false) {
      results.push({
        h3,
        rejected: { reason: validation.reason, detail: validation.detail },
      });
      continue;
    }

    dropCandidates.push({ h3, accuracy });

    if (strengthOn) {
      distanceDelta += distanceMeters;
      const row = { h3 } as (typeof results)[number];
      results.push(row);
      strengthRows.push({ h3, row });
      continue;
    }

    const existing = existingByH3.get(h3);
    const action = hexClaimAction(existing, playerAddresses);

    // Already this player's hex, on this run or an older one, on this
    // wallet or a linked one. Keep the row. Do not clear the mint and do
    // not count it again. Distance still counts.
    if (action === "own") {
      distanceDelta += distanceMeters;
      results.push({ h3, alreadyOwned: true });
      continue;
    }

    const country = countryForHex(h3);
    const city = country ? cityForHex(h3, country) : null;
    toWrite.push({
      h3Id: h3,
      ownerAddress: run.userAddress,
      runId: id,
      country,
      city,
    });

    // Update the in-memory cache so a duplicate h3 later in the same batch
    // is treated as owned-this-run instead of a second conquest.
    existingByH3.set(h3, {
      h3Id: h3,
      ownerAddress: run.userAddress,
      runId: id,
    });

    newlyCaptured += 1;
    distanceDelta += distanceMeters;
    if (action === "take") conquestDelta += 1;
    results.push({ h3, alreadyOwned: false });
  }

  timing.mark("guard");
  if (strengthRows.length > 0) {
    const applied = await applyStrengthBatch(db, {
      runId: id,
      actor: run.userAddress,
      playerAddresses,
      timeZone: actorZone,
      h3Ids: strengthRows.map((r) => r.h3),
      geo: (h3) => {
        const country = countryForHex(h3);
        return { country, city: country ? cityForHex(h3, country) : null };
      },
      now,
    });
    const answered = new Set<string>();
    for (const { h3, row } of strengthRows) {
      const first = applied.byH3.get(h3);
      if (!first) continue;
      // The same h3 twice in one batch acts once.
      const outcome = answered.has(h3) ? { ...first, action: "repeat" as const } : first;
      answered.add(h3);
      row.action = outcome.action;
      row.strength = outcome.strength;
      // Old clients read only this flag: true keeps a pass over their own
      // block out of their "new blocks" count.
      row.alreadyOwned =
        outcome.ownedByActor && (outcome.action === "reinforce" || outcome.action === "repeat");
    }
    newlyCaptured += applied.captured;
    conquestDelta += applied.conquests;
    reinforcedDelta = applied.reinforced;
    damagedDelta = applied.damaged;
  }

  timing.mark("strength");
  if (toWrite.length > 0) {
    await db
      .insert(hexes)
      .values(toWrite)
      .onConflictDoUpdate({
        target: hexes.h3Id,
        set: {
          ownerAddress: sql`excluded.owner_address`,
          runId: sql`excluded.run_id`,
          claimedAt: sql`now()`,
          country: sql`excluded.country`,
          city: sql`excluded.city`,
          // Re-capture: clear prior mint state so the finish flow re-mints
          // the hex to the new owner.
          mintedAt: null,
          mintTxHash: null,
        },
      });
  }

  if (conquestDelta > 0) {
    await db
      .update(users)
      .set({ conquests: sql`${users.conquests} + ${conquestDelta}` })
      .where(eq(users.address, run.userAddress));
  }

  if (rejectedByGuard > 0) {
    log.warn("movement guard rejected hexes", {
      runId: id,
      reason: blockedReason,
      rejected: rejectedByGuard,
      submitted: items.length,
      serverMeters: Math.round(run.serverDistanceMeters + chain.meters),
      reportedMeters: Math.round(run.distanceMeters + reportedInBatch),
    });
  }
  if (rejectedOnFoot > 0) {
    log.warn("movement guard: too fast for the declared mode", {
      declared: run.declaredMode ?? "none",
      runId: id,
      rejected: rejectedOnFoot,
      submitted: items.length,
      kmh:
        air?.pathKmh === null || air?.pathKmh === undefined ? "held" : Math.round(air.pathKmh),
    });
  }
  if (rejectedPlaneFar > 0) {
    log.warn("declared flight: ground blocks away from airports", {
      runId: id,
      rejected: rejectedPlaneFar,
      submitted: items.length,
    });
  }
  const guardAccepted = pathOk && chain.accepted.length > 0;
  await db
    .update(runs)
    .set({
      ...(guardAccepted
        ? {
            lastH3: chain.endH3,
            // The crossing time, so the next batch is measured from where
            // this one really was in time.
            lastClaimAt: crossed,
            serverDistanceMeters: sql`${runs.serverDistanceMeters} + ${Math.round(chain.meters)}`,
            ...(air
              ? {
                  airAnchorH3: air.anchorH3,
                  airAnchorAt: air.anchorAt,
                  airborne: air.airborne,
                  airAnchorMeters: air.anchorMeters ?? null,
                  ...(air.pathKmh !== null &&
                  !air.airborne &&
                  air.pathKmh > (run.maxSustainedKmh ?? 0)
                    ? { maxSustainedKmh: Math.round(air.pathKmh) }
                    : {}),
                }
              : {}),
          }
        : {}),
      rejectedHexes: sql`${runs.rejectedHexes} + ${rejectedByGuard + rejectedOnFoot + rejectedPlaneFar}`,
      ...(flightProofChanged ? { flightProof } : {}),
      ...(footMeasured && run.declaredMode !== "train" && run.declaredMode !== "plane"
        ? { footTooFast }
        : {}),
    })
    .where(eq(runs.id, id));

  if (newlyCaptured > 0 || distanceDelta > 0 || reinforcedDelta > 0 || damagedDelta > 0) {
    await db
      .update(runs)
      .set({
        ...(newlyCaptured > 0
          ? { hexesClaimed: sql`${runs.hexesClaimed} + ${newlyCaptured}` }
          : {}),
        ...(reinforcedDelta > 0
          ? { hexesReinforced: sql`${runs.hexesReinforced} + ${reinforcedDelta}` }
          : {}),
        ...(damagedDelta > 0
          ? { hexesDamaged: sql`${runs.hexesDamaged} + ${damagedDelta}` }
          : {}),
        ...(distanceDelta > 0
          ? { distanceMeters: sql`${runs.distanceMeters} + ${distanceDelta}` }
          : {}),
      })
      .where(eq(runs.id, id));
  }

  if (late?.ok && run.endedAt) {
    const taken = moving.length;
    const landed = newlyCaptured + reinforcedDelta;
    // Every pass with an effect keeps its share of the cap; the rest
    // (guard refusals, repeats, in-flight) is refunded when the request ends.
    lateLedger.kept = landed + damagedDelta;
    // A challenge this run counts for that has closed since: these blocks
    // must not change it (missionRunsOf leaves them out).
    const [closedSince] =
      landed > 0
        ? await db
            .select({ id: challenges.id })
            .from(challenges)
            .where(
              and(
                lte(challenges.opensAt, run.startedAt),
                gte(challenges.closesAt, run.endedAt),
                lte(challenges.closesAt, now),
              ),
            )
            .limit(1)
        : [];
    // late_claims counts granted late blocks: reserved up front
    // (reserveLate), net of what is refunded when the request ends
    // (LateLedger). Per batch, the blocks that actually landed are in the
    // log line below (landed), and after a challenge closed also in
    // late_after_close.
    if (closedSince) {
      await db
        .update(runs)
        .set({ lateAfterClose: sql`${runs.lateAfterClose} + ${landed}` })
        .where(eq(runs.id, id));
    }
    log.info("run_queue_late_accepted", {
      runId: id,
      count: taken,
      landed,
      refusedOverCap: overCap.length,
      minutesAfterEnd: Math.round((now.getTime() - run.endedAt.getTime()) / 60_000),
      afterChallengeClose: Boolean(closedSince),
    });
  }

  timing.mark("write");

  // The challenge card keeps the player's lifetime badge stats up to an hour
  // (lib/onchain/displayBadgeStats.ts): conquests and runs move with this
  // batch, so drop the copy of every linked wallet. In-memory, no query.
  for (const w of playerAddresses) forgetDisplayBadgeStats(w);

  // Treasures: found on any accepted pass (capture, reinforce, attack or
  // repeat), independent of territory. A failure here never fails the claim.
  let foundDrops: FoundDrop[] = [];
  try {
    foundDrops = await detectDrops(db, {
      runId: id,
      player: run.userAddress,
      declaredMode: isMoveMode(run.declaredMode) ? run.declaredMode : null,
      accepted: dropCandidates,
      now,
    });
  } catch (e) {
    log.error("treasure detection failed", {
      runId: id,
      error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
    });
  }

  timing.mark("drops");
  const total = timing.total();
  if (total >= SLOW_CLAIM_MS) {
    log.warn("slow claim batch", {
      runId: id,
      submitted: items.length,
      totalMs: total,
      ...timing.phases(),
    });
  }

  log.info("hex batch processed", {
    runId: id,
    submitted: items.length,
    newlyCaptured,
    distanceDelta,
    conquestDelta,
    ...(strengthOn ? { reinforced: reinforcedDelta, damaged: damagedDelta } : {}),
  });

  // Legacy single-hex response shape preserved so old clients don't break
  // during the rollout window.
  if (!Array.isArray(body.hexes)) {
    const only = results[0];
    return NextResponse.json({
      ok: true,
      alreadyOwned: only?.alreadyOwned === true,
    });
  }

  for (const raw of overCap) {
    results.push({ h3: typeof raw.h3 === "string" ? raw.h3 : "", rejected: { reason: "late-cap" } });
  }
  for (const { h3, miss } of lateMisses) {
    results.push({ h3, rejected: { reason: "late-crossing", detail: miss } });
  }

  return NextResponse.json({
    ok: true,
    results,
    ...(foundDrops.length > 0 ? { drops: foundDrops } : {}),
  });
}

// Server time for the phone's slow-call split (lib/server/serverTiming).
export const POST = withServerTiming(claimRun);
