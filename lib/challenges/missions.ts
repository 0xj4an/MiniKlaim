import { localDay } from "@/lib/runs/streakMath";

/**
 * Weekly missions: what a player has to do while the challenge is open,
 * counted from the runs they finish in that window. They sit beside the
 * badges a challenge asks for and follow the same rule: every one has to be
 * met at the close to be in the draw.
 *
 * Badges only measure lifetime totals, and the run badges jump from 1 run to
 * 50, so "play five times this week" had no badge to hang on. A mission is
 * that condition without a new contract or new art.
 *
 * A block here is one the run captured or reinforced: a player walking their
 * own neighbourhood captures nothing new, and that run still counts.
 *
 * Pure on purpose. The draw, the count on the card and the progress a player
 * sees all go through `missionProgress`, so they cannot disagree.
 */
export type Mission =
  /** `count` runs of at least `minBlocks` blocks each. */
  | { kind: "runs"; count: number; minBlocks: number }
  /** One run of at least `blocks` blocks. */
  | { kind: "bestRun"; blocks: number }
  /** Runs on `count` different days, each day cut in the zone the run was played in. */
  | { kind: "days"; count: number }
  /** `total` blocks added up over the window. */
  | { kind: "blocks"; total: number };

/** A finished run inside the challenge window. */
export type MissionRun = {
  endedAt: Date;
  timeZone: string | null;
  /** Captured plus reinforced. */
  blocks: number;
};

export type MissionProgress = {
  kind: Mission["kind"];
  /** Capped at `need`. */
  have: number;
  need: number;
  /** Only for `runs`: the size a run needs to count. */
  minBlocks?: number;
  done: boolean;
};

const MAX = 100_000;

function whole(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX ? v : null;
}

/**
 * Read the missions stored on a challenge. Anything that is not a mission
 * this code knows makes the whole list invalid (`null`), never a shorter
 * list: dropping a condition quietly would put players in a draw they did
 * not qualify for.
 */
export function parseMissions(raw: unknown): Mission[] | null {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const out: Mission[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const m = item as Record<string, unknown>;
    if (m.kind === "runs") {
      const count = whole(m.count);
      const minBlocks = whole(m.minBlocks);
      if (count === null || minBlocks === null) return null;
      out.push({ kind: "runs", count, minBlocks });
    } else if (m.kind === "bestRun") {
      const blocks = whole(m.blocks);
      if (blocks === null) return null;
      out.push({ kind: "bestRun", blocks });
    } else if (m.kind === "days") {
      const count = whole(m.count);
      if (count === null) return null;
      out.push({ kind: "days", count });
    } else if (m.kind === "blocks") {
      const total = whole(m.total);
      if (total === null) return null;
      out.push({ kind: "blocks", total });
    } else {
      return null;
    }
  }
  if (new Set(out.map((m) => m.kind)).size !== out.length) return null;
  return out;
}

/**
 * The `--missions` flag of scripts/challenges.ts:
 * `runs:5x10,best:100,days:3,blocks:200` is five runs of 10 blocks, one run
 * of 100, three days played and 200 blocks in all. Throws on anything else.
 */
export function parseMissionSpec(spec: string): Mission[] {
  const out: unknown[] = [];
  for (const part of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [name, value = ""] = part.split(":");
    if (name === "runs") {
      const [count, minBlocks] = value.split("x").map(Number);
      out.push({ kind: "runs", count, minBlocks });
    } else if (name === "best") {
      out.push({ kind: "bestRun", blocks: Number(value) });
    } else if (name === "days") {
      out.push({ kind: "days", count: Number(value) });
    } else if (name === "blocks") {
      out.push({ kind: "blocks", total: Number(value) });
    } else {
      throw new Error(`unknown mission "${part}"`);
    }
  }
  const missions = parseMissions(out);
  if (!missions) throw new Error(`bad --missions "${spec}"`);
  return missions;
}

/** Where a player stands on each mission, in the order given. */
export function missionProgress(
  missions: readonly Mission[],
  runs: readonly MissionRun[],
): MissionProgress[] {
  return missions.map((m) => {
    if (m.kind === "runs") {
      const have = runs.filter((r) => r.blocks >= m.minBlocks).length;
      return {
        kind: m.kind,
        have: Math.min(have, m.count),
        need: m.count,
        minBlocks: m.minBlocks,
        done: have >= m.count,
      };
    }
    if (m.kind === "bestRun") {
      const have = runs.reduce((best, r) => Math.max(best, r.blocks), 0);
      return { kind: m.kind, have: Math.min(have, m.blocks), need: m.blocks, done: have >= m.blocks };
    }
    if (m.kind === "days") {
      const days = new Set(
        runs.filter((r) => r.blocks >= 1).map((r) => localDay(r.endedAt.getTime(), r.timeZone)),
      );
      return { kind: m.kind, have: Math.min(days.size, m.count), need: m.count, done: days.size >= m.count };
    }
    const have = runs.reduce((sum, r) => sum + r.blocks, 0);
    return { kind: m.kind, have: Math.min(have, m.total), need: m.total, done: have >= m.total };
  });
}

export function missionsDone(
  missions: readonly Mission[],
  runs: readonly MissionRun[],
): boolean {
  return missionProgress(missions, runs).every((p) => p.done);
}
