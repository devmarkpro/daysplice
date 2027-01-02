import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

const CAPTURES = 5000;
const CAPTURE_SECONDS = 8;
const DAY_START = Date.UTC(2026, 2, 9, 9);

/** A busy synthetic day: 5,000 eight-second captures separated by 1 ms watcher seams from 09:00 to about 20:07. */
function busyDay() {
  const windows = Array.from({ length: CAPTURES }, (_, index) => ({
    id: index + 1,
    timestamp: new Date(DAY_START + index * CAPTURE_SECONDS * 1000).toISOString(),
    duration: index < CAPTURES - 1 ? CAPTURE_SECONDS - 0.001 : CAPTURE_SECONDS,
    data: { app: index % 2 ? "Studio" : "Notebook", title: `Synthetic task ${String(index)}` },
  }));
  return startFakeActivityWatch({
    buckets: createStandardWebBuckets("work-mac"),
    clipEventsToQueryRange: true,
    eventsByBucket: {
      "aw-watcher-window_work-mac": windows,
      "aw-watcher-afk_work-mac": [{
        id: 1, timestamp: new Date(DAY_START).toISOString(), duration: CAPTURES * CAPTURE_SECONDS, data: { status: "not-afk" },
      }],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
}

test("a busy day's Intervals shows at once, fills in and lands far down the list (#159)", async ({ page }) => {
  test.setTimeout(120_000);
  const fake = await busyDay();
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "UTC" });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      await expect(page.getByTestId("day-strip")).toBeVisible({ timeout: 30_000 });
      // Record how many rows the first commit holds and how long the switch takes to show them.
      await page.evaluate(() => {
        const state = window as unknown as { firstRows?: number; shownMs?: number; clickedMs?: number };
        new MutationObserver((_, observer) => {
          const rows = document.querySelectorAll('[aria-label="Day timeline"] li[data-selectable]').length;
          if (rows === 0) return;
          state.firstRows = rows;
          requestAnimationFrame(() => { state.shownMs = performance.now() - (state.clickedMs ?? 0); });
          observer.disconnect();
        }).observe(document.body, { childList: true, subtree: true });
        document.addEventListener("click", () => { state.clickedMs = performance.now(); }, { capture: true, once: true });
      });
      await page.getByRole("button", { name: "Intervals", exact: true }).click();
      const timeline = page.getByRole("region", { name: "Day timeline" });
      await expect(timeline.getByTestId("folded-gaps-bar")).toContainText(
        "4,999 gaps under a second folded, 5s in all",
      );
      await expect(timeline.getByRole("list")).toHaveAttribute("aria-busy", "true");

      // While the list fills in, a click on the strip just after 20:00 lands on the interval under the pointer.
      const [eight, bar] = await Promise.all([
        page.getByTestId("day-strip").locator('[data-tick^="20:00"]').boundingBox(),
        page.getByTestId("day-strip").locator("svg").boundingBox(),
      ]);
      if (!eight || !bar) throw new Error("The Day strip isn't visible.");
      await page.mouse.click(eight.x + 3, bar.y + bar.height / 2);
      // One check for the outline and the selection, since the outline fades after a moment.
      await expect(timeline.locator('li[data-landed="true"]:has([data-selected="true"])')).toContainText(/20:0\d:\d\d/);
      const landed = timeline.locator('[data-selected="true"]');
      await expect(landed).toBeInViewport();

      // The keyboard reaches the last interval and Enter lands on it.
      const slider = page.getByRole("slider", { name: "Jump to time" });
      await slider.focus();
      await slider.press("End");
      await slider.press("Enter");
      await expect(landed).toContainText("20:06:32");
      await expect(landed).toBeInViewport();
      await expect(landed.getByRole("button", { name: /Studio/ }).first()).toBeFocused();

      const rows = timeline.locator("li[data-selectable]");
      await expect(rows).toHaveCount(CAPTURES, { timeout: 30_000 });
      await expect(timeline.getByRole("list")).toHaveAttribute("aria-busy", "false");
      const { firstRows, shownMs } = await page.evaluate(() => {
        const state = window as unknown as { firstRows?: number; shownMs?: number };
        return { firstRows: state.firstRows ?? Number.NaN, shownMs: state.shownMs ?? Number.NaN };
      });
      expect(firstRows).toBeLessThan(CAPTURES);

      // Rows at rest are contained. A focused, expanded row isn't, so its focus ring and picker draw in full.
      const first = rows.first();
      await first.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.mouse.move(0, 0);
      const containment = (row: typeof first) => row.evaluate((el) => getComputedStyle(el).contentVisibility);
      await expect.poll(() => containment(rows.nth(3))).toBe("auto");
      const expand = first.getByRole("button", { name: /Notebook/ }).first();
      await expand.focus();
      await expect.poll(() => containment(first)).toBe("visible");
      await expand.press("Enter");
      const picker = first.getByRole("combobox", { name: /project/i }).first();
      await picker.click();
      const listbox = page.getByRole("listbox", { name: "Project options" });
      await expect(listbox).toBeVisible();
      // The popup's bottom edge is still hit, so nothing clips it.
      const hit = await listbox.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 4));
      });
      expect(hit).toBe(true);
      await page.keyboard.press("Escape");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expect.poll(() => containment(first)).toBe("visible");

      // Ticking a checkbox with the whole list in the page. The timing is logged, since it varies by machine.
      const tick = page.getByRole("checkbox").nth(5);
      const eventMs = page.evaluate(() => new Promise<number>((resolve) => {
        new PerformanceObserver((list) => {
          const click = list.getEntries().find((entry) => entry.name === "click");
          if (click) resolve(click.duration);
        }).observe({ type: "event", buffered: false, durationThreshold: 16 } as PerformanceObserverInit);
        setTimeout(() => resolve(16), 3000);
      }));
      await tick.click();
      await expect(tick).toBeChecked();
      console.log("busy Intervals", { firstRows, shownMs: Math.round(shownMs), clickMs: Math.round(await eventMs) });

      // An ordinary day keeps every row uncontained, so its scroll positions stay exact from the first frame.
      await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
      await page.getByRole("button", { name: "Intervals", exact: true }).click();
      const demoRow = page.getByRole("region", { name: "Day timeline" }).locator("li[data-selectable]").nth(12);
      await expect(demoRow).toBeAttached();
      // A busy day's rows settle two frames after they mount, so three frames is long enough to tell.
      await page.evaluate(() => new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }));
      expect(await demoRow.evaluate((el) => [getComputedStyle(el).contentVisibility, el.hasAttribute("data-settled")]))
        .toEqual(["visible", false]);
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

test("Intervals folds short Unknown gaps, shows them on demand, jumps past folded time and follows Settings (#163)", async ({
  page,
}) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-e2e-fold-gaps-"));
  const fake = await startFakeActivityWatch({
    buckets: createStandardWebBuckets("work-mac"),
    clipEventsToQueryRange: true,
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        {
          id: 1,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 600,
          data: { app: "Notebook", title: "Synthetic notes" },
        },
        // 400 ms gap with no window data between 09:10:00.000 and 09:10:00.400
        {
          id: 2,
          timestamp: "2026-03-09T09:10:00.400Z",
          duration: 599.6,
          data: { app: "Terminal", title: "Synthetic build" },
        },
        // 4 s gap with no window data between 09:20:00.000 and 09:20:04.000
        {
          id: 3,
          timestamp: "2026-03-09T09:20:04.000Z",
          duration: 596,
          data: { app: "Studio", title: "Synthetic code" },
        },
      ],
      "aw-watcher-afk_work-mac": [
        {
          id: 1,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 1800,
          data: { status: "not-afk" },
        },
      ],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });

  try {
    const server = await startBuiltLoopbackServer({
      dataDir,
      activityWatchUrl: fake.url,
      reportingTimeZone: "UTC",
    });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      const timeline = page.getByRole("region", { name: "Day timeline" });
      await expect(timeline).toBeVisible();

      // Default 1 s setting folds the 400 ms gap and keeps the 4 s gap, without changing the Unknown total.
      const rows = timeline.locator("li[data-span-index]");
      await expect(rows).toHaveCount(4);
      const bar = timeline.getByTestId("folded-gaps-bar");
      await expect(bar).toContainText("1 gap under a second folded, <1s in all");
      const showButton = bar.getByRole("button", { name: "Show gaps", exact: true });
      await expect(showButton).toBeVisible();
      expect(await showButton.getAttribute("aria-pressed")).toBeNull();
      await expect(page.getByTestId("edited-unknown-total")).toContainText("4s");

      // Clicking the strip strictly inside the 400 ms folded gap between Notebook and Terminal lands on Terminal.
      const strip = page.getByTestId("day-strip");
      const notebookMark = strip.locator('rect[data-kind="active"]').nth(0);
      const terminalMark = strip.locator('rect[data-kind="active"]').nth(1);
      const [svgBox, notebookX, notebookWidth, terminalX] = await Promise.all([
        strip.locator("svg").boundingBox(),
        notebookMark.getAttribute("x"),
        notebookMark.getAttribute("width"),
        terminalMark.getAttribute("x"),
      ]);
      if (!svgBox || notebookX === null || notebookWidth === null || terminalX === null) {
        throw new Error("Expected Day strip SVG and Notebook/Terminal marks.");
      }
      const gapMidSvgX = (Number(notebookX) + Number(notebookWidth) + Number(terminalX)) / 2;
      await page.mouse.click(svgBox.x + (gapMidSvgX / 1000) * svgBox.width, svgBox.y + svgBox.height / 2);
      await expect(timeline.locator('li[data-landed="true"]:has([data-selected="true"])')).toContainText("Terminal");

      // Show gaps brings the 400 ms Unknown card into place; Fold gaps hides it again.
      await showButton.click();
      await expect(rows).toHaveCount(5);
      const foldButton = bar.getByRole("button", { name: "Fold gaps", exact: true });
      await expect(foldButton).toBeVisible();
      expect(await foldButton.getAttribute("aria-pressed")).toBeNull();
      await foldButton.click();
      await expect(rows).toHaveCount(4);

      // Change Fold Unknown gaps shorter than in Settings: refuse 61, then save 10 and verify persistence.
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      const input = page.getByLabel("Fold Unknown gaps shorter than");
      await expect(input).toHaveValue("1");

      await input.fill("61");
      await page.getByRole("button", { name: "Save review settings", exact: true }).click();
      await expect(page.getByTestId("settings-review-field-error")).toContainText(
        /whole number of seconds from 0 to 60/i,
      );

      await input.fill("10");
      await page.getByRole("button", { name: "Save review settings", exact: true }).click();
      await expect(page.getByTestId("settings-review-save-status")).toContainText(
        "Saved review preferences",
      );

      const disk = JSON.parse(fs.readFileSync(path.join(dataDir, "config.json"), "utf8")) as {
        review?: { foldGapsUnderSeconds?: number };
      };
      expect(disk.review?.foldGapsUnderSeconds).toBe(10);

      // Return to Intervals: both the 400 ms and 4 s gaps are now folded.
      await page.getByRole("button", { name: "← Back to review", exact: true }).click();
      await expect(rows).toHaveCount(3);
      await expect(bar).toContainText("2 gaps under 10 seconds folded, 4s in all");

      // On a 390 px phone, the Show gaps button reaches a 44 px touch target with zero horizontal overflow.
      await page.setViewportSize({ width: 390, height: 844 });
      const phoneButtonBox = await bar.getByRole("button", { name: "Show gaps", exact: true }).boundingBox();
      expect(phoneButtonBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
