import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";

test("read ordered days, open intervals and compare scored bins using only synthetic data", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) calls.push(request.url());
  });
  try {
    await page.goto(`${server.baseUrl}/demo?view=reports`);
    const area = page.getByRole("region", { name: "Time insights" });
    const button = (name: string) => area.getByRole("button", { name, exact: true });
    for (const key of ["project", "tool", "category"]) {
      await area.getByLabel("Color ribbons by").selectOption(key);
      if (key === "tool") await expect(area).toContainText("Calendar · 20m");
      await expect(area.getByRole("button", { name: /Open Mon, Mar 9 09:00/ })).toBeVisible();
    }
    await expect(area).toContainText("Development");
    await area.getByRole("button", { name: "Mon, Mar 9", exact: true }).press("Enter");
    await area.getByRole("button", { name: "Open in Day view" }).first().click();
    await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
    await expect(page.locator('[data-selected="true"] button:focus')).toHaveCount(1);
    await page.getByRole("button", { name: /Back to report/ }).click();
    await expect(area.getByRole("table", { name: "Day ribbon intervals" })).toBeVisible();
    await button("Focus rhythm").click();
    await area.getByLabel("Overlay day").selectOption("2026-03-10");
    await area
      .getByRole("table", { name: "Focus rhythm by clock time" })
      .getByRole("button")
      .first()
      .press("Enter");
    await expect(area.getByRole("table", { name: "Focus rhythm intervals" })).toBeVisible();
    await page.getByRole("button", { name: "All sections" }).click();
    await page.getByRole("group", { name: "Focus heatmap bin size" }).getByText("30m bins").click();
    await expect(area.getByRole("table", { name: "Focus rhythm intervals" })).toHaveCount(0);
    await button("Compare periods").click();
    await expect(area).toContainText("No comparable activity");
    await area.getByRole("button", { name: /with the three days before/ }).click();
    await expect(area.getByRole("table", { name: "Recorded time comparison" })).toBeVisible();
    await page.getByRole("button", { name: "Table only", exact: true }).click();
    await button("Day ribbons").click();
    await expect(area.getByRole("table", { name: "Day ribbon totals" })).toBeVisible();
    expect(calls).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("comparison is opt-in and supports a previous-period drill-down on a phone", async ({ page }) => {
  const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({
    activityWatchUrl: fake.url,
    reportingTimeZone: "America/New_York",
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(
      `${server.baseUrl}/demo?view=reports&reportPreset=custom&reportStart=2026-03-12&reportEnd=2026-03-14`,
    );
    const panel = page.getByRole("region", { name: "Time insights" });
    for (const name of ["Day ribbons", "Focus rhythm", "Compare periods"]) {
      await panel.getByRole("button", { name }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    }
    await expect(panel).toContainText("Mon, Mar 9 to Wed, Mar 11");
    await panel.getByRole("button", { name: "By category" }).click();
    await panel.getByRole("button", { name: "Development" }).click();
    await panel.getByText(/Previous intervals/).click();
    await panel.getByRole("button", { name: "Open in Day view" }).first().click();
    await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
    await expect(page.locator('[data-selected="true"] button:focus')).toHaveCount(1);
    await page.getByRole("button", { name: /Back to report/ }).click();
    await expect(panel.getByRole("table", { name: "Recorded time comparison" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "By category" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(panel.getByRole("button", { name: "Development" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(panel.getByRole("button", { name: "Open in Day view" }).first()).toBeVisible();
    let liveReads = 0;
    page.on("request", (request) => {
      if (request.url().includes("/reports/summary?")) liveReads++;
    });
    await page.getByRole("button", { name: "Exit demo" }).click();
    await expect(panel.getByRole("button", { name: "Day ribbons" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(liveReads).toBe(1);
  } finally {
    await server.stop();
    await fake.close();
  }
});

test("failed prior reads leave current totals usable and retry with the same basis and filters", async ({
  page,
}) => {
  const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({
    activityWatchUrl: fake.url,
    reportingTimeZone: "America/New_York",
  });
  const queries: URL[] = [];
  try {
    await page.route("**/reports/summary?*", async (route) => {
      queries.push(new URL(route.request().url()));
      if (queries.length === 2) await route.abort();
      else if (queries.length === 3) {
        const response = await route.fetch();
        const body = await response.json();
        await route.fulfill({ response, json: { ...body, revision: body.revision + 1 } });
      } else await route.continue();
    });
    await page.goto(
      `${server.baseUrl}/?view=reports&date=2026-03-09&device=workstation-alpha&basis=observed&category=__unassigned__`,
    );
    const area = page.getByRole("region", { name: "Time insights" });
    await expect(area).toBeVisible();
    expect(queries).toHaveLength(1);
    await page.getByRole("button", { name: "All sections" }).click();
    await area.getByRole("button", { name: "Compare periods" }).click();
    await expect(area.getByRole("alert")).toBeVisible();
    await expect(page.getByTestId("weekly-category-heatmap-section")).toBeVisible();
    await area.getByRole("button", { name: "Retry comparison" }).click();
    await expect.poll(() => queries.length).toBe(3);
    await expect(area.getByRole("alert")).toContainText("changed between reads");
    await area.getByRole("button", { name: "Refresh both periods" }).click();
    await expect.poll(() => queries.length).toBe(5);
    await expect(area.getByRole("alert")).toHaveCount(0);
    expect(queries[1]?.href).toBe(queries[2]?.href);
    for (const key of ["basis", "categoryId", "deviceId"]) {
      expect(queries[1]?.searchParams.get(key)).toBeTruthy();
      expect(queries[1]?.searchParams.get(key)).toBe(queries[0]?.searchParams.get(key));
    }
  } finally {
    await server.stop();
    await fake.close();
  }
});

test("comparisons distinguish missing dates from zero matching time", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(
      `${server.baseUrl}/demo?view=reports&reportPreset=custom&reportStart=2026-03-13&reportEnd=2026-03-16&category=cat-study`,
    );
    const area = page.getByRole("region", { name: "Time insights" });
    await area.getByRole("button", { name: "Compare periods" }).click();
    await expect(area).toContainText("Current dates without data: Sun, Mar 15; Mon, Mar 16");
    await expect(area).not.toContainText("Previous dates without data");
  } finally {
    await server.stop();
  }
});

test("a report arrival waits for the refreshed Day row from another tab", async ({ page }) => {
  const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({
    activityWatchUrl: fake.url,
    reportingTimeZone: "America/New_York",
  });
  const other = await page.context().newPage();
  try {
    const url = `${server.baseUrl}/?date=2026-03-09&device=workstation-alpha`;
    await page.goto(url);
    await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
    await other.goto(url);
    await other.getByRole("button", { name: "New entry" }).click();
    await other.getByLabel("Label", { exact: true }).fill("Evening practice");
    await other.getByLabel("Start time").fill("19:00");
    await other.getByLabel("End time").fill("20:00");
    await other.getByRole("button", { name: "Save entry" }).click();
    await expect(other.getByTestId("entry-editor-panel")).toHaveCount(0);
    await page.getByRole("button", { name: "Reports", exact: true }).click();
    const area = page.getByRole("region", { name: "Time insights" });
    await area.getByRole("button", { name: "Mon, Mar 9", exact: true }).click();
    await area
      .getByRole("row")
      .filter({ hasText: "Evening practice" })
      .getByRole("button", { name: "Open in Day view" })
      .click();
    const card = page.getByRole("button", { name: /Evening practice/ }).first();
    await expect(card).toBeFocused();
    await expect(card).toBeInViewport();
  } finally {
    await other.close();
    await server.stop();
    await fake.close();
  }
});
