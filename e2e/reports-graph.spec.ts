import { expect, test, type Locator, type Page } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

const SECTION = "How do your tools connect?";

/** Takes screenshots until two in a row match, so fading hover effects can't leak into a comparison. */
async function stableScreenshot(target: Locator): Promise<Buffer> {
  let previous = await target.screenshot({ animations: "disabled" });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await target.page().waitForTimeout(100);
    const next = await target.screenshot({ animations: "disabled" });
    if (next.equals(previous)) return next;
    previous = next;
  }
  throw new Error("The graph canvas never settled");
}

async function openDemoGraph(page: Page, baseUrl: string) {
  await page.goto(`${baseUrl}/demo/reports/week/2026-03-09#graph`);
  const section = page.getByRole("region", { name: SECTION });
  await expect(section.locator('[data-testid="report-graph-canvas"] canvas').first()).toBeVisible();
  return section;
}

const DENSE_TOOL_COUNT = 120;

/** A synthetic week that cycles through 120 invented apps in five-minute captures. */
function denseToolWeek() {
  const days = Array.from({ length: 7 }, (_, index) => Date.UTC(2026, 2, 9 + index, 9));
  const captureSeconds = 300;
  const perDay = (6 * 3600) / captureSeconds;
  const windows = days.flatMap((start, day) =>
    Array.from({ length: perDay }, (_, i) => {
      // Neighboring apps repeat so the week has strong pairs as well as a long tail.
      const app = (day * perDay + i) % 3 === 0 ? (day * 17 + i) % DENSE_TOOL_COUNT : (day * 7 + Math.floor(i / 3)) % 12;
      return {
        id: day * 1000 + i + 1,
        timestamp: new Date(start + i * captureSeconds * 1000).toISOString(),
        duration: captureSeconds,
        data: { app: `Synthetic App ${String(app + 1).padStart(3, "0")}`, title: `Synthetic task ${String(i)}` },
      };
    }),
  );
  return startFakeActivityWatch({
    buckets: createStandardWebBuckets("work-mac"),
    clipEventsToQueryRange: true,
    eventsByBucket: {
      "aw-watcher-window_work-mac": windows,
      "aw-watcher-afk_work-mac": days.map((start, i) => ({
        id: i + 1,
        timestamp: new Date(start).toISOString(),
        duration: 6 * 3600,
        data: { status: "not-afk" },
      })),
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
}

test.describe("Reports graph (#123)", () => {
  test("explore the demo graph with the keyboard, tables and local graph without service requests", async ({ page }) => {
    const server = await startBuiltLoopbackServer();
    const api: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/")) api.push(request.url());
    });
    try {
      const section = await openDemoGraph(page, server.baseUrl);
      await expect(section.getByTestId("graph-summary")).toHaveText(/Edited · 9 tools · \d+ switches across \d+ pairs · \d+ groups?/);
      await expect(section.getByTestId("graph-insights")).toContainText("Code Studio");
      await expect(section).not.toContainText(/distraction/i);

      // Keyboard: find a tool, select it with Enter and open its local graph.
      const search = section.getByLabel("Find a tool");
      await search.focus();
      await page.keyboard.type("term");
      await page.keyboard.press("Enter");
      const inspector = section.getByTestId("graph-inspector");
      await expect(inspector.getByRole("heading", { name: "Terminal" })).toBeVisible();
      await inspector.getByRole("group", { name: "Local graph" }).getByRole("button", { name: "1 step" }).press("Enter");
      await expect(section.getByTestId("graph-hidden-note")).toContainText("Local graph: 1 step from Terminal.");
      await section.getByRole("button", { name: "Show whole graph" }).click();

      // The graph canvas takes focus and accepts keyboard zoom and fit.
      const frame = section.getByRole("group", { name: /Graph view/ });
      await frame.focus();
      await page.keyboard.press("+");
      await page.keyboard.press("0");
      await page.keyboard.press("Escape");
      await expect(inspector.getByRole("heading", { name: "Nothing selected" })).toBeVisible();

      // Tables list every tool and pair and select them.
      await section.getByRole("button", { name: "Show tables" }).click();
      const pairs = section.getByTestId("graph-switches-table");
      await pairs.getByRole("button").first().press("Enter");
      await expect(inspector).toContainText("Direct switches between two tools");
      const intervals = section.getByRole("region", { name: /Intervals behind/ });
      await expect(intervals).toBeVisible();

      await section.getByRole("group", { name: "Color tools by" }).getByRole("button", { name: "Group" }).click();
      await expect(section.getByRole("list", { name: "Tool colors" })).toContainText("Group 1");

      // Open a supporting interval from the keyboard and come back to the same selection.
      await intervals.getByRole("button", { name: "Open in Day view" }).first().press("Enter");
      const back = page.getByTestId("back-to-report-banner");
      await back.getByRole("button", { name: "← Back to report" }).press("Enter");
      const restored = page.getByRole("region", { name: SECTION });
      await expect(restored.getByTestId("graph-inspector")).toContainText("Direct switches between two tools");
      await expect(restored.getByRole("group", { name: "Color tools by" }).getByRole("button", { name: "Group" })).toHaveAttribute("aria-pressed", "true");
      expect(api).toEqual([]);
    } finally {
      await server.stop();
    }
  });

  test("a plain scroll moves the page while Ctrl and the scroll wheel zoom the graph", async ({ page }) => {
    const server = await startBuiltLoopbackServer();
    try {
      const section = await openDemoGraph(page, server.baseUrl);
      const canvas = section.getByTestId("report-graph-canvas");
      await canvas.scrollIntoViewIfNeeded();
      const box = await canvas.boundingBox();
      if (box === null) throw new Error("graph canvas has no box");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

      const before = await page.evaluate(() => window.scrollY);
      await page.mouse.wheel(0, 240);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);

      const afterScroll = await page.evaluate(() => window.scrollY);
      const moved = await canvas.boundingBox();
      if (moved === null) throw new Error("graph canvas has no box after scrolling");
      // Zoom from an empty corner and wait for the hover highlight to fade, so only a zoom can change the drawing.
      await page.mouse.move(moved.x + 12, moved.y + moved.height - 12);
      const beforeZoom = await stableScreenshot(canvas);
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, -240);
      await page.keyboard.up("Control");
      // Scrolling is asynchronous, so give an unhandled wheel time to move the page before checking.
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => window.scrollY)).toBe(afterScroll);
      await expect.poll(async () => (await canvas.screenshot({ animations: "disabled" })).equals(beforeZoom)).toBe(false);
    } finally {
      await server.stop();
    }
  });

  test("the same report draws the same layout and fits every width in both themes", async ({ page }) => {
    const server = await startBuiltLoopbackServer();
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      const section = await openDemoGraph(page, server.baseUrl);
      const canvas = section.getByTestId("report-graph-canvas");
      await canvas.scrollIntoViewIfNeeded();
      const first = await canvas.screenshot({ animations: "disabled" });
      await page.reload();
      const reloaded = page.getByRole("region", { name: SECTION }).getByTestId("report-graph-canvas");
      await expect(reloaded.locator("canvas").first()).toBeVisible();
      await reloaded.scrollIntoViewIfNeeded();
      await expect.poll(async () => (await reloaded.screenshot({ animations: "disabled" })).equals(first)).toBe(true);

      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
        await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
        await expect(page.getByRole("region", { name: SECTION }).getByTestId("report-graph-canvas")).toBeVisible();
      }
    } finally {
      await server.stop();
    }
  });

  test("narrowing the window to a phone draws the layout a phone opens with", async ({ page }) => {
    const server = await startBuiltLoopbackServer();
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 390, height: 844 });
      const canvasOf = (section: Locator) => section.getByTestId("report-graph-canvas");
      const phoneCanvas = canvasOf(await openDemoGraph(page, server.baseUrl));
      await phoneCanvas.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);
      const openedOnPhone = await stableScreenshot(phoneCanvas);

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.reload();
      const canvas = canvasOf(page.getByRole("region", { name: SECTION }));
      await expect(canvas.locator("canvas").first()).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await canvas.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);

      await expect.poll(async () => (await stableScreenshot(canvas)).equals(openedOnPhone)).toBe(true);
    } finally {
      await server.stop();
    }
  });

  test("a dense week starts with the longest tools, states what it hides and keeps a custom accent", async ({ page }) => {
    const fake = await denseToolWeek();
    try {
      const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "UTC" });
      try {
        await page.goto(`${server.baseUrl}/reports/week/2026-03-09?device=work-mac#graph`);
        await page.evaluate(() => {
          window.localStorage.setItem(
            "daysplice.appearance.v1",
            JSON.stringify({ mode: "light", surface: "neutral", accent: "#7c3aed", density: "comfortable", colorBy: "category" }),
          );
        });
        for (const mode of ["light", "dark"] as const) {
          await page.evaluate((next) => {
            const stored = JSON.parse(window.localStorage.getItem("daysplice.appearance.v1") ?? "{}") as object;
            window.localStorage.setItem("daysplice.appearance.v1", JSON.stringify({ ...stored, mode: next }));
          }, mode);
          await page.reload();
          const section = page.getByRole("region", { name: SECTION });
          await expect(section.getByTestId("graph-summary")).toContainText(`${String(DENSE_TOOL_COUNT)} tools`, { timeout: 15000 });
          await expect(section.getByTestId("graph-hidden-note")).toContainText(`Showing 50 tools of ${String(DENSE_TOOL_COUNT)}.`);
          await expect(section.getByTestId("graph-hidden-note")).toContainText("70 tools");
          await expect(section).not.toContainText("Synthetic task");

          await section.getByLabel("Minimum switches per line").selectOption("3");
          await section.getByRole("button", { name: "Only linked tools" }).click();
          await expect(section.getByTestId("graph-hidden-note")).toContainText("lines are hidden");
          await section.getByRole("button", { name: "Only linked tools" }).click();
          await section.getByLabel("Minimum switches per line").selectOption("1");

          await section.getByRole("button", { name: "Show tables" }).click();
          await section.getByRole("button", { name: `Show all ${String(DENSE_TOOL_COUNT)} tools` }).click();
          const note = section.getByTestId("graph-hidden-note");
          const before = await note.textContent();
          const last = section.getByTestId("graph-tools-table").getByRole("row").last().getByRole("button");
          const name = (await last.textContent()) ?? "";
          await last.click();
          await expect(section.getByTestId("graph-inspector").getByRole("heading")).toContainText(name.trim());
          // The selected tool takes the place of the shortest visible tool, so the hidden time changes.
          await expect(note).toContainText(`Showing 50 tools of ${String(DENSE_TOOL_COUNT)}.`);
          await expect(note).not.toHaveText(before ?? "");
          await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
          await page.setViewportSize({ width: 1440, height: 900 });
          await section.getByTestId("graph-inspector").getByRole("button", { name: "Clear" }).click();
        }
      } finally {
        await server.stop();
      }
    } finally {
      await fake.close();
    }
  });
});
