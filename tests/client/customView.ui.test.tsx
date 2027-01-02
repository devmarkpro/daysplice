// @vitest-environment jsdom
import { chooseOrganization } from "./chooseOrganization.ts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.tsx";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";

describe("Custom date range view with adaptive granularity, presets, CSV export, and Reports hand-off (#68)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/demo/custom/2026-03-03/2026-03-09");
  });

  it("adapts granularity across Short/Medium/Long spans, validates ranges with Swap dates, supports keyboard nav, CSV export, Reports hand-off, and filter-preserving drill-down", async () => {
    const client = createDemoClient({ sampleRules: true });
    render(<App client={client} initialMode="demo" initialDate="2026-03-09" initialRangeView="custom" />);

    // Controls stay mounted immediately while loading (with actions disabled until ready)
    expect(screen.getByTestId("custom-granularity-badge")).toHaveTextContent(
      "Auto: Daily · Short span (1–35d)",
    );
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeDisabled();

    // Once loaded: 7-day range -> Auto: Daily (Short) + Open in Reports enabled
    await screen.findByRole("region", { name: "Adaptive custom range trend" });
    expect(screen.getByTestId("custom-granularity-badge")).toHaveTextContent(
      "Auto: Daily · Short span (1–35d)",
    );
    expect(screen.getByRole("button", { name: "Open in Reports" })).toBeEnabled();
    expect(screen.queryByRole("region", { name: "Custom range monthly overview" })).not.toBeInTheDocument();

    // Privacy check: zero raw window titles or URLs rendered
    expect(document.body.textContent).not.toContain("interval-partitioner.ts (synthetic)");
    expect(document.body.textContent).not.toContain("https://");

    // Keyboard navigation on daily stacked bars using accessible roles and names
    const mar09Bar = screen.getByRole("button", { name: /^Monday, March 9, 2026:/ });
    fireEvent.click(mar09Bar);
    const inspector = screen.getByRole("region", { name: "Selected bucket details" });
    expect(inspector).toHaveTextContent("Monday, March 9, 2026");
    mar09Bar.focus();
    fireEvent.keyDown(mar09Bar, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /^Sunday, March 8, 2026:/ }),
    );
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Home" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /^Tuesday, March 3, 2026:/ }),
    );
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "End" });
    expect(document.activeElement).toBe(mar09Bar);

    // Preset: Last 90 days -> Medium span (36-120d) -> Auto: Weekly + cross-year chip + Monthly overview strip
    fireEvent.click(
      within(screen.getByRole("group", { name: "Custom range presets" })).getByRole("button", {
        name: "Last 90 days",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/custom/2025-12-10/2026-03-09");
    });
    expect(
      await screen.findByRole("region", { name: "Custom range monthly overview" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("custom-granularity-badge")).toHaveTextContent(
      "Auto: Weekly · Medium span (36–120d)",
    );
    expect(screen.getByTestId("custom-cross-year-chip")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open in Reports" })).not.toBeInTheDocument();

    // Manual override to Monthly -> shows Manual badge, does NOT resurrect after switching ranges
    fireEvent.click(
      within(screen.getByRole("group", { name: "Rollup bucket granularity" })).getByRole("button", {
        name: "Monthly",
      }),
    );
    expect(screen.getByTestId("custom-granularity-badge")).toHaveTextContent(
      "Manual: Monthly · Auto recommends Weekly",
    );
    // Switch to Last 7 days and back to Last 90 days -> must reset to Auto: Weekly (no resurrection!)
    fireEvent.click(
      within(screen.getByRole("group", { name: "Custom range presets" })).getByRole("button", {
        name: "Last 7 days",
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId("custom-granularity-badge")).toHaveTextContent("Auto: Daily");
    });
    fireEvent.click(
      within(screen.getByRole("group", { name: "Custom range presets" })).getByRole("button", {
        name: "Last 90 days",
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId("custom-granularity-badge")).toHaveTextContent(
        "Auto: Weekly · Medium span (36–120d)",
      );
    });

    // Long cross-year leap-day span (2023-11-01..2024-04-30, 182d) -> Auto: Monthly + leap-day chip
    fireEvent.change(screen.getByLabelText("Custom start date"), {
      target: { value: "2023-11-01" },
    });
    fireEvent.change(screen.getByLabelText("Custom end date"), {
      target: { value: "2024-04-30" },
    });
    expect(await screen.findByTestId("custom-leap-chip")).toHaveTextContent(
      "Includes Feb 29 leap day",
    );
    expect(screen.getByTestId("custom-granularity-badge")).toHaveTextContent(
      "Auto: Monthly · Long span (121–366d)",
    );

    // Drill down from Long span -> Month view AND Quarter view preserving Custom return banner!
    fireEvent.click(
      within(screen.getByRole("region", { name: "Selected bucket details" })).getByRole("button", {
        name: "Open month in Month view",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/month/2023-11");
    });
    fireEvent.click(
      within(screen.getByTestId("back-to-horizon-banner")).getByRole("button", {
        name: /← Back to/,
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/custom/2023-11-01/2024-04-30");
    });

    fireEvent.click(
      within(await screen.findByRole("region", { name: "Selected bucket details" })).getByRole(
        "button",
        { name: "Open 2023-Q4" },
      ),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/quarter/2023-Q4");
    });
    fireEvent.click(
      within(screen.getByTestId("back-to-horizon-banner")).getByRole("button", {
        name: /← Back to/,
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/custom/2023-11-01/2024-04-30");
    });

    // 14-day fall-back DST span (2026-10-26..2026-11-08, 337h) disables Open in Reports with explanation
    fireEvent.change(screen.getByLabelText("Custom start date"), {
      target: { value: "2026-10-26" },
    });
    fireEvent.change(screen.getByLabelText("Custom end date"), {
      target: { value: "2026-11-08" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("custom-reports-limit-note")).toHaveTextContent(/337h.*336-hour/);
    });
    expect(screen.getByRole("button", { name: "Open in Reports" })).toBeDisabled();

    // Inline error guardrail for inverted range keeps controls mounted (disabled) + Swap dates recovery
    fireEvent.change(screen.getByLabelText("Custom start date"), {
      target: { value: "2026-03-15" },
    });
    fireEvent.change(screen.getByLabelText("Custom end date"), {
      target: { value: "2026-03-09" },
    });
    expect(screen.getByTestId("custom-range-error")).toHaveTextContent(/on or after/i);
    expect(screen.getByTestId("custom-granularity-badge")).toHaveTextContent(
      "Choose a valid 1–366 day range",
    );
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Swap dates" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/custom/2026-03-09/2026-03-15");
      expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
    });
    expect(screen.queryByTestId("custom-range-error")).not.toBeInTheDocument();

    // Privacy-safe CSV export triggers download, posts notice, and clears stale notice on filter change
    const createUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:custom-csv-test");
    const revokeUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("custom-csv-notice")).toHaveTextContent(
      /Exported 7 daily rollup rows.*Private window titles, URLs, and notes omitted/i,
    );
    createUrlSpy.mockRestore();
    revokeUrlSpy.mockRestore();
    clickSpy.mockRestore();

    // Apply filter -> clears stale CSV notice; drill down to Day -> Back banner restores custom dates
    chooseOrganization(screen.getByLabelText("Filter by project"), "proj-atlas");
    await waitFor(() => {
      expect(screen.queryByTestId("custom-csv-notice")).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    await waitFor(() => {
      expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Monday, March 9, 2026:/ }));
    fireEvent.click(
      within(screen.getByRole("region", { name: "Selected bucket details" })).getByRole("button", {
        name: "Open day in Day view",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/day/2026-03-09");
    });
    fireEvent.click(
      within(screen.getByTestId("back-to-horizon-banner")).getByRole("button", {
        name: /← Back to/,
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/custom/2026-03-09/2026-03-15");
    });
    // The view renders after the URL changes, so wait for its filter before reading it.
    expect(await screen.findByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");

    // Open short 7-day range directly in Reports preserving filter & basis
    fireEvent.click(screen.getByRole("button", { name: "Open in Reports" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/reports/custom/2026-03-09/2026-03-15");
    });
    expect(await screen.findByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
  });

  it("handles single-day custom range and keeps Observed vs Edited totals strictly separated", async () => {
    window.history.replaceState(null, "", "/custom/2026-03-14/2026-03-14");
    const client = createDemoClient({ sampleRules: true });
    const session = await client.getSession();
    await client.createEntry(
      {
        deviceId: "workstation-alpha",
        label: "Weekend documentation pass",
        start: "2026-03-14T14:00:00.000Z",
        end: "2026-03-14T16:00:00.000Z",
        projectId: "proj-atlas",
        categoryId: "cat-development",
      },
      session.csrfToken,
    );

    render(
      <App
        client={client}
        initialMode="live"
        initialDeviceId="workstation-alpha"
        initialDate="2026-03-14"
        initialRangeView="custom"
      />,
    );
    await screen.findByTestId("custom-adaptive-trend-section");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Edited");
    expect(screen.getByTestId("rollup-filtered-active-total")).toHaveTextContent("2h");

    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    await waitFor(() => {
      expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
    });
    expect(screen.getByTestId("rollup-filtered-active-total")).toHaveTextContent("45m");
  });
});
