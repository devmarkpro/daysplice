import { chooseOrganization } from "./organization-picker.ts";
import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("reports foundation end-to-end: shared filters, Observed vs Edited parity, non-double-counted site attribution, distinct Unknown/Unassigned/Unattributed, ECharts + accessible table, max-range guard, drill-down & filter restore, privacy, and 1440/1024/390px layout (#17)", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        {
          id: 1,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 1800,
          data: { app: "Code Studio", title: "Atlas - parser.ts (private)" },
        },
        {
          id: 2,
          timestamp: "2026-03-09T09:30:00.000Z",
          duration: 1800,
          data: { app: "Google Chrome", title: "Docs tab (private)" },
        },
        {
          id: 3,
          timestamp: "2026-03-09T10:00:00.000Z",
          duration: 900,
          data: { app: "Google Chrome", title: "Private window (private)" },
        },
        // 10:30-10:50 unconfirmed window activity (no AFK event) -> 20m Unknown coverage
        {
          id: 4,
          timestamp: "2026-03-09T10:30:00.000Z",
          duration: 1200,
          data: { app: "Terminal", title: "secret-shell (private)" },
        },
      ],
      "aw-watcher-afk_work-mac": [
        {
          id: 10,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 4500,
          data: { status: "not-afk" },
        },
        {
          id: 11,
          timestamp: "2026-03-09T10:15:00.000Z",
          duration: 900,
          data: { status: "afk" },
        },
      ],
      "aw-watcher-web-chrome_work-mac": [
        {
          id: 20,
          timestamp: "2026-03-09T09:30:00.000Z",
          duration: 1800,
          data: { url: "https://docs.example.test/api?token=secret#frag" },
        },
        {
          id: 21,
          timestamp: "2026-03-09T10:00:00.000Z",
          duration: 900,
          data: { url: "https://private.example.test/secret", incognito: true },
        },
      ],
    },
  });

  try {
    const server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "UTC",
    });

    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=work-mac`);
      await expect(page.getByTestId("observed-active-total")).toHaveText("1h 15m");

      // 1) Create project Atlas and a 15m manual meeting (09:15-09:30) with private note
      await page.getByRole("button", { name: "Projects & categories" }).click();
      const orgPanel = page.getByTestId("organization-panel");
      await orgPanel.getByLabel("New project name").fill("Atlas");
      await orgPanel.getByRole("button", { name: "Add project" }).click();
      await expect(orgPanel).toContainText("Atlas");
      await orgPanel.getByRole("button", { name: "Done" }).click();

      await page.getByRole("button", { name: "New entry" }).click();
      const entryPanel = page.getByTestId("entry-editor-panel");
      await entryPanel.getByLabel("Label").fill("Planning call");
      await entryPanel
        .getByLabel("Notes (kept hidden until card is expanded)")
        .fill("Confidential call note");
      await entryPanel.getByLabel("Start date").fill("2026-03-09");
      await entryPanel.getByLabel("Start time").fill("09:15");
      await entryPanel.getByLabel("End date").fill("2026-03-09");
      await entryPanel.getByLabel("End time").fill("09:30");
      await chooseOrganization(entryPanel.getByLabel("Project"), "Atlas");
      await chooseOrganization(entryPanel.getByLabel("Category"), "Meeting");
      await entryPanel.getByRole("button", { name: "Save entry" }).click();
      await expect(entryPanel).toHaveCount(0);

      // 2) Switch to Reports via shared Calendar range switcher
      await page.getByRole("button", { name: "Reports", exact: true }).click();
      await page.getByRole("link", { name: "Breakdown", exact: true }).click();
      const workspace = page.getByTestId("reports-workspace");
      await expect(workspace).toBeVisible();

      // Distinct totals: Active 1h 15m, Unassigned category 1h, Unattributed 15m, Idle 15m, Unknown 20m!
      await expect(workspace.getByTestId("report-filtered-active-total")).toHaveText("1h 15m");
      await expect(workspace.getByTestId("report-unassigned-total")).toHaveText("1h");
      await expect(workspace.getByTestId("report-unattributed-total")).toHaveText("15m");
      await expect(workspace.getByTestId("report-idle-total")).toHaveText("15m");
      await expect(workspace.getByTestId("report-unknown-total")).toHaveText("20m");

      // ECharts prototype rendered a canvas element cleanly
      await expect(workspace.locator('[data-testid="report-echarts-prototype"] canvas')).toBeVisible();

      // 3) Inspect Apps & sites tab -> verify zero browser double counting & privacy!
      await workspace.getByRole("tab", { name: "Apps & sites" }).click();
      const table = workspace.getByTestId("report-breakdown-table");
      await expect(table).toContainText("docs.example.test");
      await expect(table).toContainText("via Google Chrome");
      await expect(table).toContainText("30m");
      await expect(table).toContainText("Code Studio");
      await expect(table).toContainText("Unattributed");
      // Incognito Chrome fell back to app Google Chrome (15m), NOT 45m!
      const chromeRow = table.locator("tbody tr", { hasText: /^Google Chrome/ });
      await expect(chromeRow).toContainText("15m");

      // Strict privacy: zero raw window titles, query params, or notes anywhere in Reports!
      await expect(workspace).not.toContainText("parser.ts");
      await expect(workspace).not.toContainText("secret-shell");
      await expect(workspace).not.toContainText("token=secret");
      await expect(workspace).not.toContainText("Confidential call note");

      // 4) Switch basis to Observed -> manual meeting disappears (Unattributed -> 0m, Code Studio -> 30m)!
      await page.getByRole("button", { name: "Observed", exact: true }).click();
      await expect(workspace.getByTestId("report-unattributed-total")).toHaveText("0m");
      const codeRowObserved = table.locator("tbody tr", { hasText: "Code Studio" });
      await expect(codeRowObserved).toContainText("30m");

      // Switch back to Edited and filter by Project = Atlas -> 15m (Planning call only!)
      await page.getByRole("button", { name: "Edited", exact: true }).click();
      await chooseOrganization(page.getByLabel("Filter by project"), "Atlas");
      await expect(workspace.getByTestId("report-filtered-active-total")).toHaveText("15m");

      // 5) Drill down into Unattributed -> Open in Day view -> Back to report restores filters + drilldown!
      await table
        .locator("tbody tr", { hasText: "Unattributed" })
        .getByRole("button", { name: "Inspect intervals" })
        .click();
      const drilldown = workspace.getByTestId("report-drilldown-panel");
      await expect(drilldown).toContainText("Planning call");
      await expect(drilldown).not.toContainText("Confidential call note");

      await drilldown.getByRole("button", { name: "Open in Day view" }).click();
      const backBanner = page.getByTestId("back-to-report-banner");
      await expect(backBanner).toBeVisible();
      await expect(page.getByRole("button", { name: /Planning call.*15m/ })).toBeVisible();

      // Temporarily clear filters in Day view, then return to report -> restores Reports view, exact Atlas project filter, and Unattributed drilldown!
      const atlasProjectId = await page.getByLabel("Filter by project").getAttribute("data-value") ?? "";
      expect(atlasProjectId.length).toBeGreaterThan(0);
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(page.getByLabel("Filter by project")).toHaveAttribute("data-value", "");

      await backBanner.getByRole("button", { name: "← Back to report" }).click();
      await expect(page.getByTestId("reports-workspace")).toBeVisible();
      await expect(page.getByLabel("Filter by project")).toHaveAttribute("data-value", atlasProjectId);
      await expect(page.getByTestId("report-drilldown-panel")).toContainText("Planning call");
      await expect(page).toHaveURL(/#breakdown$/);

      await page.getByRole("button", { name: "Day", exact: true }).click();
      await page.getByRole("button", { name: "Reports", exact: true }).click();
      await expect(page.locator("#insights")).toBeVisible();
      await expect(page.getByTestId("report-drilldown-panel")).toHaveCount(0);

      // 6) Max range enforcement (>14 days rejected clearly)
      await page.getByRole("button", { name: "Custom range" }).click();
      await page.getByLabel("Report from").fill("2026-03-01");
      await page.getByLabel("Report to").fill("2026-03-20");
      await expect(page.getByTestId("report-range-error")).toContainText("14 days (336 hours)");

      // Switch back to Selected week and verify responsive 1440 / 1024 / 390px zero horizontal overflow
      await page.getByRole("button", { name: "Selected week" }).click();
      await expect(page.getByTestId("report-filtered-active-total")).toHaveText("15m");
      for (const width of [1440, 1024, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBe(0);
      }

      // Strictly GET-only upstream ActivityWatch traffic
      expect(fakeAw.requests.length).toBeGreaterThan(0);
      expect(fakeAw.requests.every((req) => req.method === "GET")).toBe(true);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
