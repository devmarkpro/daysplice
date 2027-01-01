import { chooseOrganization } from "./organization-picker.ts";
import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

test("workspace visits restore the day, week, filters and report with Back and Forward", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) calls.push(request.url());
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await page.goto(`${server.baseUrl}/demo?date=2026-03-09&device=workstation-alpha`);
    await expect(page).toHaveURL(`${server.baseUrl}/demo/day/2026-03-09?device=workstation-alpha`);
    await button("New entry").click();
    await page.getByLabel("Label", { exact: true }).fill("Synthetic visit");
    await button("Save entry").click();
    await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);
    await button("Week").click();
    await chooseOrganization(page.getByLabel("Filter by category"), "Meeting");
    await button("Observed").click();
    const week = page.url();
    expect(new URL(week).pathname).toBe("/demo/week/2026-03-09");
    await button("Reports").click();
    await expect(page.getByTestId("reports-workspace")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(week);
    await expect(page.getByTestId("week-timeline-grid")).toBeVisible();
    await expect(button("Observed")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Filter by category")).toHaveAttribute("data-value", "cat-meeting");
    await page.goBack();
    await expect(button("Edited")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Filter by category")).toHaveAttribute("data-value", "");
    await expect(page.getByRole("button", { name: /Synthetic visit/ }).first()).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(week);
    await page.goForward();
    await expect(page.getByTestId("reports-workspace")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Filter by category")).toHaveAttribute("data-value", "cat-meeting");
    expect(calls).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("legacy custom reports reload by path and preserve the drill-down on browser Back", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(
      `${server.baseUrl}/demo?view=reports&reportPreset=custom&reportStart=2026-03-12&reportEnd=2026-03-14`,
    );
    const path = `${server.baseUrl}/demo/reports/custom/2026-03-12/2026-03-14`;
    await expect(page).toHaveURL(path);
    await page.reload();
    const area = page.getByRole("region", { name: "Time insights" });
    await area.getByRole("button", { name: "Thu, Mar 12", exact: true }).click();
    await area.getByRole("button", { name: "Open in Day view" }).first().click();
    await expect(page).toHaveURL(`${server.baseUrl}/demo/day/2026-03-12`);
    await page.goBack();
    await expect(page).toHaveURL(path);
    await expect(area.getByRole("table", { name: "Day ribbon intervals" })).toBeVisible();
  } finally {
    await server.stop();
  }
});

test("Back does not discard an open draft or switch days behind it", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await page.getByRole("button", { name: "Next day", exact: true }).click();
    await page.getByRole("button", { name: "New entry" }).click();
    const label = page.getByLabel("Label", { exact: true });
    await label.fill("Draft visit");
    await page.goBack();
    await expect(page).toHaveURL(`${server.baseUrl}/demo/day/2026-03-10`);
    await expect(label).toHaveValue("Draft visit");
    await expect(page.getByRole("button", { name: "Keep editing" })).toBeFocused();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await page.getByRole("button", { name: "New entry" }).click();
    await page.goBack();
    await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);
    await expect(page).toHaveURL(`${server.baseUrl}/demo/day/2026-03-10`);
    await page.goBack();
    await expect(page).toHaveURL(`${server.baseUrl}/demo/day/2026-03-09`);
  } finally {
    await server.stop();
  }
});

test("an undated visit restores its original day across midnight without another entry", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer({ reportingTimeZone: "UTC" });
  let date = "2026-03-09";
  try {
    await page.route("**/api/v1/health", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), checkedAt: `${date}T12:00:00.000Z` },
      });
    });
    await page.goto(`${server.baseUrl}/day`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("March 9, 2026");
    const initial = await page.evaluate(() => history.length);
    await page.getByRole("button", { name: "Open Demo mode" }).click();
    await expect(page.getByTestId("demo-badge")).toBeVisible();
    date = "2026-03-10";
    await page.goBack();
    await expect(page.getByRole("button", { name: "Open Demo mode" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("March 9, 2026");
    expect(await page.evaluate(() => history.length)).toBe(initial + 1);
  } finally {
    await server.stop();
  }
});
