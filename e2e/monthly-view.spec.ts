import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

test("Monthly view renders calendar grid, weekly subtotals, daily stacked trend, leap-year/DST lengths, keyboard nav, drill-down return banner, and overflow-free responsive light/dark/custom-accent layouts (#65)", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const apiCalls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) apiCalls.push(request.url());
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.baseUrl}/demo/month/2026-03`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("March 2026");
    await expect(page.getByTestId("month-calendar-section")).toBeVisible();
    await expect(page.getByTestId("month-daily-trend-section")).toBeVisible();
    await expect(page.getByTestId("month-dst-chip")).toContainText("23h DST day (2026-03-08)");

    // Select day via keyboard arrow keys in calendar grid
    const mar09 = page.getByTestId("month-day-cell-2026-03-09");
    await mar09.click();
    await expect(page.getByTestId("month-day-inspector")).toContainText("2026-03-09");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("month-day-inspector")).toContainText("2026-03-10");
    await expect(page.getByTestId("month-day-cell-2026-03-10")).toBeFocused();

    // Switch Color by Project and verify Daily trend legend updates
    await page.getByRole("group", { name: "Month color key" }).getByRole("button", { name: "Project" }).click();
    await expect(page.getByTestId("month-daily-trend-section")).toContainText("by project");

    // Apply project filter + Observed basis, drill down to Week from weekly rail, and return via banner
    await page.getByLabel("Filter by project").selectOption("proj-atlas");
    await page.getByRole("button", { name: "Observed", exact: true }).click();
    await expect(page.getByTestId("rollup-basis-pill")).toHaveText("Observed");

    await page
      .getByTestId("month-calendar-section")
      .getByRole("button", { name: /Open week 2026-W11/ })
      .click();
    await expect(page).toHaveURL(/\/demo\/week\/2026-03-09\?basis=observed&project=proj-atlas$/);
    await expect(page.getByTestId("back-to-horizon-banner")).toContainText("March 2026");

    await page.getByRole("button", { name: "← Back to March 2026" }).click();
    await expect(page).toHaveURL(/\/demo\/month\/2026-03\?basis=observed&project=proj-atlas$/);
    await expect(page.getByTestId("month-calendar-section")).toBeVisible();
    await expect(page.getByLabel("Filter by project")).toHaveValue("proj-atlas");

    // Check 28-day Feb 2026, 29-day leap Feb 2024, and 30-day Apr 2026 via draft + Go submit
    await page.getByLabel("Jump to month").fill("2026-02");
    await page.getByRole("button", { name: "Go", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("February 2026");
    await expect(page.getByTestId("month-day-cell-2026-02-28")).toBeVisible();
    await expect(page.getByTestId("month-day-cell-2026-02-29")).toHaveCount(0);

    await page.getByLabel("Jump to month").fill("2024-02");
    await page.getByRole("button", { name: "Go", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("February 2024");
    await expect(page.getByTestId("month-day-cell-2024-02-29")).toBeVisible();

    await page.getByLabel("Jump to month").fill("2026-04");
    await page.getByRole("button", { name: "Go", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("April 2026");
    await expect(page.getByTestId("month-day-cell-2026-04-30")).toBeVisible();

    // Return to March 2026 and verify overflow-free layouts across Light, Dark, Custom Accent, and 1440/1024/390/195px
    await page.getByLabel("Jump to month").fill("2026-03");
    await page.getByRole("button", { name: "Go", exact: true }).click();
    await page.getByLabel("Filter by project").selectOption("");
    await page.getByRole("button", { name: "Edited", exact: true }).click();
    await expect(page.getByTestId("month-calendar-section")).toBeVisible();

    for (const appearance of [
      { mode: "light", surface: "cool", accent: "#ff501c" },
      { mode: "dark", surface: "neutral", accent: "#7c3aed" },
    ]) {
      await page.evaluate((cfg) => {
        window.localStorage.setItem(
          "daysplice.appearance.v1",
          JSON.stringify({ ...cfg, density: "comfortable", colorBy: "category" }),
        );
      }, appearance);
      await page.reload();
      await expect(page.getByTestId("month-calendar-section")).toBeVisible();

      for (const width of [1440, 1024, 390, 195]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `Month horizontal overflow at ${String(width)}px (${appearance.mode})`).toBeLessThanOrEqual(1);
      }
    }

    // Zero network requests to /api/* in Demo mode
    expect(apiCalls).toEqual([]);
  } finally {
    await server.stop();
  }
});
