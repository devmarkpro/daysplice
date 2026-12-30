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
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  type Category,
  type OrganizationColor,
} from "../../src/domain/index.ts";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function createPatternsTransport() {
  const device = {
    deviceId: "workstation-alpha",
    hostname: "workstation-alpha",
    windowBucketId: "aw-watcher-window_workstation-alpha",
    afkBucketId: "aw-watcher-afk_workstation-alpha",
    webBucketIds: [],
    watchers: { window: "present" as const, afk: "present" as const, web: "missing" as const },
  };

  const palette: OrganizationColor[] = [
    "teal",
    "violet",
    "sky",
    "rose",
    "gold",
    "mint",
    "indigo",
    "amber",
  ];
  const categories: Category[] = palette.map((color, idx) => ({
    id: `cat-${String(idx)}`,
    name: `Category ${String(idx + 1)}`,
    color,
    scope: "global",
    projectId: null,
    archivedAt: null,
    createdAt: "2026-03-09T00:00:00.000Z",
    updatedAt: "2026-03-09T00:00:00.000Z",
  }));

  // 8 categories in 10m slices (09:00-10:20 -> 09:00-10:00 is a mixed 6-category 60m bin!) + 20m Unknown (11:00-11:20)
  const observed = reconstructObservedTimeline({
    query: {
      kind: "half-open-range",
      deviceId: device.deviceId,
      start: "2026-03-09T00:00:00.000Z",
      end: "2026-03-16T00:00:00.000Z",
      reportingTimeZone: "UTC",
    },
    windowEvents: [
      ...categories.map((_cat, idx) => {
        const s = idx * 10;
        const e = s + 10;
        return {
          bucketId: device.windowBucketId,
          eventId: `w-${String(idx)}`,
          deviceId: device.deviceId,
          app: `App ${String(idx + 1)}`,
          title: `Work ${String(idx + 1)}`,
          start: `2026-03-09T${String(9 + Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}:00.000Z`,
          end: `2026-03-09T${String(9 + Math.floor(e / 60)).padStart(2, "0")}:${String(e % 60).padStart(2, "0")}:00.000Z`,
        };
      }),
      {
        bucketId: device.windowBucketId,
        eventId: "w-unk",
        deviceId: device.deviceId,
        app: "Terminal",
        title: "unconfirmed",
        start: "2026-03-09T11:00:00.000Z",
        end: "2026-03-09T11:20:00.000Z",
      },
    ],
    idleEvents: [
      {
        bucketId: device.afkBucketId,
        eventId: "a-1",
        deviceId: device.deviceId,
        status: "not-afk",
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T10:20:00.000Z",
      },
    ],
    rules: categories.map((cat, idx) => ({
      id: `r-${String(idx)}`,
      name: cat.name,
      enabled: true,
      priority: idx,
      matchMode: "all" as const,
      conditions: [{ field: "app" as const, operator: "equals" as const, value: `App ${String(idx + 1)}` }],
      projectId: null,
      categoryId: cat.id,
    })),
  });

  const edited = reconstructEditedTimeline({
    deviceId: device.deviceId,
    observed,
    entries: [],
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
            csrfToken: "csrf-18",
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
          projects: [],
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
            truncated: false,
            incompleteRanges: [],
            revision: 1,
            projects: [],
            categories,
            filter: report.filter,
            totals: report.totals,
            byCategory: report.byCategory,
            byProject: report.byProject,
            byAttribution: report.byAttribution,
            byDay: report.byDay,
            intervals: report.intervals,
            coverageSpans: report.coverageSpans,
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
            revision: 1,
            canUndo: false,
            projects: [],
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

  return transport;
}

describe("CategoryDistributionRing and WeeklyCategoryHeatmap UI (#18)", () => {
  it("renders ranked category legend with expandable Other, switches heatmap 60m/30m bins, explains mixed & unknown cells in accessible table, and restores bin state on Back to report", async () => {
    window.history.replaceState(null, "", "/?view=reports&date=2026-03-09&device=workstation-alpha");
    render(<App client={createDayspliceClient(createPatternsTransport())} />);

    const distSection = await screen.findByTestId("category-distribution-section");
    const legend = within(distSection).getByTestId("category-distribution-legend");
    expect(legend.textContent).toContain("Category 1");
    expect(legend.textContent).toContain("Other (2 items)");
    expect(legend.textContent).not.toContain("Category 8");

    // Expand Other in the ranked legend -> Category 7 & Category 8 appear
    fireEvent.click(within(legend).getByRole("button", { name: "Expand Other" }));
    expect(legend.textContent).toContain("Category 7");
    expect(legend.textContent).toContain("Category 8");

    // Clicking a category row in the ranked legend opens its Supporting intervals drawer
    const cat1Row = within(legend).getAllByRole("row")[1];
    expect(cat1Row).toBeDefined();
    if (cat1Row !== undefined) {
      fireEvent.click(within(cat1Row).getByRole("button", { name: "Inspect intervals" }));
    }
    expect(screen.getByTestId("report-drilldown-panel").textContent).toContain("Category 1");

    // Switch to Table only -> Heatmap keyboard-accessible table appears showing Mixed 09:00-10:00 and Unknown 11:00-11:20!
    fireEvent.click(screen.getByRole("button", { name: "Table only" }));
    const heatSection = screen.getByTestId("weekly-category-heatmap-section");
    expect(within(heatSection).getByTestId("heatmap-bin-meta").textContent).toContain(
      "Bin size: 60 minutes",
    );
    const heatTable = within(heatSection).getByTestId("heatmap-accessible-table");
    expect(heatTable.textContent).toContain("Mixed");
    expect(heatTable.textContent).toContain("Unknown coverage");

    // Toggle to 30m bins -> inspect 09:00-09:30 mixed bin -> Open in Day view -> Back to report restores 30m bin & selected cell!
    fireEvent.click(within(heatSection).getByRole("button", { name: "30m bins" }));
    expect(within(heatSection).getByTestId("heatmap-bin-meta").textContent).toContain(
      "Bin size: 30 minutes",
    );
    const firstBinRow = within(heatSection)
      .getByTestId("heatmap-accessible-table")
      .querySelectorAll("tbody tr")[0];
    expect(firstBinRow).toBeDefined();
    if (firstBinRow !== undefined) {
      fireEvent.click(within(firstBinRow as HTMLElement).getByRole("button", { name: "Inspect bin" }));
    }
    const detail = within(heatSection).getByTestId("heatmap-cell-detail");
    expect(detail.textContent).toContain("09:00 – 09:30 (30m bin)");
    expect(detail.textContent).toContain("Mixed cell (3 categories)");

    const openInDayButtons = within(detail).getAllByRole("button", { name: "Open in Day view" });
    expect(openInDayButtons.length).toBeGreaterThan(0);
    if (openInDayButtons[0] !== undefined) {
      fireEvent.click(openInDayButtons[0]);
    }
    const backBanner = await screen.findByTestId("back-to-report-banner");
    fireEvent.click(within(backBanner).getByRole("button", { name: "← Back to report" }));

    await waitFor(() => {
      const restoredHeat = screen.getByTestId("weekly-category-heatmap-section");
      expect(within(restoredHeat).getByTestId("heatmap-bin-meta").textContent).toContain(
        "Bin size: 30 minutes",
      );
      expect(within(restoredHeat).getByTestId("heatmap-cell-detail").textContent).toContain(
        "09:00 – 09:30 (30m bin)",
      );
    });
  });
});
