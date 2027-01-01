import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeAiCliExecutable } from "../tests/helpers/fakeAiCli.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { makeStandardAwBuckets } from "../tests/helpers/serverTestUtils.ts";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

for (const width of [1440, 1024, 390]) {
  test(`Daily brief, standup editing and collapsed citation landing at ${width}px`, async ({ page, context }) => {
    const server = await startBuiltLoopbackServer();
    const unexpected: string[] = [];
    page.on("request", (r) => { if (!r.url().startsWith(server.baseUrl) || r.url().includes("/api/")) unexpected.push(r.url()); });
    try {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.baseUrl });
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: width === 1440 ? "light" : "dark", reducedMotion: "reduce" });
      await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
      const opener = page.getByRole("button", { name: "Daily brief & standup" });
      await opener.click();
      const panel = page.getByRole("region", { name: "Assistant" });
      await expect(panel.getByRole("heading", { name: "Daily brief" })).toBeFocused();
      await panel.getByRole("button", { name: "Preview data" }).click();
      await expect(panel).toContainText("Demo provider");
      await expect(panel.locator("pre")).toHaveCount(0);
      await panel.getByRole("button", { name: "Generate brief" }).click();
      await expect(panel.getByRole("heading", { name: "Highlights" })).toBeVisible();
      await expect(panel).toContainText("6h 20m");
      const focusLink = panel.getByRole("heading", { name: "Suggested focus" }).locator("+ ul").getByRole("button").first();
      await expect(focusLink).toHaveAccessibleName(/Go to session/);
      await expect(panel.getByLabel("Blockers")).toHaveValue("");
      await panel.getByLabel("Today's focus").fill("Review the draft");
      await panel.getByLabel("Blockers").fill("Waiting for feedback");
      for (const kind of ["Markdown", "plain text"]) {
        await panel.getByRole("button", { name: `Copy ${kind}` }).click();
        await expect(panel.getByRole("status")).toContainText("Copied");
        const text = await page.evaluate(() => navigator.clipboard.readText());
        expect(text).toContain(kind === "Markdown" ? "## Today's focus\nReview the draft" : "\nToday's focus\nReview the draft");
        expect(text).toContain("Waiting for feedback");
        expect(text).not.toMatch(/\{f\d+\}/);
      }
      await assertZeroOverflowAtWidths(page, [width]);
      expect(await panel.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth === el.clientWidth)).toBe(true);
      if (width === 1440) {
        await page.getByRole("button", { name: /Add entry for idle gap 11:45 to 12:00/ }).click();
        await page.getByLabel("Label", { exact: true }).fill("Design sync");
        await page.getByRole("button", { name: "Save entry" }).click();
        await expect(panel.getByText("Out of date")).toBeVisible();
        await expect(panel.getByLabel("Blockers")).toHaveValue("Waiting for feedback");
        await page.getByRole("button", { name: "Undo last edit" }).click();
        await expect(panel.getByText("Out of date")).toHaveCount(0);
      }
      await focusLink.click();
      const session = page.locator('[data-story-end] > button:focus');
      await expect(session).toHaveAttribute("aria-expanded", "false");
      await expect(session).toBeInViewport();
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(opener).toBeFocused();
      await opener.click();
      await expect(panel.getByRole("heading", { name: "Highlights" })).toBeVisible();
      await expect(panel.getByLabel("Blockers")).toHaveValue("");
      await page.getByRole("button", { name: "Observed", exact: true }).click();
      await expect(panel).toHaveCount(0);
      await expect(opener).toHaveCount(0);
      expect(unexpected).toEqual([]);
    } finally { await server.stop(); }
  });
}

test("refreshing captures marks an open brief stale and preserves handwritten blockers", async ({ page }) => {
  const dataDir = mkdtempSync(join(tmpdir(), "daysplice-brief-e2e-"));
  const executablePath = createFakeAiCliExecutable(dataDir, "fake-claude", { provider: "claude", scenario: "brief-repair" });
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ ai: { enabled: true, activeProvider: "claude",
    providers: { claude: { executablePath } } } }), { mode: 0o600 });
  const deviceId = "synthetic-studio";
  const event = { id: 1, timestamp: "2026-03-09T09:00:00.000Z", duration: 1800 };
  const window = { ...event, data: { app: "Studio", title: "Draft" } };
  const afk = { ...event, data: { status: "not-afk" } };
  const aw = await startFakeActivityWatch({ buckets: makeStandardAwBuckets(deviceId), eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: [window], [`aw-watcher-afk_${deviceId}`]: [afk],
  } });
  let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>> | undefined;
  try {
    server = await startBuiltLoopbackServer({ activityWatchUrl: aw.url, dataDir, reportingTimeZone: "UTC" });
    await page.goto(`${server.baseUrl}/day/2026-03-09?device=${deviceId}`);
    await page.getByRole("button", { name: "Daily brief & standup" }).click();
    const panel = page.getByRole("region", { name: "Assistant" });
    await panel.getByRole("button", { name: "Preview data" }).click();
    await panel.getByRole("button", { name: "Generate brief" }).click();
    await expect(panel).toContainText("Revised a draft for 30m.");
    await panel.getByLabel("Blockers").fill("Feedback needed");
    window.duration = afk.duration = 3600;
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByTestId("edited-active-total")).toHaveText("1h");
    await expect(panel.getByText("Out of date")).toBeVisible();
    await expect(panel.getByLabel("Blockers")).toHaveValue("Feedback needed");
    await expect(panel.getByRole("button", { name: /Go to session/ })).toBeDisabled();
  } finally {
    await server?.stop();
    await aw.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
