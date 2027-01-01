import { chooseOrganization } from "./organization-picker.ts";
import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

test("choose a report question, reload its filters and compare all sections", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const api: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/")) api.push(request.url()); });
  try {
    await page.goto(`${server.baseUrl}/demo/reports/week/2026-03-09`);
    const sections = page.getByRole("navigation", { name: "Report sections" });
    const focus = sections.getByRole("link", { name: "Focus", exact: true });
    await expect(page.locator("#insights")).toBeVisible();
    await expect(page.locator("#focus, #distribution, #patterns, #flow, #treemap, #graph, #breakdown")).toHaveCount(0);
    const total = page.getByTestId("report-filtered-active-total");
    const duration = await total.innerText();
    await focus.press("Enter");
    await expect(page.locator("#focus")).toBeVisible();
    await expect(page.locator("#insights")).toHaveCount(0);
    await expect(total).toHaveText(duration);
    await page.getByRole("button", { name: "Selected day", exact: true }).click();
    await expect(page).toHaveURL(/reports\/day\/2026-03-09#focus$/);
    await page.getByRole("button", { name: "Selected week", exact: true }).click();
    await expect(page).toHaveURL(/reports\/week\/2026-03-09#focus$/);
    await chooseOrganization(page.getByLabel("Filter by project"), "Atlas");
    await expect(page).toHaveURL(/project=proj-atlas#focus$/);
    await page.reload();
    await expect(focus).toHaveAttribute("aria-current", "location");
    await expect(page.getByLabel("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    await page.getByRole("button", { name: "Show focus tables" }).press("Enter");
    await expect(page.getByTestId("focus-daily-table")).toBeVisible();
    await sections.getByRole("button", { name: "All sections" }).click();
    for (const section of ["insights", "organize", "narrative", "distribution", "patterns", "focus", "treemap", "flow", "graph", "breakdown"]) {
      await expect(page.locator(`#${section}`)).toBeVisible();
    }
    expect(api).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("phone reports and horizons put the chart before secondary metrics", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [path, selector] of [
      ["reports/week/2026-03-09", "#insights"],
      ["month/2026-03", '[data-testid="month-calendar-section"]'],
      ["quarter/2026-Q1", '[data-testid="quarter-months-section"]'],
      ["year/2026", '[data-testid="year-quarters-section"]'],
      ["custom/2026-03-09/2026-03-15", '[data-testid="custom-adaptive-trend-section"]'],
    ] as const) {
      await page.goto(`${server.baseUrl}/demo/${path}`);
      const chart = page.locator(selector);
      await expect(chart).toBeVisible();
      const prefix = path.startsWith("reports") ? "report" : "rollup";
      const y = await chart.evaluate((el) => el.getBoundingClientRect().top);
      expect(y, path).toBeLessThan(780);
      if (path.startsWith("custom")) {
        const options = page.getByRole("button", { name: "Presets, granularity, export and Reports" });
        await expect(page.getByRole("button", { name: "Export CSV" })).toBeHidden();
        await options.click();
        await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Open in Reports" })).toBeVisible();
        await options.click();
      }
      expect(await page.getByTestId(`${prefix}-filtered-active-total`).evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(y);
      for (const metric of ["unassigned", "unattributed", "idle", "unknown"]) {
        const value = page.getByTestId(`${prefix}-${metric}-total`);
        await expect(value).toBeVisible();
        expect(await value.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(y);
        expect(await value.evaluate((el, target) => {
          const primary = document.querySelector(target);
          return Boolean(primary && (primary.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
        }, selector)).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  } finally {
    await server.stop();
  }
});
