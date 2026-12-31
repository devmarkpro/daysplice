import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

test("Yearly view renders 4-quarter pace, 12-month stacked trend, 365/366-day heatmap, keyboard nav, multi-level drill-down, and overflow-free light/dark/custom-accent layouts (#67)", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const apiCalls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) apiCalls.push(request.url());
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.baseUrl}/demo/year/2026`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("2026");
    await expect(page.getByTestId("year-quarters-section")).toBeVisible();
    await expect(page.getByTestId("year-monthly-trend-section")).toBeVisible();
    await expect(page.getByTestId("year-heatmap-section")).toBeVisible();

    // Keyboard nav across 12-month stacked trend
    await page.getByTestId("year-month-bar-2026-03").click();
    await expect(page.getByTestId("year-month-inspector")).toContainText("March 2026");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("year-month-inspector")).toContainText("April 2026");
    await expect(page.getByTestId("year-month-bar-2026-04")).toBeFocused();

    // Keyboard nav across 365-day heatmap
    await page.getByTestId("year-heatmap-day-2026-03-09").click();
    await expect(page.getByTestId("year-heatmap-day-strip")).toContainText("2026-03-09");
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("year-heatmap-day-strip")).toContainText("2026-03-10");
    await expect(page.getByTestId("year-heatmap-day-2026-03-10")).toBeFocused();

    // Apply project filter + Observed basis, drill down to Day, return via Back banner
    await page.getByLabel("Filter by project").selectOption("proj-atlas");
    await page.getByRole("button", { name: "Observed", exact: true }).click();
    await expect(page.getByTestId("rollup-basis-pill")).toHaveText("Observed");

    await page.getByTestId("year-heatmap-day-2026-03-09").click();
    await page
      .getByTestId("year-heatmap-day-strip")
      .getByRole("button", { name: "Open day", exact: true })
      .click();
    await expect(page).toHaveURL(/\/demo\/day\/2026-03-09\?basis=observed&project=proj-atlas$/);
    await expect(page.getByTestId("back-to-horizon-banner")).toContainText("2026");

    await page.getByRole("button", { name: /← Back to 2026/ }).click();
    await expect(page).toHaveURL(/\/demo\/year\/2026\?basis=observed&project=proj-atlas$/);
    await expect(page.getByLabel("Filter by project")).toHaveValue("proj-atlas");

    // Drill down to Quarter -> browser Back restores Year
    await page
      .getByTestId("year-quarter-card-2026-Q2")
      .getByRole("button", { name: "Open quarter 2026-Q2" })
      .click();
    await expect(page).toHaveURL(/\/demo\/quarter\/2026-Q2\?basis=observed&project=proj-atlas$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/demo\/year\/2026\?basis=observed&project=proj-atlas$/);

    // Jump to 366-day leap year 2024 and back to 2026
    await page.getByLabel("Jump to year").fill("2024");
    await page.getByRole("button", { name: "Go", exact: true }).click();
    await expect(page.getByTestId("year-leap-chip")).toBeVisible();
    await expect(page.getByTestId("year-heatmap-day-2024-02-29")).toBeVisible();

    await page.getByLabel("Jump to year").fill("2026");
    await page.getByRole("button", { name: "Go", exact: true }).click();
    await page.getByLabel("Filter by project").selectOption("");
    await page.getByRole("button", { name: "Edited", exact: true }).click();
    await expect(page.getByTestId("year-quarters-section")).toBeVisible();

    // Overflow-free across Light, Dark + Custom Accent at 1440, 1024, 390, and 195px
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
      await expect(page.getByTestId("year-quarters-section")).toBeVisible();

      for (const width of [1440, 1024, 390, 195]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `Year overflow at ${String(width)}px (${appearance.mode})`).toBeLessThanOrEqual(1);
      }
    }

    expect(apiCalls).toEqual([]);
  } finally {
    await server.stop();
  }
});
