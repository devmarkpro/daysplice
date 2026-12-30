// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient, type ClientTransport } from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import {
  CONTRACT_VERSION,
  DEVICES_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  REPORTS_SUMMARY_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import {
  computeActivityReport,
  createDefaultGlobalCategories,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  type Project,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function createReportsMockTransport(options?: { readonly failFirstReportOnce?: boolean }) {
  let reportCalls = 0;
  const requestedReportUrls: string[] = [];

  const device = {
    deviceId: "workstation-alpha",
    hostname: "workstation-alpha",
    windowBucketId: "aw-watcher-window_workstation-alpha",
    afkBucketId: "aw-watcher-afk_workstation-alpha",
    webBucketIds: ["aw-watcher-web-chrome_workstation-alpha"],
    watchers: { window: "present" as const, afk: "present" as const, web: "present" as const },
  };
  const projects: Project[] = [
    {
      id: "proj-atlas",
      name: "Atlas",
      color: "teal",
      archivedAt: null,
      createdAt: "2026-03-09T00:00:00.000Z",
      updatedAt: "2026-03-09T00:00:00.000Z",
    },
  ];
  const categories = createDefaultGlobalCategories();

  // 7 distinct captured tools (10m each = 70m) + 1 manual meeting (10m, category-only -> project unassigned!)
  // = 8 attribution rows (>7 triggers Other grouping) totaling 80m, plus 15m idle and 25m unconfirmed Unknown!
  const toolApps = [
    "Google Chrome",
    "Code Studio",
    "Terminal",
    "Notebook",
    "Design Canvas",
    "Team Chat",
    "Calendar",
  ];
  const observed = reconstructObservedTimeline({
    query: {
      kind: "half-open-range",
      deviceId: device.deviceId,
      start: "2026-03-09T00:00:00.000Z",
      end: "2026-03-16T00:00:00.000Z",
      reportingTimeZone: "UTC",
    },
    windowEvents: [
      ...toolApps.map((app, idx) => {
        const startMin = idx * 10;
        const endMin = startMin + 10;
        return {
          bucketId: device.windowBucketId,
          eventId: `w-${String(idx)}`,
          deviceId: device.deviceId,
          app,
          title: `${app} private`,
          start: `2026-03-09T${String(9 + Math.floor(startMin / 60)).padStart(2, "0")}:${String(startMin % 60).padStart(2, "0")}:00.000Z`,
          end: `2026-03-09T${String(9 + Math.floor(endMin / 60)).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}:00.000Z`,
        };
      }),
      // 11:00-11:25 unconfirmed window event (no idle confirmation) -> 25m Unknown!
      {
        bucketId: device.windowBucketId,
        eventId: "w-unk",
        deviceId: device.deviceId,
        app: "Terminal",
        title: "unconfirmed",
        start: "2026-03-09T11:00:00.000Z",
        end: "2026-03-09T11:25:00.000Z",
      },
    ],
    idleEvents: [
      {
        bucketId: device.afkBucketId,
        eventId: "a-active",
        deviceId: device.deviceId,
        status: "not-afk",
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T10:10:00.000Z",
      },
      {
        bucketId: device.afkBucketId,
        eventId: "a-idle",
        deviceId: device.deviceId,
        status: "afk",
        start: "2026-03-09T10:20:00.000Z",
        end: "2026-03-09T10:35:00.000Z",
      },
    ],
    webEvents: [
      {
        bucketId: "aw-watcher-web-chrome_workstation-alpha",
        eventId: "web-1",
        deviceId: device.deviceId,
        browserFamily: "chrome",
        url: "https://docs.example.test/api",
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T09:10:00.000Z",
      },
    ],
    rules: [
      {
        id: "r-docs",
        name: "Docs -> Atlas",
        enabled: true,
        priority: 0,
        matchMode: "all",
        conditions: [{ field: "site", operator: "domain-matches", value: "docs.example.test" }],
        projectId: "proj-atlas",
        categoryId: "cat-development",
      },
    ],
  });

  const manualEntry: SavedTimelineEntry = {
    id: "entry-1",
    deviceId: device.deviceId,
    kind: "manual",
    label: "Offline workshop",
    note: "Private workshop note",
    start: "2026-03-09T10:10:00.000Z",
    end: "2026-03-09T10:20:00.000Z",
    projectId: null,
    categoryId: "cat-meeting",
    hiddenSpanId: null,
    sourceAnchors: [],
    createdAt: "2026-03-09T12:00:00.000Z",
    updatedAt: "2026-03-09T12:00:00.000Z",
  };

  const edited = reconstructEditedTimeline({
    deviceId: device.deviceId,
    observed,
    entries: [manualEntry],
    hiddenSpans: [],
    fieldOverrides: [],
  });

  const transport: ClientTransport = {
    async request(req) {
      if (req.path === HEALTH_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: CONTRACT_VERSION,
            service: "daysplice",
            status: "ok",
            appVersion: "0.1.0",
            reportingTimeZone: "UTC",
            activityWatchMode: "not-contacted",
            checkedAt: "2026-03-09T12:00:00.000Z",
          },
        };
      }
      if (req.path === SESSION_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: CONTRACT_VERSION,
            authenticated: true,
            csrfToken: "csrf-17",
            expiresAt: "2026-03-10T12:00:00.000Z",
          },
        };
      }
      if (req.path === DEVICES_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: CONTRACT_VERSION,
            reportingTimeZone: "UTC",
            status: "ready",
            devices: [device],
          },
        };
      }
      if (req.path.startsWith(`${REPORTS_SUMMARY_ENDPOINT_PATH}?`)) {
        reportCalls += 1;
        requestedReportUrls.push(req.path);
        if (options?.failFirstReportOnce && reportCalls === 1) {
          return {
            status: 500,
            body: {
              contractVersion: CONTRACT_VERSION,
              code: "internal-error",
              message: "Temporary report failure.",
            },
          };
        }
        const url = new URL(`http://127.0.0.1${req.path}`);
        const basis = url.searchParams.get("basis") === "observed" ? "observed" : "edited";
        const report = computeActivityReport({
          basis,
          reportingTimeZone: "UTC",
          rangeStart: observed.rangeStart,
          rangeEnd: observed.rangeEnd,
          rangeDurationMs: observed.rangeDurationMs,
          observed,
          edited,
          projects,
          categories,
          filter: {
            projectId: url.searchParams.get("projectId"),
            categoryId: url.searchParams.get("categoryId"),
          },
        });
        return {
          status: 200,
          body: {
            contractVersion: CONTRACT_VERSION,
            basis: report.basis,
            reportingTimeZone: report.reportingTimeZone,
            device,
            query: { kind: "half-open-range" },
            range: report.range,
            state: "ok",
            truncated: true,
            incompleteRanges: [
              {
                watcher: "window",
                bucketId: device.windowBucketId,
                start: "2026-03-10T00:00:00.000Z",
                end: "2026-03-10T06:00:00.000Z",
                reason: "request-budget-exceeded",
              },
            ],
            revision: 3,
            projects,
            categories,
            filter: report.filter,
            totals: report.totals,
            byCategory: report.byCategory,
            byProject: report.byProject,
            byAttribution: report.byAttribution,
            byDay: report.byDay,
            intervals: report.intervals,
          },
        };
      }
      if (req.path.startsWith(`${EDITED_TIMELINE_ENDPOINT_PATH}?`)) {
        return {
          status: 200,
          body: {
            contractVersion: CONTRACT_VERSION,
            reportingTimeZone: "UTC",
            device,
            query: { kind: "local-day", localDate: "2026-03-09" },
            range: {
              start: "2026-03-09T00:00:00.000Z",
              end: "2026-03-10T00:00:00.000Z",
              durationMs: 24 * 60 * 60_000,
            },
            state: "empty",
            truncated: false,
            incompleteRanges: [],
            revision: 3,
            canUndo: false,
            projects,
            categories,
            observed: {
              basis: "observed",
              spans: [],
              totals: { activeMs: 0, idleMs: 0, unknownMs: 0 },
            },
            edited: {
              basis: "edited",
              spans: [],
              totals: {
                activeMs: 0,
                observedActiveMs: 0,
                manualEntryMs: 0,
                hiddenMs: 0,
                idleMs: 0,
                unknownMs: 0,
              },
              entries: [],
              hiddenSpans: [],
              fieldOverrides: [],
            },
          },
        };
      }
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    },
  };

  return { transport, getRequestedReportUrls: () => requestedReportUrls };
}

describe("ReportsWorkspace shared filters, distinct uncertainty totals, dense Other grouping, max-range guard, and drill-down return (#17)", () => {
  it("recovers from load error, keeps Unknown/Unassigned/Unattributed distinct, groups & expands Other, blocks >14d ranges, drills down to Day view, and restores filters on return", async () => {
    window.history.replaceState(
      null,
      "",
      "/?view=reports&date=2026-03-09&device=workstation-alpha",
    );
    const mock = createReportsMockTransport({ failFirstReportOnce: true });
    render(<App client={createDayspliceClient(mock.transport)} />);

    // 1) Initial load error shows Retry report and recovers cleanly
    const errorBanner = await screen.findByTestId("report-load-error");
    expect(errorBanner.textContent).toContain("Temporary report failure.");
    fireEvent.click(within(errorBanner).getByRole("button", { name: "Retry report" }));

    // 2) Distinct totals rendered cleanly: Active 1h 20m, Unassigned (missing project OR category) 1h 10m, Unattributed 10m, Idle 15m, Unknown 25m
    //    AND partial-coverage warning banner is surfaced alongside totals!
    await waitFor(() => {
      expect(screen.getByTestId("report-filtered-active-total").textContent).toBe("1h 20m");
    });
    expect(screen.getByTestId("report-coverage-warning").textContent).toContain("Partial coverage");
    expect(screen.getByTestId("report-unassigned-total").textContent).toBe("1h 10m");
    expect(screen.getByTestId("report-unattributed-total").textContent).toBe("10m");
    expect(screen.getByTestId("report-idle-total").textContent).toBe("15m");
    expect(screen.getByTestId("report-unknown-total").textContent).toBe("25m");

    // 3) Switch to Apps & sites tab -> 8 items collapse to 6 + Other (2 items), then expand cleanly!
    fireEvent.click(screen.getByRole("tab", { name: "Apps & sites" }));
    const table = screen.getByTestId("report-breakdown-table");
    expect(table.textContent).toContain("Code Studio");
    expect(table.textContent).toContain("Other (2 items)");

    fireEvent.click(within(table).getByRole("button", { name: "Expand Other" }));
    expect(table.textContent).toContain("docs.example.test");
    expect(table.textContent).toContain("via Google Chrome");
    expect(table.textContent).toContain("Unattributed");

    // Drill into Unattributed, then switch to Observed -> stale Unattributed drilldown hides automatically!
    const unattrRow = Array.from(table.querySelectorAll("tbody tr")).find((r) =>
      r.textContent?.includes("Unattributed"),
    );
    expect(unattrRow).toBeDefined();
    if (unattrRow !== undefined) {
      fireEvent.click(
        within(unattrRow as HTMLElement).getByRole("button", { name: "Inspect intervals" }),
      );
    }
    expect(screen.getByTestId("report-drilldown-panel").textContent).toContain("Offline workshop");
    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    await waitFor(() => {
      expect(screen.getByTestId("report-unattributed-total").textContent).toBe("0m");
      expect(screen.queryByTestId("report-drilldown-panel")).toBeNull();
    });
    fireEvent.click(screen.getByRole("button", { name: "Edited" }));
    await waitFor(() => {
      expect(screen.getByTestId("report-filtered-active-total").textContent).toBe("1h 20m");
    });

    // 4) Table-only accessible mode hides chart and keeps full table interactive
    fireEvent.click(screen.getByRole("button", { name: "Table only" }));
    expect(screen.queryByTestId("report-echarts-prototype")).toBeNull();
    expect(screen.getByTestId("report-breakdown-table")).toBeTruthy();

    // 5) Shared project filter updates filteredActiveMs (10m) + drill-down into docs.example.test -> Open in Day view -> change filter -> Back to report restores everything!
    fireEvent.change(screen.getByLabelText("Filter by project"), {
      target: { value: "proj-atlas" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("report-filtered-active-total").textContent).toBe("10m");
    });

    const docsRow = screen
      .getByTestId("report-breakdown-table")
      .querySelectorAll("tbody tr")[0];
    expect(docsRow).toBeDefined();
    if (docsRow !== undefined) {
      fireEvent.click(
        within(docsRow as HTMLElement).getByRole("button", { name: "Inspect intervals" }),
      );
    }
    const drilldown = await screen.findByTestId("report-drilldown-panel");
    expect(drilldown.textContent).toContain("Supporting intervals: docs.example.test");

    fireEvent.click(within(drilldown).getByRole("button", { name: "Open in Day view" }));
    const backBanner = await screen.findByTestId("back-to-report-banner");
    expect(backBanner.textContent).toContain("docs.example.test");

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    fireEvent.click(within(backBanner).getByRole("button", { name: "← Back to report" }));
    await waitFor(() => {
      expect(screen.getByTestId("reports-workspace")).toBeTruthy();
      expect((screen.getByLabelText("Filter by project") as HTMLSelectElement).value).toBe(
        "proj-atlas",
      );
      expect(screen.getByTestId("report-drilldown-panel").textContent).toContain(
        "docs.example.test",
      );
    });

    // 6) Custom range >14 days blocked client-side without issuing an HTTP request for the over-limit range
    fireEvent.click(screen.getByRole("button", { name: "Custom range" }));
    fireEvent.change(screen.getByLabelText("Report from"), { target: { value: "2026-03-01" } });
    const callsBeforeOverLimit = mock.getRequestedReportUrls().length;
    fireEvent.change(screen.getByLabelText("Report to"), { target: { value: "2026-03-20" } });
    expect(screen.getByTestId("report-range-error").textContent).toContain("14 days (336 hours)");
    expect(mock.getRequestedReportUrls().length).toBe(callsBeforeOverLimit);
    expect(mock.getRequestedReportUrls().some((u) => u.includes("2026-03-21"))).toBe(false);
  });
});
