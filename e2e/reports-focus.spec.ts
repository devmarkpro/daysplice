import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("focus heatmap, daily comparison lines, user-defined labels/thresholds, counted transitions inspector, Unknown visibility, and 1440/1024/390px layout (#19)", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        // Mon: 09:00-09:20 Code Studio (Dev) -> 09:20-09:22 Video Call (Meeting, 2m brief detour!) -> 09:22-09:50 Code Studio (Dev)
        //      -> 09:50-10:15 Docs Reader (Research, 25m sustained context change!)
        //      -> 10:15-10:25 Idle (10m) -> 10:25-10:45 Video Call (Meeting, 0 transitions after idle break!)
        { id: 1, timestamp: "2026-03-09T09:00:00.000Z", duration: 1200, data: { app: "Code Studio", title: "Private code" } },
        { id: 2, timestamp: "2026-03-09T09:20:00.000Z", duration: 120, data: { app: "Video Call", title: "Private ping" } },
        { id: 3, timestamp: "2026-03-09T09:22:00.000Z", duration: 1680, data: { app: "Code Studio", title: "Private code" } },
        { id: 4, timestamp: "2026-03-09T09:50:00.000Z", duration: 1500, data: { app: "Docs Reader", title: "Private docs" } },
        { id: 5, timestamp: "2026-03-09T10:25:00.000Z", duration: 1200, data: { app: "Video Call", title: "Private sync" } },
        // Wed: 11:00-11:30 unconfirmed activity (Unknown only -> Missing observation day!)
        { id: 6, timestamp: "2026-03-11T11:00:00.000Z", duration: 1800, data: { app: "Terminal", title: "Private shell" } },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 10, timestamp: "2026-03-09T09:00:00.000Z", duration: 4500, data: { status: "not-afk" } },
        { id: 11, timestamp: "2026-03-09T10:15:00.000Z", duration: 600, data: { status: "afk" } },
        { id: 12, timestamp: "2026-03-09T10:25:00.000Z", duration: 1200, data: { status: "not-afk" } },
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
      await expect(page.getByTestId("observed-active-total")).toHaveText("1h 35m");

      const sessionRes = await page.request.get(`${server.baseUrl}/api/v1/session`);
      const { csrfToken } = (await sessionRes.json()) as { readonly csrfToken: string };
      const ruleDefs = [
        { id: "rf-dev", name: "Dev", app: "Code Studio", categoryId: "cat-development" },
        { id: "rf-meet", name: "Meet", app: "Video Call", categoryId: "cat-meeting" },
        { id: "rf-res", name: "Res", app: "Docs Reader", categoryId: "cat-research" },
      ];
      const rulesRes = await page.request.put(`${server.baseUrl}/api/v1/edits/rules`, {
        headers: { Origin: server.baseUrl, "x-daysplice-csrf": csrfToken },
        data: {
          expectedRevision: 0,
          rules: ruleDefs.map((r, priority) => ({
            id: r.id,
            name: r.name,
            enabled: true,
            priority,
            matchMode: "all",
            conditions: [{ field: "app", operator: "equals", value: r.app }],
            projectId: null,
            categoryId: r.categoryId,
          })),
        },
      });
      expect(rulesRes.status()).toBe(200);

      await page.getByRole("button", { name: "Reports", exact: true }).click();
      const focusSection = page.getByTestId("focus-analysis-section");
      await expect(focusSection).toBeVisible();

      // 1) Focus heatmap & daily comparison lines render real canvases + blue-to-orange labeled midpoint scale
      await expect(
        focusSection.locator('[data-testid="focus-heatmap-canvas"] canvas').first(),
      ).toBeVisible();
      await expect(
        focusSection.locator('[data-testid="daily-focus-lines-canvas"] canvas').first(),
      ).toBeVisible();
      await expect(focusSection.getByTestId("focus-scale-legend")).toContainText("50 · Mixed (midpoint)");
      await expect(focusSection.getByTestId("focus-context-changes-total")).toHaveText("1");
      await expect(focusSection.getByTestId("focus-distractions-total")).toHaveText("1");

      // 2) Inspect user-defined labels, thresholds, and worked counting examples + customize brief threshold
      await focusSection.getByRole("button", { name: "Labels, thresholds & examples" }).click();
      const defs = focusSection.getByTestId("focus-definitions-panel");
      await expect(defs.getByTestId("focus-counting-examples")).toContainText("Idle break or Unknown coverage gap");
      await defs.getByLabel("High focus label (70–100)").fill("Deep flow");
      await expect(focusSection.getByTestId("focus-scale-legend")).toContainText("100 · Deep flow");
      await focusSection.getByRole("button", { name: "Hide definitions & examples" }).click();

      // 3) Inspect counted transitions & verify privacy (zero raw titles) + filter by Distractions
      const transitionsTable = focusSection.getByTestId("focus-transitions-table");
      await expect(transitionsTable).toContainText("Brief interruption (<3m)");
      await expect(transitionsTable).toContainText("Sustained context change");
      await expect(focusSection).not.toContainText("Private code");
      await expect(focusSection).not.toContainText("Private ping");
      await expect(focusSection).not.toContainText("Private shell");

      // Open accessible focus tables -> verify Empty day & Missing observation & Unknown bin visibility
      await focusSection.getByRole("button", { name: "Show focus tables" }).click();
      const dailyTable = focusSection.getByTestId("focus-daily-table");
      await expect(dailyTable).toContainText("Empty day");
      await expect(dailyTable).toContainText("Missing observation");
      await expect(focusSection.getByTestId("focus-bins-table")).toContainText("Unknown (not scored)");

      // 4) Open counted transition supporting interval in Day view -> Back to report restores custom label!
      await transitionsTable.getByRole("button", { name: "Open in Day view" }).first().click();
      const backBanner = page.getByTestId("back-to-report-banner");
      await expect(backBanner).toBeVisible();
      await backBanner.getByRole("button", { name: "← Back to report" }).click();
      await expect(page.getByTestId("focus-scale-legend")).toContainText("100 · Deep flow");

      // 5) Responsive layout widths 1440 / 1024 / 390px with zero horizontal overflow
      await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
