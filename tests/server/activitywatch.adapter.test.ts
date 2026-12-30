import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEVICE_ACTIVITY_ENDPOINT_PATH,
  DEVICES_ENDPOINT_PATH,
  parseApiErrorResponseV1,
  parseDeviceActivityResponseV1,
  parseDevicesResponseV1,
} from "../../src/contracts/index.ts";
import {
  assertLoopbackActivityWatchUrl,
  assertSafeActivityWatchPath,
  resolveServerConfig,
} from "../../src/server/config.ts";
import { createDayspliceService, type DayspliceService } from "../../src/server/service.ts";
import {
  createApp,
} from "../../src/server/app.ts";
import {
  startFakeActivityWatch,
  type FakeActivityWatchServer,
} from "../helpers/fakeActivityWatch.ts";

const activeServices: DayspliceService[] = [];
const activeFakeServers: FakeActivityWatchServer[] = [];
const activeApps: { close(): Promise<void> }[] = [];
const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-aw-test-"));
  tempDirs.push(dir);
  return dir;
}

async function createFakeAw(
  ...args: Parameters<typeof startFakeActivityWatch>
): Promise<FakeActivityWatchServer> {
  const server = await startFakeActivityWatch(...args);
  activeFakeServers.push(server);
  return server;
}

function sendRawHttpRequest(options: {
  readonly port: number;
  readonly path: string;
  readonly method?: string;
  readonly headers?: Record<string, string>;
}): Promise<{
  readonly statusCode: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
}> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: options.port,
        path: options.path,
        method: options.method ?? "GET",
        headers: options.headers,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
        });
        res.on("end", () => {
          resolve({ statusCode: res.statusCode ?? 0, headers: res.headers, body });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function createLogCollector(): {
  readonly stream: Writable;
  readonly getText: () => string;
} {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk));
      callback();
    },
  });
  return {
    stream,
    getText: () => chunks.join(""),
  };
}

afterEach(async () => {
  while (activeApps.length > 0) {
    const app = activeApps.pop();
    if (app) {
      await app.close();
    }
  }
  while (activeServices.length > 0) {
    const service = activeServices.pop();
    if (service) {
      await service.stop();
    }
  }
  while (activeFakeServers.length > 0) {
    const server = activeFakeServers.pop();
    if (server) {
      await server.close();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("ActivityWatch configuration and local config file", () => {
  it("accepts loopback ActivityWatch URLs (including CI port 1 and IPv6) and rejects unsafe URLs and paths", () => {
    expect(assertLoopbackActivityWatchUrl("http://127.0.0.1:1")).toBe("http://127.0.0.1:1");
    expect(assertLoopbackActivityWatchUrl("http://127.0.0.1:5600///")).toBe(
      "http://127.0.0.1:5600",
    );
    expect(assertLoopbackActivityWatchUrl("http://127.0.0.1:5600/aw/")).toBe(
      "http://127.0.0.1:5600/aw",
    );
    expect(assertLoopbackActivityWatchUrl("http://127.0.0.1:5600/aw///")).toBe(
      "http://127.0.0.1:5600/aw",
    );
    expect(assertLoopbackActivityWatchUrl("http://[::1]:5600/")).toBe("http://[::1]:5600");

    expect(() => assertLoopbackActivityWatchUrl("http://example.invalid:5600")).toThrow(/loopback/i);
    expect(() => assertLoopbackActivityWatchUrl("ftp://127.0.0.1:5600")).toThrow(/protocol/i);
    expect(() => assertLoopbackActivityWatchUrl("http://user:pass@127.0.0.1:5600")).toThrow(
      /credentials/i,
    );
    expect(() => assertLoopbackActivityWatchUrl("http://127.0.0.1:5600?token=x")).toThrow(
      /query string/i,
    );
    expect(() => assertLoopbackActivityWatchUrl("http://127.0.0.1:5600/api/%2e%2e")).toThrow(
      /encoded/i,
    );

    expect(assertSafeActivityWatchPath("/api/0/buckets/", "buckets")).toBe("/api/0/buckets/");
    expect(assertSafeActivityWatchPath("/api/0/buckets/{bucketId}/events", "events-template")).toBe(
      "/api/0/buckets/{bucketId}/events",
    );
    expect(() => assertSafeActivityWatchPath("/api/../secret", "buckets")).toThrow();
    expect(() => assertSafeActivityWatchPath("/api/0/buckets/{bucketId}{extra}", "events-template")).toThrow();
    expect(() => assertSafeActivityWatchPath("/api/0/events", "events-template")).toThrow();
  });

  it("loads owner-only config.json, enforces precedence, hides API key from getConfig(), and rejects insecure permissions on POSIX", () => {
    const dataDir = createTempDir();
    const configPath = path.join(dataDir, "config.json");
    const sentinelKey = "synthetic-owner-only-key-4821";
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        reportingTimeZone: "America/New_York",
        activityWatchUrl: "http://127.0.0.1:5601",
        activityWatchApiKey: sentinelKey,
      }),
      { encoding: "utf8", mode: 0o600 },
    );

    const fromFile = resolveServerConfig({ dataDir }, {});
    expect(fromFile.reportingTimeZone).toBe("America/New_York");
    expect(fromFile.activityWatchUrl).toBe("http://127.0.0.1:5601");
    expect(fromFile.activityWatchApiKey).toBe(sentinelKey);

    const envKey = "synthetic-env-key-9912";
    const fromEnv = resolveServerConfig(
      { dataDir },
      {
        DAYSPLICE_AW_API_KEY: `  ${envKey}  `,
        DAYSPLICE_TIMEZONE: "Europe/Berlin",
      },
    );
    expect(fromEnv.reportingTimeZone).toBe("Europe/Berlin");
    expect(fromEnv.activityWatchApiKey).toBe(envKey);

    const service = createDayspliceService({ dataDir, serveClient: false });
    activeServices.push(service);
    const publicConfig = service.getConfig();
    expect(publicConfig.hasActivityWatchApiKey).toBe(true);
    expect("activityWatchApiKey" in publicConfig).toBe(false);
    expect(JSON.stringify(publicConfig)).not.toContain(sentinelKey);

    expect(() =>
      resolveServerConfig({ dataDir, activityWatchApiKey: "bad\nkey" }, {}),
    ).toThrow(/CR or LF/i);

    expect(() =>
      resolveServerConfig({ dataDir, localConfigPath: path.join(dataDir, "missing.json") }, {}),
    ).toThrow(/not found/i);

    if (process.platform !== "win32") {
      fs.chmodSync(configPath, 0o644);
      expect(() => resolveServerConfig({ dataDir }, {})).toThrow(/chmod 600/i);
    }
  });
});

describe("ActivityWatch discovery, bounded reads, and error states", () => {
  it("discovers devices deterministically, ignores unrelated watchers, rejects unsafe bucket IDs, and handles missing watchers", async () => {
    const fakeAw = await createFakeAw({
      buckets: {
        "aw-watcher-window_beta": {
          id: "aw-watcher-window_beta",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "beta",
          created: "2026-03-01T10:00:00.000Z",
        },
        "custom-window_beta": {
          id: "custom-window_beta",
          type: "currentwindow",
          client: "custom-watcher",
          hostname: "beta",
          created: "2026-03-05T10:00:00.000Z",
        },
        "aw-watcher-afk_alpha": {
          id: "aw-watcher-afk_alpha",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "alpha",
          created: "2026-03-01T10:00:00.000Z",
        },
        "aw-watcher-web-chrome_beta": {
          id: "aw-watcher-web-chrome_beta",
          type: "web.tab.current",
          client: "aw-watcher-web-chrome",
          hostname: "beta",
          created: "2026-03-01T10:00:00.000Z",
        },
      },
      eventsByBucket: {
        "aw-watcher-afk_alpha": [
          {
            id: 1,
            timestamp: "2026-03-09T12:00:00.000Z",
            duration: 600,
            data: { status: "not-afk" },
          },
        ],
      },
    });

    const dataDir = createTempDir();
    const service = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
    });
    activeServices.push(service);
    const addr = await service.start();

    const devicesRes = await fetch(`${addr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(devicesRes.status).toBe(200);
    expect(devicesRes.headers.get("cache-control")).toBe("no-store");
    const devices = parseDevicesResponseV1(await devicesRes.json());
    expect(devices.status).toBe("ready");
    expect(devices.devices.map((d) => d.deviceId)).toEqual(["alpha", "beta"]);
    expect(devices.devices[0]?.watchers).toEqual({ window: "missing", afk: "present" });
    expect(devices.devices[1]?.windowBucketId).toBe("aw-watcher-window_beta");
    expect(devices.devices[1]?.watchers).toEqual({ window: "present", afk: "missing" });

    // Missing window watcher state
    const alphaRes = await fetch(
      `${addr.baseUrl}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=alpha&start=2026-03-09T00:00:00.000Z&end=2026-03-10T00:00:00.000Z`,
    );
    expect(alphaRes.status).toBe(200);
    const alphaActivity = parseDeviceActivityResponseV1(await alphaRes.json());
    expect(alphaActivity.state).toBe("missing-watcher");
    expect(alphaActivity.windowEvents).toEqual([]);
    expect(alphaActivity.idleEvents).toHaveLength(1);

    // Unsafe bucket ID on a supported watcher type must fail validation
    fakeAw.behavior.buckets = {
      "bad..bucket": {
        id: "bad..bucket",
        type: "currentwindow",
        client: "aw-watcher-window",
        hostname: "gamma",
      },
    };
    const badBucketRes = await fetch(`${addr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(badBucketRes.status).toBe(502);
    expect(parseApiErrorResponseV1(await badBucketRes.json()).code).toBe(
      "activitywatch-invalid-response",
    );

    // Zero supported watchers reports missing-watchers cleanly
    fakeAw.behavior.buckets = {
      "aw-watcher-web_gamma": {
        id: "aw-watcher-web_gamma",
        type: "web.tab.current",
        client: "aw-watcher-web",
        hostname: "gamma",
      },
    };
    const emptyWatchersRes = await fetch(`${addr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(emptyWatchersRes.status).toBe(200);
    const emptyWatchers = parseDevicesResponseV1(await emptyWatchersRes.json());
    expect(emptyWatchers.status).toBe("missing-watchers");
    expect(emptyWatchers.devices).toEqual([]);
  });

  it("handles dense-week empty day, missing afk watcher, unknown device, midnight overlaps, and id-less chunk stitching", async () => {
    const fakeAw = await createFakeAw({
      clipEventsToQueryRange: true,
    });
    const dataDir = createTempDir();
    const service = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "America/New_York",
      activityWatchUrl: fakeAw.url,
      activityWatch: {
        chunkDurationMs: 6 * 60 * 60 * 1000,
      },
    });
    activeServices.push(service);
    const addr = await service.start();

    // Empty day on workstation-alpha (2026-03-15 in America/New_York is EDT: 04:00Z..04:00Z)
    const emptyRes = await fetch(
      `${addr.baseUrl}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=workstation-alpha&start=2026-03-15T04:00:00.000Z&end=2026-03-16T04:00:00.000Z`,
    );
    expect(emptyRes.status).toBe(200);
    const emptyActivity = parseDeviceActivityResponseV1(await emptyRes.json());
    expect(emptyActivity.state).toBe("empty");
    expect(emptyActivity.truncated).toBe(false);
    expect(emptyActivity.windowEvents).toEqual([]);
    expect(emptyActivity.idleEvents).toEqual([]);

    // Device missing afk watcher (studio-mini)
    const miniRes = await fetch(
      `${addr.baseUrl}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=studio-mini&start=2026-03-09T04:00:00.000Z&end=2026-03-10T04:00:00.000Z`,
    );
    expect(miniRes.status).toBe(200);
    const miniActivity = parseDeviceActivityResponseV1(await miniRes.json());
    expect(miniActivity.device.watchers.afk).toBe("missing");
    expect(miniActivity.idleEvents).toEqual([]);

    // Unknown device returns 404 device-not-found
    const unknownRes = await fetch(
      `${addr.baseUrl}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=../../etc/passwd&start=2026-03-09T04:00:00.000Z&end=2026-03-10T04:00:00.000Z`,
    );
    expect(unknownRes.status).toBe(404);
    expect(parseApiErrorResponseV1(await unknownRes.json()).code).toBe("device-not-found");
    // Hostile deviceId never injected into upstream request path
    expect(fakeAw.requests.every((r) => !r.pathname.includes("passwd"))).toBe(true);

    // Two overlapping events both clipped at midnight stay distinct (not keyed by returned start),
    // and an id-less event split across an internal chunk boundary stitches back into one event.
    fakeAw.behavior.buckets = {
      "aw-watcher-window_overlap": {
        id: "aw-watcher-window_overlap",
        type: "currentwindow",
        client: "aw-watcher-window",
        hostname: "overlap-host",
      },
    };
    fakeAw.behavior.eventsByBucket = {
      "aw-watcher-window_overlap": [
        {
          id: 101,
          timestamp: "2026-03-09T23:50:00.000Z",
          duration: 1200, // ends 00:10
          data: { app: "Code Studio", title: "Atlas - Session A (synthetic)" },
        },
        {
          id: 102,
          timestamp: "2026-03-09T23:55:00.000Z",
          duration: 1200, // ends 00:15
          data: { app: "Terminal", title: "Atlas - Session B (synthetic)" },
        },
        {
          id: null,
          timestamp: "2026-03-10T05:50:00.000Z",
          duration: 1200, // spans internal 06:00 chunk boundary -> ends 06:10
          data: { app: "Docs", title: "Atlas - Cross Chunk (synthetic)" },
        },
        {
          id: 103,
          timestamp: "2026-03-10T07:00:00.000Z",
          duration: 0, // zero duration must be dropped
          data: { app: "Docs", title: "Zero" },
        },
      ],
    };

    const overlapRes = await fetch(
      `${addr.baseUrl}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=overlap-host&start=2026-03-10T00:00:00.000Z&end=2026-03-10T12:00:00.000Z`,
    );
    expect(overlapRes.status).toBe(200);
    const overlapActivity = parseDeviceActivityResponseV1(await overlapRes.json());
    expect(overlapActivity.windowEvents).toHaveLength(3);
    expect(overlapActivity.windowEvents[0]?.start).toBe("2026-03-10T00:00:00.000Z");
    expect(overlapActivity.windowEvents[0]?.end).toBe("2026-03-10T00:10:00.000Z");
    expect(overlapActivity.windowEvents[0]?.eventId).toBe("aw-watcher-window_overlap:101");
    expect(overlapActivity.windowEvents[1]?.start).toBe("2026-03-10T00:00:00.000Z");
    expect(overlapActivity.windowEvents[1]?.end).toBe("2026-03-10T00:15:00.000Z");
    expect(overlapActivity.windowEvents[1]?.eventId).toBe("aw-watcher-window_overlap:102");
    expect(overlapActivity.windowEvents[2]?.start).toBe("2026-03-10T05:50:00.000Z");
    expect(overlapActivity.windowEvents[2]?.end).toBe("2026-03-10T06:10:00.000Z");
    expect(overlapActivity.windowEvents[2]?.upstreamEventId).toBeNull();
  });

  it("bisects saturated chunks without cursors, surfaces incompleteRanges on limit-saturated and budget-exceeded, and enforces maxRangeMs", async () => {
    const fakeAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: {
        "aw-watcher-window_dense": {
          id: "aw-watcher-window_dense",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "dense-host",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_dense": [
          {
            id: 1,
            timestamp: "2026-03-10T00:10:00.000Z",
            duration: 300,
            data: { app: "AppA", title: "Synthetic 1" },
          },
          {
            id: 2,
            timestamp: "2026-03-10T00:20:00.000Z",
            duration: 300,
            data: { app: "AppA", title: "Synthetic 2" },
          },
          {
            id: 3,
            timestamp: "2026-03-10T01:10:00.000Z",
            duration: 300,
            data: { app: "AppB", title: "Synthetic 3" },
          },
        ],
      },
    });

    const dataDir = createTempDir();
    // 1) Bisection succeeds cleanly with limit=2 and chunk=2h
    const bisectService = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatch: {
        chunkDurationMs: 2 * 60 * 60 * 1000,
        minChunkDurationMs: 5 * 60 * 1000,
        maxEventsPerRequest: 2,
        maxRequestsPerBucket: 10,
      },
    });
    activeServices.push(bisectService);
    const bisectAddr = await bisectService.start();

    const bisectRes = await fetch(
      `${bisectAddr.baseUrl}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=dense-host&start=2026-03-10T00:00:00.000Z&end=2026-03-10T02:00:00.000Z`,
    );
    expect(bisectRes.status).toBe(200);
    const bisectActivity = parseDeviceActivityResponseV1(await bisectRes.json());
    expect(bisectActivity.truncated).toBe(false);
    expect(bisectActivity.incompleteRanges).toEqual([]);
    expect(bisectActivity.windowEvents.map((e) => e.upstreamEventId)).toEqual(["1", "2", "3"]);

    // 2) Range exceeding maxRangeMs returns 400
    const tooWideService = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatch: {
        chunkDurationMs: 60 * 60 * 1000,
        minChunkDurationMs: 60 * 1000,
        maxRangeMs: 2 * 60 * 60 * 1000,
      },
    });
    activeServices.push(tooWideService);
    const wideAddr = await tooWideService.start();
    const wideRes = await fetch(
      `${wideAddr.baseUrl}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=dense-host&start=2026-03-10T00:00:00.000Z&end=2026-03-10T03:00:00.000Z`,
    );
    expect(wideRes.status).toBe(400);
    expect(parseApiErrorResponseV1(await wideRes.json()).code).toBe("invalid-request");

    // 3) limit-saturated when chunk cannot be bisected below minChunkDurationMs
    const saturatedService = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatch: {
        chunkDurationMs: 2 * 60 * 60 * 1000,
        minChunkDurationMs: 2 * 60 * 60 * 1000,
        maxEventsPerRequest: 2,
        maxRequestsPerBucket: 10,
      },
    });
    activeServices.push(saturatedService);
    const satAddr = await saturatedService.start();
    const satRes = await fetch(
      `${satAddr.baseUrl}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=dense-host&start=2026-03-10T00:00:00.000Z&end=2026-03-10T02:00:00.000Z`,
    );
    expect(satRes.status).toBe(200);
    const satActivity = parseDeviceActivityResponseV1(await satRes.json());
    expect(satActivity.truncated).toBe(true);
    expect(satActivity.incompleteRanges).toEqual([
      {
        watcher: "window",
        bucketId: "aw-watcher-window_dense",
        start: "2026-03-10T00:00:00.000Z",
        end: "2026-03-10T02:00:00.000Z",
        reason: "limit-saturated",
      },
    ]);

    // 4) request-budget-exceeded when maxRequestsPerBucket is exhausted
    const budgetService = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatch: {
        chunkDurationMs: 2 * 60 * 60 * 1000,
        minChunkDurationMs: 5 * 60 * 1000,
        maxEventsPerRequest: 2,
        maxRequestsPerBucket: 1,
      },
    });
    activeServices.push(budgetService);
    const budgetAddr = await budgetService.start();
    const budgetRes = await fetch(
      `${budgetAddr.baseUrl}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=dense-host&start=2026-03-10T00:00:00.000Z&end=2026-03-10T02:00:00.000Z`,
    );
    expect(budgetRes.status).toBe(200);
    const budgetActivity = parseDeviceActivityResponseV1(await budgetRes.json());
    expect(budgetActivity.truncated).toBe(true);
    expect(budgetActivity.incompleteRanges[0]?.reason).toBe("request-budget-exceeded");
  });

  it("distinguishes unavailable (stopped, timeout, 503), auth required (401, 403), malformed JSON, and rejects redirects without leaking API key", async () => {
    const sentinelKey = "synthetic-aw-secret-token-7391";
    const fakeAw = await createFakeAw({
      requiredApiKey: sentinelKey,
      authFailureStatus: 401,
    });
    const dataDir = createTempDir();

    // Without key -> 401 -> activitywatch-auth-required
    const unauthService = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatch: { requestTimeoutMs: 200 },
    });
    activeServices.push(unauthService);
    const unauthAddr = await unauthService.start();

    const r401 = await fetch(`${unauthAddr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(r401.status).toBe(502);
    const body401 = await r401.text();
    expect(parseApiErrorResponseV1(JSON.parse(body401)).code).toBe("activitywatch-auth-required");
    expect(body401).not.toContain(sentinelKey);

    // With wrong key and 403 -> activitywatch-auth-required
    fakeAw.behavior.authFailureStatus = 403;
    const wrongKeyService = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatchApiKey: "wrong-synthetic-key-0001",
    });
    activeServices.push(wrongKeyService);
    const wrongAddr = await wrongKeyService.start();
    const r403 = await fetch(`${wrongAddr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(r403.status).toBe(502);
    const body403 = await r403.text();
    expect(parseApiErrorResponseV1(JSON.parse(body403)).code).toBe("activitywatch-auth-required");
    expect(body403).not.toContain("wrong-synthetic-key-0001");

    // With correct key -> 200, then test redirect, 503, malformed JSON, timeout, and stopped server
    const authService = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatchApiKey: sentinelKey,
      activityWatch: { requestTimeoutMs: 150 },
    });
    activeServices.push(authService);
    const authAddr = await authService.start();

    const rOk = await fetch(`${authAddr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(rOk.status).toBe(200);

    // Redirect rejected
    fakeAw.behavior.redirectTo = "http://127.0.0.1:9/evil";
    const rRedirect = await fetch(`${authAddr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(rRedirect.status).toBe(502);
    expect(parseApiErrorResponseV1(await rRedirect.json()).code).toBe(
      "activitywatch-invalid-response",
    );
    fakeAw.behavior.redirectTo = undefined;

    // 503 -> unavailable
    fakeAw.behavior.bucketsStatusOverride = 503;
    const r503 = await fetch(`${authAddr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(r503.status).toBe(503);
    expect(parseApiErrorResponseV1(await r503.json()).code).toBe("activitywatch-unavailable");
    fakeAw.behavior.bucketsStatusOverride = undefined;

    // Malformed JSON -> invalid response
    fakeAw.behavior.malformedJson = true;
    const rMalformed = await fetch(`${authAddr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(rMalformed.status).toBe(502);
    expect(parseApiErrorResponseV1(await rMalformed.json()).code).toBe(
      "activitywatch-invalid-response",
    );
    fakeAw.behavior.malformedJson = false;

    // Timeout -> unavailable
    fakeAw.behavior.delayMs = 400;
    const rTimeout = await fetch(`${authAddr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(rTimeout.status).toBe(503);
    expect(parseApiErrorResponseV1(await rTimeout.json()).code).toBe("activitywatch-unavailable");
    fakeAw.behavior.delayMs = 0;

    // Stopped upstream -> unavailable
    await fakeAw.close();
    const rDown = await fetch(`${authAddr.baseUrl}${DEVICES_ENDPOINT_PATH}`);
    expect(rDown.status).toBe(503);
    expect(parseApiErrorResponseV1(await rDown.json()).code).toBe("activitywatch-unavailable");
  });
});

describe("API local-read policy, logging redaction, and no persistent caching", () => {
  it("enforces Host, Origin, Sec-Fetch-Site, read-only methods (405), no-store headers, zero dataDir caching, and redacted logs", async () => {
    const sentinelKey = "synthetic-log-secret-key-8420";
    const privateTitle = "Private Medical Notes Synthesis (synthetic)";
    const fakeAw = await createFakeAw({
      requiredApiKey: sentinelKey,
      buckets: {
        "aw-watcher-window_sec": {
          id: "aw-watcher-window_sec",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "sec-host",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_sec": [
          {
            id: 77,
            timestamp: "2026-03-10T09:00:00.000Z",
            duration: 900,
            data: { app: "Notes", title: privateTitle },
          },
        ],
      },
    });

    const dataDir = createTempDir();
    const logs = createLogCollector();
    const config = resolveServerConfig({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatchApiKey: sentinelKey,
      logger: true,
    });
    const app = await createApp(config, { logStream: logs.stream });
    activeApps.push(app);
    await app.listen({ host: "127.0.0.1", port: 0 });
    const addr = app.server.address();
    if (addr === null || typeof addr !== "object") {
      throw new Error("Expected bound TCP address");
    }
    const port = addr.port;
    const host = `127.0.0.1:${String(port)}`;

    // Allowed read request returns private title to same-origin loopback caller, never in logs
    const okRes = await sendRawHttpRequest({
      port,
      path: `${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=sec-host&start=2026-03-10T00:00:00.000Z&end=2026-03-11T00:00:00.000Z`,
      headers: {
        host,
        origin: `http://${host}`,
        authorization: `Bearer ${sentinelKey}`,
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers["cache-control"]).toBe("no-store");
    expect(okRes.body).toContain(privateTitle);
    expect(okRes.body).not.toContain(sentinelKey);

    const requestsBeforeRejected = fakeAw.requests.length;

    // Hostile Host (including malformed path inside Host)
    for (const badHost of ["evil.example", `${host}/extra`, `user@${host}`]) {
      const res = await sendRawHttpRequest({
        port,
        path: DEVICES_ENDPOINT_PATH,
        headers: { host: badHost },
      });
      expect(res.statusCode).toBe(403);
      expect(res.headers["cache-control"]).toBe("no-store");
    }

    // Hostile Origins (null, cross-origin, scheme mismatch, port mismatch) and Sec-Fetch-Site
    for (const badOrigin of [
      "null",
      "https://evil.example",
      `https://${host}`,
      `http://127.0.0.1:${String(port + 1)}`,
    ]) {
      const res = await sendRawHttpRequest({
        port,
        path: "/%61pi/v1/devices",
        headers: { host, origin: badOrigin },
      });
      expect(res.statusCode).toBe(403);
      expect(res.headers["cache-control"]).toBe("no-store");
    }

    const crossSite = await sendRawHttpRequest({
      port,
      path: `http://${host}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=sec-host&start=2026-03-10T00:00:00.000Z&end=2026-03-11T00:00:00.000Z`,
      headers: { host, "sec-fetch-site": "cross-site" },
    });
    expect(crossSite.statusCode).toBe(403);
    expect(crossSite.headers["cache-control"]).toBe("no-store");

    // Non-read HTTP methods rejected with 405 + Allow: GET, HEAD
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const res = await sendRawHttpRequest({
        port,
        path: DEVICES_ENDPOINT_PATH,
        method,
        headers: { host, origin: `http://${host}` },
      });
      expect(res.statusCode).toBe(405);
      expect(res.headers["allow"]).toBe("GET, HEAD");
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(parseApiErrorResponseV1(JSON.parse(res.body)).code).toBe("method-not-allowed");
    }

    // Encoded POST also returns 405
    const encodedPost = await sendRawHttpRequest({
      port,
      path: "/%61pi/v1/activity",
      method: "POST",
      headers: { host },
    });
    expect(encodedPost.statusCode).toBe(405);
    expect(encodedPost.headers["allow"]).toBe("GET, HEAD");

    // Rejected requests must never invoke the ActivityWatch adapter
    expect(fakeAw.requests).toHaveLength(requestsBeforeRejected);

    // Trigger 503 and malformed responses to confirm logs remain sanitized
    fakeAw.behavior.bucketsStatusOverride = 503;
    const err503 = await sendRawHttpRequest({
      port,
      path: DEVICES_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${sentinelKey}` },
    });
    expect(err503.statusCode).toBe(503);
    expect(err503.headers["cache-control"]).toBe("no-store");
    fakeAw.behavior.bucketsStatusOverride = undefined;

    fakeAw.behavior.malformedJson = true;
    const errBad = await sendRawHttpRequest({
      port,
      path: DEVICES_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${sentinelKey}` },
    });
    expect(errBad.statusCode).toBe(502);
    expect(errBad.headers["cache-control"]).toBe("no-store");

    // Logs must never contain the key, private title, or raw query/url params
    const logText = logs.getText();
    expect(logText.length).toBeGreaterThan(0);
    expect(logText).not.toContain(sentinelKey);
    expect(logText).not.toContain(privateTitle);
    expect(logText).not.toContain("deviceId=sec-host");
    expect(logText).not.toContain("sec-host");

    // No persistent cache files written to dataDir
    expect(fs.readdirSync(dataDir)).toEqual([]);

    // Upstream only ever received GET requests
    expect(fakeAw.requests.every((r) => r.method === "GET")).toBe(true);
  });
});
