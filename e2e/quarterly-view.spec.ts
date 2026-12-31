import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

test("Quarterly view renders 3-month comparison, 13-week momentum, allocation shift, keyboard nav, drill-down return banner, leap-year Q1, and overflow-free light/dark/custom-accent layouts (#66)", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const apiCalls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) apiCalls.push(request.url());
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.baseUrl}/demo/quarter/2026-Q1`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Q1 2026");
    await expect(page.getByTestId("quarter-months-section")).toBeVisible();
    await expect(page.getByTestId("quarter-weekly-trend-section")).toBeVisible();
    await expect(page.getByTestId("quarter-allocation-shift")).toBeVisible();
    await expect(page.getByTestId("quarter-dst-chip")).toContainText("23h DST day (2026-03-08)");

    // Keyboard arrow nav across weekly momentum bars
    await page.getByTestId("quarter-week-bar-2026-W10").click();
    await expect(page.getByTestId("quarter-week-inspector")).toContainText("2026-W10");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("quarter-week-inspector")).toContainText("2026-W11");
    await expect(page.getByTestId("quarter-week-bar-2026-W11")).toBeFocused();

    // Switch Color by Project + filter + Observed, drill into Week, return via Back banner
    await page.getByRole("group", { name: "Quarter color key" }).getByRole("button", { name: "Project" }).click();
    await expect(page.getByTestId("quarter-allocation-shift")).toContainText("Project allocation across months");
    await page.getByLabel("Filter by project").selectOption("proj-atlas");
    await page.getByRole("button", { name: "Observed", exact: true }).click();
    await expect(page.getByTestId("rollup-basis-pill")).toHaveText("Observed");
    await page.getByTestId("quarter-week-bar-2026-W11").click();

    await page
      .getByTestId("quarter-week-inspector")
      .getByRole("button", { name: "Open week in Week view" })
      .click();
    await expect(page).toHaveURL(/\/demo\/week\/2026-03-09\?basis=observed&project=proj-atlas$/);
    await expect(page.getByTestId("back-to-horizon-banner")).toContainText("Q1 2026");

    await page.getByRole("button", { name: /← Back to Q1 2026/ }).click();
    await expect(page).toHaveURL(/\/demo\/quarter\/2026-Q1\?basis=observed&project=proj-atlas$/);
    await expect(page.getByLabel("Filter by project")).toHaveValue("proj-atlas");

    // Drill into Month from 3-month comparison card -> preserves filters, browser Back restores Quarter
    await page
      .getByTestId("quarter-month-card-2026-02")
      .getByRole("button", { name: "Open month February 2026" })
      .click();
    await expect(page).toHaveURL(/\/demo\/month\/2026-02\?basis=observed&project=proj-atlas$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/demo\/quarter\/2026-Q1\?basis=observed&project=proj-atlas$/);

    // Jump to leap-year Q1 2024 (91 days) and back to Q1 2026
    await page.getByLabel("Jump to quarter year").fill("2024");
    await page.getByLabel("Jump to quarter", { exact: true }).selectOption("1");
    await page.getByRole("button", { name: "Go", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Q1 2024");
    await expect(page.getByText(/91 days/)).toBeVisible();

    await page.getByLabel("Jump to quarter year").fill("2026");
    await page.getByRole("button", { name: "Go", exact: true }).click();
    await page.getByLabel("Filter by project").selectOption("");
    await page.getByRole("button", { name: "Edited", exact: true }).click();
    await expect(page.getByTestId("quarter-months-section")).toBeVisible();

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
      await expect(page.getByTestId("quarter-months-section")).toBeVisible();

      for (const width of [1440, 1024, 390, 195]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `Quarter overflow at ${String(width)}px (${appearance.mode})`).toBeLessThanOrEqual(1);
      }
    }

    expect(apiCalls).toEqual([]);
  } finally {
    await server.stop();
  }
});
