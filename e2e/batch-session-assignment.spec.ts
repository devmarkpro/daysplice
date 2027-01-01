import { chooseOrganization } from "./organization-picker.ts";
import { expect, test } from "@playwright/test";
import {
  createStandardWebBuckets,
  startFakeActivityWatch,
} from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

function buildBusyBrowserSessionFake() {
  const start = Date.parse("2026-03-09T09:00:00.000Z");
  const iso = (offsetMs: number) => new Date(start + offsetMs).toISOString();

  // Alternating website captures + 1ms bare browser flickers + 1ms watcher seams + 4 consecutive <1s switches
  const windowEvents = [
    { id: 1, timestamp: iso(0), duration: 600, data: { app: "Google Chrome", title: "Spec doc" } },
    // 1ms watcher seam at 600_000..600_001, then 500ms bare browser flicker (no web event!)
    { id: 2, timestamp: iso(600_001), duration: 0.5, data: { app: "Google Chrome", title: "Google Chrome" } },
    { id: 3, timestamp: iso(600_501), duration: 600, data: { app: "Google Chrome", title: "Spec doc" } },
    // 4 consecutive sub-second switches (<1s each)
    { id: 4, timestamp: iso(1_200_501), duration: 0.2, data: { app: "Studio", title: "Edit" } },
    { id: 5, timestamp: iso(1_200_701), duration: 0.25, data: { app: "Notes", title: "Note" } },
    { id: 6, timestamp: iso(1_200_951), duration: 0.2, data: { app: "Studio", title: "Edit" } },
    { id: 7, timestamp: iso(1_201_151), duration: 0.25, data: { app: "Notes", title: "Note" } },
    // Follow-up active capture
    { id: 8, timestamp: iso(1_201_401), duration: 598.599, data: { app: "Studio", title: "Edit" } },
  ];

  const webEvents = [
    {
      id: 101,
      timestamp: iso(0),
      duration: 600,
      data: { url: "https://docs.example.test/spec", title: "Spec doc" },
    },
    {
      id: 102,
      timestamp: iso(600_501),
      duration: 600,
      data: { url: "https://docs.example.test/spec", title: "Spec doc" },
    },
  ];

  return startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": windowEvents,
      "aw-watcher-afk_work-mac": [
        {
          id: 1,
          timestamp: iso(0),
          duration: 1800,
          data: { status: "not-afk" },
        },
      ],
      "aw-watcher-web-chrome_work-mac": webEvents,
    },
  });
}

test("live server: batch-assigns a multi-capture session with collapsed flickers, preserves Focus continuity, Observed immutability, and single-step Undo", async ({
  page,
}) => {
  const fake = await buildBusyBrowserSessionFake();
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);

      // Capture baseline Focus transitions before assigning the session containing the 500ms bare-browser flicker
      await page.getByRole("button", { name: "Reports", exact: true }).click();
      await page.getByRole("link", { name: "Focus", exact: true }).click();
      const focusSection = page.getByTestId("focus-analysis-section");
      // Wait for the loaded report, so the baseline text describes real data rather than a loading state.
      await expect(focusSection).toContainText("Not enough context to rate focus");
      const baselineFocusText = await focusSection.innerText();
      await page.getByRole("button", { name: "Day", exact: true }).click();
      await page.getByRole("button", { name: "Sessions", exact: true }).click();

      const activeBefore = await page.getByTestId("edited-active-total").textContent();

      // Expand the session chapter
      const dayRegion = page.getByRole("region", { name: "Day sessions" });
      await dayRegion.getByRole("button", { name: /captures/ }).first().click();

      // 4 consecutive sub-second captures collapse into 1 disclosure row
      const flickerGroup = dayRegion.getByTestId("session-flicker-group");
      await expect(flickerGroup).toContainText("4 quick switches (<1s each)");
      await flickerGroup.getByRole("button", { name: "Show 4" }).click();
      await expect(flickerGroup).toContainText("09:20:00.701");
      await flickerGroup.getByRole("button", { name: "Hide switches" }).click();

      // Batch assign Category = Development across the entire session in one atomic call
      const batchPanel = dayRegion.getByTestId("session-batch-assign");
      await expect(batchPanel).toBeVisible();
      await chooseOrganization(batchPanel.getByLabel(/Batch category/), "Development");
      await batchPanel.getByRole("button", { name: "Apply", exact: true }).click();

      // Edited active total is unchanged, and chapter summary reflects Development
      await expect(page.getByTestId("edited-active-total")).toHaveText(activeBefore ?? "");
      await expect(dayRegion).toContainText("Development");
      await expect(batchPanel.getByRole("button", { name: "Reset to auto" })).toBeVisible();

      // Check Reports Focus view: 500ms bare-browser flicker does NOT inflate transitions or regress score
      await page.getByRole("button", { name: "Reports", exact: true }).click();
      await page.getByRole("link", { name: "Focus", exact: true }).click();
      // Right after the assignment the section can still show the unscored report, so wait for the new score.
      await expect(page.getByTestId("focus-overall-score")).toContainText("100/100");
      await expect(focusSection).not.toContainText("Not enough context to rate focus");
      expect(baselineFocusText).not.toContain("Google Chrome");

      // Back to Day Sessions: Observed is read-only with Switch to Edited cue (chapter stays open via anchor!)
      await page.getByRole("button", { name: "Day", exact: true }).click();
      await page.getByRole("button", { name: "Sessions", exact: true }).click();
      await page.getByRole("button", { name: "Observed", exact: true }).click();
      const firstChapterBtn = dayRegion.getByRole("button", { name: /captures/ }).first();
      if ((await firstChapterBtn.getAttribute("aria-expanded")) !== "true") {
        await firstChapterBtn.click();
      }
      const readOnlyBar = dayRegion.getByTestId("session-batch-assign");
      await expect(readOnlyBar).toContainText("Observed view is read-only");
      await expect(page.getByTestId("observed-active-total")).toHaveText(activeBefore ?? "");
      await expect(firstChapterBtn).not.toContainText("Development");
      await readOnlyBar.getByRole("button", { name: "Switch to Edited" }).click();
      await expect(page.getByRole("button", { name: "Edited", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      // Single Undo restores all captures cleanly in one step (Development and Reset to auto disappear!)
      await page.getByRole("button", { name: "Undo last edit" }).click();
      await expect(page.getByRole("button", { name: "Undo last edit" })).toBeDisabled();
      await expect(firstChapterBtn).not.toContainText("Development");
      await expect(batchPanel.getByRole("button", { name: "Reset to auto" })).toHaveCount(0);
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

test("demo mode (zero /api network): Day Sessions, Week Overview slot drawer, Day Intervals Shift-click multi-select, and responsive layouts", async ({
  page,
}) => {
  const apiRequests: string[] = [];
  await page.route("**/api/**", async (route) => {
    apiRequests.push(route.request().url());
    await route.abort();
  });

  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);

    // 1. Day Intervals multi-select with Shift-click across an Idle interval
    await page.getByRole("button", { name: "Intervals", exact: true }).click();
    const timeline = page.getByRole("region", { name: "Day timeline" });
    const checkboxes = timeline.locator('input[type="checkbox"]');
    const count = await checkboxes.count();
    expect(count).toBeGreaterThanOrEqual(4);

    // Find an Idle checkbox and select from the interval before it to the interval after it via Shift-click
    const idleCheckbox = timeline.locator('input[type="checkbox"][aria-label^="Select Idle"]').first();
    await expect(idleCheckbox).toBeVisible();
    const allLabels = await checkboxes.evaluateAll((els) =>
      els.map((el) => el.getAttribute("aria-label") ?? ""),
    );
    const idleIndex = allLabels.findIndex((label) => label.startsWith("Select Idle"));
    expect(idleIndex).toBeGreaterThan(0);
    expect(idleIndex).toBeLessThan(allLabels.length - 1);

    await checkboxes.nth(idleIndex - 1).click();
    await checkboxes.nth(idleIndex + 1).click({ modifiers: ["Shift"] });

    const stickyBar = page.getByTestId("intervals-batch-assign-bar");
    await expect(stickyBar).toBeVisible();
    await expect(stickyBar).toContainText("3 selected");
    await expect(stickyBar).toContainText("idle unchanged");

    await chooseOrganization(stickyBar.getByLabel(/Batch project/), "Atlas");
    await chooseOrganization(stickyBar.getByLabel(/Batch category/), "Research");
    await stickyBar.getByRole("button", { name: "Apply", exact: true }).click();

    await expect(stickyBar.getByRole("button", { name: "Reset to auto" })).toBeVisible();

    // Check responsive zero horizontal overflow with sticky batch bar open across 1440 / 1024 / 390 / 195
    for (const width of [1440, 1024, 390, 195]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(overflow, `Day Intervals overflow at ${String(width)}px`).toBeLessThanOrEqual(0);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Verify Observed totals stayed identical, then Undo in one step and verify Reset to auto clears
    await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");
    await page.getByRole("button", { name: "Undo last edit" }).click();
    await expect(page.getByRole("button", { name: "Undo last edit" })).toBeDisabled();
    await expect(stickyBar.getByRole("button", { name: "Reset to auto" })).toHaveCount(0);

    // Clear selection
    await stickyBar.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(stickyBar).toHaveCount(0);

    // 2. Day Sessions bulk assign + responsive check
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    const daySessions = page.getByRole("region", { name: "Day sessions" });
    await daySessions.getByRole("button", { name: /captures/ }).first().click();
    const sessionBatch = daySessions.getByTestId("session-batch-assign");
    await expect(sessionBatch).toBeVisible();
    await chooseOrganization(sessionBatch.getByLabel(/Batch project/), "Orbit");
    await sessionBatch.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(daySessions).toContainText("Orbit");

    for (const width of [1440, 1024, 390, 195]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(overflow, `Day Sessions overflow at ${String(width)}px`).toBeLessThanOrEqual(0);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // 3. Week Overview 30-minute drawer slot-clipped assignment + responsive check
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    const weekGrid = page.getByRole("region", { name: "Week overview" });
    await weekGrid.locator('button[data-active="true"]').first().click();

    const weekBatch = page.getByTestId("week-slot-batch-assign");
    await expect(weekBatch).toBeVisible();
    await chooseOrganization(weekBatch.getByLabel(/Batch category/), "Meeting");
    await weekBatch.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(weekBatch.getByRole("button", { name: "Reset to auto" })).toBeVisible();

    for (const width of [1440, 1024, 390, 195]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(overflow, `Week Overview drawer overflow at ${String(width)}px`).toBeLessThanOrEqual(0);
    }

    // Zero network requests to /api/* in Demo mode
    expect(apiRequests).toEqual([]);
  } finally {
    await server.stop();
  }
});
