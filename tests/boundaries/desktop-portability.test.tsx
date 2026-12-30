// @vitest-environment jsdom
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDayspliceClient,
  type ClientTransport,
  type TransportRequest,
  type TransportResponse,
} from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import {
  CONTRACT_VERSION,
  parseApiErrorResponseV1,
  parseDeviceActivityResponseV1,
  parseDevicesResponseV1,
  parseEditedTimelineResponseV1,
  parseEditMutationResponseV1,
  parseEntryConflictResponseV1,
  parseHealthResponseV1,
  parseIntervalVectorSuiteV1,
  parseRevisionsResponseV1,
  parseTimelineResponseV1,
  parseUiSessionResponseV1,
} from "../../src/contracts/index.ts";
import type {
  ObservedIdleEventInput,
  ObservedWindowEventInput,
} from "../../src/domain/index.ts";
import type { ActivityWatchAdapter } from "../../src/server/activitywatch/index.ts";
import { createApp } from "../../src/server/app.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createDayspliceService, type DayspliceService } from "../../src/server/service.ts";
import {
  startFakeActivityWatch,
  type FakeActivityWatchServer,
} from "../helpers/fakeActivityWatch.ts";

const activeApps: { close(): Promise<void> }[] = [];
const activeServices: DayspliceService[] = [];
const activeFakeAw: FakeActivityWatchServer[] = [];
const tempDirs: string[] = [];

function createIsolatedAppDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-desktop-appdata-"));
  tempDirs.push(dir);
  return dir;
}

function getFetchUrlText(input: string | URL | Request): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

/**
 * Synthetic host-owned capture supervisor exercising external lifecycle ownership:
 * - Capture can start, pause, resume, and stop independently of DayspliceService.
 * - Previously recorded evidence stays intact when capture is paused or stopped.
 * - Daysplice only receives a read-only ActivityWatchAdapter view over preserved history.
 */
function createSyntheticCaptureSupervisor(): {
  readonly startCapture: () => void;
  readonly pauseCapture: () => void;
  readonly resumeCapture: () => void;
  readonly stopCapture: () => void;
  readonly getState: () => "stopped" | "running" | "paused";
  readonly recordWindowAndActive: (
    event: ObservedWindowEventInput,
    idle: ObservedIdleEventInput,
  ) => void;
  readonly adapter: ActivityWatchAdapter;
} {
  let state: "stopped" | "running" | "paused" = "stopped";
  const recordedWindows: ObservedWindowEventInput[] = [];
  const recordedIdles: ObservedIdleEventInput[] = [];

  const device = {
    deviceId: "managed-host",
    hostname: "managed-host",
    windowBucketId: "aw-watcher-window_managed-host",
    afkBucketId: "aw-watcher-afk_managed-host",
    watchers: { window: "present" as const, afk: "present" as const },
  };

  const adapter: ActivityWatchAdapter = {
    async discoverDevices() {
      return parseDevicesResponseV1({
        contractVersion: CONTRACT_VERSION,
        reportingTimeZone: "UTC",
        status: "ready",
        devices: [device],
      });
    },
    async readDeviceActivity() {
      return { found: false as const };
    },
    async readDeviceEvidence(query) {
      if (query.deviceId !== device.deviceId) {
        return { found: false as const };
      }
      const rangeStartMs = Date.parse(query.start);
      const rangeEndMs = Date.parse(query.end);
      const windowEvents = recordedWindows.filter(
        (event) => Date.parse(event.start) < rangeEndMs && Date.parse(event.end) > rangeStartMs,
      );
      const idleEvents = recordedIdles.filter(
        (event) => Date.parse(event.start) < rangeEndMs && Date.parse(event.end) > rangeStartMs,
      );

      return {
        found: true as const,
        evidence: {
          reportingTimeZone: "UTC",
          device,
          range: { start: query.start, end: query.end },
          state: windowEvents.length === 0 && idleEvents.length === 0 ? "empty" : "ok",
          truncated: false,
          incompleteRanges: [],
          windowEvents,
          idleEvents,
        },
      };
    },
  };

  return {
    startCapture() {
      state = "running";
    },
    pauseCapture() {
      if (state === "running") {
        state = "paused";
      }
    },
    resumeCapture() {
      if (state === "paused") {
        state = "running";
      }
    },
    stopCapture() {
      state = "stopped";
    },
    getState() {
      return state;
    },
    recordWindowAndActive(event, idle) {
      if (state !== "running") {
        return;
      }
      recordedWindows.push(event);
      recordedIdles.push(idle);
    },
    adapter,
  };
}

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
  while (activeFakeAw.length > 0) {
    const fakeAw = activeFakeAw.pop();
    if (fakeAw) {
      await fakeAw.close();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("desktop portability boundaries (#7)", () => {
  it("runs the shipped Day Review React UI over a non-HTTP in-process transport with an injected app data directory", async () => {
    const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });
    activeFakeAw.push(fakeAw);

    // Use an isolated synthetic working directory so we never enumerate the real repo data/ folder
    const syntheticCwd = createIsolatedAppDataDir();

    // Simulate an OS-specific application data directory outside <cwd>/data
    const customAppDataDir = createIsolatedAppDataDir();
    const configPath = path.join(customAppDataDir, "config.json");
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        reportingTimeZone: "America/New_York",
        activityWatchUrl: fakeAw.url,
      }),
      { encoding: "utf8", mode: 0o600 },
    );

    const config = resolveServerConfig(
      {
        dataDir: customAppDataDir,
        serveClient: false,
        now: () => new Date("2026-03-09T18:00:00.000Z"),
      },
      {},
      syntheticCwd,
    );
    expect(config.dataDir).toBe(customAppDataDir);
    expect(config.reportingTimeZone).toBe("America/New_York");

    const app = await createApp(config);
    activeApps.push(app);

    // Block every outbound fetch except the single server adapter reading the fake upstream
    const realFetch = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string | URL | Request, init?: RequestInit) => {
        const urlText = getFetchUrlText(input);
        if (!urlText.startsWith(fakeAw.url)) {
          return Promise.reject(
            new Error(`Unexpected fetch destination blocked in portability test: ${urlText}`),
          );
        }
        return realFetch(input, init);
      }),
    );

    // Custom non-HTTP transport (analogous to Electron IPC or Tauri invoke bridge)
    const ipcRequests: string[] = [];
    const inProcessTransport: ClientTransport = {
      async request(req: TransportRequest): Promise<TransportResponse> {
        ipcRequests.push(`${req.method} ${req.path}`);
        const injected = await app.inject({
          method: req.method,
          url: req.path,
          headers: {
            host: "127.0.0.1:43110",
            origin: "http://127.0.0.1:43110",
          },
        });
        const body: unknown = injected.body.length > 0 ? JSON.parse(injected.body) : null;
        return { status: injected.statusCode, body };
      },
    };

    const client = createDayspliceClient(inProcessTransport);
    render(<App client={client} initialDeviceId="workstation-alpha" />);

    // Day Review loads via the non-HTTP transport and computes canonical America/New_York totals
    await waitFor(() => {
      expect(screen.getByTestId("observed-active-total")).toHaveTextContent("6h 20m");
    });
    expect(screen.getByText("Reporting timezone: America/New_York")).toBeInTheDocument();
    expect(ipcRequests.some((entry) => entry.startsWith("GET /api/v1/health"))).toBe(true);
    expect(ipcRequests.some((entry) => entry.startsWith("GET /api/v1/devices"))).toBe(true);
    expect(ipcRequests.some((entry) => entry.startsWith("GET /api/v1/edits/timeline?"))).toBe(true);

    // Private window title stays hidden until expanded over the alternative transport
    expect(
      screen.queryByText(/Private note - household budget outline/),
    ).not.toBeInTheDocument();
    const notebookCard = screen.getByRole("button", { name: /Notebook.*15m/ });
    fireEvent.click(notebookCard);
    expect(
      screen.getByText(/Private note - household budget outline/),
    ).toBeInTheDocument();

    // No extra files written to either the injected app data dir or the synthetic working directory
    expect(fs.readdirSync(customAppDataDir)).toEqual(["config.json"]);
    expect(fs.readdirSync(syntheticCwd)).toEqual([]);
  });

  it("decouples DayspliceService restarts from an external capture supervisor while preserving captured history and blocking live ActivityWatch access", async () => {
    // Isolate from any developer environment variables so a regression can never contact a live AW server
    vi.stubEnv("DAYSPLICE_CONFIG_PATH", "");
    vi.stubEnv("DAYSPLICE_AW_URL", "http://127.0.0.1:1");
    vi.stubEnv("DAYSPLICE_AW_API_KEY", "");

    const customAppDataDir = createIsolatedAppDataDir();
    const supervisor = createSyntheticCaptureSupervisor();
    supervisor.startCapture();
    supervisor.recordWindowAndActive(
      {
        eventId: "managed:1",
        bucketId: "aw-watcher-window_managed-host",
        deviceId: "managed-host",
        app: "Code Studio",
        title: "Atlas - portability.ts (synthetic)",
        start: "2026-03-10T09:00:00.000Z",
        end: "2026-03-10T09:20:00.000Z",
      },
      {
        eventId: "managed-afk:1",
        bucketId: "aw-watcher-afk_managed-host",
        deviceId: "managed-host",
        status: "not-afk",
        start: "2026-03-10T09:00:00.000Z",
        end: "2026-03-10T09:20:00.000Z",
      },
    );

    const service = createDayspliceService(
      {
        port: 0,
        dataDir: customAppDataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        activityWatchUrl: "http://127.0.0.1:1",
        activityWatchApiKey: "",
      },
      { activityWatchAdapter: supervisor.adapter },
    );
    activeServices.push(service);

    const addr1 = await service.start();
    // Allow fetch ONLY to the bound Daysplice test service (block any stray AW traffic, including 5600)
    const realFetch = globalThis.fetch;
    let allowedOrigin = addr1.baseUrl;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string | URL | Request, init?: RequestInit) => {
        const urlText = getFetchUrlText(input);
        if (!urlText.startsWith(allowedOrigin)) {
          return Promise.reject(
            new Error(`Unexpected outbound fetch blocked in lifecycle test: ${urlText}`),
          );
        }
        return realFetch(input, init);
      }),
    );

    // 1. Running capture -> 20m observed
    const firstRes = await fetch(
      `${addr1.baseUrl}/api/v1/timeline?deviceId=managed-host&date=2026-03-10`,
    );
    expect(firstRes.status).toBe(200);
    expect(parseTimelineResponseV1(await firstRes.json()).totals.activeMs).toBe(20 * 60_000);

    // 2. Pause capture -> previously observed history remains intact, new events are ignored
    supervisor.pauseCapture();
    expect(supervisor.getState()).toBe("paused");
    supervisor.recordWindowAndActive(
      {
        eventId: "managed:ignored-while-paused",
        bucketId: "aw-watcher-window_managed-host",
        deviceId: "managed-host",
        app: "Terminal",
        title: "Paused event",
        start: "2026-03-10T09:20:00.000Z",
        end: "2026-03-10T09:30:00.000Z",
      },
      {
        eventId: "managed-afk:ignored",
        bucketId: "aw-watcher-afk_managed-host",
        deviceId: "managed-host",
        status: "not-afk",
        start: "2026-03-10T09:20:00.000Z",
        end: "2026-03-10T09:30:00.000Z",
      },
    );

    // 3. Restart DayspliceService while capture stays paused -> preserved 20m history stays readable
    const addr2 = await service.restart();
    allowedOrigin = addr2.baseUrl;
    const afterRestartRes = await fetch(
      `${addr2.baseUrl}/api/v1/timeline?deviceId=managed-host&date=2026-03-10`,
    );
    expect(afterRestartRes.status).toBe(200);
    expect(parseTimelineResponseV1(await afterRestartRes.json()).totals.activeMs).toBe(20 * 60_000);

    // 4. Resume capture, record another 10m, then stop capture -> full 30m history stays readable
    supervisor.resumeCapture();
    supervisor.recordWindowAndActive(
      {
        eventId: "managed:2",
        bucketId: "aw-watcher-window_managed-host",
        deviceId: "managed-host",
        app: "Terminal",
        title: "Atlas - check (synthetic)",
        start: "2026-03-10T10:00:00.000Z",
        end: "2026-03-10T10:10:00.000Z",
      },
      {
        eventId: "managed-afk:2",
        bucketId: "aw-watcher-afk_managed-host",
        deviceId: "managed-host",
        status: "not-afk",
        start: "2026-03-10T10:00:00.000Z",
        end: "2026-03-10T10:10:00.000Z",
      },
    );
    supervisor.stopCapture();
    expect(supervisor.getState()).toBe("stopped");

    const afterStopRes = await fetch(
      `${addr2.baseUrl}/api/v1/timeline?deviceId=managed-host&date=2026-03-10`,
    );
    expect(afterStopRes.status).toBe(200);
    const finalTimeline = parseTimelineResponseV1(await afterStopRes.json());
    expect(finalTimeline.totals.activeMs).toBe(30 * 60_000);
    expect(finalTimeline.spans).toHaveLength(2);
  });

  it("keeps all v1 wire contracts and interval vectors in plain JSON for cross-runtime verification", () => {
    const fixturesDir = path.resolve(process.cwd(), "fixtures/contracts");
    const readJson = (file: string): unknown =>
      JSON.parse(fs.readFileSync(path.join(fixturesDir, file), "utf8")) as unknown;

    expect(parseHealthResponseV1(readJson("health.v1.json")).contractVersion).toBe(CONTRACT_VERSION);
    expect(parseDevicesResponseV1(readJson("devices.v1.json")).contractVersion).toBe(
      CONTRACT_VERSION,
    );
    expect(parseDeviceActivityResponseV1(readJson("device-activity.v1.json")).contractVersion).toBe(
      CONTRACT_VERSION,
    );
    expect(parseTimelineResponseV1(readJson("timeline.v1.json")).contractVersion).toBe(
      CONTRACT_VERSION,
    );
    expect(parseApiErrorResponseV1(readJson("api-error.v1.json")).contractVersion).toBe(
      CONTRACT_VERSION,
    );
    expect(parseUiSessionResponseV1(readJson("ui-session.v1.json")).contractVersion).toBe(
      CONTRACT_VERSION,
    );
    expect(parseEditMutationResponseV1(readJson("edit-mutation.v1.json")).contractVersion).toBe(
      CONTRACT_VERSION,
    );
    expect(
      parseEditMutationResponseV1(readJson("edit-split-mutation.v1.json")).contractVersion,
    ).toBe(CONTRACT_VERSION);
    expect(
      parseEditMutationResponseV1(readJson("edit-merge-mutation.v1.json")).contractVersion,
    ).toBe(CONTRACT_VERSION);
    expect(parseEditedTimelineResponseV1(readJson("edited-timeline.v1.json")).contractVersion).toBe(
      CONTRACT_VERSION,
    );
    expect(parseRevisionsResponseV1(readJson("edit-revisions.v1.json")).contractVersion).toBe(
      CONTRACT_VERSION,
    );
    expect(parseEntryConflictResponseV1(readJson("entry-conflict.v1.json")).contractVersion).toBe(
      CONTRACT_VERSION,
    );
    expect(
      parseIntervalVectorSuiteV1(readJson("interval-vectors.v1.json")).cases.length,
    ).toBeGreaterThanOrEqual(13);
  });
});
