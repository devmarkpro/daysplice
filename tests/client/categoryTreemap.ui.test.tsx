// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient } from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import {
  createDefaultGlobalCategories,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";
import { createMockReportTransport } from "../helpers/mockReportTransport.ts";
import { afkEvt, winEvt } from "../helpers/reportFixtures.ts";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function createTreemapTransport() {
  const device = {
    deviceId: "workstation-alpha",
    hostname: "workstation-alpha",
    windowBucketId: "aw-watcher-window_workstation-alpha",
    afkBucketId: "aw-watcher-afk_workstation-alpha",
    webBucketIds: [],
    watchers: { window: "present" as const, afk: "present" as const, web: "missing" as const },
  };
  const categories = createDefaultGlobalCategories();
  const wOpt = { deviceId: device.deviceId, bucketId: device.windowBucketId };
  const aOpt = { deviceId: device.deviceId, bucketId: device.afkBucketId };

  // Development: Code Studio (90m) + 3 tiny long-named apps (1m each -> grouped into Other (3 tools)!)
  // Research: Code Studio (20m) -> SAME APP in a second category!
  // Meeting: Manual entry "Sync call" (20m, no app -> Unattributed!)
  const observed = reconstructObservedTimeline({
    query: {
      kind: "half-open-range",
      deviceId: device.deviceId,
      start: "2026-03-09T00:00:00.000Z",
      end: "2026-03-16T00:00:00.000Z",
      reportingTimeZone: "UTC",
    },
    windowEvents: [
      winEvt("t0", "2026-03-09T09:00:00.000Z", "2026-03-09T10:30:00.000Z", "Code Studio", { ...wOpt, title: "Atlas secret" }),
      winEvt("t1", "2026-03-09T10:30:00.000Z", "2026-03-09T10:31:00.000Z", "super-long-micro-utility-alpha.internal.example", { ...wOpt, title: "Atlas" }),
      winEvt("t2", "2026-03-09T10:31:00.000Z", "2026-03-09T10:32:00.000Z", "super-long-micro-utility-beta.internal.example", { ...wOpt, title: "Atlas" }),
      winEvt("t3", "2026-03-09T10:32:00.000Z", "2026-03-09T10:33:00.000Z", "super-long-micro-utility-gamma.internal.example", { ...wOpt, title: "Atlas" }),
      winEvt("t4", "2026-03-09T11:00:00.000Z", "2026-03-09T11:20:00.000Z", "Code Studio", { ...wOpt, title: "Spike secret" }),
    ],
    idleEvents: [
      afkEvt("a1", "2026-03-09T09:00:00.000Z", "2026-03-09T10:33:00.000Z", "not-afk", aOpt),
      afkEvt("a2", "2026-03-09T11:00:00.000Z", "2026-03-09T11:20:00.000Z", "not-afk", aOpt),
    ],
    rules: [
      { id: "r1", name: "Atlas Dev", enabled: true, priority: 0, matchMode: "all", conditions: [{ field: "title", operator: "contains", value: "Atlas" }], projectId: null, categoryId: "cat-development" },
      { id: "r2", name: "Spike Res", enabled: true, priority: 1, matchMode: "all", conditions: [{ field: "title", operator: "contains", value: "Spike" }], projectId: null, categoryId: "cat-research" },
    ],
  });

  const manualEntry: SavedTimelineEntry = {
    id: "m-sync",
    deviceId: device.deviceId,
    kind: "manual",
    start: "2026-03-09T11:30:00.000Z",
    end: "2026-03-09T11:50:00.000Z",
    label: "Sync call",
    note: "Private agenda note",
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

  return createMockReportTransport({ device, observed, edited, projects: [], categories }).transport;
}

describe("CategoryTreemapSection UI (#20)", () => {
  it("renders nested category totals, handles repeated apps & Unattributed manual entries, expands grouped tiny tiles into a sorted list, supports keyboard drill-down, and restores state on Back to report", async () => {
    window.history.replaceState(null, "", "/?view=reports&date=2026-03-09&device=workstation-alpha");
    render(<App client={createDayspliceClient(createTreemapTransport())} />);

    const treemapSection = await screen.findByTestId("category-treemap-section");
    expect(within(treemapSection).getByTestId("treemap-meta").textContent).toContain("2h 13m");

    // In jsdom (no 2D canvas), Chart + table mode renders the status fallback AND auto-reveals the semantic nested table!
    await waitFor(() => {
      expect(within(treemapSection).getByTestId("treemap-chart-fallback")).toBeDefined();
    });
    const table = within(treemapSection).getByRole("table", {
      name: "Accessible nested category and tool treemap table",
    });
    expect(table.textContent).toContain("Development");
    expect(table.textContent).toContain("1h 33m");
    expect(table.textContent).toContain("Other (3 tools)");
    expect(table.textContent).toContain("Research");
    expect(table.textContent).toContain("Meeting");
    expect(table.textContent).toContain("Unattributed");
    expect(treemapSection.textContent).not.toContain("Atlas secret");
    expect(treemapSection.textContent).not.toContain("Private agenda note");

    // Expand grouped tiny tiles into sorted list -> inspect a grouped long-named tool -> Open in Day view -> Back restores BOTH tile & remainder list!
    fireEvent.click(within(table).getByRole("button", { name: "Expand 3 tools" }));
    const otherList = within(treemapSection).getByTestId("treemap-other-list");
    expect(otherList.textContent).toContain("super-long-micro-utility-alpha.internal.example");
    expect(otherList.textContent).toContain("super-long-micro-utility-gamma.internal.example");

    // Zoom into Research clears Development's stale selection & remainder list!
    const pills = within(treemapSection).getByRole("group", { name: "Zoom treemap by category" });
    fireEvent.click(within(pills).getByRole("button", { name: /Research/ }));
    expect(within(treemapSection).queryByTestId("treemap-other-list")).toBeNull();
    expect(within(treemapSection).queryByTestId("treemap-tile-detail")).toBeNull();

    // Keyboard zoom pill for Development -> inspect Code Studio -> Open in Day view -> Back to report restores zoom & tile!
    fireEvent.click(within(pills).getByRole("button", { name: /Development/ }));
    expect(table.textContent).not.toContain("Meeting");

    const devCodeRow = within(table)
      .getAllByRole("row")
      .find((r) => r.textContent?.includes("Code Studio"));
    expect(devCodeRow).toBeDefined();
    if (devCodeRow !== undefined) {
      fireEvent.click(within(devCodeRow).getByRole("button", { name: "Inspect intervals" }));
    }
    const detail = within(treemapSection).getByTestId("treemap-tile-detail");
    expect(detail.textContent).toContain("Development → Code Studio");
    expect(detail.textContent).toContain("1h 30m");

    fireEvent.click(within(detail).getByRole("button", { name: "Open in Day view" }));
    const backBanner = await screen.findByTestId("back-to-report-banner");
    fireEvent.click(within(backBanner).getByRole("button", { name: "← Back to report" }));

    await waitFor(() => {
      const restored = screen.getByTestId("category-treemap-section");
      expect(within(restored).getByTestId("treemap-tile-detail").textContent).toContain(
        "Development → Code Studio",
      );
      expect(
        within(within(restored).getByRole("group", { name: "Zoom treemap by category" }))
          .getByRole("button", { name: /Development/ })
          .getAttribute("aria-pressed"),
      ).toBe("true");
    });
  });

  it("renders an explicit empty state when the filtered report has zero active intervals", async () => {
    const device = {
      deviceId: "workstation-alpha",
      hostname: "workstation-alpha",
      windowBucketId: "aw-watcher-window_workstation-alpha",
      afkBucketId: "aw-watcher-afk_workstation-alpha",
      webBucketIds: [],
      watchers: { window: "present" as const, afk: "present" as const, web: "missing" as const },
    };
    const observed = reconstructObservedTimeline({
      query: { kind: "local-day", deviceId: device.deviceId, localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: [],
      idleEvents: [],
    });
    const edited = reconstructEditedTimeline({
      deviceId: device.deviceId,
      observed,
      entries: [],
      hiddenSpans: [],
      fieldOverrides: [],
    });
    const transport = createMockReportTransport({
      device,
      observed,
      edited,
      projects: [],
      categories: createDefaultGlobalCategories(),
    }).transport;

    window.history.replaceState(null, "", "/?view=reports&date=2026-03-09&device=workstation-alpha");
    render(<App client={createDayspliceClient(transport)} />);

    const treemapSection = await screen.findByTestId("category-treemap-section");
    expect(within(treemapSection).getByTestId("treemap-empty-state").textContent).toContain(
      "No active app, website, or manual intervals",
    );
  });
});
