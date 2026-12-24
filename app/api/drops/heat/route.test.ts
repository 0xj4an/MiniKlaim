import { gridDisk, latLngToCell } from "h3-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runRead = vi.fn();
const dropsRead = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({ limit: () => runRead() }),
      }),
    }),
  },
}));
vi.mock("@/lib/drops/config", () => ({ isTreasuresEnabled: () => true }));
vi.mock("@/lib/drops/detect", () => ({ activeDrops: () => dropsRead() }));

const CELL = latLngToCell(6.5244, 3.3792, 12);
const DROP = {
  id: "d1",
  h3: gridDisk(CELL, 2)[10] as string,
  label: "Gate",
  clue: "By the gate",
  token: "0x0",
  amount: "1",
  startsAt: new Date(0),
};

let n = 0;
/** A fresh runId per call, so the 10 s per-run cache never answers. */
function get(): Promise<Response> {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  return import("./route").then(({ GET }) =>
    GET(new Request(`https://x/api/drops/heat?runId=${id}`)),
  );
}

describe("GET /api/drops/heat", () => {
  beforeEach(() => {
    vi.stubEnv("DROPS_HEAT_DEADLINE_MS", "50");
    runRead.mockReset();
    dropsRead.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("answers nothing near without reading the run when no treasure is open", async () => {
    dropsRead.mockResolvedValue([]);
    const res = await get();
    expect(await res.json()).toEqual({ level: 0 });
    expect(runRead).not.toHaveBeenCalled();
  });

  it("gives the level near an open treasure", async () => {
    dropsRead.mockResolvedValue([DROP]);
    runRead.mockResolvedValue([{ lastH3: CELL, endedAt: null }]);
    const body = (await (await get()).json()) as {
      level: number;
      label?: string;
    };
    expect(body.level).toBeGreaterThan(0);
    expect(body.label).toBe("Gate");
  });

  it("answers nothing near once its reads pass the time limit (MINIKLAIM-34)", async () => {
    dropsRead.mockResolvedValue([DROP]);
    runRead.mockReturnValue(new Promise(() => {}));
    const t0 = Date.now();
    const res = await get();
    expect(await res.json()).toEqual({ level: 0, stale: true });
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("does not keep a timed-out answer for the run", async () => {
    dropsRead.mockResolvedValue([DROP]);
    runRead.mockReturnValueOnce(new Promise(() => {}));
    const id = "00000000-0000-4000-8000-ffffffffffff";
    const { GET } = await import("./route");
    const url = `https://x/api/drops/heat?runId=${id}`;
    expect(await (await GET(new Request(url))).json()).toEqual({
      level: 0,
      stale: true,
    });
    runRead.mockResolvedValue([{ lastH3: CELL, endedAt: null }]);
    const body = (await (await GET(new Request(url))).json()) as {
      level: number;
    };
    expect(body.level).toBeGreaterThan(0);
  });
});
