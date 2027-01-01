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
import {
  createMockReportTransport,
  DEFAULT_MOCK_REPORT_DEVICE,
} from "../helpers/mockReportTransport.ts";
import { afkEvt, winEvt } from "../helpers/reportFixtures.ts";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function createSankeyTransport(options?: { readonly empty?: boolean }) {
  const device = DEFAULT_MOCK_REPORT_DEVICE;
  const categories = createDefaultGlobalCategories();
  const wOpt = { deviceId: device.deviceId, bucketId: device.windowBucketId ?? "" };
  const aOpt = { deviceId: device.deviceId, bucketId: device.afkBucketId ?? "" };

  // 10 distinct apps (to trigger grouped Other (3 tools) beyond top 7 named + Unattributed!)
  // plus Code Studio appearing in BOTH Development and Research!
  const denseApps = Array.from({ length: 10 }, (_, idx) => ({
    app: idx === 0 ? "Code Studio" : `Dense Tool ${String(idx + 1)}`,
    startMin: idx * 5,
    endMin: idx * 5 + 5,
  }));

  const observed = reconstructObservedTimeline({
    query: {
      kind: "half-open-range",
      deviceId: device.deviceId,
      start: "2026-03-09T00:00:00.000Z",
      end: "2026-03-16T00:00:00.000Z",
      reportingTimeZone: "UTC",
    },
    windowEvents:
      options?.empty === true
        ? []
        : [
            ...denseApps.map((item, idx) =>
              winEvt(
                `sk-${String(idx)}`,
                `2026-03-09T09:${String(item.startMin).padStart(2, "0")}:00.000Z`,
                `2026-03-09T09:${String(item.endMin).padStart(2, "0")}:00.000Z`,
                item.app,
                { ...wOpt, title: "Atlas private" },
              ),
            ),
            winEvt("sk-res", "2026-03-09T10:00:00.000Z", "2026-03-09T10:20:00.000Z", "Code Studio", {
              ...wOpt,
              title: "Spike private",
            }),
          ],
    idleEvents:
      options?.empty === true
        ? []
        : [
            afkEvt("ska1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:50:00.000Z", "not-afk", aOpt),
            afkEvt("ska2", "2026-03-09T10:00:00.000Z", "2026-03-09T10:20:00.000Z", "not-afk", aOpt),
          ],
    rules: [
      { id: "rs1", name: "Atlas Dev", enabled: true, priority: 0, matchMode: "all", conditions: [{ field: "title", operator: "contains", value: "Atlas" }], projectId: null, categoryId: "cat-development" },
      { id: "rs2", name: "Spike Res", enabled: true, priority: 1, matchMode: "all", conditions: [{ field: "title", operator: "contains", value: "Spike" }], projectId: null, categoryId: "cat-research" },
    ],
  });

  const manual: SavedTimelineEntry = {
    id: "m-sk",
    deviceId: device.deviceId,
    kind: "manual",
    start: "2026-03-09T11:00:00.000Z",
    end: "2026-03-09T11:15:00.000Z",
    label: "Retrospective",
    note: "Private retro note",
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
    entries: options?.empty === true ? [] : [manual],
    hiddenSpans: [],
    fieldOverrides: [],
  });

  return createMockReportTransport({ device, observed, edited, projects: [], categories }).transport;
}

describe("ReportSankeySection UI (#21)", () => {
  it("auto-reveals semantic flow table on canvas fallback, traces repeated-app & Unattributed & expandable Other flows matching the treemap, and restores path + Other state on Back to report", async () => {
    window.history.replaceState(null, "", "/?view=reports&date=2026-03-09&device=workstation-alpha#all");
    render(<App client={createDayspliceClient(createSankeyTransport())} />);

    const sankeySection = await screen.findByRole("region", {
      name: "How did time divide across categories and tools?",
    });
    const treemapSection = screen.getByRole("region", {
      name: "Which tools dominated each category?",
    });

    // Exact total consistency with Treemap (1h 25m)
    expect(within(sankeySection).getByTestId("sankey-meta").textContent).toContain("1h 25m");
    expect(within(treemapSection).getByTestId("treemap-meta").textContent).toContain("1h 25m");

    await within(sankeySection).findByTestId("sankey-chart-fallback");
    // When canvas fallback forces the table visible, no inert "Show flow table" toggle is rendered
    expect(within(sankeySection).queryByRole("button", { name: "Show flow table" })).toBeNull();
    const flowTable = await within(sankeySection).findByRole("table", {
      name: "Accessible Sankey flow table",
    });
    expect(flowTable.textContent).toContain("Unattributed");
    expect(flowTable.textContent).toContain("Other (3 tools)");
    expect(sankeySection.textContent).not.toContain("Atlas private");
    expect(sankeySection.textContent).not.toContain("Private retro note");

    // Keyboard pills include Unattributed and Other -> inspect Other grouped list -> Expand all 3 tools clears stale Other selection cleanly!
    const pathBar = within(sankeySection).getByRole("group", { name: "Highlight a Sankey path" });
    expect(within(pathBar).getByRole("button", { name: /Unattributed/ })).toBeDefined();
    fireEvent.click(within(pathBar).getByRole("button", { name: /Other \(3 tools\)/ }));
    expect(within(sankeySection).getByTestId("sankey-grouped-tools-list").textContent).toContain(
      "Dense Tool 9",
    );
    fireEvent.click(within(sankeySection).getByRole("button", { name: "Expand all 3 tools" }));
    expect(flowTable.textContent).toContain("Dense Tool 9");
    expect(within(sankeySection).queryByTestId("sankey-selection-detail")).toBeNull();

    // Selecting a tail tool and collapsing Other clears stale selection cleanly
    fireEvent.click(within(pathBar).getByRole("button", { name: /Dense Tool 9/ }));
    expect(
      within(sankeySection).getByRole("region", { name: "Tool path: Dense Tool 9" }),
    ).toBeDefined();
    fireEvent.click(within(sankeySection).getByRole("button", { name: "Collapse Other flows" }));
    expect(within(sankeySection).queryByTestId("sankey-selection-detail")).toBeNull();

    // Re-expand Other, trace a specific flow row in the table, then trace Code Studio across categories -> Open in Day view -> Back restores!
    fireEvent.click(within(sankeySection).getByRole("button", { name: "Expand Other (3 tools)" }));
    const unattrRow = within(flowTable)
      .getAllByRole("row")
      .find((r) => r.textContent?.includes("Unattributed"));
    expect(unattrRow).toBeDefined();
    if (unattrRow !== undefined) {
      fireEvent.click(within(unattrRow).getByRole("button", { name: "Trace path" }));
      expect(
        within(sankeySection).getByRole("region", {
          name: "Selected week → Meeting → Unattributed",
        }),
      ).toBeDefined();
    }

    fireEvent.click(within(pathBar).getByRole("button", { name: /Code Studio/ }));
    const detail = within(sankeySection).getByRole("region", { name: "Tool path: Code Studio" });
    expect(detail.textContent).toContain("25m");

    const openButtons = within(detail).getAllByRole("button", { name: "Open in Day view" });
    expect(openButtons.length).toBeGreaterThan(0);
    if (openButtons[0] !== undefined) {
      fireEvent.click(openButtons[0]);
    }
    const backBanner = await screen.findByTestId("back-to-report-banner");
    fireEvent.click(within(backBanner).getByRole("button", { name: "← Back to report" }));

    await waitFor(() => {
      const restored = screen.getByRole("region", {
        name: "How did time divide across categories and tools?",
      });
      expect(
        within(restored).getByRole("region", { name: "Tool path: Code Studio" }).textContent,
      ).toContain("25m");
      expect(
        within(restored).getByRole("button", { name: "Collapse Other flows" }),
      ).toBeDefined();
    });
  });

  it("renders explicit empty state for ranges without active flows", async () => {
    window.history.replaceState(null, "", "/?view=reports&date=2026-03-09&device=workstation-alpha#all");
    render(<App client={createDayspliceClient(createSankeyTransport({ empty: true }))} />);

    const sankeySection = await screen.findByRole("region", {
      name: "How did time divide across categories and tools?",
    });
    expect(within(sankeySection).getByTestId("sankey-empty-state").textContent).toContain(
      "No active category-to-tool flows",
    );
  });
});
