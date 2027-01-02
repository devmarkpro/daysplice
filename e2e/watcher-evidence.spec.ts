import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("Day and Week inspect a new local watcher only on demand", async ({ page }) => {
  const base = { timestamp: "2026-03-09T09:00:00.000Z", duration: 600 };
  const fake = await startFakeActivityWatch({
    buckets: { ...createStandardWebBuckets(), notes: { id: "notes", hostname: "work-mac", type: "notebook.page", client: "Notebook" } },
    eventsByBucket: {
      "aw-watcher-window_work-mac": [{ ...base, id: 1, data: { app: "Studio", title: "Sketch" } }],
      "aw-watcher-afk_work-mac": [{ ...base, id: 2, data: { status: "not-afk" } }],
      notes: [{ ...base, id: 3, data: { h1: "<b>Draft</b>", custom: { tools: ["Ink", null, false] }, url: "https://demo.invalid/page?omit-this" } }],
    },
  });
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "UTC" });
    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=work-mac`);
      const total = page.getByTestId("observed-active-total");
      await expect(total).toHaveText("10m");
      await page.getByRole("button", { name: /Studio.*10m/ }).first().click();
      const trigger = page.getByRole("button", { name: "Watcher details", exact: true });
      await expect(trigger).toBeVisible();
      expect(fake.requests.some((r) => r.pathname.includes("/notes/"))).toBe(false);
      const dialog = page.getByRole("dialog", { name: "Watcher details" });
      for (const view of ["Day", "Week"]) {
        if (view === "Week") {
          await page.getByRole("button", { name: "Week", exact: true }).click();
          await page.getByRole("button", { name: /Studio/ }).first().click();
        }
        await trigger.press("Enter");
        await expect(dialog).toContainText("notebook.page");
        await expect(dialog).not.toContainText("Draft");
        await dialog.locator("summary").filter({ hasText: "Overlapping" }).first().press("Enter");
        await expect(dialog).toContainText("<b>Draft</b>");
        await expect(dialog).toContainText("Ink");
        await expect(dialog).toContainText("https://demo.invalid/page");
        await expect(dialog).not.toContainText("omit-this");
        await expect(dialog.locator("a, b")).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
        await expect(view === "Day" ? total : page.getByTestId("week-observed-active-total")).toHaveText("10m");
      }
    } finally { await server.stop(); }
  } finally { await fake.close(); }
});

test("demo watcher details are offline and fit a phone with a saved accent", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const calls: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/")) calls.push(request.url()); });
  try {
    await page.addInitScript(() => localStorage.setItem("daysplice.appearance.v1", JSON.stringify({
      mode: "system", accent: "#8040bc", density: "comfortable",
    })));
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
      await page.getByRole("button", { name: "Intervals", exact: true }).click();
      await page.getByRole("region", { name: "Day timeline" }).locator("li[data-selectable] button[aria-expanded]").first().click();
      const trigger = page.getByRole("button", { name: "Watcher details", exact: true });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "Watcher details" });
      await dialog.locator("summary").filter({ hasText: "Overlapping" }).first().click();
      await expect(dialog).toContainText("workspace");
      for (const label of await dialog.locator("summary [data-role]").all()) {
        expect(await label.evaluate((el) => el.getBoundingClientRect().height <= Number.parseFloat(getComputedStyle(el).lineHeight) + 1)).toBe(true);
      }
      expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(trigger).toBeFocused();
    }
    expect(calls).toEqual([]);
  } finally { await server.stop(); }
});

test("Week Overview inspects only the selected half hour and pages through long fields", async ({ page }) => {
  const base = { timestamp: "2026-03-09T09:00:00.000Z", duration: 7200 };
  const fake = await startFakeActivityWatch({
    buckets: { ...createStandardWebBuckets(), drawings: { id: "drawings", hostname: "work-mac", type: "sketch.v2", client: "Illustration" } },
    eventsByBucket: {
      "aw-watcher-window_work-mac": [{ ...base, id: 1, data: { app: "Studio", title: "Sketch" } }],
      "aw-watcher-afk_work-mac": [{ ...base, id: 2, data: { status: "not-afk" } }],
      drawings: Array.from({ length: 16 }, (_, i) => ({
        ...base, id: i + 3, data: { page: `Spread ${i}`, summary: "synthetic".repeat(200) },
      })),
    },
  });
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "UTC" });
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${server.baseUrl}/week/2026-03-09?device=work-mac`);
      await page.getByRole("button", { name: "Overview", exact: true }).click();
      await page.getByRole("button", { name: /Mon, Mar 9.*09:00.*Studio/ }).click();
      await page.getByRole("button", { name: "Watcher details" }).click();
      const panel = page.getByRole("dialog", { name: "Watcher details" });
      const next = panel.getByRole("button", { name: "Next", exact: true });
      await expect(next).toBeVisible();
      const read = fake.requests.find((request) => request.pathname.includes("/drawings/"));
      expect(read?.searchParams).toMatchObject({ start: base.timestamp, end: "2026-03-09T09:30:00.000Z" });
      expect(await next.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(44);
      await next.click();
      const row = panel.locator("summary").filter({ hasText: "Overlapping" }).first();
      await row.press("Enter");
      await expect(panel.getByText("Spread 8", { exact: true })).toBeVisible();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(row).toBeFocused();
      expect(await row.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
        await panel.locator(":scope > div > header").evaluate((el) => el.getBoundingClientRect().bottom),
      );
      expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    } finally { await server.stop(); }
  } finally { await fake.close(); }
});
