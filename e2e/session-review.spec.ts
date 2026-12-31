import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

function noisyDay(count = 180) {
  const start = Date.parse("2026-03-09T09:00:00Z");
  const windows = Array.from({ length: count }, (_, i) => ({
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
        {
          id: 1,
          timestamp: new Date(start).toISOString(),
          duration: count * 10,
          data: { status: "not-afk" },
        },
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
      await expect(day).toContainText("09:00:09.999");
      await expect(day).not.toContainText("Private draft");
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
      await button("Next intervals").first().press("Enter");
      await expect(table).not.toContainText("09:00:10");
      const pageTwo = await table.locator("tbody tr").first().innerText();
      await table.getByRole("button", { name: "Open in Day view" }).first().click();
      await page
        .getByTestId("back-to-report-banner")
        .getByRole("button", { name: /Back to report/ })
        .click();
      await expect(table.locator("tbody tr").first()).toHaveText(pageTwo, { useInnerText: true });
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

test("a correction splits a session and keeps focus on the saved interval", async ({ page }) => {
  const fake = await noisyDay();
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      await page.getByRole("button", { name: /180 captures/ }).click();
      const detail = page.getByRole("region", { name: "Interval details" });
      await detail.getByRole("button", { name: "Edit", exact: true }).nth(4).click();
      await page.getByLabel("Label", { exact: true }).fill("A planned review");
      await page.getByRole("button", { name: "Save entry", exact: true }).click();
      await expect(detail).toContainText("A planned review");
      await expect(detail.getByRole("button", { name: "Edit", exact: true })).toBeFocused();
      await expect(page.getByTestId("edited-active-total")).toHaveText("30m");
      await page.getByRole("button", { name: "Observed", exact: true }).click();
      await expect(page.getByRole("region", { name: "Day sessions" })).not.toContainText(
        "A planned review",
      );
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

test("reverting a draft does not replace a capture or create undo history", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    const edit = page.getByRole("button", { name: "Edit captured interval at 09:00" });
    await edit.click();
    const category = page.getByTestId("entry-editor-panel").getByLabel("Category", { exact: true });
    const original = await category.inputValue();
    await category.selectOption({ label: "Research" });
    await category.selectOption(original);
    await page.getByRole("button", { name: "Save entry", exact: true }).click();
    await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Undo last edit" })).toBeDisabled();
    await expect(edit).toBeFocused();
  } finally {
    await server.stop();
  }
});

test("site credit survives assignment in Day, Week and Reports, including undo", async ({ page }) => {
  const start = "2026-03-09T09:00:00.000Z";
  const event = { id: 1, timestamp: start, duration: 1200 };
  const fake = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets(),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        { ...event, data: { app: "Google Chrome", title: "Private browser tab" } },
      ],
      "aw-watcher-afk_work-mac": [{ ...event, data: { status: "not-afk" } }],
      "aw-watcher-web-chrome_work-mac": [
        {
          ...event,
          data: {
            url: "https://docs.example.test/private",
            title: "Private browser tab",
            incognito: false,
          },
        },
      ],
    },
  });
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      const btn = (name: string) => page.getByRole("button", { name, exact: true });
      const panel = page.getByTestId("entry-editor-panel");
      const category = panel.getByLabel("Category", { exact: true });
      const project = panel.getByLabel("Project", { exact: true });
      const state = async () => {
        const response = await page.request.get(
          `${server.baseUrl}/api/v1/edits/timeline?deviceId=work-mac&date=2026-03-09`,
        );
        expect(response.ok()).toBe(true);
        return response.json();
      };
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      await btn("Sessions").click();
      await page.getByRole("button", { name: /docs.example.test.*1 capture/ }).click();
      const members = page.getByRole("region", { name: "Interval details" });
      await members.getByRole("button", { name: "Edit", exact: true }).click();
      await expect(page.locator("body")).not.toContainText("Private browser tab");
      const original = await state();
      await category.selectOption({ label: "Research" });
      await btn("New project").click();
      await panel.getByLabel("New project name").fill("Harbor");
      await btn("Create project").click();
      await expect(project.locator("option:checked")).toHaveText("Harbor");
      await btn("Save entry").click();
      await expect(panel).toHaveCount(0);
      await btn("Week").click();
      await btn("Overview").click();
      await page.getByRole("button", { name: /Mon, Mar 9.*09:00.*docs.example.test/ }).click();
      await members.getByRole("button", { name: "Edit", exact: true }).click();
      await expect(project.locator("option:checked")).toHaveText("Harbor");
      await expect(category.locator("option:checked")).toHaveText("Research");
      await category.selectOption({ label: "Meeting" });
      await btn("Save entry").click();
      await expect(panel).toHaveCount(0);
      await expect(members.getByRole("button", { name: "Edit", exact: true })).toBeFocused();
      await btn("Reports").click();
      await btn("Mon, Mar 9").first().click();
      const row = page
        .getByRole("table", { name: "Day ribbon intervals" })
        .getByRole("row")
        .filter({ hasText: "docs.example.test" });
      await expect(row).toContainText("Meeting");
      await expect(row).toContainText("Harbor");
      await row.getByRole("button", { name: "Edit", exact: true }).click();
      await project.selectOption("");
      await btn("Save entry").click();
      await expect(row).toContainText("Unassigned");
      await expect(row).toContainText("20m");
      await expect(row).not.toContainText("Manual entry");
      const after = await state();
      expect(after.observed).toEqual(original.observed);
      expect(after.edited.entries).toEqual([]);
      expect(after.edited.spans[0]).toMatchObject({
        site: "docs.example.test",
        categoryId: "cat-meeting",
        projectId: null,
        durationMs: 1200000,
      });
      await btn("Day").click();
      await btn("Undo last edit").click();
      await expect.poll(async () => (await state()).edited.spans[0].projectId).toBe(after.projects[0].id);
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

test("the current scale and report grouping survive edits that cross the defaults", async ({ page }) => {
  const fake = await noisyDay(4);
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      const btn = (name: string) => page.getByRole("button", { name, exact: true });
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      await page.getByRole("button", { name: /4 captures/ }).click();
      const panel = page.getByTestId("entry-editor-panel");
      await btn("Edit").first().click();
      await panel.getByLabel("End time").fill("09:00:35");
      await btn("Save entry").click();
      await expect(panel).toHaveCount(0);
      await expect.soft(btn("Sessions")).toHaveAttribute("aria-pressed", "true", { timeout: 1800 });
      await btn("Reports").click();
      await expect(page.getByLabel("Color ribbons by")).toHaveValue("tool");
      await btn("Mon, Mar 9").first().click();
      await page
        .getByRole("table", { name: "Day ribbon intervals" })
        .getByRole("button", { name: "Edit", exact: true })
        .last()
        .click();
      await panel.getByLabel("Category", { exact: true }).selectOption({ label: "Research" });
      await btn("Save entry").click();
      await expect(panel).toHaveCount(0);
      await expect(page.getByRole("table", { name: "Day ribbon intervals" })).toContainText("Research");
      await expect(page.getByLabel("Color ribbons by")).toHaveValue("tool");
      await expect(page.getByRole("tab", { name: "Apps & sites" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});
