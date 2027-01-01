import { expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("a tab that outlives a service restart says so, stops polling and recovers with a reload", async ({ page }) => {
  const start = Date.parse("2026-03-09T09:00:00Z");
  const fake = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        { id: 1, timestamp: new Date(start).toISOString(), duration: 1800, data: { app: "Studio", title: "Synthetic plan" } },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 1, timestamp: new Date(start).toISOString(), duration: 1800, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
  // Both runs share one data directory, like a real restart.
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-e2e-restart-"));
  let server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, dataDir });
  try {
    const port = Number(new URL(server.baseUrl).port);
    // Controlled time lets the test run whole polling periods without waiting for them.
    await page.clock.install();
    const sessionChecked = page.waitForResponse(
      (response) => response.url().endsWith("/api/v1/session") && response.status() === 200,
    );
    await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
    await expect(page.getByTestId("edited-active-total")).toHaveText("30m");
    await sessionChecked;
    const notice = page.getByTestId("session-restart-notice");
    await expect(notice).toHaveCount(0);
    // Control: while the session works, the approvals badge polls every 15 seconds.
    const polled = page.waitForRequest((request) => request.url().endsWith("/api/v1/edits/proposals"));
    await page.clock.runFor(15_000);
    await polled;

    await server.stop();
    server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, dataDir, port });

    // Returning to the tab checks the session, which the new process no longer knows.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(notice).toBeVisible();
    await expect(notice).toHaveAttribute("role", "alert");
    await expect(notice).toContainText("Daysplice restarted");
    await expect(page.getByTestId("edited-active-total")).toHaveText("30m");

    const repeated: string[] = [];
    page.on("request", (request) => {
      if (/\/api\/v1\/(session|edits\/proposals|icons\/cache|ai\/autopilot)/.test(request.url())) {
        repeated.push(request.url());
      }
    });
    for (let index = 0; index < 3; index += 1) {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    }
    // A full minute covers the 15-second approvals poll and the 60-second Autopilot status poll.
    await page.clock.runFor(61_000);
    // Requests leave in order, so once this later one is seen, any poll from that minute would be too.
    const marker = page.waitForRequest((request) => request.url().endsWith("/api/v1/health"));
    await page.evaluate(() => void fetch("/api/v1/health"));
    await marker;
    expect(repeated).toEqual([]);

    // A save inside a dialog covers the notice, so the dialog explains the failure itself.
    await page.getByRole("button", { name: "New entry" }).click();
    await page.getByLabel("Label").fill("Design sync");
    await page.getByRole("button", { name: "Save entry" }).click();
    await expect(page.getByTestId("edit-error-banner")).toContainText(
      "Daysplice restarted. Reload this tab to continue.",
    );
    await expect(page.getByLabel("Label")).toHaveValue("Design sync");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Discard/ }).click();

    await notice.getByRole("button", { name: "Reload" }).click();
    await expect(page.getByTestId("edited-active-total")).toHaveText("30m");
    await expect(notice).toHaveCount(0);
    const session = await page.evaluate(async () => (await fetch("/api/v1/session")).status);
    expect(session).toBe(200);
  } finally {
    await server.stop();
    await fake.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
