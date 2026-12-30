import { expect, test, type Page } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

async function assertZeroOverflowAtWidths(page: Page, widths: readonly number[]): Promise<void> {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      )
      .toBe(0);
  }
}

test("category distribution ring and weekly category heatmap end-to-end: donut ring, ranked legend, 60m/30m bins, mixed-cell details, Unknown coverage, accessible table route to Day view, and 1440/1024/390px layout (#18)", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        { id: 1, timestamp: "2026-03-09T09:00:00.000Z", duration: 1800, data: { app: "Code Studio", title: "Atlas work (private)" } },
        { id: 2, timestamp: "2026-03-09T09:30:00.000Z", duration: 1800, data: { app: "Video Call", title: "Weekly sync (private)" } },
        { id: 3, timestamp: "2026-03-10T14:00:00.000Z", duration: 3600, data: { app: "Docs Reader", title: "Specs (private)" } },
        { id: 4, timestamp: "2026-03-11T11:00:00.000Z", duration: 1800, data: { app: "Terminal", title: "shell (private)" } },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 10, timestamp: "2026-03-09T09:00:00.000Z", duration: 3600, data: { status: "not-afk" } },
        { id: 11, timestamp: "2026-03-10T14:00:00.000Z", duration: 3600, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });

  try {
    const server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "UTC",
    });

    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=work-mac`);
      await expect(page.getByTestId("observed-active-total")).toHaveText("1h");

      // Assign Development (Code Studio) and Meeting (Video Call) via Rules API to produce a mixed 09:00-10:00 cell
      const sessionRes = await page.request.get(`${server.baseUrl}/api/v1/session`);
      const { csrfToken } = (await sessionRes.json()) as { readonly csrfToken: string };
      const ruleDefs = [
        { id: "r-dev", name: "Code Studio -> Dev", app: "Code Studio", categoryId: "cat-development" },
        { id: "r-meet", name: "Video Call -> Meeting", app: "Video Call", categoryId: "cat-meeting" },
      ];
      const applyRes = await page.request.put(`${server.baseUrl}/api/v1/edits/rules`, {
        headers: { Origin: server.baseUrl, "x-daysplice-csrf": csrfToken },
        data: {
          expectedRevision: 0,
          rules: ruleDefs.map((rule, priority) => ({
            id: rule.id,
            name: rule.name,
            enabled: true,
            priority,
            matchMode: "all",
            conditions: [{ field: "app", operator: "equals", value: rule.app }],
            projectId: null,
            categoryId: rule.categoryId,
          })),
        },
      });
      expect(applyRes.status()).toBe(200);

      await page.getByRole("button", { name: "Reports", exact: true }).click();
      const ws = page.getByTestId("reports-workspace");

      // 1) Category distribution ring: canvas + centered 2h total + ranked legend
      const distSection = ws.getByTestId("category-distribution-section");
      await expect(distSection.locator('[data-testid="category-distribution-ring-canvas"] canvas')).toBeVisible();
      await expect(distSection.getByTestId("distribution-ring-total")).toHaveText("2h");
      const legend = distSection.getByTestId("category-distribution-legend");
      await expect(legend).toContainText("Unassigned");
      await expect(legend).toContainText("50%");
      await expect(legend).toContainText("Development");
      await expect(legend).toContainText("25%");
      await expect(legend).toContainText("Meeting");

      // 2) Weekly category heatmap: canvas + explicit bin size + mixed cell notice
      const heatSection = ws.getByTestId("weekly-category-heatmap-section");
      await expect(
        heatSection.locator('[data-testid="weekly-category-heatmap-canvas"] canvas').first(),
      ).toBeVisible();
      await expect(heatSection.getByTestId("heatmap-bin-meta")).toContainText("Bin size: 60 minutes");
      await expect(heatSection.getByTestId("heatmap-bin-meta")).toContainText("1 mixed-category cell");

      // Inspect Wed 11:00-12:00 Unknown coverage row AND verify 390px layout with 60m table open
      await heatSection.getByRole("button", { name: "Show time-bin table" }).click();
      const heatTable = heatSection.getByTestId("heatmap-accessible-table");
      const wedUnknownRow = heatTable.locator("tbody tr", { hasText: "11:00 – 12:00" });
      await expect(wedUnknownRow).toContainText("Unknown coverage");
      await expect(wedUnknownRow).toContainText("Unknown 30m");
      await wedUnknownRow.getByRole("button", { name: "Inspect bin" }).click();
      await expect(heatSection.getByTestId("heatmap-cell-detail")).toContainText("Unknown 30m");
      await assertZeroOverflowAtWidths(page, [390, 1440]);

      // Inspect mixed Mon 09:00-10:00 cell (zero raw window titles) -> Open in Day view -> Back to report restores it
      await heatTable
        .locator("tbody tr", { hasText: "09:00 – 10:00" })
        .getByRole("button", { name: "Inspect bin" })
        .click();
      const cellDetail = heatSection.getByTestId("heatmap-cell-detail");
      await expect(cellDetail).toContainText("Mixed cell (2 categories)");
      await expect(cellDetail).toContainText("Development");
      await expect(cellDetail).toContainText("Meeting");
      await expect(cellDetail).not.toContainText("Atlas work");
      await expect(cellDetail).not.toContainText("Weekly sync");

      await cellDetail.getByRole("button", { name: "Open in Day view" }).first().click();
      const backBanner = page.getByTestId("back-to-report-banner");
      await expect(backBanner).toBeVisible();
      await backBanner.getByRole("button", { name: "← Back to report" }).click();
      await expect(page.getByTestId("heatmap-cell-detail")).toContainText("Mixed cell (2 categories)");

      // Switch to 30m bins and verify 1440 / 1024 / 390px layouts settle to zero overflow
      await page.getByRole("button", { name: "30m bins" }).click();
      await expect(page.getByTestId("heatmap-bin-meta")).toContainText("Bin size: 30 minutes");
      await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
