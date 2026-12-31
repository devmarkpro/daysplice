import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

function noisyDay() {
  const start = Date.parse("2026-03-09T09:00:00Z");
  const windows = Array.from({ length: 180 }, (_, i) => ({
    id: i + 1,
    timestamp: new Date(start + i * 10_000).toISOString(),
    duration: 9.999,
    data: { app: i % 6 ? "Studio" : "Notebook", title: `Private draft ${i}` },
  }));
  return startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": windows,
      "aw-watcher-afk_work-mac": [
        { id: 1, timestamp: new Date(start).toISOString(), duration: 1800, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
}

test("busy days and weeks start with a bounded overview and keep exact evidence", async ({ page }) => {
  const fake = await noisyDay();
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      await expect(page.getByTestId("edited-active-total")).toHaveText("30m");
      await expect(page.getByTestId("edited-unknown-total")).toHaveText("<1s");
      await expect(button("Sessions")).toHaveAttribute("aria-pressed", "true");
      const day = page.getByRole("region", { name: "Day sessions" });
      await expect(day).toContainText("180 captures");
      await expect(day).not.toContainText("Private draft");
      expect(await day.getByRole("button").count()).toBeLessThan(10);
      await day.getByRole("button", { name: /180 captures/ }).press("Enter");
      await expect(day).toContainText("09:00:10");
      await day.getByRole("button", { name: "Edit", exact: true }).first().click();
      await expect(page.getByTestId("entry-editor-panel").getByLabel("Label", { exact: true })).toHaveValue(
        "Notebook",
      );
      await button("Cancel").click();
      await expect(day.getByRole("button", { name: "Edit", exact: true }).first()).toBeFocused();
      await day.getByRole("button", { name: "Inspect", exact: true }).first().click();
      await expect(button("Intervals")).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator('[data-kind="active"] button[aria-expanded]')).toHaveCount(180);
      await button("Week").click();
      const week = page.getByRole("region", { name: "Week overview" });
      await expect(week).toBeVisible();
      expect(await week.evaluate((el) => el.scrollHeight)).toBeLessThan(4000);
      await week
        .getByRole("button", { name: /Mon, Mar 9.*09:00/ })
        .first()
        .press("Enter");
      await expect(page.getByRole("region", { name: "Interval details" })).toContainText("Notebook");
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      await button("Reports").click();
      await expect(page.getByLabel("Color ribbons by")).toHaveValue("tool");
      await expect(page.getByTestId("focus-overall-score")).not.toContainText("100/100");
      await button("Mon, Mar 9").first().click();
      const table = page.getByRole("table", { name: "Day ribbon intervals" });
      await expect(table).toBeVisible();
      expect(await table.getByRole("row").count()).toBeLessThan(40);
      await button("Next intervals").first().click();
      await expect(table).not.toContainText("09:00:10");
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

test("a category-only report edit keeps the captured tool", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/reports/week/2026-03-09`);
    await page.getByRole("button", { name: "Tue, Mar 10", exact: true }).click();
    const row = page
      .getByRole("table", { name: "Day ribbon intervals" })
      .getByRole("row")
      .filter({ hasText: "Design Canvas" })
      .first();
    await row.getByRole("button", { name: "Edit", exact: true }).click();
    await page
      .getByTestId("entry-editor-panel")
      .getByLabel("Category", { exact: true })
      .selectOption({ label: "Meeting" });
    await page.getByRole("button", { name: "Save entry", exact: true }).click();
    await expect(row).toContainText("Meeting");
    await expect(row).not.toContainText("Unattributed");
  } finally {
    await server.stop();
  }
});
