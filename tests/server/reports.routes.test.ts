import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient, createHttpTransport } from "../../src/client/api/index.ts";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";
import {
  EDIT_ENTRIES_ENDPOINT_PATH,
  EDIT_PROJECTS_ENDPOINT_PATH,
  EDIT_RULES_ENDPOINT_PATH,
  parseReportSummaryResponseV1,
  REPORTS_SUMMARY_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import { UNASSIGNED_FILTER_VALUE } from "../../src/domain/index.ts";
import { createUiSessionManager } from "../../src/server/auth/index.ts";
import { createDayspliceService, type DayspliceService } from "../../src/server/service.ts";
import { startFakeActivityWatch } from "../helpers/fakeActivityWatch.ts";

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

describe("GET /api/v1/reports/summary and demo report parity (#17)", () => {
  it("computes read-only reports without creating SQLite, enforces 14-day max range before AW, avoids browser double counting, and separates Observed vs Edited", async () => {
    const fakeAw = await startFakeActivityWatch({
      clipEventsToQueryRange: true,
      buckets: {
        "aw-watcher-window_work-mac": {
          id: "aw-watcher-window_work-mac",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "work-mac",
        },
        "aw-watcher-afk_work-mac": {
          id: "aw-watcher-afk_work-mac",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "work-mac",
        },
        "aw-watcher-web-chrome_work-mac": {
          id: "aw-watcher-web-chrome_work-mac",
          type: "web.tab.current",
          client: "aw-watcher-web-chrome",
          hostname: "work-mac",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_work-mac": [
          {
            id: 1,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 1800,
            data: { app: "Code Studio", title: "Atlas - parser.ts (private)" },
          },
          {
            id: 2,
            timestamp: "2026-03-09T09:30:00.000Z",
            duration: 1800,
            data: { app: "Google Chrome", title: "Docs (private)" },
          },
          // 10:00-10:15 unconfirmed window activity -> Unknown coverage!
          {
            id: 3,
            timestamp: "2026-03-09T10:00:00.000Z",
            duration: 900,
            data: { app: "Terminal", title: "shell (private)" },
          },
        ],
        "aw-watcher-afk_work-mac": [
          {
            id: 10,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 3600,
            data: { status: "not-afk" },
          },
        ],
        "aw-watcher-web-chrome_work-mac": [
          {
            id: 20,
            timestamp: "2026-03-09T09:30:00.000Z",
            duration: 1800,
            data: { url: "https://docs.example.test/guide?token=secret#top" },
          },
        ],
      },
    });

    try {
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-reports-"));
      tempDirs.push(dataDir);
      const uiSessionManager = createUiSessionManager();
      const issued = uiSessionManager.issueSession();

      const service = createDayspliceService(
        {
          host: "127.0.0.1",
          port: 0,
          dataDir,
          serveClient: false,
          reportingTimeZone: "UTC",
          activityWatchUrl: fakeAw.url,
        },
        { uiSessionManager },
      );
      trackedServices.push(service);
      const addr = await service.start();

      // 1) Over-limit range (> 14 days / 336 hours) is rejected BEFORE contacting ActivityWatch!
      const tooWideRes = await fetch(
        `${addr.baseUrl}${REPORTS_SUMMARY_ENDPOINT_PATH}?deviceId=work-mac&start=2026-03-01T00:00:00.000Z&end=2026-03-16T00:00:00.000Z`,
      );
      expect(tooWideRes.status).toBe(400);
      const tooWideBody = (await tooWideRes.json()) as { code: string; message: string };
      expect(tooWideBody.code).toBe("invalid-request");
      expect(tooWideBody.message).toContain("14 days (336 hours)");
      expect(fakeAw.requests).toHaveLength(0);

      // 2) Invalid basis rejected cleanly
      const badBasisRes = await fetch(
        `${addr.baseUrl}${REPORTS_SUMMARY_ENDPOINT_PATH}?deviceId=work-mac&date=2026-03-09&basis=combined`,
      );
      expect(badBasisRes.status).toBe(400);

      // 3) Read-only report BEFORE any edits creates ZERO SQLite files on disk!
      const client = createDayspliceClient(createHttpTransport({ baseUrl: addr.baseUrl }));
      const initialReport = await client.getReportSummary({
        timelineQuery: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09" },
        basis: "edited",
      });
      expect(fs.existsSync(path.join(dataDir, "daysplice.sqlite"))).toBe(false);
      expect(initialReport.totals.filteredActiveMs).toBe(60 * 60_000);
      expect(initialReport.totals.unknownMs).toBe(15 * 60_000);
      expect(initialReport.byAttribution.map((a) => [a.kind, a.label, a.durationMs])).toEqual([
        ["app", "Code Studio", 30 * 60_000],
        ["site", "docs.example.test", 30 * 60_000],
      ]);
      // Zero browser double counting: "Google Chrome" is NOT listed as an app row
      expect(initialReport.byAttribution.find((a) => a.label === "Google Chrome")).toBeUndefined();
      // Zero raw window titles or query secrets in response
      const rawJson = JSON.stringify(initialReport);
      expect(rawJson).not.toContain("parser.ts");
      expect(rawJson).not.toContain("token=secret");

      // 4) Create project Atlas, apply rule for Code Studio, and add a 15m manual meeting covering 09:15-09:30
      const mutHeaders = {
        "Content-Type": "application/json",
        Origin: addr.baseUrl,
        Cookie: issued.setCookieHeader.split(";")[0] ?? "",
        "x-daysplice-csrf": issued.session.csrfToken,
      };
      const projRes = await fetch(`${addr.baseUrl}${EDIT_PROJECTS_ENDPOINT_PATH}`, {
        method: "POST",
        headers: mutHeaders,
        body: JSON.stringify({ name: "Atlas", color: "teal" }),
      });
      expect(projRes.status).toBe(201);
      const projData = (await projRes.json()) as {
        readonly revision: number;
        readonly project: { readonly id: string; readonly name: string };
      };
      const atlasId = projData.project.id;

      const ruleRes = await fetch(`${addr.baseUrl}${EDIT_RULES_ENDPOINT_PATH}`, {
        method: "PUT",
        headers: mutHeaders,
        body: JSON.stringify({
          expectedRevision: projData.revision,
          rules: [
            {
              id: "rule-code",
              name: "Code Studio -> Atlas",
              enabled: true,
              priority: 0,
              matchMode: "all",
              conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
              projectId: atlasId,
              categoryId: "cat-development",
            },
          ],
        }),
      });
      expect(ruleRes.status).toBe(200);
      const ruleData = (await ruleRes.json()) as { readonly revision: number };

      const entryRes = await fetch(`${addr.baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
        method: "POST",
        headers: mutHeaders,
        body: JSON.stringify({
          deviceId: "work-mac",
          label: "Planning call",
          note: "Secret call note",
          start: "2026-03-09T09:15:00.000Z",
          end: "2026-03-09T09:30:00.000Z",
          projectId: atlasId,
          categoryId: "cat-meeting",
          expectedRevision: ruleData.revision,
        }),
      });
      expect(entryRes.status).toBe(201);

      // Edited report reflects 15m Code Studio + 15m Unattributed manual meeting + 30m docs.example.test
      const editedSummary = await client.getReportSummary({
        timelineQuery: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09" },
        basis: "edited",
      });
      expect(editedSummary.totals.filteredActiveMs).toBe(60 * 60_000);
      expect(editedSummary.totals.observedActiveMs).toBe(45 * 60_000);
      expect(editedSummary.totals.manualEntryMs).toBe(15 * 60_000);
      expect(editedSummary.totals.unattributedMs).toBe(15 * 60_000);
      expect(editedSummary.totals.unassignedProjectMs).toBe(30 * 60_000);
      expect(editedSummary.totals.unknownMs).toBe(15 * 60_000);
      expect(JSON.stringify(editedSummary)).not.toContain("Secret call note");

      // Filtered report (projectId = Atlas) -> 30m total (15m Development + 15m Meeting)
      const atlasSummary = await client.getReportSummary({
        timelineQuery: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09" },
        basis: "edited",
        projectId: atlasId,
      });
      expect(atlasSummary.totals.totalActiveMs).toBe(60 * 60_000);
      expect(atlasSummary.totals.filteredActiveMs).toBe(30 * 60_000);
      expect(atlasSummary.byCategory.map((c) => [c.name, c.durationMs])).toEqual([
        ["Development", 15 * 60_000],
        ["Meeting", 15 * 60_000],
      ]);

      // Observed report excludes manual entry -> 30m Code Studio + 30m docs.example.test, 0 unattributed!
      const observedSummary = await client.getReportSummary({
        timelineQuery: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09" },
        basis: "observed",
      });
      expect(observedSummary.totals.manualEntryMs).toBe(0);
      expect(observedSummary.totals.unattributedMs).toBe(0);
      expect(observedSummary.byAttribution.find((a) => a.label === "Code Studio")?.durationMs).toBe(
        30 * 60_000,
      );

      // Verify strictly GET-only upstream AW traffic
      expect(fakeAw.requests.every((r) => r.method === "GET")).toBe(true);
    } finally {
      await fakeAw.close();
    }
  });

  it("provides full demoClient getReportSummary parity including max-range enforcement and filtering", async () => {
    const demo = createDemoClient();
    const weekReport = parseReportSummaryResponseV1(
      await demo.getReportSummary({
        timelineQuery: {
          kind: "half-open-range",
          deviceId: "workstation-alpha",
          start: "2026-03-09T04:00:00.000Z",
          end: "2026-03-16T04:00:00.000Z",
        },
        basis: "edited",
      }),
    );
    expect(weekReport.byDay).toHaveLength(7);
    expect(weekReport.totals.filteredActiveMs).toBeGreaterThan(0);

    const unassignedOnly = await demo.getReportSummary({
      timelineQuery: { kind: "local-day", deviceId: "workstation-alpha", localDate: "2026-03-09" },
      basis: "edited",
      categoryId: UNASSIGNED_FILTER_VALUE,
    });
    expect(unassignedOnly.totals.filteredActiveMs).toBe(unassignedOnly.totals.unassignedCategoryMs);

    await expect(
      demo.getReportSummary({
        timelineQuery: {
          kind: "half-open-range",
          deviceId: "workstation-alpha",
          start: "2026-03-01T00:00:00.000Z",
          end: "2026-03-20T00:00:00.000Z",
        },
      }),
    ).rejects.toThrow(/14 days/);
  });
});
