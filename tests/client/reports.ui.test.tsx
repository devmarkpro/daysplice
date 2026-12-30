// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient, type ClientTransport } from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import {
  DEVICES_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  REPORTS_SUMMARY_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";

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
  const projects = [
    {
      id: "proj-atlas",
      name: "Atlas",
      color: "teal" as const,
      archivedAt: null,
      createdAt: "2026-03-09T00:00:00.000Z",
      updatedAt: "2026-03-09T00:00:00.000Z",
    },
  ];
  const categories = [
    {
      id: "cat-development",
      name: "Development",
      color: "teal" as const,
      scope: "global" as const,
      projectId: null,
      archivedAt: null,
      createdAt: "2026-03-09T00:00:00.000Z",
      updatedAt: "2026-03-09T00:00:00.000Z",
    },
    {
      id: "cat-meeting",
      name: "Meeting",
      color: "rose" as const,
      scope: "global" as const,
      projectId: null,
      archivedAt: null,
      createdAt: "2026-03-09T00:00:00.000Z",
      updatedAt: "2026-03-09T00:00:00.000Z",
    },
  ];

  // 8 distinct attribution items (to exercise dense >7 Other grouping + expansion) totaling 8 * 10m = 80m
  const denseAttributions = [
    { kind: "site" as const, key: "site:docs.example.test", label: "docs.example.test", viaApps: ["Google Chrome"], durationMs: 10 * 60_000 },
    { kind: "app" as const, key: "app:Code Studio", label: "Code Studio", viaApps: [], durationMs: 10 * 60_000 },
    { kind: "app" as const, key: "app:Terminal", label: "Terminal", viaApps: [], durationMs: 10 * 60_000 },
    { kind: "app" as const, key: "app:Notebook", label: "Notebook", viaApps: [], durationMs: 10 * 60_000 },
    { kind: "app" as const, key: "app:Design Canvas", label: "Design Canvas", viaApps: [], durationMs: 10 * 60_000 },
    { kind: "app" as const, key: "app:Team Chat", label: "Team Chat", viaApps: [], durationMs: 10 * 60_000 },
    { kind: "app" as const, key: "app:Calendar", label: "Calendar", viaApps: [], durationMs: 10 * 60_000 },
    { kind: "unattributed" as const, key: "unattributed", label: "Unattributed", viaApps: [], durationMs: 10 * 60_000 },
  ];

  const transport: ClientTransport = {
    async request(req) {
      if (req.path === HEALTH_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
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
            contractVersion: "1.0",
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
            contractVersion: "1.0",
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
              contractVersion: "1.0",
              code: "internal-error",
              message: "Temporary report failure.",
            },
          };
        }
        const url = new URL(`http://127.0.0.1${req.path}`);
        const basis = url.searchParams.get("basis") === "observed" ? "observed" : "edited";
        const projectId = url.searchParams.get("projectId");
        const categoryId = url.searchParams.get("categoryId");

        const activeAttrs =
          basis === "observed"
            ? denseAttributions.filter((a) => a.kind !== "unattributed")
            : denseAttributions;
        const allIntervals = activeAttrs.map((attr, idx) => {
          const totalStartMin = idx * 10;
          const startHour = 9 + Math.floor(totalStartMin / 60);
          const startMin = totalStartMin % 60;
          const totalEndMin = totalStartMin + 10;
          const endHour = 9 + Math.floor(totalEndMin / 60);
          const endMin = totalEndMin % 60;
          const startIso = `2026-03-09T${String(startHour).padStart(2, "0")}:${String(startMin).padStart(2, "0")}:00.000Z`;
          const endIso = `2026-03-09T${String(endHour).padStart(2, "0")}:${String(endMin).padStart(2, "0")}:00.000Z`;
          const isManual = attr.kind === "unattributed";
          return {
            id: `2026-03-09:${attr.key}:${String(idx)}`,
            selectionKey: isManual ? "entry:entry-1" : `active:${startIso}:${endIso}:${attr.label}`,
            kind: isManual ? ("manual-entry" as const) : ("active" as const),
            entryId: isManual ? "entry-1" : null,
            localDate: "2026-03-09",
            start: startIso,
            end: endIso,
            durationMs: attr.durationMs,
            label: isManual ? "Offline workshop" : attr.label,
            attributionKind: attr.kind,
            attributionKey: attr.key,
            viaApp: attr.viaApps[0] ?? null,
            projectId: idx === 0 ? "proj-atlas" : null,
            categoryId: isManual ? "cat-meeting" : idx === 0 ? "cat-development" : null,
          };
        });

        const totalActiveMs = allIntervals.reduce((acc, i) => acc + i.durationMs, 0);
        const intervals = allIntervals.filter((i) => {
          if (projectId !== null) {
            const matchProj = projectId === "__unassigned__" ? i.projectId === null : i.projectId === projectId;
            if (!matchProj) return false;
          }
          if (categoryId !== null) {
            const matchCat = categoryId === "__unassigned__" ? i.categoryId === null : i.categoryId === categoryId;
            if (!matchCat) return false;
          }
          return true;
        });

        const filteredActiveMs = intervals.reduce((acc, i) => acc + i.durationMs, 0);
        const manualMs = intervals
          .filter((i) => i.kind === "manual-entry")
          .reduce((acc, i) => acc + i.durationMs, 0);
        const observedMs = filteredActiveMs - manualMs;

        const unassignedAnyMs = intervals
          .filter((i) => i.projectId === null || i.categoryId === null)
          .reduce((acc, i) => acc + i.durationMs, 0);
        const unassignedCategoryMs = intervals
          .filter((i) => i.categoryId === null)
          .reduce((acc, i) => acc + i.durationMs, 0);
        const unassignedProjectMs = intervals
          .filter((i) => i.projectId === null)
          .reduce((acc, i) => acc + i.durationMs, 0);

        const byCategory = [
          ...(unassignedCategoryMs > 0
            ? [
                {
                  categoryId: null,
                  filterValue: "__unassigned__",
                  name: "Unassigned",
                  color: "slate" as const,
                  archived: false,
                  durationMs: unassignedCategoryMs,
                  shareRatio: filteredActiveMs > 0 ? unassignedCategoryMs / filteredActiveMs : 0,
                  percent:
                    filteredActiveMs > 0 ? Math.round((unassignedCategoryMs / filteredActiveMs) * 100) : 0,
                  spanCount: intervals.filter((i) => i.categoryId === null).length,
                },
              ]
            : []),
          ...(intervals.some((i) => i.categoryId === "cat-development")
            ? [
                {
                  categoryId: "cat-development",
                  filterValue: "cat-development",
                  name: "Development",
                  color: "teal" as const,
                  archived: false,
                  durationMs: 10 * 60_000,
                  shareRatio: filteredActiveMs > 0 ? (10 * 60_000) / filteredActiveMs : 0,
                  percent:
                    filteredActiveMs > 0 ? Math.round(((10 * 60_000) / filteredActiveMs) * 100) : 0,
                  spanCount: 1,
                },
              ]
            : []),
          ...(intervals.some((i) => i.categoryId === "cat-meeting")
            ? [
                {
                  categoryId: "cat-meeting",
                  filterValue: "cat-meeting",
                  name: "Meeting",
                  color: "rose" as const,
                  archived: false,
                  durationMs: 10 * 60_000,
                  shareRatio: filteredActiveMs > 0 ? (10 * 60_000) / filteredActiveMs : 0,
                  percent:
                    filteredActiveMs > 0 ? Math.round(((10 * 60_000) / filteredActiveMs) * 100) : 0,
                  spanCount: 1,
                },
              ]
            : []),
        ];

        const byProject = [
          ...(unassignedProjectMs > 0
            ? [
                {
                  projectId: null,
                  filterValue: "__unassigned__",
                  name: "Unassigned",
                  color: "slate" as const,
                  archived: false,
                  durationMs: unassignedProjectMs,
                  shareRatio: filteredActiveMs > 0 ? unassignedProjectMs / filteredActiveMs : 0,
                  percent:
                    filteredActiveMs > 0 ? Math.round((unassignedProjectMs / filteredActiveMs) * 100) : 0,
                  spanCount: intervals.filter((i) => i.projectId === null).length,
                },
              ]
            : []),
          ...(intervals.some((i) => i.projectId === "proj-atlas")
            ? [
                {
                  projectId: "proj-atlas",
                  filterValue: "proj-atlas",
                  name: "Atlas",
                  color: "teal" as const,
                  archived: false,
                  durationMs: 10 * 60_000,
                  shareRatio: filteredActiveMs > 0 ? (10 * 60_000) / filteredActiveMs : 0,
                  percent:
                    filteredActiveMs > 0 ? Math.round(((10 * 60_000) / filteredActiveMs) * 100) : 0,
                  spanCount: 1,
                },
              ]
            : []),
        ];

        const filteredAttrKeys = new Set(intervals.map((i) => i.attributionKey));
        const byAttribution = activeAttrs
          .filter((attr) => filteredAttrKeys.has(attr.key))
          .map((attr) => ({
            ...attr,
            shareRatio: filteredActiveMs > 0 ? attr.durationMs / filteredActiveMs : 0,
            percent: filteredActiveMs > 0 ? Math.round((attr.durationMs / filteredActiveMs) * 100) : 0,
            spanCount: 1,
          }));

        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            basis,
            reportingTimeZone: "UTC",
            device,
            query: { kind: "half-open-range" },
            range: {
              start: "2026-03-09T00:00:00.000Z",
              end: "2026-03-16T00:00:00.000Z",
              durationMs: 7 * 24 * 60 * 60_000,
            },
            state: "ok",
            truncated: true,
            incompleteRanges: [
              {
                watcher: "window",
                bucketId: "aw-watcher-window_workstation-alpha",
                start: "2026-03-10T00:00:00.000Z",
                end: "2026-03-10T06:00:00.000Z",
                reason: "request-budget-exceeded",
              },
            ],
            revision: 3,
            projects,
            categories,
            filter: { projectId, categoryId },
            totals: {
              rangeDurationMs: 7 * 24 * 60 * 60_000,
              totalActiveMs,
              filteredActiveMs,
              observedActiveMs: observedMs,
              manualEntryMs: manualMs,
              unassignedAnyMs,
              unassignedProjectMs,
              unassignedCategoryMs,
              unattributedMs: manualMs,
              idleMs: 15 * 60_000,
              unknownMs: 25 * 60_000,
              hiddenMs: 0,
            },
            byCategory,
            byProject,
            byAttribution,
            byDay: [
              {
                localDate: "2026-03-09",
                filteredActiveMs,
                shareRatio: filteredActiveMs > 0 ? 1 : 0,
                percent: filteredActiveMs > 0 ? 100 : 0,
                totalActiveMs,
                idleMs: 15 * 60_000,
                unknownMs: 25 * 60_000,
                hiddenMs: 0,
              },
            ],
            intervals,
          },
        };
      }
      if (req.path.startsWith(`${EDITED_TIMELINE_ENDPOINT_PATH}?`)) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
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
    expect(table.textContent).toContain("docs.example.test");
    expect(table.textContent).toContain("via Google Chrome");
    expect(table.textContent).toContain("Other (2 items)");
    expect(table.textContent).not.toContain("Calendar");

    fireEvent.click(within(table).getByRole("button", { name: "Expand Other" }));
    expect(table.textContent).toContain("Calendar");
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

    // 5) Shared project filter actually updates filteredActiveMs (10m) + drill-down into docs.example.test -> Open in Day view -> change filter -> Back to report restores everything!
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
      fireEvent.click(within(docsRow as HTMLElement).getByRole("button", { name: "Inspect intervals" }));
    }
    const drilldown = await screen.findByTestId("report-drilldown-panel");
    expect(drilldown.textContent).toContain("Supporting intervals: docs.example.test");

    fireEvent.click(within(drilldown).getByRole("button", { name: "Open in Day view" }));
    const backBanner = await screen.findByTestId("back-to-report-banner");
    expect(backBanner.textContent).toContain("docs.example.test");

    // Temporarily clear filter in Day view, then click Back to report -> restores proj-atlas + Apps & sites + docs.example.test drilldown!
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
