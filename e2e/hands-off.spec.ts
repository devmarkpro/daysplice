import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeAiCliExecutable } from "../tests/helpers/fakeAiCli.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { makeStandardAwBuckets } from "../tests/helpers/serverTestUtils.ts";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("suggest only keeps previews read-only and hands-off requires separate permission", async ({ page }, info) => {
  const server = await startBuiltLoopbackServer();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await page.goto(`${server.baseUrl}/demo/organize/autopilot?device=workstation-alpha`);
    await button("Suggest only").click();
    await button("Review permissions").click();
    await button("Enable Autopilot").click();
    await button("Preview suggestions").click();
    await expect(page.getByText("What Autopilot would do")).toBeVisible();
    await expect(button("Apply this run")).toHaveCount(0);
    await button("Cancel").click();
    await button("Standard").click();
    await expect(page.getByLabel("Create new projects")).not.toBeChecked();
    await button("Cancel").click();
    await button("Hands-off").click();
    await expect(page.getByLabel("Create new projects")).toBeChecked();
    await expect(page.getByLabel("Create new categories")).toBeChecked();
    await page.getByLabel("Create new categories").uncheck();
    await button("Review permissions").click();
    await expect(page.getByText(/send a separate naming packet/)).toContainText("one project per run");
    for (const theme of ["Light", "Dark"]) {
      await button("Appearance").click();
      await button(theme).click();
      await page.getByLabel("Custom accent").evaluate((input) => {
        (input as HTMLInputElement).value = "#2b7a78";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.keyboard.press("Escape");
      for (const width of [1440, 390]) {
        await assertZeroOverflowAtWidths(page, [width]);
        await page.screenshot({ path: info.outputPath(`hands-off-${theme}-${width}.png`), fullPage: true, animations: "disabled" });
      }
    }
    await button("Enable Autopilot").click();
    await expect(button("Preview first run")).toBeVisible();
  } finally { await server.stop(); }
});

test("hands-off uses the separate naming budget, shows creations and rolls back linked changes", async ({ page }) => {
  const dataDir = mkdtempSync(join(tmpdir(), "dsp-hands-off-"));
  const executablePath = createFakeAiCliExecutable(dataDir, "fake-claude", { provider: "claude", scenario: "autopilot" });
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ ai: { enabled: true, activeProvider: "claude",
    providers: { claude: { executablePath } } } }), { mode: 0o600 });
  const deviceId = "synthetic-studio";
  const events = [1, 2, 3].flatMap((day) => [9, 13].map((hour) => ({ id: day * 24 + hour, duration: 1600,
    timestamp: new Date(Date.now() - day * 86400000).toISOString().slice(0, 10) + `T${String(hour).padStart(2, "0")}:00:00.000Z` })));
  const aw = await startFakeActivityWatch({ buckets: makeStandardAwBuckets(deviceId), clipEventsToQueryRange: true, eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: events.map((e) => ({ ...e, data: { app: "Studio", title: "Synthetic private title" } })),
    [`aw-watcher-afk_${deviceId}`]: events.map((e) => ({ ...e, data: { status: "not-afk" } })),
  } });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: aw.url, dataDir, reportingTimeZone: "UTC" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await page.goto(`${server.baseUrl}/organize/autopilot?device=${deviceId}`);
    await button("Hands-off").click();
    await page.getByLabel("Calls per day").fill("1");
    await button("Review permissions").click();
    await button("Enable Autopilot").click();
    await button("Preview first run").click();
    await expect(page.getByText(/Could not check new names/).first()).toBeVisible();
    await expect(button("Apply this run")).toHaveCount(0);
    await button("Change settings").click();
    await page.getByLabel("Calls per day").fill("8");
    await button("Review permissions").click();
    await button("Enable Autopilot").click();
    await button("Preview first run").click();
    await expect(page.getByText(/Create project Studio Launch/)).toBeVisible();
    await button("Apply this run").click();
    await expect(button("Undo this Autopilot run")).toBeVisible();
    await page.getByText("Review individual changes").click();
    await expect(page.getByText(/Create project Studio Launch/)).toBeVisible();
    await button("Projects & categories").click();
    await expect(button("Edit Studio Launch")).toBeVisible();
    await button("Done").click();
    await button("Undo this Autopilot run").click();
    await button("Confirm rollback").click();
    await button("Projects & categories").click();
    await expect(page.getByTestId("organization-panel")).not.toContainText("Studio Launch");
  } finally { await server.stop(); await aw.close(); rmSync(dataDir, { recursive: true, force: true }); }
});
