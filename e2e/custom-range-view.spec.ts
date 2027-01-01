import { chooseOrganization } from "./organization-picker.ts";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertHorizonOverflowFreeAcrossThemes } from "./horizonHelpers.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("Custom range view adapts granularity across Short/Medium/Long spans, validates ranges, downloads CSV, hands off to Reports, supports keyboard drill-down, and stays overflow-free (#68)", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const apiCalls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) apiCalls.push(request.url());
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.baseUrl}/demo/custom/2026-03-03/2026-03-09`);
    await expect(page.getByTestId("custom-granularity-badge")).toContainText("Auto: Daily");
    await expect(page.getByRole("button", { name: "Open in Reports" })).toBeVisible();

    // Real browser CSV download check (privacy-safe & reconciled)
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(
      "daysplice-rollup-edited-day-2026-03-03-to-2026-03-09.csv",
    );
    const downloadedPath = await download.path();
    expect(downloadedPath).not.toBeNull();
    const csvText = await readFile(downloadedPath as string, "utf8");
    expect(csvText).toContain("rollup_bucket,day,edited");
    expect(csvText).not.toContain("interval-partitioner.ts (synthetic)");

    // Switch to Last 90 days preset -> Medium / Weekly + monthly overview strip + cross-year chip
    await page
      .getByRole("group", { name: "Custom range presets" })
      .getByRole("button", { name: "Last 90 days" })
      .click();
    await expect(page).toHaveURL(/\/demo\/custom\/2025-12-10\/2026-03-09$/);
    await expect(page.getByTestId("custom-granularity-badge")).toContainText("Auto: Weekly");
    await expect(page.getByTestId("custom-months-overview")).toBeVisible();
    await expect(page.getByTestId("custom-cross-year-chip")).toBeVisible();

    // Keyboard nav on weekly stacked bars
    const firstWeekBar = page.getByTestId("custom-bucket-bar-2025-W50");
    await firstWeekBar.click();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("custom-bucket-bar-2025-W51")).toBeFocused();

    // Long cross-year leap-day range (2023-11-01..2024-04-30) -> Auto: Monthly + leap chip
    await page.getByLabel("Custom start date").fill("2023-11-01");
    await page.getByLabel("Custom end date").fill("2024-04-30");
    await expect(page.getByTestId("custom-granularity-badge")).toContainText("Auto: Monthly");
    await expect(page.getByTestId("custom-leap-chip")).toBeVisible();

    // 366-day leap-year range manually overridden to Daily scrolls internally with zero page overflow
    await page.getByLabel("Custom start date").fill("2024-01-01");
    await page.getByLabel("Custom end date").fill("2024-12-31");
    await expect(page.getByTestId("custom-granularity-badge")).toContainText("Auto: Monthly");
    await page
      .getByRole("group", { name: "Rollup bucket granularity" })
      .getByRole("button", { name: "Daily" })
      .click();
    await expect(page.getByTestId("custom-granularity-badge")).toContainText("Manual: Daily");
    const firstLeapDay = page.getByTestId("custom-bucket-bar-2024-01-01");
    await firstLeapDay.click();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("custom-bucket-bar-2024-01-02")).toBeFocused();
    const denseOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(denseOverflow, "366-bar Daily override must scroll internally without page overflow").toBeLessThanOrEqual(1);

    // Invalid inverted range + Swap dates recovery
    await page.getByLabel("Custom start date").fill("2026-03-15");
    await page.getByLabel("Custom end date").fill("2026-03-09");
    await expect(page.getByTestId("custom-range-error")).toContainText(/on or after/i);
    await page.getByRole("button", { name: "Swap dates" }).click();
    await expect(page).toHaveURL(/\/demo\/custom\/2026-03-09\/2026-03-15$/);

    // Filter + Observed drill-down to Day -> Back banner restores exact custom range & filters
    await chooseOrganization(page.getByLabel("Filter by project"), "Atlas");
    await page.getByRole("button", { name: "Observed", exact: true }).click();
    await expect(page.getByTestId("rollup-basis-pill")).toHaveText("Observed");
    await page.getByRole("button", { name: /^Monday, March 9, 2026:/ }).click();
    await page
      .getByRole("region", { name: "Selected bucket details" })
      .getByRole("button", { name: "Open day in Day view" })
      .click();
    await expect(page).toHaveURL(/\/demo\/day\/2026-03-09\?basis=observed&project=proj-atlas$/);
    await page.getByRole("button", { name: /← Back to/ }).click();
    await expect(page).toHaveURL(
      /\/demo\/custom\/2026-03-09\/2026-03-15\?basis=observed&project=proj-atlas$/,
    );

    // Open in Reports preserves exact range & filters, then browser Back returns to Custom
    await page.getByRole("button", { name: "Open in Reports" }).click();
    await expect(page).toHaveURL(
      /\/demo\/reports\/custom\/2026-03-09\/2026-03-15\?basis=observed&project=proj-atlas$/,
    );
    await page.goBack();
    await expect(page).toHaveURL(
      /\/demo\/custom\/2026-03-09\/2026-03-15\?basis=observed&project=proj-atlas$/,
    );

    // Verify Medium 90-day view overflow-free across Light/Dark/Custom Accent & 1440/1024/390/195px
    await chooseOrganization(page.getByLabel("Filter by project"), "All projects");
    await page.getByRole("button", { name: "Edited", exact: true }).click();
    await page
      .getByRole("group", { name: "Custom range presets" })
      .getByRole("button", { name: "Last 90 days" })
      .click();
    await expect(page.getByTestId("custom-adaptive-trend-section")).toBeVisible();
    await assertHorizonOverflowFreeAcrossThemes(page, "custom-adaptive-trend-section", "Custom");

    expect(apiCalls).toEqual([]);
  } finally {
    await server.stop();
  }
});
