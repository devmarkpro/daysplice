import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

const CAPTURES = 5000;
const CAPTURE_SECONDS = 8;
const DAY_START = Date.UTC(2026, 2, 9, 9);

/** A busy synthetic day: 5,000 back-to-back eight-second captures from 09:00 to about 20:07. */
function busyDay() {
  const windows = Array.from({ length: CAPTURES }, (_, index) => ({
    id: index + 1,
    timestamp: new Date(DAY_START + index * CAPTURE_SECONDS * 1000).toISOString(),
    duration: CAPTURE_SECONDS,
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

      // While the list fills in, the keyboard reaches the last interval and Enter lands on it.
      const slider = page.getByRole("slider", { name: "Jump to time" });
      await slider.focus();
      await slider.press("End");
      await slider.press("Enter");
      const landed = page.getByRole("region", { name: "Day timeline" }).locator('[data-selected="true"]');
      await expect(landed).toContainText("20:06:32");
      await expect(landed).toBeInViewport();
      await expect(landed.getByRole("button", { name: /Studio/ }).first()).toBeFocused();

      const rows = page.getByRole("region", { name: "Day timeline" }).locator("li[data-selectable]");
      await expect(rows).toHaveCount(CAPTURES, { timeout: 30_000 });
      await expect(page.getByRole("region", { name: "Day timeline" }).getByRole("list")).toHaveAttribute("aria-busy", "false");
      const { firstRows, shownMs } = await page.evaluate(() => {
        const state = window as unknown as { firstRows?: number; shownMs?: number };
        return { firstRows: state.firstRows ?? Number.NaN, shownMs: state.shownMs ?? Number.NaN };
      });
      expect(firstRows).toBeLessThan(CAPTURES);

      // Rows at rest are contained. A focused, expanded row isn't, so its focus ring and picker draw in full.
      const first = rows.first();
      await first.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.mouse.move(0, 0);
      expect(await rows.nth(3).evaluate((el) => getComputedStyle(el).contentVisibility)).toBe("auto");
      const expand = first.getByRole("button", { name: /Notebook/ }).first();
      await expand.focus();
      expect(await first.evaluate((el) => getComputedStyle(el).contentVisibility)).toBe("visible");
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
      expect(await first.evaluate((el) => getComputedStyle(el).contentVisibility)).toBe("visible");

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
      await page.waitForTimeout(100);
      expect(await demoRow.evaluate((el) => [getComputedStyle(el).contentVisibility, el.hasAttribute("data-settled")]))
        .toEqual(["visible", false]);
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});
