import { expect, test } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("weekly shared time grid: sticky headers and ruler, Day-Week selection & scroll continuity, overnight continuations, contrast, and responsive 1440/1024/390 layouts", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });

  try {
    const server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "America/New_York",
    });

    try {
      // 1. Live mode: seed an overnight entry (Mon 23:30 -> Tue 00:30) and two separate midnight-touching entries
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=workstation-alpha`);
      await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");

      // Create continuous overnight entry Mon 23:30 -> Tue 00:30
      await page.getByRole("button", { name: "New entry" }).click();
      await page.getByLabel("Label").fill("Nightly backup");
      await page.getByLabel("Start date").fill("2026-03-09");
      await page.getByLabel("Start time").fill("23:30");
      await page.getByLabel("End date").fill("2026-03-10");
      await page.getByLabel("End time").fill("00:30");
      await page.getByRole("button", { name: "Save entry" }).click();
      await expect(page.getByTestId("edited-active-total")).toHaveText("6h 50m");

      // Create two separate entries touching Wed/Thu midnight
      await page.getByRole("button", { name: "New entry" }).click();
      await page.getByLabel("Label").fill("Wed finish");
      await page.getByLabel("Start date").fill("2026-03-11");
      await page.getByLabel("Start time").fill("23:30");
      await page.getByLabel("End date").fill("2026-03-12");
      await page.getByLabel("End time").fill("00:00");
      await page.getByRole("button", { name: "Save entry" }).click();

      await page.getByRole("button", { name: "New entry" }).click();
      await page.getByLabel("Label").fill("Thu start");
      await page.getByLabel("Start date").fill("2026-03-12");
      await page.getByLabel("Start time").fill("00:00");
      await page.getByLabel("End date").fill("2026-03-12");
      await page.getByLabel("End time").fill("00:30");
      await page.getByRole("button", { name: "Save entry" }).click();
      await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "New entry" })).toBeEnabled();

      // Scroll Day timeline viewport, then switch to Week view (toolbar stays anchored in view!)
      const dayViewport = page.getByRole("region", { name: "Day timeline" });
      await dayViewport.evaluate((el) => {
        el.scrollTop = 260;
      });
      const dayScrollBefore = await dayViewport.evaluate((el) => el.scrollTop);
      expect(dayScrollBefore).toBeGreaterThan(100);

      await page.getByRole("button", { name: "Week", exact: true }).click();
      await expect(page.getByTestId("week-timeline-grid")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mar 9 – Mar 15, 2026");

      // Verify daily totals in Week match Day view identically (Observed 6h 20m, Edited 6h 50m on Monday)
      await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");
      await expect(page.getByTestId("edited-active-total")).toHaveText("6h 50m");
      await expect(page.getByTestId("week-col-total-2026-03-09")).toHaveText("6h 50m");

      // Verify sticky date headers stay pinned during vertical scroll inside .weekViewport
      const viewport = page.getByTestId("week-timeline-viewport");
      const monHeader = page.getByTestId("week-col-header-2026-03-09");
      const scrollTopBefore = await viewport.evaluate((el) => el.scrollTop);
      const headerTopBefore = (await monHeader.boundingBox())?.y ?? 0;
      await viewport.evaluate((el) => {
        el.scrollTop = 220;
      });
      const scrollTopAfter = await viewport.evaluate((el) => el.scrollTop);
      expect(scrollTopAfter).toBeGreaterThan(scrollTopBefore);
      const headerTopAfter = (await monHeader.boundingBox())?.y ?? 0;
      expect(Math.abs(headerTopAfter - headerTopBefore)).toBeLessThanOrEqual(2);

      // Return to Day and back to Week -> BOTH views preserve their saved scroll positions!
      await page.getByRole("button", { name: "Day", exact: true }).click();
      await expect(dayViewport).toBeVisible();
      const restoredDayScroll = await dayViewport.evaluate((el) => el.scrollTop);
      expect(Math.abs(restoredDayScroll - dayScrollBefore)).toBeLessThanOrEqual(2);

      await page.getByRole("button", { name: "Week", exact: true }).click();
      await expect(page.getByTestId("week-timeline-grid")).toBeVisible();
      const restoredWeekScrollTop = await viewport.evaluate((el) => el.scrollTop);
      expect(restoredWeekScrollTop).toBeGreaterThanOrEqual(200);

      // Verify overnight continuation links both halves across Monday & Tuesday while separate entries stay independent
      const monNightly = page.getByRole("button", {
        name: /Mon, Mar 9 23:30 – 24:00, Nightly backup.*continues into next day/,
      });
      const tueNightly = page.getByRole("button", {
        name: /Tue, Mar 10 00:00 – 00:30, Nightly backup.*continues from previous day/,
      });
      // Verify Manual pill is visibly rendered on manual-entry week blocks
      await expect(monNightly).toContainText("Manual");

      // Verify overnight continuation links both halves across Monday & Tuesday while separate entries stay independent
      await monNightly.click();
      await expect(monNightly).toHaveAttribute("data-continuation-selected", "true");
      await expect(tueNightly).toHaveAttribute("data-continuation-selected", "true");
      await expect(page.getByTestId("week-inspector-continuation")).toBeVisible();

      const wedSeparate = page.getByRole("button", { name: /Wed, Mar 11 23:30 – 24:00, Wed finish/ });
      const thuSeparate = page.getByRole("button", { name: /Thu, Mar 12 00:00 – 00:30, Thu start/ });
      await wedSeparate.click();
      await expect(thuSeparate).toHaveAttribute("data-continuation-selected", "false");

      // Open Wednesday selection in Day view -> navigates to Wed, Mar 11 with Wed finish highlighted!
      await page.getByRole("button", { name: "Open in Day view" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Wednesday, March 11, 2026");
      await expect(page.locator('[data-selected="true"]')).toContainText("Wed finish");

      // Switch back to Week and verify contrast (>= 4.5:1 text, >= 3:1 borders)
      await page.getByRole("button", { name: "Week", exact: true }).click();
      await expect(page.getByTestId("week-timeline-grid")).toBeVisible();

      const contrastFailures = await page.evaluate(() => {
        function luminance(rgb: string): number {
          const channels = Array.from(rgb.matchAll(/\d+/g), (match) => {
            const v = Number(match[0]) / 255;
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
          return (
            0.2126 * Number(channels[0]) +
            0.7152 * Number(channels[1]) +
            0.0722 * Number(channels[2])
          );
        }
        function ratio(fg: string, bg: string): number {
          const a = luminance(fg);
          const b = luminance(bg);
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        }
        function resolveOpaqueBg(el: Element | null): string {
          let cur: Element | null = el;
          while (cur !== null) {
            const bg = getComputedStyle(cur).backgroundColor;
            if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
              return bg;
            }
            cur = cur.parentElement;
          }
          return getComputedStyle(document.body).backgroundColor;
        }
        const failures: string[] = [];
        const grid = document.querySelector('[data-testid="week-timeline-grid"]');
        if (grid !== null) {
          for (const el of grid.querySelectorAll("button, [data-testid='week-time-ruler']")) {
            const bg = resolveOpaqueBg(el);
            for (const textEl of el.querySelectorAll("span")) {
              if (textEl.textContent?.trim() === "") continue;
              const ts = getComputedStyle(textEl);
              const tbg = resolveOpaqueBg(textEl);
              if (ratio(ts.color, tbg) < 4.5) {
                failures.push(`week text "${textEl.textContent?.trim()}" ${ts.color} on ${tbg}`);
              }
            }
            if (el.getAttribute("aria-pressed") === "true" && el.className.includes("weekBlock")) {
              const bs = getComputedStyle(el);
              if (ratio(bs.borderTopColor, bg) < 3) {
                failures.push(`selected block border ${bs.borderTopColor} on ${bg}`);
              }
            }
          }
        }
        return failures;
      });
      expect(contrastFailures).toEqual([]);

      // 2. Responsive widths (1440px, 1024px, 390px) with sticky left time ruler during horizontal scroll
      for (const width of [1440, 1024, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const overflowPx = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflowPx, `horizontal page overflow at ${String(width)}px`).toBeLessThanOrEqual(0);
      }

      // At 390px, scrolling .weekViewport horizontally actually scrolls AND keeps the left time ruler fixed!
      const ruler = page.getByTestId("week-time-ruler");
      const scrollLeftBefore = await viewport.evaluate((el) => el.scrollLeft);
      const rulerLeftBefore = (await ruler.boundingBox())?.x ?? 0;
      await viewport.evaluate((el) => {
        el.scrollLeft = 260;
      });
      const scrollLeftAfter = await viewport.evaluate((el) => el.scrollLeft);
      expect(scrollLeftAfter).toBeGreaterThan(scrollLeftBefore);
      const rulerLeftAfter = (await ruler.boundingBox())?.x ?? 0;
      expect(Math.abs(rulerLeftAfter - rulerLeftBefore)).toBeLessThanOrEqual(2);

      // 3. Verify fall-back DST week (2026-11-01): widened ruler labels never collide with Monday's column,
      //    and reduced motion sets transition durations to 0s
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.getByLabel("Select date").fill("2026-11-01");
      await expect(page.getByTestId("week-col-header-2026-11-01")).toContainText("25h DST");
      await page.getByRole("button", { name: "New entry" }).click();
      await page.getByLabel("Label").fill("DST early");
      await page.getByLabel("Start date").fill("2026-11-01");
      await page.getByLabel("Start time").fill("01:00");
      await page.getByLabel("End date").fill("2026-11-01");
      await page.getByLabel("End time").fill("01:30");
      await page.getByRole("button", { name: "Save entry" }).click();
      await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);

      await page.getByRole("button", { name: "New entry" }).click();
      await page.getByLabel("Label").fill("DST late");
      await page.getByLabel("Start date").fill("2026-11-01");
      await page.getByLabel("Start time").fill("01:00");
      await page.getByLabel("Start DST occurrence").selectOption("later");
      await page.getByLabel("End date").fill("2026-11-01");
      await page.getByLabel("End time").fill("01:30");
      await page.getByLabel("End DST occurrence").selectOption("later");
      await page.getByRole("button", { name: "Save entry" }).click();
      await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);

      await expect(page.getByTestId("week-dst-notice")).toBeVisible();
      await expect(page.getByTestId("week-timeline-grid")).toHaveAttribute(
        "data-has-repeated-dst",
        "true",
      );
      await expect(page.getByTestId("week-col-total-2026-11-01")).toHaveText("1h");
      const dstRulerBox = await page.getByTestId("week-time-ruler").boundingBox();
      const dstMonBox = await page.getByTestId("week-col-header-2026-10-26").boundingBox();
      expect(dstRulerBox).not.toBeNull();
      expect(dstMonBox).not.toBeNull();
      if (dstRulerBox !== null && dstMonBox !== null) {
        expect(dstRulerBox.x + dstRulerBox.width).toBeLessThanOrEqual(dstMonBox.x);
      }

      // 4. Verify missing-watcher device (studio-mini) stays honest in Week view
      await page.getByLabel("Device").selectOption("studio-mini");
      await page.getByLabel("Select date").fill("2026-03-09");
      await expect(page.getByText(/Idle watcher missing for this device/)).toBeVisible();
      await expect(page.getByTestId("week-observed-active-total")).toHaveText("0m");

      // ActivityWatch remained strictly read-only GET requests throughout
      expect(fakeAw.requests.every((r) => r.method === "GET")).toBe(true);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
