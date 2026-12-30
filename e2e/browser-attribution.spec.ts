import { expect, test } from "@playwright/test";
import {
  startFakeActivityWatch,
  type FakeAwRawBucket,
} from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

function makeWorkMacBuckets(): Record<string, FakeAwRawBucket> {
  const entries: readonly (readonly [string, string, string])[] = [
    ["aw-watcher-window_work-mac", "currentwindow", "aw-watcher-window"],
    ["aw-watcher-afk_work-mac", "afkstatus", "aw-watcher-afk"],
    ["aw-watcher-web-chrome_work-mac", "web.tab.current", "aw-watcher-web-chrome"],
    ["aw-watcher-web-chrome-work_work-mac", "web.tab.current", "aw-watcher-web-chrome"],
    ["aw-watcher-web-firefox_work-mac", "web.tab.current", "aw-watcher-web-firefox"],
  ];
  return Object.fromEntries(
    entries.map(([id, type, client]) => [id, { id, type, client, hostname: "work-mac" }]),
  );
}

test("live mode attributes active foreground browser intervals to websites without double counting, strips queries/fragments, falls back on incognito, and keeps URLs collapsed until expanded", async ({
  page,
}) => {
  const secretQuery = "token=e2e_secret_9012";
  const secretFragment = "#private-anchor-402";
  const incognitoHost = "private-vault.example.test";

  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: makeWorkMacBuckets(),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        { id: 1, timestamp: "2026-03-09T09:00:00.000Z", duration: 1800, data: { app: "Google Chrome", title: "Docs & Issues (synthetic)" } },
        { id: 2, timestamp: "2026-03-09T09:30:00.000Z", duration: 600, data: { app: "Code Studio", title: "Atlas - app.ts (synthetic)" } },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 10, timestamp: "2026-03-09T09:00:00.000Z", duration: 2400, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [
        { id: 20, timestamp: "2026-03-09T09:00:00.000Z", duration: 1200, data: { url: `https://docs.example.test/handbook?${secretQuery}${secretFragment}`, title: "Handbook (synthetic)", incognito: false } },
        { id: 21, timestamp: "2026-03-09T09:20:00.000Z", duration: 600, data: { url: `https://${incognitoHost}/accounts?id=9`, title: "Private Vault (synthetic)", incognito: true } },
      ],
      "aw-watcher-web-chrome-work_work-mac": [
        { id: 30, timestamp: "2026-03-09T09:10:00.000Z", duration: 600, data: { url: "https://issues.example.test/project/14?view=board#card-1", title: "Board 14 (synthetic)", incognito: false } },
      ],
      "aw-watcher-web-firefox_work-mac": [
        { id: 40, timestamp: "2026-03-09T09:00:00.000Z", duration: 1800, data: { url: "https://unused-firefox.example.test/" } },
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

      await expect(page.getByTestId("observed-active-total")).toHaveText("40m");
      await expect(page.getByTestId("edited-active-total")).toHaveText("40m");

      await expect(page.getByRole("heading", { name: "Apps & sites" })).toBeVisible();
      const appsTable = page.getByRole("table", {
        name: "Observed active time by application and site",
      });
      for (const expectedRow of ["docs.example.test", "issues.example.test", "Google Chrome", "Code Studio"]) {
        await expect(appsTable).toContainText(expectedRow);
      }

      const bodyHtml = await page.locator("body").innerHTML();
      for (const hiddenValue of [secretQuery, secretFragment, incognitoHost, "https://docs.example.test/handbook"]) {
        expect(bodyHtml).not.toContain(hiddenValue);
      }

      await page.getByRole("button", { name: /docs\.example\.test.*via Google Chrome.*10m/ }).click();
      await expect(page.getByTestId("source-sanitized-url")).toHaveText("https://docs.example.test/handbook");
      await expect(page.locator("body")).not.toContainText(secretQuery);
      await expect(page.locator("body")).not.toContainText(secretFragment);

      await page.getByRole("button", { name: "Week" }).click();
      await expect(page.getByTestId("week-observed-active-total")).toHaveText("40m");
      await page.getByRole("button", { name: /issues\.example\.test/ }).click();
      const inspector = page.getByTestId("week-selection-inspector");
      await expect(inspector).toContainText("issues.example.test");
      await expect(inspector).toContainText("via Google Chrome");
      await expect(inspector).not.toContainText("https://issues.example.test/project/14");
      await inspector.getByRole("button", { name: /Show window details/ }).click();
      await expect(inspector.getByTestId("source-sanitized-url")).toHaveText("https://issues.example.test/project/14");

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
