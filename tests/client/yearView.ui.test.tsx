// @vitest-environment jsdom
import { chooseOrganization } from "./chooseOrganization.ts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "../../src/client/App.tsx";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";

function clickGroupButton(groupName: string, buttonName: string): HTMLElement {
  const btn = within(screen.getByRole("group", { name: groupName })).getByRole("button", {
    name: buttonName,
  });
  fireEvent.click(btn);
  return btn;
}

function stepKeySequence(
  initialButton: HTMLElement,
  steps: readonly (readonly [string, RegExp])[],
): void {
  let current = initialButton;
  current.focus();
  for (const [key, expectedName] of steps) {
    fireEvent.keyDown(current, { key });
    const target = screen.getByRole("button", { name: expectedName });
    expect(document.activeElement).toBe(target);
    current = target;
  }
}

describe("Yearly view 4-quarter overview, 12-month stacked trend, calendar-week heatmap, and drill-down (#67)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/demo/year/2026");
  });

  it("renders quarters, keyboard-navigable trend & heatmap, privacy redaction, prev/next/current-year nav, and Quarter/Month/Week/Day drill-downs", async () => {
    const client = createDemoClient({ sampleRules: true });
    render(<App client={client} initialMode="demo" initialDate="2026-03-09" initialRangeView="year" />);

    const quartersRegion = await screen.findByRole("region", { name: "Four-quarter overview" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("2026");
    expect(screen.getByTestId("year-dst-chip")).toHaveTextContent("2 DST days (23h / 25h)");
    for (const q of ["2026-Q1", "2026-Q2", "2026-Q3", "2026-Q4"]) {
      expect(
        within(quartersRegion).getByRole("button", { name: `Open quarter ${q}` }),
      ).toBeInTheDocument();
    }

    // Privacy check: raw private window titles and URLs never appear in Yearly rendering
    expect(document.body.textContent).not.toContain("interval-partitioner.ts (synthetic)");
    expect(document.body.textContent).not.toContain("Morning Standup Thread (synthetic)");
    expect(document.body.textContent).not.toContain("https://");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Edited");

    // Keyboard navigation on 12-month trend using accessible button role + name & named inspector region
    const marButton = screen.getByRole("button", { name: /^March 2026:/ });
    fireEvent.click(marButton);
    const monthInspector = screen.getByRole("region", { name: "Selected month details" });
    expect(monthInspector).toHaveTextContent("March 2026");
    stepKeySequence(marButton, [
      ["ArrowRight", /^April 2026:/],
      ["ArrowLeft", /^March 2026:/],
      ["Home", /^January 2026:/],
      ["ArrowLeft", /^January 2026:/],
      ["End", /^December 2026:/],
      ["ArrowRight", /^December 2026:/],
    ]);
    expect(monthInspector).toHaveTextContent("December 2026");

    // Keyboard navigation on annual activity heatmap using accessible button role + name & named day strip
    const mar09Button = screen.getByRole("button", { name: /^Monday, March 9, 2026:/ });
    fireEvent.click(mar09Button);
    const dayStrip = screen.getByRole("region", { name: "Selected heatmap day" });
    expect(dayStrip).toHaveTextContent("2026-03-09");
    stepKeySequence(mar09Button, [
      ["ArrowDown", /^Tuesday, March 10, 2026:/],
      ["ArrowUp", /^Monday, March 9, 2026:/],
      ["ArrowRight", /^Monday, March 16, 2026:/],
      ["ArrowLeft", /^Monday, March 9, 2026:/],
      ["Home", /^Thursday, January 1, 2026:/],
      ["ArrowUp", /^Thursday, January 1, 2026:/],
      ["ArrowLeft", /^Thursday, January 1, 2026:/],
      ["End", /^Thursday, December 31, 2026:/],
      ["ArrowDown", /^Thursday, December 31, 2026:/],
      ["ArrowRight", /^Thursday, December 31, 2026:/],
    ]);
    expect(dayStrip).toHaveTextContent("2026-12-31");

    // Loading-persistent presentation switches survive switching to Observed
    clickGroupButton("Year color key", "Project");
    clickGroupButton("Year display mode", "Table only");
    expect(screen.queryByRole("region", { name: "Four-quarter overview" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    await waitFor(() => {
      expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
    });
    expect(screen.queryByRole("region", { name: "Four-quarter overview" })).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Year color key" })).getByRole("button", {
        name: "Project",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    clickGroupButton("Year display mode", "Charts + table");
    expect(screen.getByRole("region", { name: "Four-quarter overview" })).toBeInTheDocument();

    // Previous year / Next year / Current-year jump preserve Observed basis and active project filter
    chooseOrganization(screen.getByLabelText("Filter by project"), "proj-atlas");
    fireEvent.click(screen.getByRole("button", { name: "Previous year" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/year/2025");
    });
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");

    fireEvent.click(screen.getByRole("button", { name: "Next year" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/year/2026");
    });
    fireEvent.click(screen.getByRole("button", { name: "Previous year" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/year/2025");
    });
    fireEvent.click(screen.getByRole("button", { name: "Demo day 1" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/year/2026");
    });
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");

    // Multi-level drill-down: Day & Week return via Back to 2026 banner, Month & Quarter preserve filters
    fireEvent.click(await screen.findByRole("button", { name: /^Monday, March 9, 2026:/ }));
    for (const [buttonName, expectedPath] of [
      ["Open day", "/demo/day/2026-03-09"],
      ["Open week", "/demo/week/2026-03-09"],
    ] as const) {
      fireEvent.click(
        within(screen.getByRole("region", { name: "Selected heatmap day" })).getByRole("button", {
          name: buttonName,
        }),
      );
      await waitFor(() => {
        expect(window.location.pathname).toBe(expectedPath);
      });
      fireEvent.click(
        within(screen.getByTestId("back-to-horizon-banner")).getByRole("button", {
          name: /← Back to 2026/,
        }),
      );
      await waitFor(() => {
        expect(window.location.pathname).toBe("/demo/year/2026");
      });
      fireEvent.click(await screen.findByRole("button", { name: /^Monday, March 9, 2026:/ }));
    }

    fireEvent.click(screen.getByRole("button", { name: /^March 2026:/ }));
    fireEvent.click(
      within(screen.getByRole("region", { name: "Selected month details" })).getByRole("button", {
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

    fireEvent.click(await screen.findByRole("button", { name: /^March 2026:/ }));
    fireEvent.click(
      within(screen.getByRole("region", { name: "Selected month details" })).getByRole("button", {
        name: "Open month in Month view",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/month/2026-03");
    });
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    fireEvent.click(
      within(screen.getByRole("group", { name: "Calendar range" })).getByRole("button", {
        name: "Year",
      }),
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/year/2026");
    });

    // Reject invalid 4-digit years, jump cleanly to 366-day leap year 2024, then drill into Q1 2024
    const yearInput = await screen.findByLabelText("Jump to year");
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
    // The heading follows the route at once; the chip and day cells wait for the 2024 rollup.
    expect(await screen.findByTestId("year-leap-chip")).toHaveTextContent("366-day leap year");
    expect(
      await screen.findByRole("button", { name: /^Thursday, February 29, 2024:/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open quarter 2024-Q1" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/demo/quarter/2024-Q1");
    });
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    expect(await screen.findByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
  });

  it("keeps Observed and Edited annual totals strictly separated when manual edits exist", async () => {
    window.history.replaceState(null, "", "/year/2026");
    const client = createDemoClient({ sampleRules: true });
    const session = await client.getSession();
    await client.createEntry(
      {
        deviceId: "workstation-alpha",
        label: "Offline architecture review",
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
        initialDate="2026-03-09"
        initialRangeView="year"
      />,
    );
    await screen.findByRole("region", { name: "Four-quarter overview" });
    // 2h manual entry replaces 45m of captured Saturday activity in Edited (+1h 15m) while Observed stays untouched
    expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Edited");
    expect(screen.getByTestId("rollup-filtered-active-total")).toHaveTextContent("1675h 50m");

    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    await waitFor(() => {
      expect(screen.getByTestId("rollup-basis-pill")).toHaveTextContent("Observed");
    });
    expect(screen.getByTestId("rollup-filtered-active-total")).toHaveTextContent("1674h 35m");
  });
});
