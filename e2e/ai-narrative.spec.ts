import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

for (const [route, width] of [["reports/week/2026-03-09", 1440], ["month/2026-03", 1024], ["year/2026", 390], ["week/2026-03-09", 390]] as const) {
  test(`Narrative Markdown and period drill-down for ${route}`, async ({ page, context }) => {
    const server = await startBuiltLoopbackServer();
    const api: string[] = [];
    page.on("request", (r) => { if (r.url().includes("/api/")) api.push(r.url()); });
    try {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.baseUrl });
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: width === 390 ? "dark" : "light", reducedMotion: "reduce" });
      await page.goto(`${server.baseUrl}/demo/${route}`);
      if (route.startsWith("reports/")) await page.getByRole("link", { name: "Narrative", exact: true }).click();
      const panel = page.locator("#narrative");
      await panel.locator("summary").first().press("Enter");
      await panel.getByRole("button", { name: "Preview period" }).click();
      await expect(panel).toContainText("aggregate groups");
      await panel.getByRole("button", { name: "Generate review" }).click();
      await panel.getByRole("button", { name: "Copy Markdown" }).click();
      await expect(panel.getByText("Copied Markdown.")).toBeVisible();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toContain("## Highlights");
      expect(copied).not.toMatch(/\{f\d+\}|https?:|<a /);
      const download = page.waitForEvent("download");
      await panel.getByRole("button", { name: "Download .md" }).click();
      const file = await download;
      expect(await readFile(await file.path(), "utf8")).toBe(copied);
      await assertZeroOverflowAtWidths(page, [width]);
      await panel.locator("summary").first().click();
      await panel.locator("summary").first().click();
      await expect(panel.getByRole("button", { name: "Regenerate" })).toBeVisible();
      const target = route.startsWith("month/") ? panel.locator("li").filter({ hasText: "leading category" }).getByRole("button") : panel.locator("li button").last();
      await target.click();
      if (route.startsWith("month/")) await expect(page).toHaveURL(/\/demo\/month\/2026-03\?.*category=/);
      else await expect(page).toHaveURL(/\/demo\/(day|week)\/\d{4}-\d\d-\d\d/);
      expect(api).toEqual([]);
    } finally { await server.stop(); }
  });
}
