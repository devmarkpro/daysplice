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
import { createMockReportTransport, DEFAULT_MOCK_REPORT_DEVICE } from "../helpers/mockReportTransport.ts";
import { afkEvt, winEvt } from "../helpers/reportFixtures.ts";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const SECTION_NAME = "How do your tools connect?";

function at(time: string): string {
  return `2026-03-09T${time}:00.000Z`;
}

/**
 * Editor and Terminal alternate with a two-minute Chat visit, Notes stands alone after a break,
 * and a manual entry without a tool sits between two captures.
 */
interface GraphTransportOptions {
  readonly empty?: boolean;
  /** Puts idle time between every capture, so no two tools are directly linked. */
  readonly separated?: boolean;
  readonly incomplete?: boolean;
}

function createGraphTransport(options?: GraphTransportOptions) {
  const device = DEFAULT_MOCK_REPORT_DEVICE;
  const categories = createDefaultGlobalCategories();
  const wOpt = { deviceId: device.deviceId, bucketId: device.windowBucketId ?? "" };
  const aOpt = { deviceId: device.deviceId, bucketId: device.afkBucketId ?? "" };
  const windows: [string, string, string][] = options?.separated === true ? [
    ["Code Studio", "09:00", "09:20"],
    ["Terminal", "09:30", "09:40"],
    ["Notes", "11:30", "11:50"],
  ] : [
    ["Code Studio", "09:00", "09:20"],
    ["Terminal", "09:20", "09:25"],
    ["Code Studio", "09:25", "09:40"],
    ["Team Chat", "09:40", "09:42"],
    ["Code Studio", "09:42", "10:00"],
    ["Terminal", "10:00", "10:10"],
    ["Notes", "11:30", "11:50"],
  ];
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
        : windows.map(([app, start, end], index) =>
            winEvt(`g-${String(index)}`, at(start), at(end), app, { ...wOpt, title: "Atlas private" }),
          ),
    idleEvents:
      options?.empty === true
        ? []
        : [
            afkEvt("ga1", at("09:00"), at("10:10"), "not-afk", aOpt),
            afkEvt("ga2", at("11:30"), at("11:50"), "not-afk", aOpt),
            ...(options?.separated === true ? [afkEvt("ga3", at("09:20"), at("09:30"), "afk", aOpt)] : []),
          ],
    rules: [
      {
        id: "rg1",
        name: "Atlas Dev",
        enabled: true,
        priority: 0,
        matchMode: "all",
        conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
        projectId: null,
        categoryId: "cat-development",
      },
    ],
  });
  const manual: SavedTimelineEntry = {
    id: "m-graph",
    deviceId: device.deviceId,
    kind: "manual",
    start: at("12:00"),
    end: at("12:15"),
    label: "Planning",
    note: "Private planning note",
    projectId: null,
    categoryId: "cat-meeting",
    hiddenSpanId: null,
    sourceAnchors: [],
    createdAt: "2026-03-09T12:30:00.000Z",
    updatedAt: "2026-03-09T12:30:00.000Z",
  };
  const edited = reconstructEditedTimeline({
    deviceId: device.deviceId,
    observed,
    entries: options?.empty === true ? [] : [manual],
    hiddenSpans: [],
    fieldOverrides: [],
  });
  const incompleteRanges =
    options?.incomplete === true
      ? [
          {
            watcher: "window" as const,
            bucketId: device.windowBucketId ?? "",
            reason: "limit-saturated" as const,
            start: at("10:10"),
            end: at("10:20"),
          },
        ]
      : [];
  return createMockReportTransport({
    device,
    observed,
    edited,
    projects: [],
    categories,
    truncated: incompleteRanges.length > 0,
    incompleteRanges,
  }).transport;
}

async function openGraph(options?: GraphTransportOptions) {
  window.history.replaceState(null, "", "/?view=reports&date=2026-03-09&device=workstation-alpha#graph");
  render(<App client={createDayspliceClient(createGraphTransport(options))} />);
  return screen.findByRole("region", { name: SECTION_NAME });
}

describe("ReportGraphSection UI (#123)", () => {
  it("summarizes tools and switches, keeps the tables available without a canvas and reconciles manual time", async () => {
    const section = await openGraph();

    expect(within(section).getByTestId("graph-summary").textContent).toBe(
      "Edited · 4 tools · 5 switches across 2 pairs · 1 group",
    );
    expect(within(section).getByTestId("graph-unattributed").textContent).toContain("15m of manual time");
    await within(section).findByTestId("graph-canvas-fallback");
    expect(within(section).queryByRole("button", { name: "Show tables" })).toBeNull();

    const tools = within(section).getByTestId("graph-tools-table");
    const rows = within(tools).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.querySelector("th")?.textContent)).toEqual([
      "Code Studio",
      "Notes",
      "Terminal",
      "Team Chat",
    ]);
    const codeStudio = rows[0];
    expect(codeStudio?.textContent).toContain("53m");
    expect(codeStudio?.textContent).toContain("5 (3, 2)");

    const switches = within(section).getByTestId("graph-switches-table");
    expect(within(switches).getAllByRole("row")).toHaveLength(3);
    expect(switches.textContent).toContain("Code Studio ⇄ Terminal");
    expect(section.textContent).not.toContain("Atlas private");
    expect(section.textContent).not.toContain("Private planning note");
  });

  it("selects a tool, shows its neighbors and intervals, and cites the quick visit neutrally", async () => {
    const section = await openGraph();
    const insights = within(section).getByTestId("graph-insights");
    expect(insights.textContent).toContain("From Code Studio into Team Chat and back within 3 min, 1 time.");
    expect(insights.textContent).toContain("1 tool (20m) had no direct switch, such as Notes.");
    expect(section.textContent?.toLowerCase()).not.toContain("distraction");

    fireEvent.click(within(within(section).getByTestId("graph-tools-table")).getByRole("button", { name: "Code Studio" }));
    const inspector = within(section).getByTestId("graph-inspector");
    expect(within(inspector).getByRole("heading", { name: "Code Studio" })).toBeDefined();
    expect(inspector.textContent).toContain("5 with 2 tools");
    expect(inspector.textContent).toContain("Development");
    const neighbors = within(inspector).getAllByRole("button", { name: /switches, .* out and .* in/ });
    expect(neighbors.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Terminal: 3 switches, 2 out and 1 in",
      "Team Chat: 2 switches, 1 out and 1 in",
    ]);
    const intervals = within(section).getByRole("region", { name: "Intervals behind Code Studio" });
    expect(within(intervals).getAllByRole("button", { name: "Open in Day view" })).toHaveLength(3);

    fireEvent.click(within(within(section).getByTestId("graph-switches-table")).getByRole("button", { name: "Code Studio ⇄ Terminal" }));
    expect(within(section).getByTestId("graph-inspector").textContent).toContain("Direct switches between two tools");
  });

  it("opens a local graph and states what the limits hide", async () => {
    const section = await openGraph();
    fireEvent.change(within(section).getByLabelText("Find a tool"), { target: { value: "team" } });
    fireEvent.click(within(within(section).getByRole("list", { name: "Matching tools" })).getByRole("button", { name: "Team Chat" }));
    fireEvent.click(within(within(section).getByRole("group", { name: "Local graph" })).getByRole("button", { name: "1 step" }));

    const note = within(section).getByTestId("graph-hidden-note");
    expect(note.textContent).toContain("Local graph: 1 step from Team Chat.");
    expect(note.textContent).toContain("Showing 2 tools of 4. 2 tools (35m) are hidden. 1 line is hidden.");
    fireEvent.click(within(note).getByRole("button", { name: "Show whole graph" }));
    expect(within(section).queryByTestId("graph-hidden-note")).toBeNull();

    fireEvent.change(within(section).getByLabelText("Minimum switches per line"), { target: { value: "3" } });
    fireEvent.click(within(section).getByRole("button", { name: "Only linked tools" }));
    expect(within(section).getByTestId("graph-hidden-note").textContent).toContain(
      "Showing 3 tools of 4. 1 tool (20m) is hidden. 1 line is hidden.",
    );
    // The tables keep describing the whole range.
    expect(within(within(section).getByTestId("graph-tools-table")).getAllByRole("row")).toHaveLength(5);
  });

  it("restores the selection, local graph and limits after Back to report", async () => {
    const section = await openGraph();
    fireEvent.click(within(within(section).getByTestId("graph-tools-table")).getByRole("button", { name: "Terminal" }));
    fireEvent.click(within(within(section).getByRole("group", { name: "Local graph" })).getByRole("button", { name: "2 steps" }));
    fireEvent.change(within(section).getByLabelText("Tools shown"), { target: { value: "25" } });
    fireEvent.click(within(section).getByRole("button", { name: "Projects" }));

    const intervals = within(section).getByRole("region", { name: "Intervals behind Terminal" });
    const [open] = within(intervals).getAllByRole("button", { name: "Open in Day view" });
    if (open !== undefined) fireEvent.click(open);
    const back = await screen.findByTestId("back-to-report-banner");
    fireEvent.click(within(back).getByRole("button", { name: "← Back to report" }));

    await waitFor(() => {
      const restored = screen.getByRole("region", { name: SECTION_NAME });
      expect(within(restored).getByTestId("graph-inspector").textContent).toContain("Terminal");
      const local = within(restored).getByRole("group", { name: "Local graph" });
      expect(within(local).getByRole("button", { name: "2 steps" }).getAttribute("aria-pressed")).toBe("true");
      expect((within(restored).getByLabelText("Tools shown") as HTMLSelectElement).value).toBe("25");
      expect(within(restored).getByRole("button", { name: "Projects" }).getAttribute("aria-pressed")).toBe("true");
    });
  });

  it("explains an empty range", async () => {
    const section = await openGraph({ empty: true });
    expect(within(section).getByTestId("graph-empty-state").textContent).toContain(
      "No app or website activity matches this range and filter.",
    );
  });

  it("rebuilds from the same report for Observed and keeps manual time out of it", async () => {
    await openGraph();
    fireEvent.click(screen.getByRole("button", { name: "Observed" }));

    await waitFor(() => {
      const observed = screen.getByRole("region", { name: SECTION_NAME });
      expect(within(observed).getByTestId("graph-summary").textContent).toBe(
        "Observed · 4 tools · 5 switches across 2 pairs · 1 group",
      );
      expect(within(observed).queryByTestId("graph-unattributed")).toBeNull();
    });
  });

  it("shows project and category layers and reaches a category from the keyboard", async () => {
    const section = await openGraph();
    const colors = within(section).getByRole("list", { name: "Tool colors" });
    expect(colors.textContent).toContain("Tools take the color of the category with most of their time:");
    expect(colors.textContent).toContain("Development");

    fireEvent.click(within(within(section).getByTestId("graph-tools-table")).getByRole("button", { name: "Code Studio" }));
    const inspector = within(section).getByTestId("graph-inspector");
    fireEvent.click(within(inspector).getByRole("button", { name: /Development/ }));
    const category = within(section).getByTestId("graph-inspector");
    expect(within(category).getByRole("heading", { name: "Development" })).toBeDefined();
    expect(within(category).getByTestId("graph-hidden-layer").textContent).toBe(
      "Turn on Categories to see it in the graph and open its local graph.",
    );
    expect(within(category).queryByRole("group", { name: "Local graph" })).toBeNull();

    fireEvent.click(within(section).getByRole("button", { name: "Categories" }));
    const legend = within(section).getByRole("list", { name: "Graph legend" });
    expect(legend.textContent).toContain("Category");
    expect(legend.textContent).toContain("Assigned time");
    const local = within(within(section).getByTestId("graph-inspector")).getByRole("group", { name: "Local graph" });
    fireEvent.click(within(local).getByRole("button", { name: "1 step" }));
    expect(within(section).getByTestId("graph-hidden-note").textContent).toContain(
      "Local graph: 1 step from Development. Showing 1 tool of 4.",
    );
  });

  it("explains a pair with the switches in each direction and the intervals on both sides", async () => {
    const section = await openGraph();
    fireEvent.click(within(within(section).getByTestId("graph-switches-table")).getByRole("button", { name: "Code Studio ⇄ Team Chat" }));
    const facts = within(section).getByTestId("graph-inspector").querySelector("dl");
    expect(facts?.textContent).toBe("Switches2Code Studio → Team Chat1Team Chat → Code Studio1Quick visits0 into Code Studio, 1 into Team Chat");
    const intervals = within(section).getByRole("region", { name: "Intervals behind Code Studio ⇄ Team Chat" });
    expect(within(intervals).getAllByRole("row").length).toBeGreaterThanOrEqual(4);
  });

  it("selects an insight's subject and cites the same numbers as the tables", async () => {
    const section = await openGraph();
    const insights = within(section).getByTestId("graph-insights");
    const pair = within(insights).getByRole("button", { name: /Code Studio ⇄ Terminal/ });
    expect(pair.textContent).toBe("Code Studio ⇄ Terminal: 3 switches, 2 from Code Studio and 1 from Terminal.");
    const row = within(within(section).getByTestId("graph-switches-table")).getByRole("button", { name: "Code Studio ⇄ Terminal" }).closest("tr");
    expect(row?.textContent).toContain("3");
    expect(row?.textContent).toContain("2 Code Studio → Terminal, 1 back");

    fireEvent.click(pair);
    expect(pair.getAttribute("aria-pressed")).toBe("true");
    expect(within(section).getByTestId("graph-inspector").textContent).toContain("Direct switches between two tools");
  });

  it("says when no tools are linked and when part of the range couldn't be read", async () => {
    const separated = await openGraph({ separated: true });
    expect(within(separated).getByTestId("graph-no-switches").textContent).toContain("No direct switches in this range.");
    cleanup();
    window.history.replaceState(null, "", "/");

    const incomplete = await openGraph({ incomplete: true });
    expect(within(incomplete).getByRole("note").textContent).toBe(
      "Part of this range couldn't be read, so switches next to those gaps are missing.",
    );
  });
});
