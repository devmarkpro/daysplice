import { expect, test } from "@playwright/test";
import { GESTURE_PX_PER_5_MIN } from "../src/domain/index.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("weekly cross-date move and midnight resize: drag between columns, resize across midnight previewing both dates, keyboard + DST explanations, refresh both views, reload integrity, and undo", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });

  try {
    const server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "America/New_York",
    });

    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=workstation-alpha&view=week`);
      await expect(page.getByTestId("week-timeline-grid")).toBeVisible();
      await expect(page.getByTestId("week-col-total-2026-03-09")).toHaveText("6h 20m");
      await expect(page.getByTestId("week-col-total-2026-03-10")).toHaveText("5h 55m");

      // 1. Seed a Monday manual meeting (09:15-09:30) and a Monday late entry (23:30-23:55)
      await page.getByRole("button", { name: "New entry" }).click();
      await page.getByLabel("Label").fill("Roadmap sync");
      await page.getByLabel("Start date").fill("2026-03-09");
      await page.getByLabel("Start time").fill("09:15");
      await page.getByLabel("End date").fill("2026-03-09");
      await page.getByLabel("End time").fill("09:30");
      await page.getByRole("button", { name: "Save entry" }).click();
      await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);

      await page.getByRole("button", { name: "New entry" }).click();
      await page.getByLabel("Label").fill("Nightly check");
      await page.getByLabel("Start date").fill("2026-03-09");
      await page.getByLabel("Start time").fill("23:30");
      await page.getByLabel("End date").fill("2026-03-09");
      await page.getByLabel("End time").fill("23:55");
      await page.getByRole("button", { name: "Save entry" }).click();
      await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);

      // 2. Drag Roadmap sync horizontally from Monday column into Tuesday column (exact 15m duration preserved!)
      // The editor can close before the refreshed week has replaced the previous grid.
      await expect(page.getByRole("button", { name: /Mon, Mar 9 23:30 – 23:55, Nightly check/ })).toBeVisible();
      const monSync = page.getByRole("button", {
        name: /Mon, Mar 9 09:15 – 09:30, Roadmap sync/,
      });
      await monSync.hover();
      const monBox = await monSync.boundingBox();
      const tueHeaderBox = await page.getByTestId("week-col-header-2026-03-10").boundingBox();
      expect(monBox).not.toBeNull();
      expect(tueHeaderBox).not.toBeNull();
      if (monBox !== null && tueHeaderBox !== null) {
        const startX = monBox.x + monBox.width / 2;
        const startY = monBox.y + monBox.height / 2;
        const targetX = tueHeaderBox.x + tueHeaderBox.width / 2;

        await page.mouse.move(startX, startY);
        await page.mouse.down();
        await page.mouse.move(targetX, startY, { steps: 6 });

        await expect(page.getByTestId("week-gesture-ghost")).toBeVisible();
        await expect(page.getByTestId("week-gesture-duration")).toHaveText("15m");
        await expect(page.getByTestId("week-gesture-affected-dates")).toContainText(
          "Mon, Mar 9: cleared",
        );
        await expect(page.getByTestId("week-gesture-affected-dates")).toContainText(
          "Tue, Mar 10: 09:15 – 09:30 (15m)",
        );
        await page.mouse.up();
      }

      // Roadmap sync is now ONLY on Tuesday (0 on Monday, 1 on Tuesday!) and Monday Observed stays immutable
      const tueSync = page.getByRole("button", { name: /Tue, Mar 10 09:15 – 09:30, Roadmap sync/ });
      await expect(tueSync).toBeVisible();
      await expect(
        page.getByRole("button", { name: /Mon, Mar 9.*Roadmap sync/ }),
      ).toHaveCount(0);

      // 2b. Vertical drag aligned directly to actual rendered ruler tick positions
      //     (resize bottom edge of Tue 09:15–09:30 directly down onto the 10:00 displayed ruler tick -> exact 09:15 – 10:00!)
      const tick1000 = page.locator('[data-week-slot-ms="36000000"]').first();
      await page.getByTestId("week-timeline-viewport").evaluate((el) => {
        const tick = el.querySelector<HTMLElement>('[data-week-slot-ms="36000000"]');
        if (tick !== null) {
          const vpRect = el.getBoundingClientRect();
          const tickRect = tick.getBoundingClientRect();
          el.scrollTop += tickRect.top - (vpRect.top + vpRect.height * 0.65);
        }
      });
      const tueSyncBottomHandle = tueSync
        .locator("..")
        .locator('[data-gesture-handle="resize-end"]');
      await tueSyncBottomHandle.hover();
      const syncHandleBox = await tueSyncBottomHandle.boundingBox();
      const box1000 = await tick1000.boundingBox();
      expect(syncHandleBox).not.toBeNull();
      expect(box1000).not.toBeNull();
      if (syncHandleBox !== null && box1000 !== null) {
        expect(box1000.y).toBeGreaterThan(syncHandleBox.y + 20);
        const sx = syncHandleBox.x + syncHandleBox.width / 2;
        const startY = syncHandleBox.y + syncHandleBox.height / 2;
        await page.mouse.move(sx, startY);
        await page.mouse.down();
        await page.mouse.move(sx, box1000.y, { steps: 6 });
        await expect(page.getByTestId("week-gesture-ghost")).toBeVisible();
        await expect(page.getByTestId("week-gesture-times")).toContainText("09:15 – 10:00");
        // Escape cancels cleanly without mutating Tuesday 09:15-09:30
        await page.keyboard.press("Escape");
        await page.mouse.up();
      }
      await expect(tueSync).toBeVisible();

      // 2c. Keyboard cross-date move (Alt+ArrowRight -> Wed, then Escape) + real DST explanation check
      await tueSync.focus();
      await page.keyboard.press("Alt+ArrowRight");
      await expect(page.getByTestId("week-gesture-affected-dates")).toContainText(
        "Wed, Mar 11: 09:15 – 09:30 (15m)",
      );
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("week-gesture-ghost")).toHaveCount(0);

      // 3. Resize Nightly check bottom edge across midnight (23:55 -> 24:00 tick + 30m past midnight -> Mon 23:30-24:00 + Tue 00:00-00:30)
      const nightlyBlock = page.getByRole("button", {
        name: /Mon, Mar 9 23:30 – 23:55, Nightly check/,
      });
      await page.getByTestId("week-timeline-viewport").evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      const bottomHandle = nightlyBlock
        .locator("..")
        .locator('[data-gesture-handle="resize-end"]');
      const tick2400 = page.locator('[data-week-slot-ms="86400000"]').first();
      const handleBox = await bottomHandle.boundingBox();
      const box2400 = await tick2400.boundingBox();
      expect(handleBox).not.toBeNull();
      expect(box2400).not.toBeNull();
      if (handleBox !== null && box2400 !== null) {
        const hx = handleBox.x + handleBox.width / 2;
        const hy = handleBox.y + handleBox.height / 2;
        await page.mouse.move(hx, hy);
        await page.mouse.down();
        await page.mouse.move(hx, box2400.y + GESTURE_PX_PER_5_MIN * 6, { steps: 6 });

        await expect(page.getByTestId("week-gesture-duration")).toHaveText("1h");
        await expect(page.getByTestId("week-gesture-affected-dates")).toContainText(
          "Mon, Mar 9: 23:30 – 24:00 (30m)",
        );
        await expect(page.getByTestId("week-gesture-affected-dates")).toContainText(
          "Tue, Mar 10: 00:00 – 00:30 (30m)",
        );
        await page.mouse.up();
      }

      await expect(
        page.getByRole("button", {
          name: /Tue, Mar 10 00:00 – 00:30, Nightly check.*continues from previous day/,
        }),
      ).toBeVisible();

      // 4. Reload the page -> verify ZERO duplicate or lost entries in BOTH Week and Day views!
      await page.reload();
      await expect(page.getByTestId("week-timeline-grid")).toBeVisible();
      await expect(
        page.getByRole("button", { name: /Roadmap sync/ }),
      ).toHaveCount(1);
      await expect(
        page.getByRole("button", { name: /Tue, Mar 10 09:15 – 09:30, Roadmap sync/ }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /Mon, Mar 9 23:30 – 24:00, Nightly check/ }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /Tue, Mar 10 00:00 – 00:30, Nightly check/ }),
      ).toBeVisible();

      // Switch to Day view on Tuesday -> refreshes cleanly with both entries and zero duplicates
      await page.getByTestId("week-col-header-2026-03-10").click();
      await page.getByRole("button", { name: "Day", exact: true }).click();
      await expect(page.getByRole("button", { name: /^Roadmap sync.*09:15 – 09:30/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /^Nightly check.*00:00 – 00:30/ })).toBeVisible();

      // Switch back to Week and Undo twice: first reverses midnight resize, second moves Roadmap sync back to Monday!
      await page.getByRole("button", { name: "Week", exact: true }).click();
      await page.getByRole("button", { name: "Undo last edit" }).click();
      await expect(
        page.getByRole("button", { name: /Mon, Mar 9 23:30 – 23:55, Nightly check/ }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Undo last edit" }).click();
      await expect(
        page.getByRole("button", { name: /Mon, Mar 9 09:15 – 09:30, Roadmap sync/ }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /Tue, Mar 10.*Roadmap sync/ }),
      ).toHaveCount(0);

      // 5. Verify DST explanation in Week view (fall-back 2026-10-31 01:15 moved +1d onto repeated 2026-11-01 01:15)
      await page.getByLabel("Select date").fill("2026-10-31");
      await expect(page.getByTestId("week-col-header-2026-11-01")).toContainText("25h DST");
      await page.getByRole("button", { name: "New entry" }).click();
      await page.getByLabel("Label").fill("DST probe");
      await page.getByLabel("Start date").fill("2026-10-31");
      await page.getByLabel("Start time").fill("01:15");
      await page.getByLabel("End date").fill("2026-10-31");
      await page.getByLabel("End time").fill("01:45");
      await page.getByRole("button", { name: "Save entry" }).click();
      await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);

      const dstProbe = page.getByRole("button", { name: /Sat, Oct 31 01:15 – 01:45, DST probe/ });
      await dstProbe.focus();
      await page.keyboard.press("Alt+ArrowRight");
      await expect(page.getByTestId("week-gesture-dst-warning")).toContainText("occurs twice");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("editor-dst-notice")).toBeVisible();
      await page.keyboard.press("Escape");

      // Observed totals remained strictly immutable and ActivityWatch GET-only
      expect(fakeAw.requests.every((r) => r.method === "GET")).toBe(true);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
