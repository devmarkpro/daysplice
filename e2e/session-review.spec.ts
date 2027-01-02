import { chooseOrganization, createOrganization } from "./organization-picker.ts";
import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

function noisyDay(count = 180, seconds = 10) {
  const start = Date.parse("2026-03-09T09:00:00Z");
  const windows = Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    timestamp: new Date(start + i * seconds * 1000).toISOString(),
    duration: seconds - 0.001,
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
          duration: count * seconds,
          data: { status: "not-afk" },
        },
      ],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
}

test("category changes keep the edited capture open when its session splits", async ({ page }) => {
  const fake = await noisyDay(2, 300);
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const assign = async (label: string) => {
        const panel = page.getByTestId("entry-editor-panel");
        await chooseOrganization(panel.getByLabel("Category", { exact: true }), label);
        await button("Save entry").click();
        await expect(panel).toHaveCount(0);
      };
      for (const time of ["09:00", "09:05"]) {
        await button(`Edit captured interval at ${time}`).click();
        await assign("Research");
      }
      await button("Sessions").click();
      await page.getByRole("button", { name: /2 captures/ }).click();
      await button("Edit").last().click();
      await assign("Meeting");
      const day = page.getByRole("region", { name: "Day sessions" });
      await expect(day).toContainText("2 work sessions");
      const edited = day.getByRole("group", { name: /Studio 09:05/ });
      await expect(edited.getByRole("button", { name: "Edit" })).toBeFocused();
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

test("treemap tiles remember separate pages even on the same date", async ({ page }) => {
  const fake = await noisyDay();
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      await page.goto(`${server.baseUrl}/reports/week/2026-03-09?device=work-mac`);
      await page.getByRole("link", { name: "Tools", exact: true }).click();
      const section = page.getByTestId("category-treemap-section");
      await section.getByRole("button", { name: "Show treemap table" }).click();
      const tree = section.getByRole("table", {
        name: "Accessible nested category and tool treemap table",
      });
      const pick = (label: string) =>
        tree
          .locator("tbody tr", { hasText: label })
          .getByRole("button", { name: "Inspect intervals" })
          .click();
      const next = section.getByRole("button", { name: "Next intervals" });
      await pick("Studio");
      await next.press("Enter");
      await expect(section).toContainText("26–50 of 150");
      await pick("Notebook");
      await expect(section.getByRole("group", { name: /tile pages/ })).toContainText("1–25 of 30");
      await next.press("Enter");
      await expect(next).toHaveAttribute("aria-disabled", "true");
      await expect(next).toBeFocused();
      await pick("Studio");
      await expect(section).toContainText("26–50 of 150");
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

test("unscored days keep coverage in the tooltip and readable capture times", async ({ page }) => {
  const start = "2026-03-09T09:00:00.437Z";
  const fake = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets(),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        { id: 1, timestamp: start, duration: 1799.218, data: { app: "Studio", title: "Work" } },
        {
          id: 2,
          timestamp: "2026-03-09T09:29:59.655Z",
          duration: 0.2,
          data: { app: "Chat", title: "Ping" },
        },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 1, timestamp: start, duration: 1859.418, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      await page.getByRole("button", { name: "Sessions", exact: true }).click();
      await page.getByRole("button", { name: /2 captures/ }).click();
      const detail = page.getByRole("region", { name: "Interval details" });
      await expect(detail).toContainText("09:00 – 09:29:59");
      await expect(detail).toContainText("09:29:59.655 – 09:29:59.855");
      await page.getByRole("button", { name: "Reports", exact: true }).click();
      await page.getByRole("link", { name: "Distribution", exact: true }).click();
      await page.getByRole("button", { name: "View apps and sites" }).press("Enter");
      await expect(page.getByRole("tab", { name: "Apps & sites" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByTestId("report-breakdown-table")).toContainText("Studio");
      await page.getByRole("link", { name: "Focus", exact: true }).click();
      const chart = page.getByTestId("daily-focus-lines-canvas");
      await expect(chart.locator("canvas").first()).toBeVisible();
      await chart.hover({ position: { x: 70, y: 80 } });
      await expect(chart).toContainText("Not scored");
      await expect(chart).toContainText("Partial coverage");
      await expect(chart).toContainText("Unknown 1m");
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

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
      await expect(day).toContainText("09:00 – 09:00:09");
      await expect(day).not.toContainText("09:00:09.999");
      await expect(day).not.toContainText("Private draft");
      await expect(day).toContainText("09:00:10");
      await day.getByRole("button", { name: "Edit", exact: true }).first().click();
      await expect(page.getByTestId("entry-editor-panel")).toContainText("09:00:09.999");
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
      await button("All sections").click();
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
    await chooseOrganization(page.getByTestId("entry-editor-panel").getByLabel("Category", { exact: true }), "Meeting");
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
    await chooseOrganization(category, "Research");
    await chooseOrganization(category, original);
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
      await chooseOrganization(category, "Research");
      await createOrganization(panel.getByLabel("Project", { exact: true }), "Harbor");
      await expect(project).toHaveValue("Harbor");
      await btn("Save entry").click();
      await expect(panel).toHaveCount(0);
      await btn("Week").click();
      await btn("Overview").click();
      await page.getByRole("button", { name: /Mon, Mar 9.*09:00.*docs.example.test/ }).click();
      await members.getByRole("button", { name: "Edit", exact: true }).click();
      await expect(project).toHaveValue("Harbor");
      await expect(category).toHaveValue("Research");
      await chooseOrganization(category, "Meeting");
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
      await chooseOrganization(project, "Unassigned");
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
      await chooseOrganization(panel.getByLabel("Category", { exact: true }), "Research");
      await btn("Save entry").click();
      await expect(panel).toHaveCount(0);
      await expect(page.getByRole("table", { name: "Day ribbon intervals" })).toContainText("Research");
      await expect(page.getByLabel("Color ribbons by")).toHaveValue("tool");
      await page.getByRole("link", { name: "Breakdown" }).click();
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

test("a fragmented phone day starts with its total and actual work", async ({ page }) => {
  const fake = await noisyDay(3_000, 8);
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      const sessions = page.getByRole("region", { name: "Day sessions" });
      const first = sessions.getByRole("listitem").first();
      await expect(first).toBeVisible();
      expect(await first.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThanOrEqual(320);
      expect(await sessions.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
      const total = page.getByRole("button", { name: /Edited active time/ });
      await expect(total).toBeInViewport();
      await expect(total).toContainText(await page.getByTestId("edited-active-total").innerText());
      await total.press("Enter");
      await expect(page.locator("#edited-totals-heading")).toBeFocused();
      await expect(page.locator("#edited-totals-heading")).toBeInViewport();
      await expect(page.locator("body")).not.toContainText("Private draft");
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

test("breaks between sessions fold into separators that keep totals and open from the keyboard and the strip", async ({ page }) => {
  const at = (time: string) => new Date(`2026-03-09T${time}Z`).toISOString();
  const window = (id: number, time: string, seconds: number, app: string) => ({
    id,
    timestamp: at(time),
    duration: seconds,
    data: { app, title: `Private draft ${id}` },
  });
  const afk = (id: number, time: string, seconds: number, status: "afk" | "not-afk") => ({
    id,
    timestamp: at(time),
    duration: seconds,
    data: { status },
  });
  const fake = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      // 09:30 to 09:43:05 is a short break (13 minutes Idle, then 5 seconds with no window),
      // 10:03:00.000 to .400 is watcher timing, and 10:23:00.400 to 12:02 is a long break
      // (Idle until 12:00, then 2 minutes with no window).
      "aw-watcher-window_work-mac": [
        window(1, "09:00:00", 1800, "Studio"),
        window(2, "09:43:05", 1195, "Notebook"),
        window(3, "10:03:00.400", 1200, "Studio"),
        window(4, "12:02:00", 1680, "Studio"),
      ],
      "aw-watcher-afk_work-mac": [
        afk(1, "09:00:00", 1800, "not-afk"),
        afk(2, "09:30:00", 780, "afk"),
        afk(3, "09:43:00", 2400.4, "not-afk"),
        afk(4, "10:23:00.400", 5819.6, "afk"),
        afk(5, "12:00:00", 1800, "not-afk"),
      ],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      await expect(page.getByTestId("edited-active-total")).toHaveText("1h 38m");
      await expect(page.getByTestId("edited-unknown-total")).toHaveText("2m");
      // A small day opens in Intervals, so choose the grouped scale.
      await page.getByRole("button", { name: "Sessions", exact: true }).click();
      const day = page.getByRole("region", { name: "Day sessions" });
      await expect(day.getByText("4 work sessions")).toBeVisible();
      const separators = day.getByTestId("session-gap");
      await expect(separators).toHaveCount(2);
      // Only the separator names Unknown time; the 400 ms of watcher timing reaches no summary.
      await expect(day.locator('li:not([data-testid="session-gap"])')).not.toContainText([/unknown/i]);

      const short = day.getByRole("button", { name: "Idle 13m, Unknown 5s, 09:30 to 09:43" });
      await expect(short).toHaveText(/Idle 13m · Unknown 5s/);
      const long = day.getByRole("button", { name: "Idle 1h 37m, Unknown 2m, 10:23 to 12:02" });
      await expect(separators.nth(1)).toHaveAttribute("data-long", "true");
      expect((await short.boundingBox())?.height).toBeGreaterThanOrEqual(24);

      await short.focus();
      await page.keyboard.press("Enter");
      await expect(short).toHaveAttribute("aria-expanded", "true");
      const details = day.getByRole("region", { name: "Interval details" });
      await expect(details.getByRole("group")).toHaveCount(2);
      await expect(details).toContainText("Unknown");
      await details.getByRole("button", { name: "Inspect", exact: true }).first().click();
      await expect(page.getByRole("button", { name: "Intervals", exact: true })).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("button", { name: "Sessions", exact: true }).click();

      // The strip steps through sessions and separators, so the keyboard reaches the break and lands on it.
      const strip = page.getByRole("slider", { name: "Jump to time" });
      await strip.focus();
      await strip.press("Home");
      for (let step = 0; step < 8; step += 1) {
        if ((await strip.getAttribute("aria-valuetext"))?.startsWith("Idle 1h 37m")) break;
        await strip.press("ArrowRight");
      }
      await expect(strip).toHaveAttribute("aria-valuetext", "Idle 1h 37m · Unknown 2m, 10:23 to 12:02, 1h 39m");
      await strip.press("Enter");
      await expect(long).toBeFocused();
      await expect(separators.nth(1)).toHaveAttribute("data-landed", "true");
      await expect(page.getByTestId("edited-active-total")).toHaveText("1h 38m");

      await page.setViewportSize({ width: 390, height: 844 });
      expect((await short.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      // On the narrowest phones the two kinds wrap between each other instead of spilling over the rule.
      await page.setViewportSize({ width: 320, height: 700 });
      const label = separators.nth(1).locator("button > span").nth(2);
      await expect(label).toHaveText("Idle 1h 37m · Unknown 2m");
      expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});
