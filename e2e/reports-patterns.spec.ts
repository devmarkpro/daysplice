import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("category distribution ring and weekly category heatmap end-to-end: donut ring, ranked legend, 60m/30m bins, mixed-cell details, Unknown coverage, accessible table route to Day view, and 1440/1024/390px layout (#18)", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        // Mon 09:00-09:30 Code Studio + Mon 09:30-10:00 Video Call -> MIXED 09:00-10:00 60m bin!
        {
          id: 1,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 1800,
          data: { app: "Code Studio", title: "Atlas work (private)" },
        },
        {
          id: 2,
          timestamp: "2026-03-09T09:30:00.000Z",
          duration: 1800,
          data: { app: "Video Call", title: "Weekly sync (private)" },
        },
        // Tue 14:00-15:00 Docs Reader (Unassigned)
        {
          id: 3,
          timestamp: "2026-03-10T14:00:00.000Z",
          duration: 3600,
          data: { app: "Docs Reader", title: "Specs (private)" },
        },
        // Wed 11:00-11:30 unconfirmed window activity -> Unknown coverage!
        {
          id: 4,
          timestamp: "2026-03-11T11:00:00.000Z",
          duration: 1800,
          data: { app: "Terminal", title: "shell (private)" },
        },
      ],
      "aw-watcher-afk_work-mac": [
        {
          id: 10,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 3600,
          data: { status: "not-afk" },
        },
        {
          id: 11,
          timestamp: "2026-03-10T14:00:00.000Z",
          duration: 3600,
          data: { status: "not-afk" },
        },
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

      // Assign Development (Code Studio) and Meeting (Video Call) via Rules API to create a clean mixed 09:00-10:00 cell
      const sessionRes = await page.request.get(`${server.baseUrl}/api/v1/session`);
      const { csrfToken } = (await sessionRes.json()) as { readonly csrfToken: string };
      const applyRes = await page.request.put(`${server.baseUrl}/api/v1/edits/rules`, {
        headers: { Origin: server.baseUrl, "x-daysplice-csrf": csrfToken },
        data: {
          expectedRevision: 0,
          rules: [
            {
              id: "r-dev",
              name: "Code Studio -> Dev",
              enabled: true,
              priority: 0,
              matchMode: "all",
              conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
              projectId: null,
              categoryId: "cat-development",
            },
            {
              id: "r-meet",
              name: "Video Call -> Meeting",
              enabled: true,
              priority: 1,
              matchMode: "all",
              conditions: [{ field: "app", operator: "equals", value: "Video Call" }],
              projectId: null,
              categoryId: "cat-meeting",
            },
          ],
        },
      });
      expect(applyRes.status()).toBe(200);

      // Navigate to Reports
      await page.getByRole("button", { name: "Reports", exact: true }).click();
      const ws = page.getByTestId("reports-workspace");

      // 1) Category distribution ring renders canvas + centered total 2h + ranked legend (Unassigned 1h 50%, Development 30m 25%, Meeting 30m 25%)
      const distSection = ws.getByTestId("category-distribution-section");
      await expect(distSection.locator('[data-testid="category-distribution-ring-canvas"] canvas')).toBeVisible();
      await expect(distSection.getByTestId("distribution-ring-total")).toHaveText("2h");
      const legend = distSection.getByTestId("category-distribution-legend");
      await expect(legend).toContainText("Unassigned");
      await expect(legend).toContainText("50%");
      await expect(legend).toContainText("Development");
      await expect(legend).toContainText("25%");
      await expect(legend).toContainText("Meeting");

      // 2) Weekly category heatmap renders canvas + explicit bin metadata + mixed cell notice
      const heatSection = ws.getByTestId("weekly-category-heatmap-section");
      await expect(
        heatSection.locator('[data-testid="weekly-category-heatmap-canvas"] canvas').first(),
      ).toBeVisible();
      await expect(heatSection.getByTestId("heatmap-bin-meta")).toContainText("Bin size: 60 minutes");
      await expect(heatSection.getByTestId("heatmap-bin-meta")).toContainText("1 mixed-category cell");

      // Open keyboard-accessible time-bin table, inspect Wed 11:00-12:00 Unknown coverage row AND mixed Mon 09:00-10:00 cell!
      await heatSection.getByRole("button", { name: "Show time-bin table" }).click();
      const heatTable = heatSection.getByTestId("heatmap-accessible-table");
      const wedUnknownRow = heatTable.locator("tbody tr", { hasText: "11:00 – 12:00" });
      await expect(wedUnknownRow).toContainText("Unknown coverage");
      await expect(wedUnknownRow).toContainText("Unknown 30m");
      await wedUnknownRow.getByRole("button", { name: "Inspect bin" }).click();
      await expect(heatSection.getByTestId("heatmap-cell-detail")).toContainText("Unknown 30m");

      // Check 60m layout at 390px WITH time-bin table open using auto-waiting expect.poll after ECharts resize!
      await page.setViewportSize({ width: 390, height: 900 });
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        )
        .toBe(0);
      await page.setViewportSize({ width: 1440, height: 900 });

      await heatTable
        .locator("tbody tr", { hasText: "09:00 – 10:00" })
        .getByRole("button", { name: "Inspect bin" })
        .click();

      const cellDetail = heatSection.getByTestId("heatmap-cell-detail");
      await expect(cellDetail).toContainText("Mixed cell (2 categories)");
      await expect(cellDetail).toContainText("Development");
      await expect(cellDetail).toContainText("Meeting");
      // Privacy: zero raw window titles in cell detail
      await expect(cellDetail).not.toContainText("Atlas work");
      await expect(cellDetail).not.toContainText("Weekly sync");

      // Open interval from the heatmap cell directly in Day view -> Back to report restores selected heatmap cell!
      await cellDetail.getByRole("button", { name: "Open in Day view" }).first().click();
      const backBanner = page.getByTestId("back-to-report-banner");
      await expect(backBanner).toBeVisible();
      await backBanner.getByRole("button", { name: "← Back to report" }).click();
      await expect(page.getByTestId("heatmap-cell-detail")).toContainText("Mixed cell (2 categories)");

      // Switch bin size to 30m -> Mon 09:00-09:30 and 09:30-10:00 become two pure cells (0 mixed cells!)
      await page.getByRole("button", { name: "30m bins" }).click();
      await expect(page.getByTestId("heatmap-bin-meta")).toContainText("Bin size: 30 minutes");

      // Verify 1440 / 1024 / 390px responsive layouts settle to zero horizontal overflow in 30m mode too
      for (const width of [1440, 1024, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await expect
          .poll(() =>
            page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            ),
          )
          .toBe(0);
      }
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
