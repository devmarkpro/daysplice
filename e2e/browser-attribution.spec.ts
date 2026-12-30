import { expect, test } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("live mode attributes active foreground browser intervals to websites without double counting, strips queries/fragments, falls back on incognito, and keeps URLs collapsed until expanded", async ({
  page,
}) => {
  const secretQuery = "token=e2e_secret_9012";
  const secretFragment = "#private-anchor-402";
  const incognitoHost = "private-vault.example.test";

  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: {
      "aw-watcher-window_work-mac": {
        id: "aw-watcher-window_work-mac",
        type: "currentwindow",
        client: "aw-watcher-window",
        hostname: "work-mac",
      },
      "aw-watcher-afk_work-mac": {
        id: "aw-watcher-afk_work-mac",
        type: "afkstatus",
        client: "aw-watcher-afk",
        hostname: "work-mac",
      },
      "aw-watcher-web-chrome_work-mac": {
        id: "aw-watcher-web-chrome_work-mac",
        type: "web.tab.current",
        client: "aw-watcher-web-chrome",
        hostname: "work-mac",
      },
      "aw-watcher-web-chrome-work_work-mac": {
        id: "aw-watcher-web-chrome-work_work-mac",
        type: "web.tab.current",
        client: "aw-watcher-web-chrome",
        hostname: "work-mac",
      },
      "aw-watcher-web-firefox_work-mac": {
        id: "aw-watcher-web-firefox_work-mac",
        type: "web.tab.current",
        client: "aw-watcher-web-firefox",
        hostname: "work-mac",
      },
    },
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        {
          id: 1,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 1800, // 30m Google Chrome
          data: { app: "Google Chrome", title: "Docs & Issues (synthetic)" },
        },
        {
          id: 2,
          timestamp: "2026-03-09T09:30:00.000Z",
          duration: 600, // 10m Code Studio
          data: { app: "Code Studio", title: "Atlas - app.ts (synthetic)" },
        },
      ],
      "aw-watcher-afk_work-mac": [
        {
          id: 10,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 2400, // 40m confirmed active
          data: { status: "not-afk" },
        },
      ],
      "aw-watcher-web-chrome_work-mac": [
        {
          id: 20,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 1200, // 09:00-09:20
          data: {
            url: `https://docs.example.test/handbook?${secretQuery}${secretFragment}`,
            title: "Handbook (synthetic)",
            incognito: false,
          },
        },
        {
          id: 21,
          timestamp: "2026-03-09T09:20:00.000Z",
          duration: 600, // 09:20-09:30 incognito -> falls back to Google Chrome
          data: {
            url: `https://${incognitoHost}/accounts?id=9`,
            title: "Private Vault (synthetic)",
            incognito: true,
          },
        },
      ],
      "aw-watcher-web-chrome-work_work-mac": [
        {
          id: 30,
          timestamp: "2026-03-09T09:10:00.000Z",
          duration: 600, // 09:10-09:20 overlaps docs tab -> wins 09:10-09:20
          data: {
            url: "https://issues.example.test/project/14?view=board#card-1",
            title: "Board 14 (synthetic)",
            incognito: false,
          },
        },
      ],
      "aw-watcher-web-firefox_work-mac": [
        {
          id: 40,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 1800,
          data: { url: "https://unused-firefox.example.test/" },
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

      // Total active stays exactly 40m (zero double counting across overlapping profiles/tabs)
      await expect(page.getByTestId("observed-active-total")).toHaveText("40m");
      await expect(page.getByTestId("edited-active-total")).toHaveText("40m");

      // Sidebar shows Apps & sites replacing Chrome with docs.example.test (10m) & issues.example.test (10m) + 10m Chrome fallback + 10m Code Studio
      await expect(page.getByRole("heading", { name: "Apps & sites" })).toBeVisible();
      const appsTable = page.getByRole("table", {
        name: "Observed active time by application and site",
      });
      await expect(appsTable).toContainText("docs.example.test");
      await expect(appsTable).toContainText("issues.example.test");
      await expect(appsTable).toContainText("Google Chrome");
      await expect(appsTable).toContainText("Code Studio");

      // Queries, fragments, incognito URLs, and even sanitized URLs stay absent from DOM before expanding
      const bodyText = await page.locator("body").textContent();
      expect(bodyText).not.toContain(secretQuery);
      expect(bodyText).not.toContain(secretFragment);
      expect(bodyText).not.toContain(incognitoHost);
      expect(bodyText).not.toContain("https://docs.example.test/handbook");

      // Expand docs.example.test card -> reveals sanitized URL without query or fragment
      await page
        .getByRole("button", { name: /docs\.example\.test.*via Google Chrome.*10m/ })
        .click();
      await expect(page.getByTestId("source-sanitized-url")).toHaveText(
        "https://docs.example.test/handbook",
      );
      await expect(page.locator("body")).not.toContainText(secretQuery);
      await expect(page.locator("body")).not.toContainText(secretFragment);

      // Switch to Week view -> attributed sites visible and total remains 40m
      await page.getByRole("button", { name: "Week" }).click();
      await expect(page.getByTestId("week-observed-active-total")).toHaveText("40m");
      const issuesBlock = page.getByRole("button", { name: /issues\.example\.test/ });
      await issuesBlock.click();
      const inspector = page.getByTestId("week-selection-inspector");
      await expect(inspector).toContainText("issues.example.test");
      await expect(inspector).toContainText("via Google Chrome");
      await expect(inspector).not.toContainText("https://issues.example.test/project/14");
      await inspector.getByRole("button", { name: /Show window details/ }).click();
      await expect(inspector.getByTestId("source-sanitized-url")).toHaveText(
        "https://issues.example.test/project/14",
      );

      // Verify strictly GET-only upstream traffic and zero requests to non-foreground Firefox bucket
      expect(fakeAw.requests.length).toBeGreaterThan(0);
      expect(fakeAw.requests.every((req) => req.method === "GET")).toBe(true);
      const paths = fakeAw.requests.map((req) => decodeURIComponent(req.pathname));
      expect(paths.some((p) => p.includes("aw-watcher-web-chrome_work-mac"))).toBe(true);
      expect(paths.some((p) => p.includes("aw-watcher-web-chrome-work_work-mac"))).toBe(true);
      expect(paths.some((p) => p.includes("aw-watcher-web-firefox_work-mac"))).toBe(false);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
