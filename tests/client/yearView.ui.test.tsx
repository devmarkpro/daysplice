// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "../../src/client/App.tsx";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";

describe("Yearly view 4-quarter overview, 12-month stacked trend, 52/53-week heatmap, and drill-down (#67)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/demo/year/2026");
  });

  it("renders 4 quarters, 12-month trend with keyboard nav, 365-day heatmap with keyboard nav, leap-year 2024 jump, loading-persistent switches, and Quarter/Month/Week/Day drill-downs", async () => {
    const client = createDemoClient({ sampleRules: true });
    render(<App client={client} initialMode="demo" initialDate="2026-03-09" initialRangeView="year" />);

    const quartersSection = await screen.findByTestId("year-quarters-section");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("2026");
    expect(screen.getByTestId("year-dst-chip")).toHaveTextContent("2 DST days (23h / 25h)");

    // 4 quarterly cards rendered
    for (const q of ["2026-Q1", "2026-Q2", "2026-Q3", "2026-Q4"]) {
      expect(within(quartersSection).getByTestId(`year-quarter-card-${q}`)).toBeInTheDocument();
    }

    // 12-month stacked trend keyboard navigation (ArrowRight, ArrowLeft, Home, End, clamping)
    const marBar = screen.getByTestId("year-month-bar-2026-03");
    fireEvent.click(marBar);
    expect(screen.getByTestId("year-month-inspector")).toHaveTextContent("March 2026");
    marBar.focus();
    fireEvent.keyDown(marBar, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByTestId("year-month-bar-2026-04"));
    expect(screen.getByTestId("year-month-inspector")).toHaveTextContent("April 2026");
    fireEvent.keyDown(screen.getByTestId("year-month-bar-2026-04"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByTestId("year-month-bar-2026-03"));
    fireEvent.keyDown(screen.getByTestId("year-month-bar-2026-03"), { key: "Home" });
    expect(document.activeElement).toBe(screen.getByTestId("year-month-bar-2026-01"));
    fireEvent.keyDown(screen.getByTestId("year-month-bar-2026-01"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByTestId("year-month-bar-2026-01"));
    fireEvent.keyDown(screen.getByTestId("year-month-bar-2026-01"), { key: "End" });
    expect(document.activeElement).toBe(screen.getByTestId("year-month-bar-2026-12"));
    fireEvent.keyDown(screen.getByTestId("year-month-bar-2026-12"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByTestId("year-month-bar-2026-12"));

    // 365-day heatmap keyboard navigation (ArrowDown/Up ±1d, ArrowRight/Left ±7d, Home/End, clamping)
    const mar09Cell = screen.getByTestId("year-heatmap-day-2026-03-09");
    fireEvent.click(mar09Cell);
    expect(screen.getByTestId("year-heatmap-day-strip")).toHaveTextContent("2026-03-09");
    mar09Cell.focus();
    fireEvent.keyDown(mar09Cell, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByTestId("year-heatmap-day-2026-03-10"));
    fireEvent.keyDown(screen.getByTestId("year-heatmap-day-2026-03-10"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(screen.getByTestId("year-heatmap-day-2026-03-09"));
    fireEvent.keyDown(screen.getByTestId("year-heatmap-day-2026-03-09"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByTestId("year-heatmap-day-2026-03-16"));
    fireEvent.keyDown(screen.getByTestId("year-heatmap-day-2026-03-16"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByTestId("year-heatmap-day-2026-03-09"));
    fireEvent.keyDown(screen.getByTestId("year-heatmap-day-2026-03-09"), { key: "Home" });
    expect(document.activeElement).toBe(screen.getByTestId("year-heatmap-day-2026-01-01"));
    fireEvent.keyDown(screen.getByTestId("year-heatmap-day-2026-01-01"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(screen.getByTestId("year-heatmap-day-2026-01-01"));
    fireEvent.keyDown(screen.getByTestId("year-heatmap-day-2026-01-01"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByTestId("year-heatmap-day-2026-01-01"));
    fireEvent.keyDown(screen.getByTestId("year-heatmap-day-2026-01-01"), { key: "End" });
    expect(document.activeElement).toBe(screen.getByTestId("year-heatmap-day-2026-12-31"));
    fireEvent.keyDown(screen.getByTestId("year-heatmap-day-2026-12-31"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByTestId("year-heatmap-day-2026-12-31"));
    fireEvent.keyDown(screen.getByTestId("year-heatmap-day-2026-12-31"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByTestId("year-heatmap-day-2026-12-31"));

    // Presentation choices (Project + Table only) persist across basis reload
    fireEvent.click(
      within(screen.getByRole("group", { name: "Year color key" })).getByRole("button", {
        name: "Project",
      }),
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "Year display mode" })).getByRole("button", {
        name: "Table only",
      }),
    );
    expect(screen.queryByTestId("year-quarters-section")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    await waitFor(() => {
      expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
    });
    expect(screen.queryByTestId("year-quarters-section")).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Year color key" })).getByRole("button", {
        name: "Project",
      }),
    ).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(
      within(screen.getByRole("group", { name: "Year display mode" })).getByRole("button", {
        name: "Charts + table",
      }),
    );
    expect(screen.getByTestId("year-quarters-section")).toBeInTheDocument();

    // Apply filter, drill down from heatmap day strip -> Day view, return via Back to 2026 banner
    fireEvent.change(screen.getByLabelText("Filter by project"), { target: { value: "proj-atlas" } });
    fireEvent.click(await screen.findByTestId("year-heatmap-day-2026-03-09"));
    fireEvent.click(
      within(screen.getByTestId("year-heatmap-day-strip")).getByRole("button", {
        name: "Open day",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/day/2026-03-09");
    });
    const backBanner = screen.getByTestId("back-to-horizon-banner");
    expect(backBanner).toHaveTextContent("2026");
    fireEvent.click(within(backBanner).getByRole("button", { name: /← Back to 2026/ }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/year/2026");
    });
    expect(screen.getByLabelText("Filter by project")).toHaveValue("proj-atlas");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");

    // Also drill down from heatmap day strip -> Week view and return via Back banner
    fireEvent.click(await screen.findByTestId("year-heatmap-day-2026-03-09"));
    fireEvent.click(
      within(screen.getByTestId("year-heatmap-day-strip")).getByRole("button", {
        name: "Open week",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/week/2026-03-09");
    });
    const weekBackBanner = screen.getByTestId("back-to-horizon-banner");
    expect(weekBackBanner).toHaveTextContent("2026");
    fireEvent.click(within(weekBackBanner).getByRole("button", { name: /← Back to 2026/ }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/year/2026");
    });

    // Drill down from Selected Month Inspector -> Month view, then navigate back to Year
    fireEvent.click(await screen.findByTestId("year-month-bar-2026-03"));
    fireEvent.click(
      within(screen.getByTestId("year-month-inspector")).getByRole("button", {
        name: "Open first week",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/week/2026-03-01");
    });
    fireEvent.click(
      within(screen.getByTestId("back-to-horizon-banner")).getByRole("button", {
        name: /← Back to 2026/,
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/year/2026");
    });

    fireEvent.click(await screen.findByTestId("year-month-bar-2026-03"));
    fireEvent.click(
      within(screen.getByTestId("year-month-inspector")).getByRole("button", {
        name: "Open month in Month view",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/month/2026-03");
    });
    expect(screen.getByLabelText("Filter by project")).toHaveValue("proj-atlas");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
    fireEvent.click(
      within(screen.getByRole("group", { name: "Calendar range" })).getByRole("button", {
        name: "Year",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/year/2026");
    });

    // Reject non-4-digit / out-of-range year inputs and jump cleanly to leap-year 2024 (366 days)
    const yearInput = screen.getByLabelText("Jump to year");
    for (const bad of ["0001", "2e3", "9999"]) {
      fireEvent.change(yearInput, { target: { value: bad } });
      fireEvent.click(screen.getByRole("button", { name: "Go" }));
      expect(window.location.pathname).toBe("/demo/year/2026");
    }
    fireEvent.change(yearInput, { target: { value: "2024" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("2024");
    });
    expect(screen.getByTestId("year-leap-chip")).toHaveTextContent("366-day leap year");
    expect(screen.getByTestId("year-heatmap-day-2024-02-29")).toBeInTheDocument();

    // Drill down to Quarter from Q1 2024 card preserving filters & Observed basis
    fireEvent.click(
      within(screen.getByTestId("year-quarter-card-2024-Q1")).getByRole("button", {
        name: "Open quarter 2024-Q1",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/quarter/2024-Q1");
    });
    expect(screen.getByLabelText("Filter by project")).toHaveValue("proj-atlas");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
  });
});
