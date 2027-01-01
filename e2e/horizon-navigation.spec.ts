import { chooseOrganization } from "./organization-picker.ts";
import { expect, test, type Page } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

test("Demo mode navigates Month, Quarter, Year, and Custom horizons with Back/Forward, Demo edit persistence, filter preservation, drill-down, themes/accents, and zero API traffic", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const apiCalls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) apiCalls.push(request.url());
  });
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("March 9, 2026");

    // Create a Demo manual entry so we verify switching horizons + Back/Forward never clears Demo edits
    await button(page, "New entry").click();
    await page.getByLabel("Label", { exact: true }).fill("Horizon check-in");
    await button(page, "Save entry").click();
    await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);

    // Set shared filters + Observed basis
    await chooseOrganization(page.getByLabel("Filter by project"), "Atlas");
    await button(page, "Observed").click();

    // Month
    await button(page, "Month").click();
    await expect(page).toHaveURL(/\/demo\/month\/2026-03\?basis=observed&project=proj-atlas$/);
    await expect(page.getByTestId("horizon-rollup-workspace")).toBeVisible();
    await expect(page.getByTestId("rollup-basis-pill")).toHaveText("Observed");

    // Quarter
    await button(page, "Quarter").click();
    await expect(page).toHaveURL(/\/demo\/quarter\/2026-Q1\?basis=observed&project=proj-atlas$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Q1 2026");

    // Year -> drill down to Month -> drill down to Day
    await button(page, "Year").click();
    await expect(page).toHaveURL(/\/demo\/year\/2026\?basis=observed&project=proj-atlas$/);
    const monthlyTable = page.getByRole("table", { name: "Monthly rollup summary" });
    await expect(monthlyTable).toBeVisible();
    await monthlyTable.getByRole("button", { name: "Open month March 2026" }).click();
    await expect(page).toHaveURL(/\/demo\/month\/2026-03\?basis=observed&project=proj-atlas$/);

    const dailyTable = page.getByRole("table", { name: "Daily rollup summary" });
    await dailyTable.getByRole("button", { name: "Open day 2026-03-09" }).click();
    await expect(page).toHaveURL(/\/demo\/day\/2026-03-09\?basis=observed&project=proj-atlas$/);
    await expect(page.getByLabel("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
    await expect(button(page, "Observed")).toHaveAttribute("aria-pressed", "true");

    // Verify Demo manual entry survived horizon traversal when switching back to Edited
    await chooseOrganization(page.getByLabel("Filter by project"), "All projects");
    await button(page, "Edited").click();
    await expect(page.getByRole("button", { name: /Horizon check-in/ }).first()).toBeVisible();

    // Browser Back & Forward restore Month <-> Year <-> Day cleanly
    await page.goBack();
    await expect(page).toHaveURL(/\/demo\/month\/2026-03\?basis=observed&project=proj-atlas$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/demo\/year\/2026\?basis=observed&project=proj-atlas$/);
    await page.goForward();
    await expect(page).toHaveURL(/\/demo\/month\/2026-03\?basis=observed&project=proj-atlas$/);

    // Custom range persists on reload
    await button(page, "Custom").click();
    await page.getByLabel("Custom start date").fill("2026-02-15");
    await page.getByLabel("Custom end date").fill("2026-03-20");
    await expect(page).toHaveURL(
      /\/demo\/custom\/2026-02-15\/2026-03-20\?basis=observed&project=proj-atlas$/,
    );
    await page.reload();
    await expect(page.getByTestId("horizon-rollup-workspace")).toHaveAttribute(
      "data-horizon",
      "custom",
    );
    await expect(page.getByLabel("Filter by project")).toHaveAttribute("data-value", "proj-atlas");

    // Responsive overflow checks across ALL four horizons in Light & Dark modes with a saved custom accent
    await page.evaluate(() => {
      window.localStorage.setItem(
        "daysplice.appearance.v1",
        JSON.stringify({
          mode: "light",
          surface: "neutral",
          accent: "#7c3aed",
          density: "comfortable",
          colorBy: "category",
        }),
      );
    });
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((mode) => {
        const stored = JSON.parse(window.localStorage.getItem("daysplice.appearance.v1") ?? "{}");
        window.localStorage.setItem(
          "daysplice.appearance.v1",
          JSON.stringify({ ...stored, mode }),
        );
      }, theme);
      await page.reload();
      for (const horizonName of ["Month", "Quarter", "Year", "Custom"] as const) {
        if ((page.viewportSize()?.width ?? 0) <= 760) await button(page, "More").click();
        await button(page, horizonName).click();
        await expect(page.getByTestId("horizon-rollup-workspace")).toBeVisible();
        for (const width of [1440, 1024, 961, 390, 195]) {
          await page.setViewportSize({ width, height: 900 });
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
            `${theme} ${horizonName} at ${String(width)}px`,
          ).toBe(width);
        }
      }
    }

    expect(apiCalls).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("Live multi-month historical rollup queries chunked /api/v1/reports/rollup, reuses cache on basis switch, and keeps layout overflow-free", async ({
  page,
}) => {
  const fake = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("workstation-alpha"),
    eventsByBucket: {
      "aw-watcher-window_workstation-alpha": [
        {
          id: 1,
          timestamp: "2025-02-18T14:00:00.000Z",
          duration: 3600,
          data: { app: "Code Studio", title: "Private Feb task" },
        },
        {
          id: 2,
          timestamp: "2025-03-10T14:00:00.000Z",
          duration: 5400,
          data: { app: "Google Chrome", title: "Private Mar docs" },
        },
      ],
      "aw-watcher-afk_workstation-alpha": [
        {
          id: 10,
          timestamp: "2025-02-18T14:00:00.000Z",
          duration: 3600,
          data: { status: "not-afk" },
        },
        {
          id: 11,
          timestamp: "2025-03-10T14:00:00.000Z",
          duration: 5400,
          data: { status: "not-afk" },
        },
      ],
      "aw-watcher-web-chrome_workstation-alpha": [
        {
          id: 20,
          timestamp: "2025-03-10T14:00:00.000Z",
          duration: 5400,
          data: { url: "https://docs.example.test/handbook?secret=xyz" },
        },
      ],
    },
  });
  const server = await startBuiltLoopbackServer({
    activityWatchUrl: fake.url,
    reportingTimeZone: "America/New_York",
  });
  try {
    await page.goto(`${server.baseUrl}/quarter/2025-Q1?device=workstation-alpha`);
    await expect(page.getByTestId("horizon-rollup-workspace")).toBeVisible();
    await expect(page.getByTestId("rollup-filtered-active-total")).toHaveText("2h 30m");
    await expect(page.getByRole("table", { name: "Rollup apps and sites" })).toContainText(
      "docs.example.test",
    );
    await expect(page.locator("body")).not.toContainText("Private Feb task");
    await expect(page.locator("body")).not.toContainText("secret=xyz");

    // Switching basis uses cached completed past days without extra AW event reads (2025-Q1 is always historical)
    const eventsBefore = fake.requests.filter((r) => r.url.includes("/events")).length;
    await button(page, "Observed").click();
    await expect(page.getByTestId("rollup-basis-pill")).toHaveText("Observed");
    await expect(page.getByTestId("rollup-filtered-active-total")).toHaveText("2h 30m");
    const eventsAfter = fake.requests.filter((r) => r.url.includes("/events")).length;
    expect(eventsAfter).toBe(eventsBefore);

    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  } finally {
    await server.stop();
    await fake.close();
  }
});
