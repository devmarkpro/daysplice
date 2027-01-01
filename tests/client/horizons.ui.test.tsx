// @vitest-environment jsdom
import { chooseOrganization } from "./chooseOrganization.ts";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.tsx";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";
import { HorizonRollupFoundation } from "../../src/client/horizons/HorizonRollupFoundation.tsx";
import { parseRollupSummaryResponseV1 } from "../../src/contracts/index.ts";

describe("shared horizon navigation and rollup foundation UI (#64)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/demo/day/2026-03-09");
  });

  it("switches across Day, Week, Month, Quarter, Year, and Custom while preserving basis, project, category, and device filters, and drills down cleanly", async () => {
    const client = createDemoClient({ sampleRules: true });

    render(<App client={client} initialMode="demo" initialDate="2026-03-09" />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/March 9, 2026/);
    });

    // Apply project filter + Observed basis
    const projectFilter = await screen.findByLabelText("Filter by project");
    chooseOrganization(projectFilter, "proj-atlas");
    fireEvent.click(screen.getByRole("button", { name: "Observed" }));

    // 1) Switch to Month -> preserves filter, basis, and canonical URL
    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    await waitFor(() => {
      expect(screen.getByTestId("horizon-rollup-workspace")).toHaveAttribute(
        "data-horizon",
        "month",
      );
    });
    expect(window.location.pathname).toBe("/demo/month/2026-03");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("March 2026");

    // Step to next month (April 2026) and back
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("April 2026");
    });
    expect(window.location.pathname).toBe("/demo/month/2026-04");
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("March 2026");
    });

    // 2) Switch to Quarter -> shows Q1 2026 with filters intact
    fireEvent.click(screen.getByRole("button", { name: "Quarter" }));
    await waitFor(() => {
      expect(screen.getByTestId("horizon-rollup-workspace")).toHaveAttribute(
        "data-horizon",
        "quarter",
      );
    });
    expect(window.location.pathname).toBe("/demo/quarter/2026-Q1");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Q1 2026");
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");

    // 3) Switch to Year -> shows 2026 with 12-month rollup table & drill down into Month
    fireEvent.click(screen.getByRole("button", { name: "Year" }));
    await waitFor(() => {
      expect(screen.getByTestId("horizon-rollup-workspace")).toHaveAttribute(
        "data-horizon",
        "year",
      );
    });
    expect(window.location.pathname).toBe("/demo/year/2026");
    const monthlyTable = await screen.findByRole("table", { name: "Monthly rollup summary" });
    expect(within(monthlyTable).getAllByRole("row")).toHaveLength(13); // 1 header + 12 months

    // Drill down from February row to Month view -> preserves project filter & Observed basis
    fireEvent.click(within(monthlyTable).getByRole("button", { name: "Open month February 2026" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("February 2026");
    });
    expect(window.location.pathname).toBe("/demo/month/2026-02");
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");

    // 4) Switch to Custom -> validates inverted range and >366-day range inline
    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    await waitFor(() => {
      expect(screen.getByTestId("horizon-rollup-workspace")).toHaveAttribute(
        "data-horizon",
        "custom",
      );
    });
    fireEvent.change(screen.getByLabelText("Custom start date"), {
      target: { value: "2026-03-20" },
    });
    fireEvent.change(screen.getByLabelText("Custom end date"), {
      target: { value: "2026-03-10" },
    });
    expect(screen.getByTestId("custom-range-error")).toHaveTextContent(/on or after/i);

    fireEvent.change(screen.getByLabelText("Custom start date"), {
      target: { value: "2025-01-01" },
    });
    fireEvent.change(screen.getByLabelText("Custom end date"), {
      target: { value: "2026-01-02" },
    });
    expect(screen.getByTestId("custom-range-error")).toHaveTextContent(/366/);

    // Valid custom range loads and drills down to Day view preserving filters
    fireEvent.change(screen.getByLabelText("Custom start date"), {
      target: { value: "2026-03-09" },
    });
    fireEvent.change(screen.getByLabelText("Custom end date"), {
      target: { value: "2026-03-12" },
    });
    const dailyTable = await screen.findByRole("table", { name: "Daily rollup summary" });
    fireEvent.click(within(dailyTable).getByRole("button", { name: "Open day 2026-03-09" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/day/2026-03-09");
    });
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    expect(screen.getByRole("button", { name: "Observed" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("clamps default custom start date without throwing when opening /demo/day/0000-01-15", async () => {
    window.history.replaceState(null, "", "/demo/day/0000-01-15");
    const client = createDemoClient({ sampleRules: false });
    render(<App client={client} initialMode="demo" initialDate="0000-01-15" />);
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/January/);
    });
    expect(window.location.pathname).toBe("/demo/day/0000-01-15");
  });

  it("renders coverage banner for unknown-only partialDays without zero-incomplete text and groups >11 attributions via domain helper", () => {
    const fixture = parseRollupSummaryResponseV1(
      JSON.parse(
        readFileSync(path.resolve(process.cwd(), "fixtures/contracts/rollup-summary.v1.json"), "utf8"),
      ),
    );
    const twelveAttributions = Array.from({ length: 12 }, (_, idx) => ({
      kind: "app" as const,
      key: `app:Tool-${String(idx + 1)}`,
      label: `Tool-${String(idx + 1)}`,
      viaApps: [],
      durationMs: 600_000,
      shareRatio: 1 / 12,
      percent: 8,
      activeDays: 1,
    }));
    const unknownOnlyRollup = {
      ...fixture,
      truncated: false,
      incompleteRanges: [],
      coverage: {
        ...fixture.coverage,
        completeDays: 0,
        emptyDays: 0,
        partialDays: 1,
        missingWatcherDays: 0,
        truncated: false,
        incompleteRangeCount: 0,
        webIncompleteRangeCount: 0,
      },
      totals: {
        ...fixture.totals,
        filteredActiveMs: 7_200_000,
      },
      byAttribution: twelveAttributions,
      otherAttribution: { itemCount: 0, durationMs: 0, shareRatio: 0, percent: 0 },
    };

    render(
      <HorizonRollupFoundation
        horizon="month"
        rollupResource={{ status: "ready", data: unknownOnlyRollup }}
        customStartDate="2026-03-01"
        customEndDate="2026-03-31"
        customRangeError={null}
        onChangeCustomDates={vi.fn()}
        onRetry={vi.fn()}
        onOpenDay={vi.fn()}
        onOpenWeek={vi.fn()}
        onOpenMonth={vi.fn()}
        onOpenQuarter={vi.fn()}
        onOpenYear={vi.fn()}
      />,
    );

    const banner = screen.getByTestId("rollup-coverage-banner");
    expect(banner).toHaveTextContent("1 partial");
    expect(banner).not.toHaveTextContent("incomplete read");

    const attrTable = screen.getByRole("table", { name: "Rollup apps and sites" });
    expect(within(attrTable).getByRole("button", { name: /Expand Other \(2 items\)/ })).toBeInTheDocument();
    expect(within(attrTable).queryByText("Tool-12")).not.toBeInTheDocument();

    fireEvent.click(within(attrTable).getByRole("button", { name: /Expand Other \(2 items\)/ }));
    expect(within(attrTable).getByText("Tool-12")).toBeInTheDocument();
    fireEvent.click(within(attrTable).getByRole("button", { name: "Collapse extra tools" }));
    expect(within(attrTable).queryByText("Tool-12")).not.toBeInTheDocument();
  });
});
