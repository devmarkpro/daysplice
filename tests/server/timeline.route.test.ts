import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import { afterEach, describe, expect, it } from "vitest";
import {
  parseApiErrorResponseV1,
  parseTimelineResponseV1,
  TIMELINE_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import { createApp } from "../../src/server/app.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createDayspliceService, type DayspliceService } from "../../src/server/service.ts";
import {
  startFakeActivityWatch,
  type FakeActivityWatchServer,
} from "../helpers/fakeActivityWatch.ts";

const activeServices: DayspliceService[] = [];
const activeFakeServers: FakeActivityWatchServer[] = [];
const activeApps: { close(): Promise<void> }[] = [];
const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-timeline-test-"));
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

describe("GET /api/v1/timeline canonical reconstruction and reporting timezone", () => {
  it("reads reportingTimeZone from owner-only config.json, computes canonical day boundaries with midnight continuations, and rejects settings writes", async () => {
    const fakeAw = await createFakeAw();
    const dataDir = createTempDir();
    const configPath = path.join(dataDir, "config.json");
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        reportingTimeZone: "America/New_York",
        activityWatchUrl: fakeAw.url,
      }),
      { encoding: "utf8", mode: 0o600 },
    );

    const config = resolveServerConfig({ port: 0, dataDir, serveClient: false }, {});
    expect(config.reportingTimeZone).toBe("America/New_York");

    const app = await createApp(config);
    activeApps.push(app);
    await app.listen({ host: "127.0.0.1", port: 0 });
    const addr = app.server.address();
    if (addr === null || typeof addr !== "object") {
      throw new Error("Expected bound TCP address");
    }
    const baseUrl = `http://127.0.0.1:${String(addr.port)}`;

    // Day 2 of the overnight session in dense-week.v1.json (2026-03-11 in America/New_York)
    const day2Res = await fetch(
      `${baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-11`,
    );
    expect(day2Res.status).toBe(200);
    expect(day2Res.headers.get("cache-control")).toBe("no-store");
    const day2 = parseTimelineResponseV1(await day2Res.json());

    expect(day2.basis).toBe("observed");
    expect(day2.reportingTimeZone).toBe("America/New_York");
    expect(day2.query).toEqual({ kind: "local-day", localDate: "2026-03-11" });
    expect(day2.range).toEqual({
      start: "2026-03-11T04:00:00.000Z",
      end: "2026-03-12T04:00:00.000Z",
      durationMs: 24 * 60 * 60 * 1000,
    });

    // First span on 2026-03-11 is the 10-minute post-midnight continuation of 23:55 -> 00:10
    const midnightContinuation = day2.spans[0];
    expect(midnightContinuation?.kind).toBe("active");
    if (midnightContinuation?.kind === "active") {
      expect(midnightContinuation.app).toBe("Code Studio");
      expect(midnightContinuation.start).toBe("2026-03-11T04:00:00.000Z");
      expect(midnightContinuation.end).toBe("2026-03-11T04:10:00.000Z");
      expect(midnightContinuation.durationMs).toBe(10 * 60 * 1000);
      expect(midnightContinuation.continuesBefore).toBe(true);
      expect(midnightContinuation.continuesAfter).toBe(false);
      expect(midnightContinuation.sources[0]?.originalStart).toBe("2026-03-11T03:55:00.000Z");
      expect(midnightContinuation.sources[0]?.title).toContain("midnight-crossing-patch.ts");
    }

    // Day 1 (2026-03-10) ends with the 5-minute pre-midnight segment with continuesAfter=true
    const day1Res = await fetch(
      `${baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-10`,
    );
    expect(day1Res.status).toBe(200);
    const day1 = parseTimelineResponseV1(await day1Res.json());
    const trailingSpan = day1.spans[day1.spans.length - 1];
    expect(trailingSpan?.kind).toBe("active");
    if (trailingSpan?.kind === "active") {
      expect(trailingSpan.start).toBe("2026-03-11T03:55:00.000Z");
      expect(trailingSpan.end).toBe("2026-03-11T04:00:00.000Z");
      expect(trailingSpan.durationMs).toBe(5 * 60 * 1000);
      expect(trailingSpan.continuesBefore).toBe(false);
      expect(trailingSpan.continuesAfter).toBe(true);
      expect(trailingSpan.sources[0]?.originalEnd).toBe("2026-03-11T04:10:00.000Z");
    }

    // No settings write API exists
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const writeRes = await sendRawHttpRequest({
        port: addr.port,
        path: "/api/v1/settings",
        method,
        headers: { host: `127.0.0.1:${String(addr.port)}` },
      });
      expect(writeRes.statusCode).toBe(405);
      expect(writeRes.headers["allow"]).toBe("GET, HEAD");
    }
    const getSettingsRes = await fetch(`${baseUrl}/api/v1/settings`);
    expect(getSettingsRes.status).toBe(404);
  });

  it("handles 23-hour spring-forward DST, 25-hour fall-back DST, 15m/10m/5m incomplete coverage, missing idle watcher, and arbitrary half-open ranges", async () => {
    const fakeAw = await createFakeAw({
      buckets: {
        "aw-watcher-window_workstation-alpha": {
          id: "aw-watcher-window_workstation-alpha",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "workstation-alpha",
        },
        "aw-watcher-afk_workstation-alpha": {
          id: "aw-watcher-afk_workstation-alpha",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "workstation-alpha",
        },
        "aw-watcher-window_studio-mini": {
          id: "aw-watcher-window_studio-mini",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "studio-mini",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_workstation-alpha": [
          {
            id: 1,
            timestamp: "2026-03-08T06:30:00.000Z", // 01:30 EST -> 03:30 EDT (60m)
            duration: 3600,
            data: { app: "Code Studio", title: "Atlas - spring-forward.ts (synthetic)" },
          },
          {
            id: 2,
            timestamp: "2026-11-01T05:30:00.000Z", // 01:30 EDT -> 01:30 EST (60m)
            duration: 3600,
            data: { app: "Code Studio", title: "Atlas - fall-back.ts (synthetic)" },
          },
          {
            id: 3,
            timestamp: "2026-11-02T04:30:00.000Z", // 23:30 EST on 2026-11-01 (25th hour)
            duration: 1200,
            data: { app: "Docs Reader", title: "Orbit - 25th-hour.md (synthetic)" },
          },
          {
            id: 4,
            timestamp: "2026-03-10T13:00:00.000Z", // 30m window: 15m active, 10m idle, 5m unknown
            duration: 1800,
            data: { app: "Code Studio", title: "Atlas - coverage.ts (synthetic)" },
          },
        ],
        "aw-watcher-afk_workstation-alpha": [
          {
            id: 11,
            timestamp: "2026-03-08T06:30:00.000Z",
            duration: 3600,
            data: { status: "not-afk" },
          },
          {
            id: 12,
            timestamp: "2026-11-01T05:30:00.000Z",
            duration: 3600,
            data: { status: "not-afk" },
          },
          {
            id: 13,
            timestamp: "2026-11-02T04:30:00.000Z",
            duration: 1200,
            data: { status: "not-afk" },
          },
          {
            id: 14,
            timestamp: "2026-03-10T13:00:00.000Z",
            duration: 900,
            data: { status: "not-afk" },
          },
          {
            id: 15,
            timestamp: "2026-03-10T13:15:00.000Z",
            duration: 600,
            data: { status: "afk" },
          },
        ],
        "aw-watcher-window_studio-mini": [
          {
            id: 21,
            timestamp: "2026-03-10T14:00:00.000Z",
            duration: 1200,
            data: { app: "Docs Reader", title: "Loom - No Idle Notes (synthetic)" },
          },
        ],
      },
    });

    const dataDir = createTempDir();
    const service = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "America/New_York",
      activityWatchUrl: fakeAw.url,
    });
    activeServices.push(service);
    const addr = await service.start();

    // 23-hour spring-forward day
    const springRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-08`,
    );
    expect(springRes.status).toBe(200);
    const spring = parseTimelineResponseV1(await springRes.json());
    expect(spring.range).toEqual({
      start: "2026-03-08T05:00:00.000Z",
      end: "2026-03-09T04:00:00.000Z",
      durationMs: 23 * 60 * 60 * 1000,
    });
    expect(spring.totals).toEqual({ activeMs: 3_600_000, idleMs: 0, unknownMs: 0 });

    // 25-hour fall-back day (includes 25th-hour event)
    const fallRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-11-01`,
    );
    expect(fallRes.status).toBe(200);
    const fall = parseTimelineResponseV1(await fallRes.json());
    expect(fall.range).toEqual({
      start: "2026-11-01T04:00:00.000Z",
      end: "2026-11-02T05:00:00.000Z",
      durationMs: 25 * 60 * 60 * 1000,
    });
    expect(fall.totals).toEqual({ activeMs: 4_800_000, idleMs: 0, unknownMs: 0 });

    // 15m active, 10m idle, 5m unknown within one 30m window
    const coverageRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-10`,
    );
    expect(coverageRes.status).toBe(200);
    const coverage = parseTimelineResponseV1(await coverageRes.json());
    expect(coverage.totals).toEqual({
      activeMs: 15 * 60 * 1000,
      idleMs: 10 * 60 * 1000,
      unknownMs: 5 * 60 * 1000,
    });
    expect(coverage.spans.map((s) => s.kind)).toEqual(["active", "idle", "unknown"]);

    // Missing idle watcher -> zero confirmed active time + inspectable unknown span
    const miniRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=studio-mini&date=2026-03-10`,
    );
    expect(miniRes.status).toBe(200);
    const mini = parseTimelineResponseV1(await miniRes.json());
    expect(mini.device.watchers.afk).toBe("missing");
    expect(mini.totals).toEqual({ activeMs: 0, idleMs: 0, unknownMs: 20 * 60 * 1000 });
    expect(mini.spans[0]?.kind).toBe("unknown");
    if (mini.spans[0]?.kind === "unknown") {
      expect(mini.spans[0].reason).toBe("missing-idle-status");
      expect(mini.spans[0].sources[0]?.title).toContain("No Idle Notes");
    }

    // Arbitrary half-open range clips on both ends and sets continuesBefore & continuesAfter
    const customRangeRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&start=2026-03-08T06:45:00.000Z&end=2026-03-08T07:15:00.000Z`,
    );
    expect(customRangeRes.status).toBe(200);
    const customRange = parseTimelineResponseV1(await customRangeRes.json());
    expect(customRange.query).toEqual({ kind: "half-open-range" });
    expect(customRange.range.durationMs).toBe(30 * 60 * 1000);
    expect(customRange.spans[0]?.continuesBefore).toBe(true);
    expect(customRange.spans[0]?.continuesAfter).toBe(true);
    expect(customRange.totals.activeMs).toBe(30 * 60 * 1000);

    // Empty day returns empty state and zero totals
    const emptyRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-15`,
    );
    expect(emptyRes.status).toBe(200);
    const empty = parseTimelineResponseV1(await emptyRes.json());
    expect(empty.state).toBe("empty");
    expect(empty.spans).toEqual([]);
    expect(empty.totals).toEqual({ activeMs: 0, idleMs: 0, unknownMs: 0 });
  });

  it("enforces validation, error mapping, API security policy, and redacted logs on /api/v1/timeline", async () => {
    const sentinelKey = "synthetic-timeline-key-5510";
    const privateTitle = "Private Legal Draft (synthetic)";
    const fakeAw = await createFakeAw({
      requiredApiKey: sentinelKey,
      buckets: {
        "aw-watcher-window_sec": {
          id: "aw-watcher-window_sec",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "sec-host",
        },
        "aw-watcher-afk_sec": {
          id: "aw-watcher-afk_sec",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "sec-host",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_sec": [
          {
            id: 1,
            timestamp: "2026-03-10T09:00:00.000Z",
            duration: 600,
            data: { app: "Notes", title: privateTitle },
          },
        ],
        "aw-watcher-afk_sec": [
          {
            id: 2,
            timestamp: "2026-03-10T09:00:00.000Z",
            duration: 600,
            data: { status: "not-afk" },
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
    const baseUrl = `http://127.0.0.1:${String(addr.port)}`;

    // Valid read returns reconstructed span with private title to same-origin caller
    const okRes = await fetch(`${baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=sec-host&date=2026-03-10`);
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toBe("no-store");
    const okBody = await okRes.text();
    expect(okBody).toContain(privateTitle);
    expect(okBody).not.toContain(sentinelKey);

    const reqCountBeforeRejects = fakeAw.requests.length;

    // Invalid query params never touch ActivityWatch
    for (const query of [
      "deviceId=sec-host&date=2026-02-29",
      "deviceId=sec-host&date=2026-03-10&start=2026-03-10T00:00:00.000Z&end=2026-03-11T00:00:00.000Z",
      "deviceId=sec-host&start=2026-03-11T00:00:00.000Z&end=2026-03-10T00:00:00.000Z",
      "deviceId=sec-host",
    ]) {
      const badRes = await fetch(`${baseUrl}${TIMELINE_ENDPOINT_PATH}?${query}`);
      expect(badRes.status).toBe(400);
      expect(parseApiErrorResponseV1(await badRes.json()).code).toBe("invalid-request");
    }

    // Hostile Origin rejected with 403 and zero upstream traffic
    const evilOrigin = await sendRawHttpRequest({
      port: addr.port,
      path: `${TIMELINE_ENDPOINT_PATH}?deviceId=sec-host&date=2026-03-10`,
      headers: {
        host: `127.0.0.1:${String(addr.port)}`,
        origin: "https://evil.example",
      },
    });
    expect(evilOrigin.statusCode).toBe(403);
    expect(fakeAw.requests).toHaveLength(reqCountBeforeRejects);

    // Unknown device -> 404 device-not-found
    const notFoundRes = await fetch(
      `${baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=missing-host&date=2026-03-10`,
    );
    expect(notFoundRes.status).toBe(404);
    expect(parseApiErrorResponseV1(await notFoundRes.json()).code).toBe("device-not-found");

    // Range exceeding maxRangeMs -> 400 invalid-request
    const tooWideRes = await fetch(
      `${baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=sec-host&start=2026-03-01T00:00:00.000Z&end=2026-03-31T00:00:00.000Z`,
    );
    expect(tooWideRes.status).toBe(400);
    expect(parseApiErrorResponseV1(await tooWideRes.json()).code).toBe("invalid-request");

    // Upstream auth failure -> 502 activitywatch-auth-required
    fakeAw.behavior.requiredApiKey = "different-key";
    const authFailRes = await fetch(
      `${baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=sec-host&date=2026-03-10`,
    );
    expect(authFailRes.status).toBe(502);
    expect(parseApiErrorResponseV1(await authFailRes.json()).code).toBe(
      "activitywatch-auth-required",
    );

    // Upstream down -> 503 activitywatch-unavailable
    await fakeAw.close();
    const downRes = await fetch(
      `${baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=sec-host&date=2026-03-10`,
    );
    expect(downRes.status).toBe(503);
    expect(parseApiErrorResponseV1(await downRes.json()).code).toBe("activitywatch-unavailable");

    // Logs remain clean of private titles and API keys, and upstream only ever got GET
    const logText = logs.getText();
    expect(logText).not.toContain(privateTitle);
    expect(logText).not.toContain(sentinelKey);
    expect(fakeAw.requests.every((request) => request.method === "GET")).toBe(true);
  });

  it("preserves original bounds, continuation flags, and nested overlap ownership when upstream ActivityWatch clips events to query range", async () => {
    const fakeAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: {
        "aw-watcher-window_workstation-alpha": {
          id: "aw-watcher-window_workstation-alpha",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "workstation-alpha",
        },
        "aw-watcher-afk_workstation-alpha": {
          id: "aw-watcher-afk_workstation-alpha",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "workstation-alpha",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_workstation-alpha": [
          {
            id: 501,
            timestamp: "2026-03-11T03:50:00.000Z", // 23:50 EDT -> 00:20 EDT
            duration: 1800,
            data: { app: "Code Studio", title: "Atlas - outer-overnight.ts (synthetic)" },
          },
          {
            id: 502,
            timestamp: "2026-03-11T03:58:00.000Z", // 23:58 EDT -> 00:05 EDT (started later -> owns 00:00..00:05!)
            duration: 420,
            data: { app: "Terminal", title: "Atlas - inner-overnight (synthetic)" },
          },
          {
            id: null,
            timestamp: "2026-03-12T03:55:00.000Z", // id-less event crossing end of 2026-03-11 (23:55 -> 00:10)
            duration: 900,
            data: { app: "Notebook", title: "Orbit - anon-midnight.md (synthetic)" },
          },
          {
            id: 503,
            timestamp: "2026-03-15T02:00:00.000Z", // 22:00 EDT on 2026-03-14 (strictly inside lookaround pad for empty 2026-03-15)
            duration: 1800,
            data: { app: "Docs Reader", title: "Loom - Late Saturday (synthetic)" },
          },
        ],
        "aw-watcher-afk_workstation-alpha": [
          {
            id: 601,
            timestamp: "2026-03-11T03:50:00.000Z",
            duration: 1800,
            data: { status: "not-afk" },
          },
          {
            id: 602,
            timestamp: "2026-03-12T03:55:00.000Z",
            duration: 900,
            data: { status: "not-afk" },
          },
          {
            id: 603,
            timestamp: "2026-03-15T02:00:00.000Z",
            duration: 1800,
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
      reportingTimeZone: "America/New_York",
      activityWatchUrl: fakeAw.url,
    });
    activeServices.push(service);
    const addr = await service.start();

    const day2Res = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-11`,
    );
    expect(day2Res.status).toBe(200);
    const day2 = parseTimelineResponseV1(await day2Res.json());

    // Terminal (started 23:58) must own 00:00..00:05; Code Studio (started 23:50) resumes 00:05..00:20;
    // id-less Notebook (23:55..00:10) continuesAfter at end of 2026-03-11.
    expect(day2.spans).toHaveLength(3);

    const first = day2.spans[0];
    expect(first?.kind).toBe("active");
    if (first?.kind === "active") {
      expect(first.app).toBe("Terminal");
      expect(first.start).toBe("2026-03-11T04:00:00.000Z");
      expect(first.end).toBe("2026-03-11T04:05:00.000Z");
      expect(first.durationMs).toBe(5 * 60 * 1000);
      expect(first.continuesBefore).toBe(true);
      expect(first.sources[0]?.originalStart).toBe("2026-03-11T03:58:00.000Z");
    }

    const second = day2.spans[1];
    expect(second?.kind).toBe("active");
    if (second?.kind === "active") {
      expect(second.app).toBe("Code Studio");
      expect(second.start).toBe("2026-03-11T04:05:00.000Z");
      expect(second.end).toBe("2026-03-11T04:20:00.000Z");
      expect(second.durationMs).toBe(15 * 60 * 1000);
      expect(second.continuesBefore).toBe(false);
      expect(second.sources[0]?.originalStart).toBe("2026-03-11T03:50:00.000Z");
    }

    const third = day2.spans[2];
    expect(third?.kind).toBe("active");
    if (third?.kind === "active") {
      expect(third.app).toBe("Notebook");
      expect(third.start).toBe("2026-03-12T03:55:00.000Z");
      expect(third.end).toBe("2026-03-12T04:00:00.000Z");
      expect(third.durationMs).toBe(5 * 60 * 1000);
      expect(third.continuesAfter).toBe(true);
      expect(third.sources[0]?.originalEnd).toBe("2026-03-12T04:10:00.000Z");
    }

    // Previous-evening events inside the lookaround window must not break empty-day detection
    const emptyDayRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-15`,
    );
    expect(emptyDayRes.status).toBe(200);
    const emptyDay = parseTimelineResponseV1(await emptyDayRes.json());
    expect(emptyDay.state).toBe("empty");
    expect(emptyDay.spans).toEqual([]);
    expect(emptyDay.totals).toEqual({ activeMs: 0, idleMs: 0, unknownMs: 0 });
  });

  it("expands multi-chunk lookaround for long overlapping overnight sessions and reports unresolved boundaries or saturated AFK reads as incomplete", async () => {
    // 1) Long overnight overlaps (>6h before midnight) on a clipping upstream:
    // Window A: March 9 10:00Z -> March 10 02:00Z; Window B: March 9 17:00Z -> March 10 01:00Z.
    // B started later so B must own 00:00..01:00 on March 10 even with 6h chunks.
    const longAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: {
        "aw-watcher-window_long": {
          id: "aw-watcher-window_long",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "long-host",
        },
        "aw-watcher-afk_long": {
          id: "aw-watcher-afk_long",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "long-host",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_long": [
          {
            id: 701,
            timestamp: "2026-03-09T10:00:00.000Z",
            duration: 16 * 3600, // ends 2026-03-10T02:00:00Z
            data: { app: "Code Studio", title: "Atlas - long-outer.ts (synthetic)" },
          },
          {
            id: 702,
            timestamp: "2026-03-09T17:00:00.000Z",
            duration: 8 * 3600, // ends 2026-03-10T01:00:00Z (started later!)
            data: { app: "Terminal", title: "Atlas - long-inner (synthetic)" },
          },
        ],
        "aw-watcher-afk_long": [
          {
            id: 703,
            timestamp: "2026-03-09T10:00:00.000Z",
            duration: 16 * 3600,
            data: { status: "not-afk" },
          },
        ],
      },
    });

    const dataDir = createTempDir();
    const longService = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: longAw.url,
    });
    activeServices.push(longService);
    const longAddr = await longService.start();

    const longRes = await fetch(
      `${longAddr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=long-host&date=2026-03-10`,
    );
    expect(longRes.status).toBe(200);
    const longTimeline = parseTimelineResponseV1(await longRes.json());
    expect(longTimeline.truncated).toBe(false);
    expect(longTimeline.spans).toHaveLength(2);
    expect(longTimeline.spans[0]?.kind).toBe("active");
    if (longTimeline.spans[0]?.kind === "active") {
      expect(longTimeline.spans[0].app).toBe("Terminal");
      expect(longTimeline.spans[0].start).toBe("2026-03-10T00:00:00.000Z");
      expect(longTimeline.spans[0].end).toBe("2026-03-10T01:00:00.000Z");
      expect(longTimeline.spans[0].continuesBefore).toBe(true);
      expect(longTimeline.spans[0].sources[0]?.originalStart).toBe("2026-03-09T17:00:00.000Z");
    }
    expect(longTimeline.spans[1]?.kind).toBe("active");
    if (longTimeline.spans[1]?.kind === "active") {
      expect(longTimeline.spans[1].app).toBe("Code Studio");
      expect(longTimeline.spans[1].start).toBe("2026-03-10T01:00:00.000Z");
      expect(longTimeline.spans[1].end).toBe("2026-03-10T02:00:00.000Z");
      expect(longTimeline.spans[1].sources[0]?.originalStart).toBe("2026-03-09T10:00:00.000Z");
    }

    // 2) Tight request budget (maxRequestsPerBucket=1) cannot resolve a clipped boundary event -> must report truncated=true
    const tightService = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: longAw.url,
      activityWatch: {
        chunkDurationMs: 24 * 60 * 60 * 1000,
        maxRequestsPerBucket: 1,
      },
    });
    activeServices.push(tightService);
    const tightAddr = await tightService.start();

    const tightRes = await fetch(
      `${tightAddr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=long-host&date=2026-03-10`,
    );
    expect(tightRes.status).toBe(200);
    const tightTimeline = parseTimelineResponseV1(await tightRes.json());
    expect(tightTimeline.truncated).toBe(true);
    expect(tightTimeline.incompleteRanges.some((r) => r.reason === "request-budget-exceeded")).toBe(
      true,
    );

    // 3) Saturated AFK read retaining not-afk while omitting an overlapping afk event must NOT inflate activeMs
    const satAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: {
        "aw-watcher-window_sat": {
          id: "aw-watcher-window_sat",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "sat-host",
        },
        "aw-watcher-afk_sat": {
          id: "aw-watcher-afk_sat",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "sat-host",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_sat": [
          {
            id: 801,
            timestamp: "2026-03-10T09:00:00.000Z",
            duration: 3600,
            data: { app: "Code Studio", title: "Atlas - sat-test.ts (synthetic)" },
          },
        ],
        "aw-watcher-afk_sat": [
          {
            id: 802,
            timestamp: "2026-03-10T09:00:00.000Z",
            duration: 3600,
            data: { status: "not-afk" },
          },
          {
            id: 803,
            timestamp: "2026-03-10T09:30:00.000Z",
            duration: 600,
            data: { status: "afk" },
          },
        ],
      },
    });

    const satService = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: satAw.url,
      activityWatch: {
        chunkDurationMs: 60 * 60 * 1000,
        minChunkDurationMs: 60 * 60 * 1000,
        maxEventsPerRequest: 1, // returns only not-afk (802), omits afk (803), saturates!
        maxRequestsPerBucket: 10,
      },
    });
    activeServices.push(satService);
    const satAddr = await satService.start();

    const satRes = await fetch(
      `${satAddr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=sat-host&start=2026-03-10T09:00:00.000Z&end=2026-03-10T10:00:00.000Z`,
    );
    expect(satRes.status).toBe(200);
    const satTimeline = parseTimelineResponseV1(await satRes.json());
    expect(satTimeline.truncated).toBe(true);
    expect(satTimeline.totals.activeMs).toBe(0);
    expect(satTimeline.totals.unknownMs).toBe(3_600_000);
    expect(satTimeline.spans[0]?.kind).toBe("unknown");
  });

  it("rejects corrupt huge upstream durations cleanly without returning 500", async () => {
    const fakeAw = await createFakeAw({
      buckets: {
        "aw-watcher-window_bad": {
          id: "aw-watcher-window_bad",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "bad-host",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_bad": [
          {
            id: 1,
            timestamp: "2026-03-10T09:00:00.000Z",
            duration: 1e13,
            data: { app: "Code Studio", title: "Synthetic overflow" },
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

    const res = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=bad-host&date=2026-03-10`,
    );
    expect(res.status).toBe(502);
    expect(parseApiErrorResponseV1(await res.json()).code).toBe("activitywatch-invalid-response");
  });

  it("retains identical day boundaries and totals across different process TZ environments when reportingTimeZone is saved", async () => {
    const fakeAw = await createFakeAw({ clipEventsToQueryRange: true });
    const dataDir = createTempDir();
    fs.writeFileSync(
      path.join(dataDir, "config.json"),
      JSON.stringify({
        reportingTimeZone: "America/New_York",
        activityWatchUrl: fakeAw.url,
      }),
      { encoding: "utf8", mode: 0o600 },
    );

    const script = [
      'import { createDayspliceService } from "./src/server/service.ts";',
      "const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;",
      "const service = createDayspliceService({ port: 0, dataDir: process.env.TEST_DATA_DIR, serveClient: false });",
      "const addr = await service.start();",
      "try {",
      '  const res = await fetch(`${addr.baseUrl}/api/v1/timeline?deviceId=workstation-alpha&date=2026-03-11`);',
      "  const body = await res.json();",
      "  process.stdout.write(JSON.stringify({ hostTz: tz, range: body.range, totals: body.totals, firstSpan: body.spans[0] }));",
      "} finally {",
      "  await service.stop();",
      "}",
    ].join("\n");

    const runInZone = async (tz: string) => {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        TZ: tz,
        TEST_DATA_DIR: dataDir,
      };
      delete env["DAYSPLICE_TIMEZONE"];
      delete env["DAYSPLICE_AW_URL"];
      const { stdout } = await execFileAsync(
        process.execPath,
        ["--input-type=module", "-e", script],
        {
          cwd: process.cwd(),
          env,
          encoding: "utf8",
        },
      );
      return JSON.parse(stdout) as {
        readonly hostTz: string;
        readonly range: unknown;
        readonly totals: unknown;
        readonly firstSpan: unknown;
      };
    };

    const inLosAngeles = await runInZone("America/Los_Angeles");
    const inTokyo = await runInZone("Asia/Tokyo");

    expect(inLosAngeles.hostTz).toBe("America/Los_Angeles");
    expect(inTokyo.hostTz).toBe("Asia/Tokyo");
    expect(inLosAngeles.range).toEqual({
      start: "2026-03-11T04:00:00.000Z",
      end: "2026-03-12T04:00:00.000Z",
      durationMs: 24 * 60 * 60 * 1000,
    });
    expect(inTokyo.range).toEqual(inLosAngeles.range);
    expect(inTokyo.totals).toEqual(inLosAngeles.totals);
    expect(inTokyo.firstSpan).toEqual(inLosAngeles.firstSpan);

    // Without reportingTimeZone in config.json or env, startup defaults to the service machine's TZ
    const defaultDir = createTempDir();
    const defaultZoneScript = [
      'import { resolveServerConfig } from "./src/server/config.ts";',
      "const cfg = resolveServerConfig({ dataDir: process.env.TEST_DATA_DIR, serveClient: false });",
      "process.stdout.write(cfg.reportingTimeZone);",
    ].join("\n");
    const defaultEnv: NodeJS.ProcessEnv = {
      ...process.env,
      TZ: "Europe/Berlin",
      TEST_DATA_DIR: defaultDir,
    };
    delete defaultEnv["DAYSPLICE_TIMEZONE"];
    delete defaultEnv["DAYSPLICE_AW_URL"];
    const { stdout: defaultZone } = await execFileAsync(
      process.execPath,
      ["--input-type=module", "-e", defaultZoneScript],
      {
        cwd: process.cwd(),
        env: defaultEnv,
        encoding: "utf8",
      },
    );
    expect(defaultZone).toBe("Europe/Berlin");
  });
});
