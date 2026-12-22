import { afterEach, describe, expect, it } from "vitest";
import type { ErrorEvent } from "@sentry/nextjs";
import {
  isDatabaseUnavailable,
  onlyThirdPartyFrames,
  sentryInitOptions,
  traceRate,
  withoutSecretHeaders,
} from "./sentryOptions";

describe("sentryInitOptions scrubbing", () => {
  const options = sentryInitOptions();

  it("never sends the owner key or the install id headers", () => {
    const sent = options.beforeSend({
      type: undefined,
      message: "boom",
      request: {
        url: "https://miniklaim.fun/api/crew",
        headers: {
          "X-Owner-Key": "secret-owner-key",
          "x-install-id": "3f2a9c1e-7b4d-4e8a-9c1f-0a1b2c3d4e5f",
          "user-agent": "test",
        },
      },
    } as ErrorEvent);
    expect(sent?.request?.headers).toEqual({ "user-agent": "test" });
    expect(JSON.stringify(sent)).not.toContain("secret-owner-key");
    expect(JSON.stringify(sent)).not.toContain("3f2a9c1e");
    expect(withoutSecretHeaders(undefined)).toBeUndefined();
  });

  it("takes the player's position out of breadcrumbs", () => {
    const crumb = options.beforeBreadcrumb({
      category: "fetch",
      data: { url: "/api/hexes?near=8c66e09a1b2c3ff&k=40", status_code: 504 },
    });
    expect(crumb.data).toMatchObject({ url: "/api/hexes", status_code: 504 });
  });

  it("takes it out of spans", () => {
    const span = options.beforeSendSpan({
      trace_id: "t",
      span_id: "s",
      name: "GET https://api.adsb.lol/v2/point/6.24/-75.58/25",
      start_timestamp: 1,
      status: "ok",
      is_segment: false,
      attributes: { "url.full": "https://api.adsb.lol/v2/point/6.24/-75.58/25" },
    });
    expect(JSON.stringify(span)).not.toContain("6.24");
  });

  it("leaves whose page it was out of a server span", () => {
    const address = "0x2bba6b6077304dd0719b1f6348da8f9719a8a4c8";
    const span = options.beforeSendSpan({
      trace_id: "t",
      span_id: "s",
      name: "GET /api/users/[address]/stats",
      start_timestamp: 1,
      status: "ok",
      is_segment: true,
      attributes: {
        "http.target": `/api/users/${address}/stats`,
        "url.full": `https://miniklaim.fun/api/users/${address}/stats`,
        "http.route": "/api/users/[address]/stats",
      },
    });
    expect(JSON.stringify(span)).not.toContain(address);
    expect(span.attributes).toEqual({ "http.route": "/api/users/[address]/stats" });
  });

  it("takes it out of the request of a server error", () => {
    const sent = options.beforeSend({
      ...crash("boom"),
      request: { url: "https://miniklaim.fun/api/hexes?near=8c66", query_string: "near=8c66" },
    });
    expect(JSON.stringify(sent)).not.toContain("8c66");
  });
});

describe("sentryInitOptions beforeSend", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "window");
  });

  it("still drops the three non-bugs", () => {
    const event = crash("Connection closed.");
    expect(sentryInitOptions().beforeSend(event)).toBeNull();
  });

  it("drops the MiniPay iOS bridge rejection", () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        ethereum: { isMiniPay: true },
        location: { pathname: "/" },
      },
    });
    const sent = sentryInitOptions().beforeSend(
      crash("The object does not support the operation or argument."),
    );
    expect(sent).toBeNull();
  });

  it("drops a map shader failure", () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { location: { pathname: "/run" } },
    });
    expect(
      sentryInitOptions().beforeSend(crash("Could not compile fragment shader: ")),
    ).toBeNull();
  });

  it("keeps a WebGL failure that crashed into the error boundary", () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { location: { pathname: "/community" } },
    });
    const event = crash('{"type":"webglcontextcreationerror","message":"Failed to initialize WebGL"}');
    event.tags = { boundary: "app" };
    const sent = sentryInitOptions().beforeSend(event);
    expect(sent).not.toBeNull();
    expect(sent?.tags).toMatchObject({ boundary: "app", pathname: "/community" });
  });

  it("leaves a real crash ungrouped", () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { location: { pathname: "/run" } },
    });
    const sent = sentryInitOptions().beforeSend(
      crash("Cannot read properties of null (reading 'getSource')"),
    );
    expect(sent?.fingerprint).toBeUndefined();
    expect(sent?.tags).toMatchObject({ wallet_host: "none", pathname: "/run" });
  });
});

function crash(message: string): ErrorEvent {
  return {
    message,
    exception: { values: [{ type: "Error", value: message }] },
  } as ErrorEvent;
}

describe("onlyThirdPartyFrames", () => {
  it("drops errors thrown only inside PostHog's proxied recorder", () => {
    const event = {
      exception: {
        values: [
          {
            type: "SyntaxError",
            value: "Unexpected token ':'",
            stacktrace: { frames: [{ abs_path: "app:///ingest/static/posthog-recorder.js?v=1.414.0" }] },
          },
        ],
      },
    } as unknown as ErrorEvent;
    expect(onlyThirdPartyFrames(event)).toBe(true);
  });
  it("keeps errors with our own frames", () => {
    const event = {
      exception: {
        values: [
          {
            stacktrace: {
              frames: [
                { abs_path: "app:///ingest/static/posthog-recorder.js" },
                { abs_path: "app:///_next/static/chunks/app.js" },
              ],
            },
          },
        ],
      },
    } as unknown as ErrorEvent;
    expect(onlyThirdPartyFrames(event)).toBe(false);
  });
});

describe("database outage grouping", () => {
  const send = (values: string[]) => {
    const { beforeSend } = sentryInitOptions();
    const event = {
      exception: { values: values.map((value) => ({ type: "Error", value })) },
    } as ErrorEvent;
    return beforeSend(event) as ErrorEvent | null;
  };

  it("files every route's failure during an outage under one issue", () => {
    const a = send([
      "getaddrinfo ENOTFOUND postgres",
      'Failed query: select "player_id" from "player_wallets" params: x,1',
    ]);
    const b = send([
      "terminating connection due to administrator command",
      'Failed query: insert into "users" params: y',
    ]);
    expect(a?.fingerprint).toEqual(["database-unavailable"]);
    expect(b?.fingerprint).toEqual(["database-unavailable"]);
    expect(a?.level).toBe("warning");
    expect(a?.tags?.outage).toBe("database");
  });

  it("leaves a query that failed on its own merits alone", () => {
    const e = send(['Failed query: select 1 params: ', 'column "x" does not exist']);
    expect(e?.fingerprint).toBeUndefined();
    expect(e?.level).toBeUndefined();
  });

  it("does not take an RPC node refusing a connection for the database", () => {
    expect(isDatabaseUnavailable("connect ECONNREFUSED 10.0.0.9:8545")).toBe(false);
    expect(isDatabaseUnavailable("connect ECONNREFUSED 172.18.0.4:5432")).toBe(true);
  });
});

describe("traceRate", () => {
  const rate = (url: string, parentSampled?: boolean) =>
    traceRate({ normalizedRequest: { url }, parentSampled });

  it("skips what machines poll and what is only passed on", () => {
    for (const path of ["/api/ready", "/api/health", "/ingest/e/?ip=0", "/monitoring?o=1", "/_next/static/a.js"]) {
      expect(rate(`https://miniklaim.fun${path}`)).toBe(0);
      expect(rate(path)).toBe(0);
    }
    expect(rate("https://miniklaim.fun/api/hexes?near=1")).toBeGreaterThan(0);
    expect(rate("/api/healthy-streets")).toBeGreaterThan(0);
  });

  it("follows the span it belongs to", () => {
    expect(rate("/api/hexes", true)).toBe(1);
    expect(rate("/api/hexes", false)).toBe(0);
  });
});
