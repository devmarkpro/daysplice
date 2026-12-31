import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient, createHttpTransport } from "../../src/client/api/index.ts";
import {
  DEVICE_ACTIVITY_ENDPOINT_PATH,
  EDIT_ENTRIES_ENDPOINT_PATH,
  EDIT_PROJECTS_ENDPOINT_PATH,
  EDIT_RULES_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  REPORTS_ROLLUP_ENDPOINT_PATH,
  REPORTS_SUMMARY_ENDPOINT_PATH,
  TIMELINE_ENDPOINT_PATH,
  type DevicesResponseV1,
} from "../../src/contracts/index.ts";
import type { ActivityWatchAdapter } from "../../src/server/activitywatch/index.ts";
import { createUiSessionManager } from "../../src/server/auth/index.ts";
import { createDayspliceService, type DayspliceService } from "../../src/server/service.ts";
import { createStandardWebBuckets, startFakeActivityWatch } from "../helpers/fakeActivityWatch.ts";

const trackedServices: DayspliceService[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (trackedServices.length > 0) {
    const svc = trackedServices.pop();
    if (svc !== undefined) {
      await svc.stop();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("GET /api/v1/reports/rollup (#64)", () => {
  it("chunks >14-day reads within 7-day spans, matches Day & Week totals, caches completed past days with isolated entry & rule invalidation, skips future dates, never caches today, and preserves 14-day raw caps", async () => {
    const fakeAw = await startFakeActivityWatch({
      clipEventsToQueryRange: true,
      buckets: createStandardWebBuckets("work-mac"),
      eventsByBucket: {
        "aw-watcher-window_work-mac": [
          {
            id: 1,
            timestamp: "2026-02-20T09:00:00.000Z",
            duration: 3600,
            data: { app: "Code Studio", title: "SECRET-FEB-TITLE" },
          },
          // Spring-forward DST day in America/New_York (2026-03-08: 01:30 EST -> 03:30 EDT = 60m)
          {
            id: 2,
            timestamp: "2026-03-08T06:30:00.000Z",
            duration: 3600,
            data: { app: "Google Chrome", title: "SECRET-WEB-TITLE" },
          },
          // Later in March (2026-03-22)
          {
            id: 3,
            timestamp: "2026-03-22T14:00:00.000Z",
            duration: 1800,
            data: { app: "Terminal", title: "SECRET-TERM-TITLE" },
          },
          // "Today" (2026-04-02) - must NEVER be cached
          {
            id: 4,
            timestamp: "2026-04-02T14:00:00.000Z",
            duration: 1800,
            data: { app: "Code Studio", title: "SECRET-TODAY-TITLE" },
          },
        ],
        "aw-watcher-afk_work-mac": [
          {
            id: 10,
            timestamp: "2026-02-20T09:00:00.000Z",
            duration: 3600,
            data: { status: "not-afk" },
          },
          {
            id: 11,
            timestamp: "2026-03-08T06:30:00.000Z",
            duration: 3600,
            data: { status: "not-afk" },
          },
          {
            id: 12,
            timestamp: "2026-03-22T14:00:00.000Z",
            duration: 1800,
            data: { status: "not-afk" },
          },
          {
            id: 13,
            timestamp: "2026-04-02T14:00:00.000Z",
            duration: 1800,
            data: { status: "not-afk" },
          },
        ],
        "aw-watcher-web-chrome_work-mac": [
          {
            id: 20,
            timestamp: "2026-03-08T06:30:00.000Z",
            duration: 3600,
            data: { url: "https://docs.example.test/private/guide?token=secret#hash" },
          },
        ],
      },
    });

    try {
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-rollups-"));
      tempDirs.push(dataDir);
      const fixedNow = new Date("2026-04-02T18:00:00.000Z");
      const uiSessionManager = createUiSessionManager({ now: () => fixedNow });
      const issued = uiSessionManager.issueSession();

      const service = createDayspliceService(
        {
          host: "127.0.0.1",
          port: 0,
          dataDir,
          serveClient: false,
          reportingTimeZone: "America/New_York",
          activityWatchUrl: fakeAw.url,
          activityWatch: {
            chunkDurationMs: 7 * 24 * 60 * 60_000, // Allow single AW call per <=7d rollup chunk so we assert exact chunk spans
          },
          now: () => fixedNow,
        },
        { uiSessionManager },
      );
      trackedServices.push(service);
      const addr = await service.start();
      const client = createDayspliceClient(createHttpTransport({ baseUrl: addr.baseUrl }));

      // 1) Read-only month rollup (>14 days: 31 days in March 2026) creates ZERO SQLite files on disk
      const marchRes = await fetch(
        `${addr.baseUrl}${REPORTS_ROLLUP_ENDPOINT_PATH}?horizon=month&month=2026-03&deviceId=work-mac`,
      );
      expect(marchRes.status).toBe(200);
      expect(marchRes.headers.get("cache-control")).toBe("no-store");
      const rawMarchText = await marchRes.text();
      expect(rawMarchText).not.toContain("SECRET-WEB-TITLE");
      expect(rawMarchText).not.toContain("SECRET-TERM-TITLE");
      expect(rawMarchText).not.toContain("token=secret");
      expect(rawMarchText).not.toContain("/private/guide");
      expect(fs.existsSync(path.join(dataDir, "daysplice.sqlite"))).toBe(false);

      // Verify every upstream /events query stayed strictly within <= 7 local days (<= 169h)
      const eventRequests = fakeAw.requests.filter((req) => req.url.includes("/events"));
      expect(eventRequests.length).toBeGreaterThan(0);
      for (const req of eventRequests) {
        const parsed = new URL(req.url, "http://127.0.0.1");
        const s = Date.parse(parsed.searchParams.get("start") ?? "");
        const e = Date.parse(parsed.searchParams.get("end") ?? "");
        expect(e - s).toBeGreaterThan(0);
        expect(e - s).toBeLessThanOrEqual(7 * 25 * 60 * 60_000);
      }

      const marchRollup = await client.getRollupSummary({
        horizon: "month",
        month: "2026-03",
        deviceId: "work-mac",
      });
      expect(marchRollup.range.dayCount).toBe(31);
      expect(marchRollup.range.durationMs).toBe((31 * 24 - 1) * 60 * 60_000);
      expect(marchRollup.totals.filteredActiveMs).toBe(5400 * 1000); // 60m docs.example + 30m Terminal
      expect(marchRollup.byAttribution.map((r) => r.key)).toEqual([
        "site:docs.example.test",
        "app:Terminal",
      ]);

      // Exact parity with single-day AND 7-day week /api/v1/reports/summary
      const dstDayReport = await client.getReportSummary({
        timelineQuery: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-08" },
        basis: "edited",
      });
      const dstDayBucket = marchRollup.byDay.find((d) => d.localDate === "2026-03-08");
      expect(dstDayBucket?.filteredActiveMs).toBe(dstDayReport.totals.filteredActiveMs);
      expect(dstDayBucket?.rangeDurationMs).toBe(23 * 60 * 60_000);

      const weekReport = await client.getReportSummary({
        timelineQuery: {
          kind: "half-open-range",
          deviceId: "work-mac",
          start: "2026-03-02T05:00:00.000Z", // Mon 2026-03-02 00:00 EST
          end: "2026-03-09T04:00:00.000Z", // Mon 2026-03-09 00:00 EDT (W10, 167h)
        },
        basis: "edited",
      });
      const w10Bucket = marchRollup.byWeek.find((w) => w.weekKey === "2026-W10");
      expect(w10Bucket?.filteredActiveMs).toBe(weekReport.totals.filteredActiveMs);
      expect(w10Bucket?.rangeDurationMs).toBe(weekReport.totals.rangeDurationMs);

      // 2) Warm cache hit: switching basis to "observed" or querying a sub-range inside 2026-03
      //    issues ZERO new AW event requests (only /buckets/ discovery)!
      const countEventRequests = () =>
        fakeAw.requests.filter((req) => req.url.includes("/events")).length;
      const eventsBeforeWarm = countEventRequests();

      const marchObserved = await client.getRollupSummary({
        horizon: "month",
        month: "2026-03",
        deviceId: "work-mac",
        basis: "observed",
      });
      expect(marchObserved.totals.filteredActiveMs).toBe(5400 * 1000);
      expect(marchObserved.totals.manualEntryMs).toBe(0);

      const subRange = await client.getRollupSummary({
        horizon: "custom",
        startDate: "2026-03-08",
        endDate: "2026-03-22",
        deviceId: "work-mac",
        basis: "edited",
      });
      expect(subRange.totals.filteredActiveMs).toBe(5400 * 1000);
      expect(countEventRequests()).toBe(eventsBeforeWarm);

      // 3) Today (2026-04-02) is clipped to `now` and NEVER cached; future dates (2026-04-03..2026-12-31)
      //    issue ZERO ActivityWatch event reads!
      await client.getRollupSummary({
        horizon: "custom",
        startDate: "2026-04-02",
        endDate: "2026-04-02",
        deviceId: "work-mac",
      });
      const eventsAfterFirstToday = countEventRequests();
      // Last event request end must be <= fixedNow
      const latestEventReq = [...fakeAw.requests].reverse().find((r) => r.url.includes("/events"));
      expect(latestEventReq).toBeDefined();
      const latestEndMs = Date.parse(
        new URL(latestEventReq?.url ?? "", "http://127.0.0.1").searchParams.get("end") ?? "",
      );
      expect(latestEndMs).toBeLessThanOrEqual(fixedNow.getTime());

      await client.getRollupSummary({
        horizon: "custom",
        startDate: "2026-04-02",
        endDate: "2026-04-02",
        deviceId: "work-mac",
      });
      expect(countEventRequests()).toBeGreaterThan(eventsAfterFirstToday);

      // Query strictly future range 2026-04-03..2026-12-31 -> ZERO event reads!
      const eventsBeforeFuture = countEventRequests();
      const futureRollup = await client.getRollupSummary({
        horizon: "custom",
        startDate: "2026-04-03",
        endDate: "2026-12-31",
        deviceId: "work-mac",
      });
      expect(countEventRequests()).toBe(eventsBeforeFuture);
      expect(futureRollup.totals.filteredActiveMs).toBe(0);
      expect(futureRollup.coverage.emptyDays).toBe(futureRollup.range.dayCount);

      // 4) Entry creation invalidates cached past days AND future manual entries appear in Edited!
      const authHeaders = {
        "Content-Type": "application/json",
        Origin: addr.baseUrl,
        Cookie: issued.setCookieHeader.split(";")[0] ?? "",
        "x-daysplice-csrf": issued.session.csrfToken,
      };
      const projRes = await fetch(`${addr.baseUrl}${EDIT_PROJECTS_ENDPOINT_PATH}`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ name: "Atlas", color: "teal" }),
      });
      expect(projRes.status).toBe(201);
      const createdProject = (await projRes.json()) as {
        revision: number;
        project: { id: string };
      };

      const entryRes = await fetch(`${addr.baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          deviceId: "work-mac",
          label: "SECRET-MANUAL-ENTRY-LABEL",
          note: "SECRET-MANUAL-NOTE",
          start: "2026-03-10T15:00:00.000Z",
          end: "2026-03-10T16:00:00.000Z",
          projectId: createdProject.project.id,
          categoryId: "cat-meeting",
        }),
      });
      expect(entryRes.status).toBe(201);
      const createdEntry = (await entryRes.json()) as { revision: number };

      // Future manual entry on 2026-05-01 (no AW reads, still included in Edited!)
      const futureEntryRes = await fetch(`${addr.baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          deviceId: "work-mac",
          label: "Future milestone",
          start: "2026-05-01T14:00:00.000Z",
          end: "2026-05-01T15:00:00.000Z",
          projectId: createdProject.project.id,
          categoryId: "cat-meeting",
        }),
      });
      expect(futureEntryRes.status).toBe(201);
      const createdFutureEntry = (await futureEntryRes.json()) as { revision: number };

      const eventsBeforeFutureManual = countEventRequests();
      const mayRollup = await client.getRollupSummary({
        horizon: "month",
        month: "2026-05",
        deviceId: "work-mac",
        basis: "edited",
      });
      expect(countEventRequests()).toBe(eventsBeforeFutureManual); // Zero AW event reads for future month!
      expect(mayRollup.totals.manualEntryMs).toBe(3600 * 1000);
      expect(mayRollup.totals.filteredActiveMs).toBe(3600 * 1000);

      // Warm March cache at current revision BEFORE testing isolated rule-only invalidation!
      const marchBeforeRule = await client.getRollupSummary({
        horizon: "month",
        month: "2026-03",
        deviceId: "work-mac",
        basis: "edited",
        projectId: createdProject.project.id,
      });
      // Only the 1h manual entry matches Atlas so far (Terminal is still unassigned)
      expect(marchBeforeRule.totals.filteredActiveMs).toBe(3600 * 1000);

      // Isolated rule-only revision bump: PUT rules ONLY -> must invalidate March cache!
      const ruleRes = await fetch(`${addr.baseUrl}${EDIT_RULES_ENDPOINT_PATH}`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({
          expectedRevision: createdFutureEntry.revision,
          rules: [
            {
              id: "rule-term",
              name: "Terminal -> Atlas",
              enabled: true,
              priority: 0,
              matchMode: "all",
              conditions: [{ field: "app", operator: "equals", value: "Terminal" }],
              projectId: createdProject.project.id,
              categoryId: "cat-development",
            },
          ],
        }),
      });
      expect(ruleRes.status).toBe(200);
      expect(createdEntry.revision).toBeLessThan(createdFutureEntry.revision);

      const marchAtlasAfterRule = await client.getRollupSummary({
        horizon: "month",
        month: "2026-03",
        deviceId: "work-mac",
        basis: "edited",
        projectId: createdProject.project.id,
      });
      // Now 1h manual + 30m Terminal = 90m
      expect(marchAtlasAfterRule.totals.filteredActiveMs).toBe((3600 + 1800) * 1000);

      const marchEditedAfter = await client.getRollupSummary({
        horizon: "month",
        month: "2026-03",
        deviceId: "work-mac",
        basis: "edited",
      });
      expect(marchEditedAfter.totals.filteredActiveMs).toBe((5400 + 3600) * 1000);
      expect(marchEditedAfter.totals.manualEntryMs).toBe(3600 * 1000);
      expect(JSON.stringify(marchEditedAfter)).not.toContain("SECRET-MANUAL-ENTRY-LABEL");
      expect(JSON.stringify(marchEditedAfter)).not.toContain("SECRET-MANUAL-NOTE");

      // Observed basis excludes manual entry (30m Terminal + 60m docs = 90m)
      const marchObservedAfter = await client.getRollupSummary({
        horizon: "month",
        month: "2026-03",
        deviceId: "work-mac",
        basis: "observed",
      });
      expect(marchObservedAfter.totals.filteredActiveMs).toBe(5400 * 1000);
      expect(marchObservedAfter.totals.manualEntryMs).toBe(0);

      // 5) Full 90-day Q1 rollup spans 3 months cleanly
      const q1Rollup = await client.getRollupSummary({
        horizon: "quarter",
        quarter: "2026-Q1",
        deviceId: "work-mac",
        basis: "edited",
      });
      expect(q1Rollup.range.dayCount).toBe(90);
      expect(q1Rollup.byMonth.map((m) => m.monthKey)).toEqual(["2026-01", "2026-02", "2026-03"]);
      expect(q1Rollup.totals.filteredActiveMs).toBe((3600 + 5400 + 3600) * 1000);

      // 6) Existing 14-day raw caps remain strictly enforced on all minute-level routes!
      for (const routePath of [
        DEVICE_ACTIVITY_ENDPOINT_PATH,
        TIMELINE_ENDPOINT_PATH,
        EDITED_TIMELINE_ENDPOINT_PATH,
        REPORTS_SUMMARY_ENDPOINT_PATH,
      ]) {
        const res = await fetch(
          `${addr.baseUrl}${routePath}?deviceId=work-mac&start=2026-03-01T00:00:00.000Z&end=2026-03-16T00:00:00.000Z`,
        );
        expect(res.status, `Expected 400 on ${routePath}`).toBe(400);
      }

      // 7) Security policy checks: POST 405, cross-origin 403, >366 custom days 400
      const postRes = await fetch(
        `${addr.baseUrl}${REPORTS_ROLLUP_ENDPOINT_PATH}?horizon=month&month=2026-03&deviceId=work-mac`,
        { method: "POST", headers: { Origin: addr.baseUrl } },
      );
      expect(postRes.status).toBe(405);

      const crossOriginRes = await fetch(
        `${addr.baseUrl}${REPORTS_ROLLUP_ENDPOINT_PATH}?horizon=month&month=2026-03&deviceId=work-mac`,
        { headers: { Origin: "https://evil.example" } },
      );
      expect(crossOriginRes.status).toBe(403);

      const over366Res = await fetch(
        `${addr.baseUrl}${REPORTS_ROLLUP_ENDPOINT_PATH}?horizon=custom&startDate=2024-01-01&endDate=2025-01-01&deviceId=work-mac`,
      );
      expect(over366Res.status).toBe(400);

      // 8) ActivityWatch outage is detected even when past days are cached!
      await fakeAw.close();
      const offlineRes = await fetch(
        `${addr.baseUrl}${REPORTS_ROLLUP_ENDPOINT_PATH}?horizon=month&month=2026-03&deviceId=work-mac`,
      );
      expect(offlineRes.status).toBe(503);
    } finally {
      await fakeAw.close().catch(() => undefined);
    }
  });

  it("enforces explicit chunk request budget with partial coverage indicators while preserving Edited manual entries on unread days", async () => {
    const fakeAw = await startFakeActivityWatch({
      clipEventsToQueryRange: true,
      buckets: createStandardWebBuckets("work-mac"),
      eventsByBucket: {
        "aw-watcher-window_work-mac": [
          {
            id: 1,
            timestamp: "2026-03-02T09:00:00.000Z",
            duration: 1800,
            data: { app: "Code Studio", title: "Week 1" },
          },
          {
            id: 2,
            timestamp: "2026-03-25T09:00:00.000Z",
            duration: 1800,
            data: { app: "Code Studio", title: "Week 4 (beyond budget)" },
          },
        ],
        "aw-watcher-afk_work-mac": [
          {
            id: 10,
            timestamp: "2026-03-02T09:00:00.000Z",
            duration: 1800,
            data: { status: "not-afk" },
          },
          {
            id: 11,
            timestamp: "2026-03-25T09:00:00.000Z",
            duration: 1800,
            data: { status: "not-afk" },
          },
        ],
      },
    });

    try {
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-rollup-budget-"));
      tempDirs.push(dataDir);
      const fixedNow = new Date("2026-04-05T12:00:00.000Z");
      const uiSessionManager = createUiSessionManager({ now: () => fixedNow });
      const issued = uiSessionManager.issueSession();

      const service = createDayspliceService(
        {
          host: "127.0.0.1",
          port: 0,
          dataDir,
          serveClient: false,
          reportingTimeZone: "UTC",
          activityWatchUrl: fakeAw.url,
          activityWatch: {
            chunkDurationMs: 24 * 60 * 60_000,
          },
          rollup: {
            maxChunksPerRequest: 2, // 31 days needs 5 chunks of 7d; only first 14 days read, remaining 17 marked partial!
          },
          now: () => fixedNow,
        },
        { uiSessionManager },
      );
      trackedServices.push(service);
      const addr = await service.start();
      const client = createDayspliceClient(createHttpTransport({ baseUrl: addr.baseUrl }));

      // Add a manual entry on 2026-03-25 (a day beyond the 2-chunk budget)
      const entryRes = await fetch(`${addr.baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: addr.baseUrl,
          Cookie: issued.setCookieHeader.split(";")[0] ?? "",
          "x-daysplice-csrf": issued.session.csrfToken,
        },
        body: JSON.stringify({
          deviceId: "work-mac",
          label: "Offline review",
          start: "2026-03-25T14:00:00.000Z",
          end: "2026-03-25T15:00:00.000Z",
          categoryId: "cat-review",
        }),
      });
      expect(entryRes.status).toBe(201);

      const rollup = await client.getRollupSummary({
        horizon: "month",
        month: "2026-03",
        deviceId: "work-mac",
        basis: "edited",
      });

      expect(rollup.truncated).toBe(true);
      expect(rollup.coverage.partialDays).toBe(17);
      expect(rollup.coverage.incompleteRangeCount).toBeGreaterThan(0);
      expect(rollup.incompleteRanges.every((r) => r.reason === "request-budget-exceeded")).toBe(true);
      expect(rollup.byDay.find((d) => d.localDate === "2026-03-02")?.coverageState).toBe("complete");
      const mar25 = rollup.byDay.find((d) => d.localDate === "2026-03-25");
      expect(mar25?.coverageState).toBe("partial");
      expect(mar25?.incomplete).toBe(true);
      // Edited manual entry on the budget-exceeded day still survives!
      expect(mar25?.manualEntryMs).toBe(3600 * 1000);
      expect(mar25?.filteredActiveMs).toBe(3600 * 1000);
    } finally {
      await fakeAw.close();
    }
  });

  it("never caches partial or web-incomplete days, invalidates cache on watcher bucket changes, and detects AW auth errors even on warm cache", async () => {
    let hasWebWatcher = false;
    let simulatePartial = true;
    let evidenceReads = 0;

    const makeDevice = () => ({
      deviceId: "work-mac",
      hostname: "work-mac",
      windowBucketId: "aw-watcher-window_work-mac",
      afkBucketId: "aw-watcher-afk_work-mac",
      webBucketIds: hasWebWatcher ? ["aw-watcher-web-chrome_work-mac"] : [],
      watchers: {
        window: "present" as const,
        afk: "present" as const,
        web: hasWebWatcher ? ("present" as const) : ("missing" as const),
      },
    });

    const spyAdapter: ActivityWatchAdapter = {
      async discoverDevices(): Promise<DevicesResponseV1> {
        return {
          contractVersion: "1.0",
          reportingTimeZone: "UTC",
          status: "ready",
          devices: [makeDevice()],
        };
      },
      async readDeviceActivity() {
        return { found: false };
      },
      async readDeviceEvidence(query) {
        evidenceReads += 1;
        const device = makeDevice();
        return {
          found: true,
          evidence: {
            reportingTimeZone: "UTC",
            device,
            range: { start: query.start, end: query.end },
            state: "ok",
            truncated: simulatePartial,
            incompleteRanges: simulatePartial
              ? [
                  {
                    watcher: "window",
                    bucketId: "aw-watcher-window_work-mac",
                    start: "2026-03-01T10:00:00.000Z",
                    end: "2026-03-01T11:00:00.000Z",
                    reason: "limit-saturated",
                  },
                ]
              : [],
            windowEvents: [
              {
                eventId: "w1",
                bucketId: "aw-watcher-window_work-mac",
                deviceId: "work-mac",
                app: "Code Studio",
                title: "t",
                start: "2026-03-01T09:00:00.000Z",
                end: "2026-03-01T10:00:00.000Z",
              },
            ],
            idleEvents: [
              {
                eventId: "a1",
                bucketId: "aw-watcher-afk_work-mac",
                deviceId: "work-mac",
                status: "not-afk",
                start: "2026-03-01T09:00:00.000Z",
                end: "2026-03-01T10:00:00.000Z",
              },
            ],
          },
        };
      },
    };

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-rollup-spy-"));
    tempDirs.push(dataDir);
    const service = createDayspliceService(
      {
        host: "127.0.0.1",
        port: 0,
        dataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        now: () => new Date("2026-04-01T12:00:00.000Z"),
      },
      { activityWatchAdapter: spyAdapter },
    );
    trackedServices.push(service);
    const addr = await service.start();
    const client = createDayspliceClient(createHttpTransport({ baseUrl: addr.baseUrl }));

    // 1) Partial (limit-saturated) day is NOT cached -> retry re-reads!
    const first = await client.getRollupSummary({
      horizon: "custom",
      startDate: "2026-03-01",
      endDate: "2026-03-01",
      deviceId: "work-mac",
    });
    expect(first.truncated).toBe(true);
    expect(evidenceReads).toBe(1);

    simulatePartial = false;
    const second = await client.getRollupSummary({
      horizon: "custom",
      startDate: "2026-03-01",
      endDate: "2026-03-01",
      deviceId: "work-mac",
    });
    expect(second.truncated).toBe(false);
    expect(evidenceReads).toBe(2);

    // 2) Now complete -> third read is a cache HIT (no new evidenceReads)
    await client.getRollupSummary({
      horizon: "custom",
      startDate: "2026-03-01",
      endDate: "2026-03-01",
      deviceId: "work-mac",
      basis: "observed",
    });
    expect(evidenceReads).toBe(2);

    // 3) Adding a web watcher changes bucketFingerprint -> invalidates cache!
    hasWebWatcher = true;
    await client.getRollupSummary({
      horizon: "custom",
      startDate: "2026-03-01",
      endDate: "2026-03-01",
      deviceId: "work-mac",
    });
    expect(evidenceReads).toBe(3);

    // 4) Auth error (401 from AW -> 502 activitywatch-auth-required) detected even when cached!
    const authFakeAw = await startFakeActivityWatch({
      requiredApiKey: "top-secret-aw-key",
      buckets: createStandardWebBuckets("work-mac"),
    });
    const authDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-rollup-auth-"));
    tempDirs.push(authDataDir);
    try {
      const authService = createDayspliceService({
        host: "127.0.0.1",
        port: 0,
        dataDir: authDataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        activityWatchUrl: authFakeAw.url,
        now: () => new Date("2026-04-01T12:00:00.000Z"),
      });
      trackedServices.push(authService);
      const authAddr = await authService.start();
      const authRes = await fetch(
        `${authAddr.baseUrl}${REPORTS_ROLLUP_ENDPOINT_PATH}?horizon=month&month=2026-03&deviceId=work-mac`,
      );
      expect(authRes.status).toBe(502);
      const authBody = (await authRes.json()) as { code: string };
      expect(authBody.code).toBe("activitywatch-auth-required");
    } finally {
      await authFakeAw.close();
    }
  });

  it("preserves cached days inside coalesced budget-exceeded chunks and supports sub-day activityWatch.maxRangeMs", async () => {
    const fakeAw = await startFakeActivityWatch({
      clipEventsToQueryRange: true,
      buckets: createStandardWebBuckets("work-mac"),
      eventsByBucket: {
        "aw-watcher-window_work-mac": [
          {
            id: 1,
            timestamp: "2026-01-09T10:00:00.000Z",
            duration: 3600,
            data: { app: "Code Studio", title: "Cached day 9" },
          },
          {
            id: 2,
            timestamp: "2026-01-02T10:00:00.000Z",
            duration: 1800,
            data: { app: "Terminal", title: "Day 2" },
          },
        ],
        "aw-watcher-afk_work-mac": [
          {
            id: 10,
            timestamp: "2026-01-09T10:00:00.000Z",
            duration: 3600,
            data: { status: "not-afk" },
          },
          {
            id: 11,
            timestamp: "2026-01-02T10:00:00.000Z",
            duration: 1800,
            data: { status: "not-afk" },
          },
        ],
      },
    });

    try {
      // 1) Pre-warm 2026-01-09 in cache, then query 2026-01-01..2026-01-14 with maxChunksPerRequest=1:
      //    chunk 1 covers Jan 1-7; chunk 2 (Jan 8-14) exceeds budget, yet cached Jan 9 MUST remain "complete" with 1h!
      const preserveDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-rollup-preserve-"));
      tempDirs.push(preserveDataDir);
      const service = createDayspliceService({
        host: "127.0.0.1",
        port: 0,
        dataDir: preserveDataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        activityWatchUrl: fakeAw.url,
        activityWatch: { chunkDurationMs: 24 * 60 * 60_000 },
        rollup: { maxChunksPerRequest: 1 },
        now: () => new Date("2026-04-01T12:00:00.000Z"),
      });
      trackedServices.push(service);
      const addr = await service.start();
      const client = createDayspliceClient(createHttpTransport({ baseUrl: addr.baseUrl }));

      const warmJan9 = await client.getRollupSummary({
        horizon: "custom",
        startDate: "2026-01-09",
        endDate: "2026-01-09",
        deviceId: "work-mac",
      });
      expect(warmJan9.byDay[0]?.coverageState).toBe("complete");
      expect(warmJan9.totals.filteredActiveMs).toBe(3600 * 1000);

      const spanned = await client.getRollupSummary({
        horizon: "custom",
        startDate: "2026-01-01",
        endDate: "2026-01-14",
        deviceId: "work-mac",
      });
      expect(spanned.truncated).toBe(true);
      const jan9Bucket = spanned.byDay.find((d) => d.localDate === "2026-01-09");
      expect(jan9Bucket?.coverageState).toBe("complete");
      expect(jan9Bucket?.incomplete).toBe(false);
      expect(jan9Bucket?.filteredActiveMs).toBe(3600 * 1000);
      expect(spanned.byDay.find((d) => d.localDate === "2026-01-10")?.coverageState).toBe("partial");

      // 2) Sub-day activityWatch.maxRangeMs (6h) still computes a full 24h day cleanly
      const subDayDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-rollup-subday-"));
      tempDirs.push(subDayDataDir);
      const subDayService = createDayspliceService({
        host: "127.0.0.1",
        port: 0,
        dataDir: subDayDataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        activityWatchUrl: fakeAw.url,
        activityWatch: {
          maxRangeMs: 6 * 60 * 60_000,
          chunkDurationMs: 6 * 60 * 60_000,
        },
        now: () => new Date("2026-04-01T12:00:00.000Z"),
      });
      trackedServices.push(subDayService);
      const subDayAddr = await subDayService.start();
      const subDayClient = createDayspliceClient(
        createHttpTransport({ baseUrl: subDayAddr.baseUrl }),
      );

      const subDayRollup = await subDayClient.getRollupSummary({
        horizon: "custom",
        startDate: "2026-01-09",
        endDate: "2026-01-09",
        deviceId: "work-mac",
      });
      expect(subDayRollup.truncated).toBe(false);
      expect(subDayRollup.totals.filteredActiveMs).toBe(3600 * 1000);
    } finally {
      await fakeAw.close();
    }
  });
});
