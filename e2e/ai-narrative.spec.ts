import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createAiService } from "../src/server/ai/index.ts";
import { resolveServerConfig } from "../src/server/config.ts";
import { createDayspliceService } from "../src/server/service.ts";
import { createFakeAiCliExecutable } from "../tests/helpers/fakeAiCli.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { makeStandardAwBuckets } from "../tests/helpers/serverTestUtils.ts";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("Week generates the previewed totals while the watcher keeps recording", async ({ page }) => {
  const dataDir = await mkdtemp(join(tmpdir(), "daysplice-review-e2e-"));
  const executablePath = createFakeAiCliExecutable(dataDir, "fake-claude", { provider: "claude", scenario: "narrative" });
  const deviceId = "test-studio";
  let clock = Date.parse("2027-01-01T10:00:05Z");
  const event = { id: 1, timestamp: "2027-01-01T09:30:00Z", duration: 1800 };
  const window = { ...event, data: { app: "Studio", title: "Synthetic draft" } };
  const afk = { ...event, data: { status: "not-afk" } };
  const aw = await startFakeActivityWatch({ buckets: makeStandardAwBuckets(deviceId), eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: [window], [`aw-watcher-afk_${deviceId}`]: [afk],
  } });
  const config = resolveServerConfig({ port: 0, dataDir, activityWatchUrl: aw.url, reportingTimeZone: "Europe/Amsterdam",
    now: () => new Date(clock), icons: { enabled: false }, ai: { enabled: true, activeProvider: "claude", providers: { claude: { executablePath } } } }, {});
  const service = createDayspliceService(config, { aiService: createAiService(config, { env: { PATH: "" } }) });
  try {
    const server = await service.start();
    await page.clock.setFixedTime(new Date(clock));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server.baseUrl}/week/2026-12-28?device=${deviceId}`);
    const panel = page.locator("#narrative");
    await panel.locator("summary").first().press("Enter");
    await panel.getByRole("button", { name: "Preview period" }).click();
    const generate = panel.getByRole("button", { name: "Generate review" });
    await expect(generate).toBeVisible();
    clock += 5000;
    await page.clock.setFixedTime(new Date(clock));
    window.duration += 5;
    afk.duration += 5;
    await generate.click();
    await expect(panel).toContainText("Active time totaled 30m.");
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Copy Markdown" })).toBeVisible();
  } finally { await service.stop(); await aw.close(); await rm(dataDir, { recursive: true, force: true }); }
});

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
