// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "../../src/client/App.tsx";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";

describe("Monthly view calendar, daily stacked trend, keyboard navigation, and drill-down (#65)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/demo/month/2026-03");
  });

  it("renders Monday-Sunday calendar grid, weekly subtotals, DST chip, Color by Category/Project, Table only toggle, keyboard arrow navigation, and Day/Week drill-down with Back banner", async () => {
    const client = createDemoClient({ sampleRules: true });
    render(<App client={client} initialMode="demo" initialDate="2026-03-09" initialRangeView="month" />);

    const calendarSection = await screen.findByTestId("month-calendar-section");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("March 2026");

    // DST 23h spring-forward chip for America/New_York 2026-03-08
    expect(screen.getByTestId("month-dst-chip")).toHaveTextContent("23h DST day (2026-03-08)");

    // All 31 calendar day cells rendered inside role="grid"
    const grid = within(calendarSection).getByRole("grid", { name: "Monthly activity calendar" });
    expect(within(grid).getByTestId("month-day-cell-2026-03-01")).toBeInTheDocument();
    expect(within(grid).getByTestId("month-day-cell-2026-03-31")).toBeInTheDocument();

    // Daily stacked trend renders 31 bars synced with Selected Day Inspector
    const trendSection = screen.getByTestId("month-daily-trend-section");
    const bar10 = within(trendSection).getByTestId("month-trend-bar-2026-03-10");
    fireEvent.click(bar10);
    expect(screen.getByTestId("month-day-inspector")).toHaveTextContent("2026-03-10");
    expect(screen.getByTestId("month-day-cell-2026-03-10")).toHaveAttribute("data-selected", "true");

    // Keyboard arrow navigation across calendar cells (ArrowRight -> Mar 11, ArrowDown -> Mar 18, Home -> Mar 16)
    const mar10Cell = screen.getByTestId("month-day-cell-2026-03-10");
    mar10Cell.focus();
    fireEvent.keyDown(mar10Cell, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByTestId("month-day-cell-2026-03-11"));
    expect(screen.getByTestId("month-day-inspector")).toHaveTextContent("2026-03-11");

    fireEvent.keyDown(screen.getByTestId("month-day-cell-2026-03-11"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByTestId("month-day-cell-2026-03-18"));
    expect(screen.getByTestId("month-day-inspector")).toHaveTextContent("2026-03-18");

    fireEvent.keyDown(screen.getByTestId("month-day-cell-2026-03-18"), { key: "Home" });
    expect(document.activeElement).toBe(screen.getByTestId("month-day-cell-2026-03-16"));

    fireEvent.keyDown(screen.getByTestId("month-day-cell-2026-03-16"), { key: "End" });
    expect(document.activeElement).toBe(screen.getByTestId("month-day-cell-2026-03-22"));

    fireEvent.keyDown(screen.getByTestId("month-day-cell-2026-03-22"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(screen.getByTestId("month-day-cell-2026-03-15"));

    fireEvent.keyDown(screen.getByTestId("month-day-cell-2026-03-15"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByTestId("month-day-cell-2026-03-14"));

    fireEvent.keyDown(screen.getByTestId("month-day-cell-2026-03-14"), { key: "PageUp" });
    expect(document.activeElement).toBe(screen.getByTestId("month-day-cell-2026-03-01"));

    fireEvent.keyDown(screen.getByTestId("month-day-cell-2026-03-01"), { key: "PageDown" });
    expect(document.activeElement).toBe(screen.getByTestId("month-day-cell-2026-03-31"));

    // Out-of-range month picker values (0001-12, 9999-01) are ignored cleanly
    fireEvent.change(screen.getByLabelText("Jump to month"), { target: { value: "0001-12" } });
    expect(window.location.pathname).toBe("/demo/month/2026-03");
    fireEvent.change(screen.getByLabelText("Jump to month"), { target: { value: "9999-01" } });
    expect(window.location.pathname).toBe("/demo/month/2026-03");

    // Color by Project switches trend subtitle & legend cleanly
    const colorKeyGroup = screen.getByRole("group", { name: "Month color key" });
    fireEvent.click(within(colorKeyGroup).getByRole("button", { name: "Project" }));
    expect(trendSection).toHaveTextContent(/by project/i);

    // Table only mode hides visual calendar/trend while preserving semantic table
    const displayGroup = screen.getByRole("group", { name: "Month display mode" });
    fireEvent.click(within(displayGroup).getByRole("button", { name: "Table only" }));
    expect(screen.queryByTestId("month-calendar-section")).not.toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Daily rollup summary" })).toBeInTheDocument();
    fireEvent.click(within(displayGroup).getByRole("button", { name: "Calendar + trend" }));
    expect(screen.getByTestId("month-calendar-section")).toBeInTheDocument();

    // Apply project filter + Observed basis, drill down to Day, verify Back to March 2026 banner restores Month & filters
    fireEvent.change(screen.getByLabelText("Filter by project"), { target: { value: "proj-atlas" } });
    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    await waitFor(() => {
      expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
    });

    fireEvent.click(screen.getByTestId("month-day-cell-2026-03-09"));
    fireEvent.click(
      within(screen.getByTestId("month-day-inspector")).getByRole("button", {
        name: "Open day in Day view",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/day/2026-03-09");
    });
    const backBanner = screen.getByTestId("back-to-horizon-banner");
    expect(backBanner).toHaveTextContent("March 2026");
    expect(screen.getByLabelText("Filter by project")).toHaveValue("proj-atlas");
    expect(screen.getByRole("button", { name: "Observed" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(within(backBanner).getByRole("button", { name: "← Back to March 2026" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/month/2026-03");
    });
    expect(screen.getByTestId("month-calendar-section")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by project")).toHaveValue("proj-atlas");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");

    // Jump directly to leap-year February 2024 via Month picker -> 29 day cells
    fireEvent.change(screen.getByLabelText("Jump to month"), { target: { value: "2024-02" } });
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("February 2024");
    });
    expect(screen.getByTestId("month-day-cell-2024-02-29")).toBeInTheDocument();
    expect(screen.queryByTestId("month-day-cell-2024-02-30")).not.toBeInTheDocument();

    // Drilling into Day and then switching via top nav to Quarter -> Day clears stale horizon return banner
    fireEvent.click(screen.getByTestId("month-day-cell-2024-02-29"));
    fireEvent.click(
      within(screen.getByTestId("month-day-inspector")).getByRole("button", {
        name: "Open day in Day view",
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId("back-to-horizon-banner")).toHaveTextContent("February 2024");
    });
    fireEvent.click(screen.getByRole("button", { name: "Quarter" }));
    await waitFor(() => {
      expect(screen.getByTestId("horizon-rollup-workspace")).toHaveAttribute(
        "data-horizon",
        "quarter",
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/day/2024-02-29");
    });
    expect(screen.queryByTestId("back-to-horizon-banner")).not.toBeInTheDocument();
  });
});
