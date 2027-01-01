import { chooseOrganization } from "./organization-picker.ts";
import { expect, test } from "@playwright/test";
import {
  createStandardWebBuckets,
  startFakeActivityWatch,
} from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

function buildSessionWithIdleBreakFake() {
  const start = Date.parse("2026-03-09T09:00:00.000Z");
  const iso = (offsetMs: number) => new Date(start + offsetMs).toISOString();

  // 09:00-09:20 Code Studio (20m active), 09:20-09:30 Idle (10m), 09:30-09:50 Chrome -> docs.example.test (20m active)
  // Plus an afternoon capture 13:00-13:30 Notes (30m active)
  return startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        { id: 1, timestamp: iso(0), duration: 1200, data: { app: "Code Studio", title: "Spec.ts" } },
        {
          id: 2,
          timestamp: iso(1_800_000),
          duration: 1200,
          data: { app: "Google Chrome", title: "Architecture RFC" },
        },
        {
          id: 3,
          timestamp: iso(4 * 3_600_000),
          duration: 1800,
          data: { app: "Notes", title: "Sprint notes" },
        },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 1, timestamp: iso(0), duration: 1200, data: { status: "not-afk" } },
        { id: 2, timestamp: iso(1_200_000), duration: 600, data: { status: "afk" } },
        { id: 3, timestamp: iso(1_800_000), duration: 1200, data: { status: "not-afk" } },
        { id: 4, timestamp: iso(4 * 3_600_000), duration: 1800, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [
        {
          id: 101,
          timestamp: iso(1_800_000),
          duration: 1200,
          data: { url: "https://docs.example.test/rfc", title: "Architecture RFC" },
        },
      ],
    },
  });
}

test("live server: creates, reloads, splits, merges across idle, preserves Reports/CSV attribution & private note collapse, exposes Week drawer block, and reverses cleanly on Undo", async ({
  page,
}) => {
  const fake = await buildSessionWithIdleBreakFake();
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      await page.getByRole("button", { name: "Sessions", exact: true }).click();

      const activeBefore = await page.getByTestId("edited-active-total").textContent();
      const dayRegion = page.getByRole("region", { name: "Day sessions" });

      // Expand first session (09:00 Code Studio) and open WorkBlockEditor via "Edit session"
      await dayRegion.getByRole("button", { name: /Code Studio/ }).first().click();
      await dayRegion.getByRole("button", { name: "Edit session" }).click();

      const dialog = page.getByTestId("work-block-editor");
      await expect(dialog).toBeVisible();

      // Stretch end time across the 10m idle break to 09:50 (covering Code Studio + 10m idle + docs.example.test)
      await dialog.getByLabel("Session label (optional)").fill("Sprint architecture");
      await dialog.getByTestId("work-block-reveal-note").click();
      await dialog.getByLabel("Private note").fill("SECRET_E2E_BLOCK_NOTE");
      await chooseOrganization(dialog.getByLabel("Category"), "Development");
      await dialog.getByLabel("End time").fill("09:50:00");
      await dialog.getByRole("button", { name: "Save Work Block" }).click();
      await expect(dialog).toBeHidden();

      // Pinned chapter displays custom label + Pinned · Has note, active total unchanged, note NOT leaked!
      await expect(dayRegion).toContainText("Sprint architecture");
      await expect(dayRegion).toContainText("Pinned · Has note");
      await expect(page.locator("body")).not.toContainText("SECRET_E2E_BLOCK_NOTE");
      await expect(page.getByTestId("edited-active-total")).toHaveText(activeBefore ?? "");

      // Reload verifies SQLite persistence
      await page.reload();
      await page.getByRole("button", { name: "Sessions", exact: true }).click();
      await expect(dayRegion).toContainText("Sprint architecture");

      // Expand pinned block and open Edit block: note stays collapsed, conversion preview shows +10m idle & tools!
      await dayRegion.getByRole("button", { name: /Sprint architecture/ }).click();
      await dayRegion.getByRole("button", { name: "Edit block" }).click();
      await expect(dialog).toBeVisible();
      await expect(dialog).not.toContainText("SECRET_E2E_BLOCK_NOTE");
      await expect(dialog.getByTestId("work-block-reveal-note")).toHaveText("Show private note");

      await dialog.locator("summary", { hasText: "Convert to claimed entry" }).click();
      const convPreview = dialog.getByTestId("work-block-conversion-preview");
      await expect(convPreview).toContainText("40m → 50m (+10m idle claimed)");
      await expect(convPreview).toContainText("Code Studio, docs.example.test");

      // Split at 09:25 (inside the idle break)
      await dialog.locator("summary", { hasText: "Split Work Block" }).click();
      await dialog.getByLabel(/Split at/).fill("09:25:00");
      await dialog.getByLabel("Second block label (optional)").fill("RFC review");
      await dialog.getByRole("button", { name: "Split block" }).click();
      await expect(dialog).toBeHidden();

      await expect(dayRegion).toContainText("Sprint architecture");
      await expect(dayRegion).toContainText("RFC review");
      await expect(page.getByTestId("edited-active-total")).toHaveText(activeBefore ?? "");

      // Merge RFC review back into Sprint architecture across the idle gap
      const sprintBtn = dayRegion.getByRole("button", { name: /Sprint architecture/ });
      if ((await sprintBtn.getAttribute("aria-expanded")) !== "true") {
        await sprintBtn.click();
      }
      await dayRegion.getByRole("button", { name: "Edit block" }).click();
      await dialog.locator("summary", { hasText: "Merge with adjacent Work Block" }).click();
      await dialog.getByRole("button", { name: "Merge blocks" }).click();
      await expect(dialog).toBeHidden();
      await expect(dayRegion).not.toContainText("RFC review");
      await expect(page.getByTestId("edited-active-total")).toHaveText(activeBefore ?? "");

      // Week Overview drawer exposes touching Work Block with "Edit whole block"
      await page.getByRole("button", { name: "Week", exact: true }).click();
      await page.getByRole("button", { name: "Overview", exact: true }).click();
      const weekRegion = page.getByRole("region", { name: /Week/i });
      const activeCell = weekRegion.locator("button[data-active='true']").first();
      await activeCell.click();
      await expect(page.getByTestId("week-slot-work-blocks")).toContainText("Sprint architecture");
      await expect(
        page.getByTestId("week-slot-work-blocks").getByRole("button", { name: "Edit whole block" }),
      ).toBeVisible();

      // Reports preserves 100% app/site attribution and exports work_block CSV column without private note!
      await page.getByRole("button", { name: "Reports", exact: true }).click();
      await page.getByRole("link", { name: "Breakdown", exact: true }).click();
      await page.getByRole("tab", { name: "Apps & sites", exact: true }).click();
      await expect(page.locator("main")).toContainText("Code Studio");
      await expect(page.locator("main")).toContainText("docs.example.test");
      const downloadPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: /Export CSV/i }).click();
      const download = await downloadPromise;
      const csvStream = await download.createReadStream();
      const chunks: Buffer[] = [];
      if (csvStream !== null) {
        for await (const chunk of csvStream) {
          chunks.push(Buffer.from(chunk));
        }
      }
      const csvText = Buffer.concat(chunks).toString("utf8");
      expect(csvText.split("\n")[0]).toContain("work_block");
      expect(csvText).toContain("Sprint architecture");
      expect(csvText).not.toContain("SECRET_E2E_BLOCK_NOTE");

      // Back to Day Sessions: Observed is read-only & Undo reverses merge in one step
      await page.getByRole("button", { name: "Day", exact: true }).click();
      await page.getByRole("button", { name: "Sessions", exact: true }).click();
      await page.getByRole("button", { name: "Observed", exact: true }).click();
      await expect(page.getByTestId("observed-active-total")).toHaveText(activeBefore ?? "");
      await expect(dayRegion).not.toContainText("Sprint architecture");

      await page.getByRole("button", { name: "Edited", exact: true }).click();
      await page.getByRole("button", { name: "Undo last edit" }).click();
      await expect(dayRegion).toContainText("RFC review");

      // Open Edit block, press Escape -> dialog closes and focus returns to Edit block trigger button!
      const editBlockBtn = dayRegion.getByRole("button", { name: "Edit block" });
      await editBlockBtn.click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(editBlockBtn).toBeFocused();

      // Actual end-to-end Convert to claimed entry -> confirms active total increases cleanly, then Undo restores block!
      const rfcBtn = dayRegion.getByRole("button", { name: /RFC review/ });
      if ((await rfcBtn.getAttribute("aria-expanded")) !== "true") {
        await rfcBtn.click();
      }
      await dayRegion.getByRole("button", { name: "Edit block" }).click();
      await expect(dialog).toBeVisible();
      await dialog.locator("summary", { hasText: "Convert to claimed entry" }).click();
      await dialog.getByRole("button", { name: "Convert to claimed entry" }).click();
      await expect(dialog).toBeHidden();
      // Active total grew by exactly 5m (09:25..09:30 idle claimed -> 1h 10m to 1h 15m), then single Undo reverses!
      await expect(page.getByTestId("edited-active-total")).toHaveText("1h 15m");
      await page.getByRole("button", { name: "Undo last edit" }).click();
      await expect(page.getByTestId("edited-active-total")).toHaveText(activeBefore ?? "");
      await expect(dayRegion).toContainText("RFC review");
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

test("demo mode: groups contiguous intervals as a Work Block with zero /api/* calls and overflow-free desktop & phone layouts", async ({
  page,
}) => {
  const apiRequests: string[] = [];
  await page.route("**/api/**", async (route) => {
    apiRequests.push(route.request().url());
    await route.abort();
  });

  const server = await startBuiltLoopbackServer();
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await page.getByRole("button", { name: "Intervals", exact: true }).click();

    const timeline = page.getByRole("region", { name: "Day timeline" });
    const checkboxes = timeline.getByRole("checkbox");
    await expect(checkboxes.first()).toBeVisible();

    // Select first two contiguous active intervals -> Group as Work Block appears
    await checkboxes.nth(0).click();
    await checkboxes.nth(1).click();
    const bar = page.getByTestId("intervals-batch-assign-bar");
    await expect(bar.getByRole("button", { name: "Group as Work Block" })).toBeVisible();
    await bar.getByRole("button", { name: "Group as Work Block" }).click();

    const dialog = page.getByTestId("work-block-editor");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Session label (optional)").fill("Demo grouped sprint");
    await dialog.getByRole("button", { name: "Save Work Block" }).click();
    await expect(dialog).toBeHidden();

    // Switch to Sessions and confirm pinned block appears with zero horizontal overflow on desktop & phone
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    const sessions = page.getByRole("region", { name: "Day sessions" });
    await expect(sessions).toContainText("Demo grouped sprint");

    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(desktopOverflow).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const phoneOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(phoneOverflow).toBe(false);

    expect(apiRequests).toEqual([]);
  } finally {
    await server.stop();
  }
});
