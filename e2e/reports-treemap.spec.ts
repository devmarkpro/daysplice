import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import {
  assertZeroOverflowAtWidths,
  startBuiltLoopbackServer,
} from "./server.ts";

test("category app and site treemap end-to-end: nested tiles, repeated app across categories, Unattributed manual entries, expanding tiny tiles, long names, keyboard drill-down, and 1440/1024/390px layout (#20)", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        // Development: Code Studio (90m) + 3 tiny long-named tools (1m each -> Other (3 tools))
        { id: 1, timestamp: "2026-03-09T09:00:00.000Z", duration: 5400, data: { app: "Code Studio", title: "Atlas private" } },
        { id: 2, timestamp: "2026-03-09T10:30:00.000Z", duration: 60, data: { app: "long-diagnostic-helper-one.internal.tools", title: "Atlas" } },
        { id: 3, timestamp: "2026-03-09T10:31:00.000Z", duration: 60, data: { app: "long-diagnostic-helper-two.internal.tools", title: "Atlas" } },
        { id: 4, timestamp: "2026-03-09T10:32:00.000Z", duration: 60, data: { app: "long-diagnostic-helper-three.internal.tools", title: "Atlas" } },
        // Research: Google Chrome visiting docs.example.test (30m) + Code Studio (20m, same app in 2nd category!)
        { id: 5, timestamp: "2026-03-09T11:00:00.000Z", duration: 1800, data: { app: "Google Chrome", title: "Docs private" } },
        { id: 6, timestamp: "2026-03-09T11:30:00.000Z", duration: 1200, data: { app: "Code Studio", title: "Spike private" } },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 10, timestamp: "2026-03-09T09:00:00.000Z", duration: 5580, data: { status: "not-afk" } },
        { id: 11, timestamp: "2026-03-09T11:00:00.000Z", duration: 3000, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [
        { id: 20, timestamp: "2026-03-09T11:00:00.000Z", duration: 1800, data: { url: "https://docs.example.test/guide?token=secret" } },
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
      await expect(page.getByTestId("observed-active-total")).toHaveText("2h 23m");

      // Configure title/site rules so Code Studio spans BOTH Development and Research, plus a manual Unattributed entry
      const sessionRes = await page.request.get(`${server.baseUrl}/api/v1/session`);
      const { csrfToken } = (await sessionRes.json()) as { readonly csrfToken: string };
      const rulesRes = await page.request.put(`${server.baseUrl}/api/v1/edits/rules`, {
        headers: { Origin: server.baseUrl, "x-daysplice-csrf": csrfToken },
        data: {
          expectedRevision: 0,
          rules: [
            {
              id: "tm-dev",
              name: "Atlas Dev",
              enabled: true,
              priority: 0,
              matchMode: "all",
              conditions: [{ field: "title", operator: "contains", value: "Atlas" }],
              projectId: null,
              categoryId: "cat-development",
            },
            {
              id: "tm-res",
              name: "Research",
              enabled: true,
              priority: 1,
              matchMode: "any",
              conditions: [
                { field: "title", operator: "contains", value: "Spike" },
                { field: "site", operator: "equals", value: "docs.example.test" },
              ],
              projectId: null,
              categoryId: "cat-research",
            },
          ],
        },
      });
      expect(rulesRes.status()).toBe(200);

      // Add a 20m manual Meeting entry (Unattributed)
      const entryRes = await page.request.post(`${server.baseUrl}/api/v1/edits/entries`, {
        headers: { Origin: server.baseUrl, "x-daysplice-csrf": csrfToken },
        data: {
          deviceId: "work-mac",
          start: "2026-03-09T12:00:00.000Z",
          end: "2026-03-09T12:20:00.000Z",
          label: "Planning meeting",
          note: "Private meeting note",
          projectId: null,
          categoryId: "cat-meeting",
        },
      });
      expect(entryRes.status()).toBe(201);

      await page.getByRole("button", { name: "Reports", exact: true }).click();
      const tmSection = page.getByRole("region", { name: "Which tools dominated each category?" });
      await expect(tmSection).toBeVisible();

      // 1) Full-width treemap canvas renders + reconciled total 2h 43m
      await expect(
        tmSection.locator('[data-testid="category-treemap-canvas"] canvas').first(),
      ).toBeVisible();
      await expect(tmSection.getByTestId("treemap-meta")).toContainText("2h 43m");

      // 2) Open accessible nested table by semantic role -> verify reconciled totals, site attribution,
      //    Unattributed manual entry, and expanding Other (3 tools) into a sorted list!
      await tmSection.getByRole("button", { name: "Show treemap table" }).click();
      const tmTable = tmSection.getByRole("table", {
        name: "Accessible nested category and tool treemap table",
      });
      await expect(tmTable).toContainText("Development");
      await expect(tmTable).toContainText("1h 33m");
      await expect(tmTable).toContainText("Other (3 tools)");
      await expect(tmTable).toContainText("docs.example.test");
      await expect(tmTable).toContainText("via Google Chrome");
      await expect(tmTable).toContainText("Unattributed");
      await expect(tmSection).not.toContainText("Atlas private");
      await expect(tmSection).not.toContainText("Private meeting note");
      await expect(tmSection).not.toContainText("token=secret");

      await tmTable.getByRole("button", { name: "Expand 3 tools" }).click();
      const otherList = tmSection.getByRole("region", { name: /Expanded remainder: Development/ });
      await expect(otherList).toContainText("long-diagnostic-helper-one.internal.tools");
      await expect(otherList).toContainText("long-diagnostic-helper-three.internal.tools");

      // 3) Verify 1440 / 1024 / 390px narrow layouts WHILE long diagnostic tool names are visibly expanded!
      await assertZeroOverflowAtWidths(page, [1440, 1024, 390, 1440]);

      // 4) Keyboard zoom into Research -> inspect Code Studio (20m, distinct from Development's 1h 30m!) -> Day view + Back
      await tmSection
        .getByRole("group", { name: "Zoom treemap by category" })
        .getByRole("button", { name: /Research/ })
        .click();
      const resCodeRow = tmTable.locator("tbody tr", { hasText: "Code Studio" });
      await expect(resCodeRow).toContainText("20m");
      await resCodeRow.getByRole("button", { name: "Inspect intervals" }).click();

      const detail = tmSection.getByRole("region", { name: "Research → Code Studio" });
      await expect(detail).toContainText("20m");
      await detail.getByRole("button", { name: "Open in Day view" }).click();

      const backBanner = page.getByTestId("back-to-report-banner");
      await expect(backBanner).toBeVisible();
      await backBanner.getByRole("button", { name: "← Back to report" }).click();
      await expect(
        page.getByRole("region", { name: "Research → Code Studio" }),
      ).toBeVisible();
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
