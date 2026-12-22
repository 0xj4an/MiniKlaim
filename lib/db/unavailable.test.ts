import { describe, expect, it } from "vitest";
import { dbUnavailableResponse } from "@/lib/http/dbUnavailable";
import { isDatabaseUnavailableError } from "./unavailable";

describe("isDatabaseUnavailableError", () => {
  it("finds CONNECT_TIMEOUT in a wrapped driver error (MINIKLAIM-32)", () => {
    const driver = Object.assign(new Error("write CONNECT_TIMEOUT postgres:5432"), {
      code: "CONNECT_TIMEOUT",
    });
    const wrapped = new Error('Failed query: select "address" from "player_wallets"', { cause: driver });
    expect(isDatabaseUnavailableError(wrapped)).toBe(true);
  });

  it("finds it by code alone", () => {
    const driver = Object.assign(new Error("timeout"), { code: "CONNECT_TIMEOUT" });
    expect(isDatabaseUnavailableError(new Error("Failed query", { cause: driver }))).toBe(true);
  });

  it("leaves a query error alone", () => {
    const e = new Error('Failed query: ...', { cause: new Error('column "x" does not exist') });
    expect(isDatabaseUnavailableError(e)).toBe(false);
    expect(isDatabaseUnavailableError(null)).toBe(false);
  });
});

describe("dbUnavailableResponse", () => {
  it("answers 503 with Retry-After for an unreachable database", async () => {
    const res = dbUnavailableResponse(new Error("CONNECTION_CLOSED"));
    expect(res?.status).toBe(503);
    expect(res?.headers.get("retry-after")).toBe("3");
    expect(res?.headers.get("cache-control")).toBe("no-store");
  });

  it("is null for any other error", () => {
    expect(dbUnavailableResponse(new Error("boom"))).toBeNull();
  });
});
