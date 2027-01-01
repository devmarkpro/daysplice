import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDayspliceClient,
  createHttpTransport,
  DayspliceApiError,
  type ClientTransport,
  type TransportRequest,
} from "../../src/client/api/index.ts";
import {
  DEVICE_ACTIVITY_ENDPOINT_PATH,
  DEVICES_ENDPOINT_PATH,
  EDIT_ENTRIES_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
  TIMELINE_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DayspliceClient with configurable Transport", () => {
  it("requests health via the injected transport and parses the v1 contract", async () => {
    const seenRequests: TransportRequest[] = [];
    const transport: ClientTransport = {
      async request(req) {
        seenRequests.push(req);
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            service: "daysplice",
            status: "ok",
            appVersion: "0.1.0",
            reportingTimeZone: "Europe/Berlin",
            activityWatchMode: "not-contacted",
            checkedAt: "2026-03-10T09:00:00.000Z",
          },
        };
      },
    };

    const client = createDayspliceClient(transport);
    const health = await client.getHealth();

    expect(seenRequests).toEqual([{ method: "GET", path: HEALTH_ENDPOINT_PATH }]);
    expect(health.reportingTimeZone).toBe("Europe/Berlin");
    expect(health.activityWatchMode).toBe("not-contacted");
  });

  it("throws DayspliceApiError on non-2xx transport responses", async () => {
    const transport: ClientTransport = {
      async request() {
        return { status: 503, body: { error: "offline" } };
      },
    };

    const client = createDayspliceClient(transport);
    await expect(client.getHealth()).rejects.toBeInstanceOf(DayspliceApiError);
  });

  it("rejects contract mismatches with a user-friendly DayspliceApiError", async () => {
    const transport: ClientTransport = {
      async request() {
        return { status: 200, body: { status: "ok" } };
      },
    };

    const client = createDayspliceClient(transport);
    await expect(client.getHealth()).rejects.toThrowError(
      new DayspliceApiError(
        "The local Daysplice service returned an unexpected health response.",
        200,
      ),
    );
  });

  it("fetches devices and device activity and parses structured ApiErrorResponseV1 errors", async () => {
    const seenRequests: TransportRequest[] = [];
    const transport: ClientTransport = {
      async request(req) {
        seenRequests.push(req);
        if (req.path === DEVICES_ENDPOINT_PATH) {
          return {
            status: 200,
            body: {
              contractVersion: "1.0",
              reportingTimeZone: "UTC",
              status: "ready",
              devices: [
                {
                  deviceId: "workstation-alpha",
                  hostname: "workstation-alpha",
                  windowBucketId: "aw-watcher-window_workstation-alpha",
                  afkBucketId: "aw-watcher-afk_workstation-alpha",
                  watchers: { window: "present", afk: "present" },
                },
              ],
            },
          };
        }
        return {
          status: 502,
          body: {
            contractVersion: "1.0",
            code: "activitywatch-auth-required",
            message: "ActivityWatch rejected the request because authentication is required.",
          },
        };
      },
    };

    const client = createDayspliceClient(transport);
    const devices = await client.getDevices();
    expect(devices.devices[0]?.deviceId).toBe("workstation-alpha");

    let caughtError: unknown;
    try {
      await client.getDeviceActivity({
        deviceId: "workstation-alpha",
        start: "2026-03-10T00:00:00.000Z",
        end: "2026-03-11T00:00:00.000Z",
      });
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(DayspliceApiError);
    expect((caughtError as DayspliceApiError).status).toBe(502);
    expect((caughtError as DayspliceApiError).code).toBe("activitywatch-auth-required");
    expect(seenRequests[1]?.path).toContain(`${DEVICE_ACTIVITY_ENDPOINT_PATH}?`);

    const activityTransport: ClientTransport = {
      async request(req) {
        expect(req.path).toBe(
          `${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=workstation-alpha&start=2026-03-10T00%3A00%3A00.000Z&end=2026-03-11T00%3A00%3A00.000Z`,
        );
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            reportingTimeZone: "UTC",
            device: {
              deviceId: "workstation-alpha",
              hostname: "workstation-alpha",
              windowBucketId: "aw-watcher-window_workstation-alpha",
              afkBucketId: "aw-watcher-afk_workstation-alpha",
              watchers: { window: "present", afk: "present" },
            },
            range: {
              start: "2026-03-10T00:00:00.000Z",
              end: "2026-03-11T00:00:00.000Z",
            },
            state: "empty",
            truncated: false,
            incompleteRanges: [],
            windowEvents: [],
            idleEvents: [],
          },
        };
      },
    };
    const activity = await createDayspliceClient(activityTransport).getDeviceActivity({
      deviceId: "workstation-alpha",
      start: "2026-03-10T00:00:00.000Z",
      end: "2026-03-11T00:00:00.000Z",
    });
    expect(activity.state).toBe("empty");
  });

  it("fetches observed timelines for local-day and half-open-range queries and validates inputs", async () => {
    const seenPaths: string[] = [];
    const transport: ClientTransport = {
      async request(req) {
        seenPaths.push(req.path);
        const isLocalDay = req.path.includes("date=2026-03-10");
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            basis: "observed",
            reportingTimeZone: "America/New_York",
            device: {
              deviceId: "workstation-alpha",
              hostname: "workstation-alpha",
              windowBucketId: "aw-watcher-window_workstation-alpha",
              afkBucketId: "aw-watcher-afk_workstation-alpha",
              watchers: { window: "present", afk: "present" },
            },
            query: isLocalDay
              ? { kind: "local-day", localDate: "2026-03-10" }
              : { kind: "half-open-range" },
            range: isLocalDay
              ? {
                  start: "2026-03-10T04:00:00.000Z",
                  end: "2026-03-11T04:00:00.000Z",
                  durationMs: 86_400_000,
                }
              : {
                  start: "2026-03-10T09:15:00.000Z",
                  end: "2026-03-10T09:45:00.000Z",
                  durationMs: 1_800_000,
                },
            state: "empty",
            truncated: false,
            incompleteRanges: [],
            spans: [],
            totals: { activeMs: 0, idleMs: 0, unknownMs: 0 },
          },
        };
      },
    };

    const client = createDayspliceClient(transport);
    const dayTimeline = await client.getTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-10",
    });
    expect(dayTimeline.basis).toBe("observed");
    expect(dayTimeline.query).toEqual({ kind: "local-day", localDate: "2026-03-10" });

    const rangeTimeline = await client.getTimeline({
      kind: "half-open-range",
      deviceId: "workstation-alpha",
      start: "2026-03-10T09:15:00.000Z",
      end: "2026-03-10T09:45:00.000Z",
    });
    expect(rangeTimeline.query).toEqual({ kind: "half-open-range" });
    expect(seenPaths).toEqual([
      `${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-10`,
      `${TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&start=2026-03-10T09%3A15%3A00.000Z&end=2026-03-10T09%3A45%3A00.000Z`,
    ]);

    await expect(
      client.getTimeline({
        kind: "local-day",
        deviceId: "workstation-alpha",
        localDate: "2026-02-29",
      }),
    ).rejects.toThrowError(new DayspliceApiError("Invalid timeline query parameters.", 400, "invalid-request"));
  });

  it("sends CSRF headers on edit mutations and attaches structured conflict summaries on 409 entry-conflict", async () => {
    const seenRequests: TransportRequest[] = [];
    const transport: ClientTransport = {
      async request(req) {
        seenRequests.push(req);
        if (req.path === SESSION_ENDPOINT_PATH) {
          return {
            status: 200,
            body: {
              contractVersion: "1.0",
              authenticated: true,
              csrfToken: "synthetic-csrf-token-0123456789",
              expiresAt: "2026-03-10T18:00:00.000Z",
            },
          };
        }
        return {
          status: 409,
          body: {
            contractVersion: "1.0",
            code: "entry-conflict",
            message: "Overlaps saved entry.",
            conflicts: [
              {
                entryId: "entry-1",
                label: "Existing meeting",
                start: "2026-03-09T13:00:00.000Z",
                end: "2026-03-09T13:30:00.000Z",
              },
            ],
          },
        };
      },
    };

    const client = createDayspliceClient(transport);
    const session = await client.getSession();
    expect(session.csrfToken).toBe("synthetic-csrf-token-0123456789");

    let conflictErr: unknown;
    try {
      await client.createEntry(
        {
          deviceId: "workstation-alpha",
          label: "Competing call",
          start: "2026-03-09T13:15:00.000Z",
          end: "2026-03-09T13:45:00.000Z",
        },
        session.csrfToken,
      );
    } catch (error) {
      conflictErr = error;
    }

    expect(conflictErr).toBeInstanceOf(DayspliceApiError);
    const apiErr = conflictErr as DayspliceApiError;
    expect(apiErr.status).toBe(409);
    expect(apiErr.code).toBe("entry-conflict");
    expect(apiErr.conflicts).toHaveLength(1);
    expect(seenRequests[1]).toMatchObject({
      method: "POST",
      path: EDIT_ENTRIES_ENDPOINT_PATH,
      headers: { "x-daysplice-csrf": "synthetic-csrf-token-0123456789" },
    });
  });

  it("reads and patches /api/v1/settings with CSRF header and strict client-side validation (#115)", async () => {
    const seenRequests: TransportRequest[] = [];
    const sampleResponse = {
      contractVersion: "1.0",
      settings: { icons: { enabled: true, fetchOnline: false, source: "duckduckgo" } },
      service: {
        appVersion: "0.1.0",
        host: "127.0.0.1",
        port: 43110,
        reportingTimeZone: "UTC",
        activityWatchUrl: "http://127.0.0.1:5600",
        hasActivityWatchApiKey: false,
        mcpTokenCount: 0,
        mcpProposalTtlMs: 600_000,
        serveClient: true,
      },
      paths: {
        dataDir: "/srv/daysplice-example/data",
        configPath: "/srv/daysplice-example/data/config.json",
        databasePath: "/srv/daysplice-example/data/daysplice.sqlite",
        backupsDir: "/srv/daysplice-example/data/backups",
        configExists: true,
        configPermissionsOk: true,
        configPermissionWarning: null,
        databaseExists: false,
      },
    };
    const transport: ClientTransport = {
      async request(req) {
        seenRequests.push(req);
        return { status: 200, body: sampleResponse };
      },
    };

    const client = createDayspliceClient(transport);
    const read = await client.getSettings();
    expect(read.settings.icons.fetchOnline).toBe(false);
    expect(seenRequests[0]).toMatchObject({ method: "GET", path: "/api/v1/settings" });

    const updated = await client.updateSettings(
      { icons: { fetchOnline: false, source: "duckduckgo" } },
      "csrf-token-abc",
    );
    expect(updated.settings.icons.source).toBe("duckduckgo");
    expect(seenRequests[1]).toMatchObject({
      method: "PATCH",
      path: "/api/v1/settings",
      headers: { "x-daysplice-csrf": "csrf-token-abc" },
    });

    await expect(client.updateSettings({ icons: {} }, "csrf-token-abc")).rejects.toMatchObject({
      status: 400,
      code: "invalid-request",
    });
  });

  it("reads, refreshes, and clears icon cache via /api/v1/icons/cache* (#116)", async () => {
    const seenRequests: TransportRequest[] = [];
    const sampleStatus = {
      contractVersion: "1.0",
      enabled: true,
      fetchOnline: true,
      source: "auto",
      cacheVersion: 1,
      cacheDir: "/srv/daysplice-example/data/icon-cache",
      entryCount: 3,
      negativeEntryCount: 0,
      totalBytes: 2048,
      maxEntries: 500,
      maxBytes: 26_214_400,
      lastRefreshedAt: "2026-03-10T10:00:00.000Z",
    };
    const transport: ClientTransport = {
      async request(req) {
        seenRequests.push(req);
        if (req.method === "GET") {
          return { status: 200, body: sampleStatus };
        }
        if (req.method === "POST") {
          return {
            status: 200,
            body: {
              contractVersion: "1.0",
              scope: "all",
              refreshedCount: 3,
              failedCount: 0,
              skippedCount: 0,
              status: { ...sampleStatus, cacheVersion: 2 },
            },
          };
        }
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            removedCount: 3,
            status: { ...sampleStatus, cacheVersion: 3, entryCount: 0, totalBytes: 0 },
          },
        };
      },
    };

    const client = createDayspliceClient(transport);
    expect((await client.getIconCacheStatus()).entryCount).toBe(3);
    expect((await client.refreshIconCache({ scope: "all" }, "csrf-icon")).status.cacheVersion).toBe(
      2,
    );
    expect((await client.clearIconCache("csrf-icon")).removedCount).toBe(3);
    expect(seenRequests.map((r) => `${r.method} ${r.path}`)).toEqual([
      "GET /api/v1/icons/cache",
      "POST /api/v1/icons/cache/refresh",
      "DELETE /api/v1/icons/cache",
    ]);
  });
});

describe("createHttpTransport", () => {
  it("falls back to raw text when an application/json body is malformed so client error handling still runs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response("{not-valid-json", {
            status: 502,
            headers: { "content-type": "application/json; charset=utf-8" },
          }),
      ),
    );

    const transport = createHttpTransport({ baseUrl: "http://127.0.0.1:43110/" });
    const rawResponse = await transport.request({ method: "GET", path: HEALTH_ENDPOINT_PATH });
    expect(rawResponse).toEqual({ status: 502, body: "{not-valid-json" });

    const client = createDayspliceClient(transport);
    await expect(client.getHealth()).rejects.toThrowError(
      new DayspliceApiError("Health check failed with status 502.", 502),
    );
  });

  it("blocks cross-origin, protocol-relative, traversal, unlisted paths, and unexpected query params before invoking fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const transport = createHttpTransport({ baseUrl: "http://127.0.0.1:43110" });

    for (const unsafePath of [
      "https://evil.example/api/v1/health",
      "//evil.example/api/v1/health",
      "/api/v1/edits/entries/../../health",
      "/api/v1/edits/entries/bad%2Fid",
      "/api/v1/unknown",
      "/api/v1/reports/summary?deviceId=work-mac&injected=1",
      "/api/v1/health#fragment",
    ]) {
      await expect(transport.request({ method: "GET", path: unsafePath })).rejects.toThrow(
        /Blocked/,
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // Legitimate static, dynamic-ID, split, and filtered query paths pass cleanly
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    await transport.request({
      method: "GET",
      path: "/api/v1/reports/summary?deviceId=work-mac&basis=edited&projectId=__unassigned__",
    });
    await transport.request({
      method: "POST",
      path: "/api/v1/edits/entries/entry-123/split",
      body: { splitAt: "2026-03-09T09:30:00.000Z" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
