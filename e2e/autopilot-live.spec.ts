import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeAiCliExecutable } from "../tests/helpers/fakeAiCli.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { makeStandardAwBuckets } from "../tests/helpers/serverTestUtils.ts";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("first run, masthead pause, persistent Work Block and manual-edit-safe rollback with a synthetic provider", async ({ page }, info) => {
  const dataDir = mkdtempSync(join(tmpdir(), "daysplice-auto-e2e-"));
  const executablePath = createFakeAiCliExecutable(dataDir, "fake-claude", { provider: "claude", scenario: "autopilot" });
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ ai: { enabled: true, activeProvider: "claude",
    providers: { claude: { executablePath } } } }), { mode: 0o600 });
  const deviceId = "synthetic-studio";
  const date = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const captures = ["09", "13"].map((hour, i) => ({ id: i + 1, timestamp: `${date}T${hour}:00:00.000Z`, duration: 1800 }));
  const aw = await startFakeActivityWatch({ buckets: makeStandardAwBuckets(deviceId), eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: captures.map((e) => ({ ...e, data: { app: "Studio", title: "Synthetic private title" } })),
    [`aw-watcher-afk_${deviceId}`]: captures.map((e) => ({ ...e, data: { status: "not-afk" } })),
  } });
  let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>> | undefined;
  try {
    server = await startBuiltLoopbackServer({ activityWatchUrl: aw.url, dataDir, reportingTimeZone: "UTC" });
    const settings = `${server.baseUrl}/settings?device=${deviceId}`;
    const day = `${server.baseUrl}/day/${date}?device=${deviceId}`;
    await page.goto(settings);
    const tab = page.getByRole("tabpanel", { name: "Autopilot" });
    const action = (name: string) => tab.getByRole("button", { name, exact: true });
    await page.getByRole("tab", { name: "Autopilot" }).click();
    await action("Set up Autopilot").click();
    await tab.getByLabel("Assign unassigned time").uncheck();
    await page.getByRole("tab", { name: "History", exact: true }).click();
    await page.getByRole("tab", { name: "Autopilot" }).click();
    await expect(tab.getByLabel("Assign unassigned time")).not.toBeChecked();
    await action("Review permissions").click();
    await action("Enable Autopilot").click();
    await tab.getByLabel("Day (blank for yesterday)").fill(date);
    await action("Preview first run").click();
    await expect(tab.getByText("Review design notes", { exact: true })).toHaveCount(2);
    await action("Apply this run").click();
    await expect(tab).toContainText("Run complete");
    await page.goto(day);
    const sessions = page.getByRole("region", { name: "Day sessions" });
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await expect(sessions.getByText("Autopilot", { exact: true })).toHaveCount(2);
    await expect(page.getByTestId("edited-active-total")).toHaveText("1h");
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await page.screenshot({ path: info.outputPath("auto-live-phone.png") });
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.screenshot({ path: info.outputPath("auto-live-desktop.png") });
    await page.getByRole("button", { name: /Autopilot · applied · Pause/ }).press("Enter");
    await expect(page.getByRole("button", { name: /Autopilot · applied · Pause/ })).toHaveCount(0);
    await sessions.getByRole("button", { name: /Review design notes/ }).first().click();
    await sessions.getByRole("button", { name: "Edit block" }).click();
    const dialog = page.getByTestId("work-block-editor");
    await dialog.getByLabel("Session label (optional)").fill("My own label");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(sessions).toContainText("My own label");
    await page.goto(settings);
    await page.getByRole("tab", { name: "Autopilot" }).click();
    await action("Undo this Autopilot run").click();
    await expect(tab).toContainText("Keep 1 manually edited");
    await action("Confirm rollback").click();
    await expect(tab).toContainText("undone");
    await page.goto(day);
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await expect(sessions).toContainText("My own label");
    await expect(sessions).not.toContainText("Review design notes");
    await expect(page.getByTestId("edited-active-total")).toHaveText("1h");
  } finally {
    await server?.stop();
    await aw.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
