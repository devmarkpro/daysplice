import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import {
  assertZeroOverflowAtWidths,
  putRulesetWithSession,
  startBuiltLoopbackServer,
} from "./server.ts";

test("Sankey flow diagram end-to-end: range -> category -> tool flows, legible path highlighting, Unattributed & grouped Other flows, treemap consistency, dense labels, Day view return, and 1440/1024/390px layout (#21)", async ({
  page,
}) => {
  const denseEvents = Array.from({ length: 10 }, (_, idx) => ({
    id: idx + 1,
    timestamp: `2026-03-09T09:${String(idx * 5).padStart(2, "0")}:00.000Z`,
    duration: 300,
    data: {
      app: idx === 0 ? "Code Studio" : `Dense Utility ${String(idx + 1)}.internal.example`,
      title: "Atlas private",
    },
  }));

  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        ...denseEvents,
        // Research: Google Chrome visiting docs.example.test (20m) + Code Studio (15m, repeated app!)
        { id: 20, timestamp: "2026-03-09T10:00:00.000Z", duration: 1200, data: { app: "Google Chrome", title: "Docs private" } },
        { id: 21, timestamp: "2026-03-09T10:20:00.000Z", duration: 900, data: { app: "Code Studio", title: "Spike private" } },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 30, timestamp: "2026-03-09T09:00:00.000Z", duration: 3000, data: { status: "not-afk" } },
        { id: 31, timestamp: "2026-03-09T10:00:00.000Z", duration: 2100, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [
        { id: 40, timestamp: "2026-03-09T10:00:00.000Z", duration: 1200, data: { url: "https://docs.example.test/ref?token=secret" } },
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
      await expect(page.getByTestId("observed-active-total")).toHaveText("1h 25m");

      const csrfToken = await putRulesetWithSession(page, server.baseUrl, [
        { id: "sk-dev", name: "Atlas Dev", enabled: true, priority: 0, matchMode: "all", conditions: [{ field: "title", operator: "contains", value: "Atlas" }], projectId: null, categoryId: "cat-development" },
        { id: "sk-res", name: "Research", enabled: true, priority: 1, matchMode: "any", conditions: [{ field: "title", operator: "contains", value: "Spike" }, { field: "site", operator: "equals", value: "docs.example.test" }], projectId: null, categoryId: "cat-research" },
      ]);

      // Add a 15m manual Unattributed Meeting entry
      const entryRes = await page.request.post(`${server.baseUrl}/api/v1/edits/entries`, {
        headers: { Origin: server.baseUrl, "x-daysplice-csrf": csrfToken },
        data: {
          deviceId: "work-mac",
          start: "2026-03-09T11:00:00.000Z",
          end: "2026-03-09T11:15:00.000Z",
          label: "Team retro",
          note: "Confidential retro note",
          projectId: null,
          categoryId: "cat-meeting",
        },
      });
      expect(entryRes.status()).toBe(201);

      await page.getByRole("button", { name: "Reports", exact: true }).click();
      await page.getByRole("button", { name: "All sections", exact: true }).click();
      const sankeySection = page.getByRole("region", {
        name: "How did time divide across categories and tools?",
      });
      const treemapSection = page.getByRole("region", {
        name: "Which tools dominated each category?",
      });
      await expect(sankeySection).toBeVisible();

      // 1) Sankey canvas renders & matches Treemap exact total (1h 40m)
      await expect(
        sankeySection.locator('[data-testid="report-sankey-canvas"] canvas').first(),
      ).toBeVisible();
      await expect(sankeySection.getByTestId("sankey-meta")).toContainText("1h 40m");
      await expect(treemapSection.getByTestId("treemap-meta")).toContainText("1h 40m");

      // 2) Open accessible flow table -> verify Unattributed, site attribution, grouped Other, and zero private leakage
      await sankeySection.getByRole("button", { name: "Show flow table" }).click();
      const flowTable = sankeySection.getByRole("table", { name: "Accessible Sankey flow table" });
      await expect(flowTable).toContainText("Unattributed");
      await expect(flowTable).toContainText("docs.example.test");
      await expect(flowTable).toContainText("Other (4 tools)");
      await expect(sankeySection).not.toContainText("Atlas private");
      await expect(sankeySection).not.toContainText("Confidential retro note");
      await expect(sankeySection).not.toContainText("token=secret");

      // Expand dense Other flows & check 1440 / 1024 / 390px layout while dense long labels are visibly expanded!
      await sankeySection.getByRole("button", { name: "Expand Other (4 tools)" }).click();
      await expect(flowTable).toContainText("Dense Utility 10.internal.example");
      await assertZeroOverflowAtWidths(page, [1440, 1024, 390, 1440]);

      // 3) Trace Code Studio path (merged 20m across Development 5m + Research 15m!) -> Open in Day view -> Back restores!
      await sankeySection
        .getByRole("group", { name: "Highlight a Sankey path" })
        .getByRole("button", { name: /Code Studio/ })
        .click();
      const detail = sankeySection.getByRole("region", { name: "Tool path: Code Studio" });
      await expect(detail).toContainText("20m");
      await detail.getByRole("button", { name: "Open in Day view" }).first().click();

      const backBanner = page.getByTestId("back-to-report-banner");
      await expect(backBanner).toBeVisible();
      await backBanner.getByRole("button", { name: "← Back to report" }).click();
      await expect(
        page.getByRole("region", { name: "Tool path: Code Studio" }),
      ).toBeVisible();
      await expect(
        page
          .getByRole("region", { name: "How did time divide across categories and tools?" })
          .getByRole("button", { name: "Collapse Other flows" }),
      ).toBeVisible();
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
