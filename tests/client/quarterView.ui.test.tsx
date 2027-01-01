// @vitest-environment jsdom
import { chooseOrganization } from "./chooseOrganization.ts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "../../src/client/App.tsx";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";

describe("Quarterly view 3-month comparison, weekly momentum, allocation shift, and drill-down (#66)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/demo/quarter/2026-Q1");
  });

  it("renders 3 month cards, weekly momentum with keyboard nav, allocation shift table, loading-persistent switches, leap-year jump, and Month/Week/Day drill-down", async () => {
    const client = createDemoClient({ sampleRules: true });
    render(
      <App client={client} initialMode="demo" initialDate="2026-03-09" initialRangeView="quarter" />,
    );

    const monthsSection = await screen.findByTestId("quarter-months-section");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Q1 2026");
    expect(screen.getByTestId("quarter-dst-chip")).toHaveTextContent("23h DST day (2026-03-08)");

    // All 3 calendar months rendered side by side
    expect(within(monthsSection).getByTestId("quarter-month-card-2026-01")).toBeInTheDocument();
    expect(within(monthsSection).getByTestId("quarter-month-card-2026-02")).toBeInTheDocument();
    expect(within(monthsSection).getByTestId("quarter-month-card-2026-03")).toBeInTheDocument();

    // Weekly momentum chart keyboard navigation (Home -> W01, ArrowRight -> W02, End -> W14)
    const w05Bar = screen.getByTestId("quarter-week-bar-2026-W05");
    fireEvent.click(w05Bar);
    expect(screen.getByTestId("quarter-week-inspector")).toHaveTextContent("2026-W05");

    w05Bar.focus();
    fireEvent.keyDown(w05Bar, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByTestId("quarter-week-bar-2026-W06"));
    expect(screen.getByTestId("quarter-week-inspector")).toHaveTextContent("2026-W06");

    fireEvent.keyDown(screen.getByTestId("quarter-week-bar-2026-W06"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByTestId("quarter-week-bar-2026-W05"));

    fireEvent.keyDown(screen.getByTestId("quarter-week-bar-2026-W05"), { key: "Home" });
    expect(document.activeElement).toBe(screen.getByTestId("quarter-week-bar-2026-W01"));

    fireEvent.keyDown(screen.getByTestId("quarter-week-bar-2026-W01"), { key: "End" });
    expect(document.activeElement).toBe(screen.getByTestId("quarter-week-bar-2026-W14"));

    // Allocation shift matrix renders all 3 months + Quarter + M1 -> M3 shift
    const shiftTable = screen.getByRole("table", { name: "Quarterly allocation shift table" });
    expect(shiftTable).toHaveTextContent("January 2026");
    expect(shiftTable).toHaveTextContent("February 2026");
    expect(shiftTable).toHaveTextContent("March 2026");

    // Color by Project + Table only survive basis switch without resetting!
    fireEvent.click(
      within(screen.getByRole("group", { name: "Quarter color key" })).getByRole("button", {
        name: "Project",
      }),
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "Quarter display mode" })).getByRole("button", {
        name: "Table only",
      }),
    );
    expect(screen.queryByTestId("quarter-months-section")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    await waitFor(() => {
      expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
    });
    expect(screen.queryByTestId("quarter-months-section")).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Quarter color key" })).getByRole("button", {
        name: "Project",
      }),
    ).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(
      within(screen.getByRole("group", { name: "Quarter display mode" })).getByRole("button", {
        name: "Charts + table",
      }),
    );
    expect(screen.getByTestId("quarter-months-section")).toBeInTheDocument();

    // Apply project filter, wait for filtered rollup, drill down from Selected Week Inspector -> Week view, return via Back banner
    chooseOrganization(screen.getByLabelText("Filter by project"), "proj-atlas");
    fireEvent.click(await screen.findByTestId("quarter-week-bar-2026-W11"));
    fireEvent.click(
      within(screen.getByTestId("quarter-week-inspector")).getByRole("button", {
        name: "Open week in Week view",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/week/2026-03-09");
    });
    const backBanner = screen.getByTestId("back-to-horizon-banner");
    expect(backBanner).toHaveTextContent("Q1 2026");

    fireEvent.click(within(backBanner).getByRole("button", { name: /← Back to Q1 2026/ }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/quarter/2026-Q1");
    });
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");

    // Jump to leap-year 2024-Q1 via Year + Quarter draft form (non-4-digit & out-of-range inputs rejected cleanly)
    const yearInput = screen.getByLabelText("Jump to quarter year");
    for (const badYear of ["0001", "2e3", "0x7e8", "+2024", "2024.0"]) {
      fireEvent.change(yearInput, { target: { value: badYear } });
      fireEvent.click(screen.getByRole("button", { name: "Go" }));
      expect(window.location.pathname).toBe("/demo/quarter/2026-Q1");
    }

    // Inspector "Open start day" drills directly to Day view with return banner
    fireEvent.click(await screen.findByTestId("quarter-week-bar-2026-W11"));
    fireEvent.click(
      within(screen.getByTestId("quarter-week-inspector")).getByRole("button", {
        name: "Open start day",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/day/2026-03-09");
    });
    fireEvent.click(
      within(screen.getByTestId("back-to-horizon-banner")).getByRole("button", {
        name: /← Back to Q1 2026/,
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/quarter/2026-Q1");
    });

    // Inspector "Open month" on a clipped ISO week opens its anchor month inside the quarter
    fireEvent.click(await screen.findByTestId("quarter-week-bar-2026-W01"));
    fireEvent.click(
      within(screen.getByTestId("quarter-week-inspector")).getByRole("button", {
        name: "Open month",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/month/2026-01");
    });

    // Return to Quarter and jump to leap-year 2024-Q1
    fireEvent.click(screen.getByRole("button", { name: "Quarter" }));
    await screen.findByTestId("quarter-months-section");
    fireEvent.change(screen.getByLabelText("Jump to quarter year"), { target: { value: "2024" } });
    fireEvent.change(screen.getByLabelText("Jump to quarter"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Q1 2024");
    });
    expect(screen.getByText(/91 days/)).toBeInTheDocument();

    // Drill down from a month card directly into Month view preserving filter & Observed basis
    fireEvent.click(
      within(screen.getByTestId("quarter-month-card-2024-02")).getByRole("button", {
        name: "Open month February 2024",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/month/2024-02");
    });
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
  });

  it("formats missing-watcher coverage honestly without showing 0m unknown", async () => {
    const { formatCoverageGapLabel } = await import(
      "../../src/client/horizons/HorizonRollupShared.tsx"
    );
    expect(
      formatCoverageGapLabel({ partialDays: 0, missingWatcherDays: 5, unknownMs: 0 }),
    ).toBe("5 no watcher");
    expect(
      formatCoverageGapLabel({ partialDays: 2, missingWatcherDays: 5, unknownMs: 0 }),
    ).toBe("2 partial");
    expect(
      formatCoverageGapLabel({ partialDays: 0, missingWatcherDays: 0, unknownMs: 1_800_000 }),
    ).toBe("30m unknown");
    expect(
      formatCoverageGapLabel({ partialDays: 0, missingWatcherDays: 0, unknownMs: 0 }),
    ).toBeNull();
  });
});
