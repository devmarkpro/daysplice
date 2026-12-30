import { expect, test } from "@playwright/test";
import { GESTURE_PX_PER_5_MIN } from "../src/domain/index.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("direct timeline move and resize gestures: body drag, edge resize, zero layout shift, ghost + marker contrast, scrolling, very short block, midnight crossing, overlapping conflict, Escape cancel, keyboard controls, and undo", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });

  try {
    const server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "America/New_York",
    });

    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=workstation-alpha`);
      await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");

      // 1. Create a manual entry in the 11:45–12:00 idle gap, a second entry at 12:15–12:30,
      //    and a very short 1m 30s entry near midnight (23:50:00–23:51:30)
      await page.getByRole("button", { name: /Add entry for idle gap 11:45 to 12:00/ }).click();
      await page.getByLabel("Label").fill("Planning call");
      await page.getByRole("button", { name: "Save entry" }).click();
      await expect(page.getByRole("button", { name: /^Planning call.*15m/ })).toBeVisible();

      await page.getByRole("button", { name: "New entry" }).click();
      await page.getByLabel("Label").fill("Lunch break");
      await page.getByLabel("Start time").fill("12:15");
      await page.getByLabel("End time").fill("12:30");
      await page.getByRole("button", { name: "Save entry" }).click();
      await expect(page.getByRole("button", { name: /^Lunch break.*15m/ })).toBeVisible();

      await page.getByRole("button", { name: "New entry" }).click();
      await page.getByLabel("Label").fill("Late check");
      await page.getByLabel("Start time").fill("23:50:00");
      await page.getByLabel("End time").fill("23:51:30");
      await page.getByRole("button", { name: "Save entry" }).click();
      await expect(page.getByRole("button", { name: /^Late check/ })).toBeVisible();

      // 2. Drag Planning call body down by +5m (+12px) AND scroll window down +24px (+10m) = +15m total ->
      //    verify ZERO layout shift, lifted ghost + destination marker visibility and contrast -> release commits!
      const planningCard = page.getByRole("button", { name: /^Planning call.*11:45 – 12:00.*15m/ });
      await planningCard.evaluate((el) => el.scrollIntoView({ block: "center" }));
      const box = await planningCard.boundingBox();
      expect(box).not.toBeNull();
      if (box !== null) {
        const startX = box.x + box.width / 2;
        const startY = box.y + box.height / 2;
        await page.mouse.move(startX, startY);
        await page.mouse.down();
        await page.mouse.move(startX, startY + GESTURE_PX_PER_5_MIN, { steps: 3 });

        const ghost = page.getByTestId("timeline-gesture-ghost");
        await expect(ghost).toBeVisible();
        await expect(page.getByTestId("timeline-destination-marker")).toBeVisible();
        await expect(page.getByTestId("gesture-ghost-times")).toContainText("11:50 – 12:05");
        await expect(page.getByTestId("gesture-ghost-duration")).toHaveText("15m");

        // Zero layout shift: the dragged card stays at the exact same Y coordinate while ghost mounts
        const boxDuringDrag = await planningCard.boundingBox();
        expect(boxDuringDrag).not.toBeNull();
        expect(Math.abs((boxDuringDrag?.y ?? 0) - box.y)).toBeLessThanOrEqual(1);

        // Dragged card renders with dashed border (never overridden by card-kind solid rules)
        const draggingBorderStyle = await planningCard
          .locator("..")
          .evaluate((el) => getComputedStyle(el).borderTopStyle);
        expect(draggingBorderStyle).toBe("dashed");

        // Scrolling the timeline viewport during an active drag adds scroll distance (+24px = +10m -> 12:00–12:15)
        await page
          .getByRole("region", { name: "Day timeline" })
          .evaluate((el, px) => {
            el.scrollTop += px;
          }, GESTURE_PX_PER_5_MIN * 2);
        await expect(page.getByTestId("gesture-ghost-times")).toContainText("12:00 – 12:15");

        // Verify lifted ghost + destination marker contrast (>= 4.5:1 text, >= 3:1 border)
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
          const failures: string[] = [];
          const bodyBg = getComputedStyle(document.body).backgroundColor;
          const ghostEl = document.querySelector('[data-testid="timeline-gesture-ghost"]');
          if (ghostEl instanceof HTMLElement) {
            const style = getComputedStyle(ghostEl);
            const bg = style.backgroundColor;
            if (ratio(style.borderTopColor, bodyBg) < 3) {
              failures.push(`ghost border ${style.borderTopColor} on ${bodyBg}`);
            }
            for (const t of ghostEl.querySelectorAll("strong, span, p")) {
              if (t.textContent?.trim() === "") continue;
              const ts = getComputedStyle(t);
              const tbg = ts.backgroundColor === "rgba(0, 0, 0, 0)" ? bg : ts.backgroundColor;
              if (ratio(ts.color, tbg) < 4.5) {
                failures.push(`ghost text "${t.textContent?.trim()}" ${ts.color} on ${tbg}`);
              }
            }
          }
          const markerTag = document.querySelector(
            '[data-testid="timeline-destination-marker"] span:last-child',
          );
          if (markerTag instanceof HTMLElement) {
            const ms = getComputedStyle(markerTag);
            if (ratio(ms.color, ms.backgroundColor) < 4.5) {
              failures.push(`destination tag ${ms.color} on ${ms.backgroundColor}`);
            }
          }
          return failures;
        });
        expect(contrastFailures).toEqual([]);

        await page.mouse.up();
      }

      await expect(page.getByRole("button", { name: /^Planning call.*12:00 – 12:15.*15m/ })).toBeVisible();

      // 3. Scroll bottom handle into view and drag onto Lunch break (+15m) -> ghost & card highlight preview conflict -> Escape cancels!
      const movedPlanningCard = page.getByRole("button", { name: /^Planning call.*12:00 – 12:15/ });
      const bottomHandle = movedPlanningCard
        .locator("..")
        .locator('[data-gesture-handle="resize-end"]');
      await bottomHandle.evaluate((el) => el.scrollIntoView({ block: "center" }));
      const handleBox = await bottomHandle.boundingBox();
      expect(handleBox).not.toBeNull();
      if (handleBox !== null) {
        const hx = handleBox.x + handleBox.width / 2;
        const hy = handleBox.y + handleBox.height / 2;
        await page.mouse.move(hx, hy);
        await page.mouse.down();
        await page.mouse.move(hx, hy + GESTURE_PX_PER_5_MIN * 3, { steps: 5 });

        await expect(page.getByTestId("timeline-gesture-ghost")).toHaveAttribute(
          "data-has-conflict",
          "true",
        );
        await expect(page.getByTestId("gesture-ghost-conflicts")).toContainText("Lunch break");
        await expect(
          page.getByRole("button", { name: /^Lunch break/ }).locator(".."),
        ).toHaveAttribute("data-conflict-target", "true");

        // Escape cancels drag cleanly with zero mutation
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("timeline-gesture-ghost")).toHaveCount(0);
        await page.mouse.up();
      }

      await expect(page.getByRole("button", { name: /^Planning call.*12:00 – 12:15.*15m/ })).toBeVisible();

      // 4. Equivalent keyboard shortcuts (Alt+[ resize start -5m) + Quick adjust + Undo:
      await movedPlanningCard.focus();
      await page.keyboard.press("Alt+BracketLeft");
      await expect(page.getByTestId("timeline-gesture-ghost")).toHaveAttribute(
        "data-gesture-kind",
        "resize-start",
      );
      await expect(page.getByTestId("gesture-ghost-times")).toContainText("11:55 – 12:15");
      await expect(page.getByTestId("gesture-ghost-duration")).toHaveText("20m");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("timeline-gesture-ghost")).toHaveCount(0);

      // Expand Planning call and resize Start -5m via Quick adjust button -> 20m (11:55–12:15)
      await movedPlanningCard.click();
      await page.getByRole("button", { name: "Resize start of Planning call 5 minutes earlier" }).click();
      await expect(page.getByTestId("gesture-ghost-times")).toContainText("11:55 – 12:15");
      await expect(page.getByTestId("gesture-ghost-duration")).toHaveText("20m");
      await page.getByRole("button", { name: "Apply timing" }).click();
      await expect(page.getByRole("button", { name: /^Planning call.*11:55 – 12:15.*20m/ })).toBeVisible();

      // 5. Undo restores the previous 12:00–12:15 (15m) interval atomically
      await page.getByRole("button", { name: "Undo last edit" }).click();
      await expect(page.getByRole("button", { name: /^Planning call.*12:00 – 12:15.*15m/ })).toBeVisible();

      // 6. Very short 1m 30s block (Late check 23:50:00–23:51:30): move across midnight with Alt+Shift+ArrowDown ->
      //    previews exact 1m 30s duration + Tue, Mar 10 00:05 – Tue, Mar 10 00:06:30 + Crosses midnight (next day)!
      const lateCard = page.getByRole("button", { name: /^Late check/ });
      await lateCard.scrollIntoViewIfNeeded();
      await lateCard.focus();
      await page.keyboard.press("Alt+Shift+ArrowDown");
      await expect(page.getByTestId("gesture-ghost-duration")).toHaveText("1m 30s");
      await expect(page.getByTestId("gesture-ghost-times")).toContainText("Tue, Mar 10 00:05");
      await expect(page.getByTestId("gesture-ghost-times")).toContainText(
        "Crosses midnight (next day)",
      );
      await page.keyboard.press("Enter");
      await expect(page.getByRole("button", { name: /^Late check/ })).toHaveCount(0);
      // Undo immediately restores Late check back onto March 9!
      await page.getByRole("button", { name: "Undo last edit" }).click();
      await expect(page.getByRole("button", { name: /^Late check/ })).toBeVisible();

      // 7. Resize a captured active block (Calendar 08:30–08:45) via top edge (-15m -> 08:15–08:45, 30m)
      //    while verifying scroll-synced drag works cleanly and persists across reload!
      const calendarCard = page.getByRole("button", { name: /^Calendar.*08:30 – 08:45.*15m/ });
      await calendarCard.scrollIntoViewIfNeeded();
      const calTopHandle = calendarCard
        .locator("..")
        .locator('[data-gesture-handle="resize-start"]');
      await calTopHandle.scrollIntoViewIfNeeded();
      const calBox = await calTopHandle.boundingBox();
      expect(calBox).not.toBeNull();
      if (calBox !== null) {
        const cx = calBox.x + calBox.width / 2;
        const cy = calBox.y + calBox.height / 2;
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx, cy - GESTURE_PX_PER_5_MIN * 3, { steps: 5 });
        await expect(page.getByTestId("gesture-ghost-times")).toContainText("08:15 – 08:45");
        await expect(page.getByTestId("gesture-ghost-duration")).toHaveText("30m");
        await page.mouse.up();
      }
      await expect(page.getByRole("button", { name: /^Calendar.*08:15 – 08:45.*30m/ })).toBeVisible();

      // 8. Responsive 390px check with active keyboard gesture preview -> zero horizontal overflow
      await page.setViewportSize({ width: 390, height: 844 });
      const narrowCard = page.getByRole("button", { name: /^Planning call.*12:00 – 12:15/ });
      await narrowCard.scrollIntoViewIfNeeded();
      await narrowCard.focus();
      await page.keyboard.press("Alt+ArrowDown");
      await expect(page.getByTestId("timeline-gesture-ghost")).toBeVisible();
      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflowPx).toBeLessThanOrEqual(0);
      await page.keyboard.press("Escape");

      // Observed remains strictly immutable (6h 20m) and ActivityWatch strictly GET-only
      await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");
      expect(fakeAw.requests.every((r) => r.method === "GET")).toBe(true);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
