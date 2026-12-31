import { expect, test, type Locator, type Page } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

function denseWeek() {
  const days = Array.from({ length: 7 }, (_, index) => Date.UTC(2026, 2, 9 + index, 9));
  const windows = days.flatMap((start, day) => {
    const duration = day === 0 ? 60 : 360;
    return Array.from({ length: (8 * 3600) / duration }, (_, i) => ({
      id: day * 1000 + i + 1,
      timestamp: new Date(start + i * duration * 1000).toISOString(),
      duration,
      data: { app: i % 2 ? "Studio" : "Notebook", title: `Synthetic task ${i}` },
    }));
  });
  return startFakeActivityWatch({
    buckets: createStandardWebBuckets("work-mac"),
    clipEventsToQueryRange: true,
    eventsByBucket: {
      "aw-watcher-window_work-mac": windows,
      "aw-watcher-afk_work-mac": days.map((start, i) => ({
        id: i + 1,
        timestamp: new Date(start).toISOString(),
        duration: 8 * 3600,
        data: { status: "not-afk" },
      })),
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) throw new Error("Expected at least one selection");
  return sorted.length % 2 ? upper : ((sorted[middle - 1] ?? upper) + upper) / 2;
}

async function sample(page: Page, button: Locator, index: number) {
  await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await button.evaluate((el, minute) => {
    const before = el.getAttribute("aria-expanded");
    const detailsId = el.getAttribute("aria-controls");
    const bounds = `Mon, Mar 9 · 09:${minute} – 09:${minute + 1}`;
    function ready() {
      if (before === null) {
        const inspector = document.querySelector('[data-testid="week-selection-inspector"]');
        return el.getAttribute("aria-pressed") === "true" && inspector?.textContent?.includes(bounds);
      }
      const details = document.getElementById(detailsId ?? "");
      return before === "true"
        ? el.getAttribute("aria-expanded") === "false" && !details
        : el.getAttribute("aria-expanded") === "true" &&
            details?.textContent?.includes(`Synthetic task ${minute}`);
    }
    const original = Intl.DateTimeFormat.prototype.formatToParts;
    let calls = 0;
    Intl.DateTimeFormat.prototype.formatToParts = function (date) {
      calls++;
      return original.call(this, date);
    };
    document.addEventListener("pointerdown", () => performance.mark("down"), { capture: true, once: true });
    document.addEventListener(
      "click",
      () => {
        performance.mark("click");
        requestAnimationFrame(function waitForDetail() {
          if (!ready()) {
            requestAnimationFrame(waitForDetail);
            return;
          }
          requestAnimationFrame(() => {
            Intl.DateTimeFormat.prototype.formatToParts = original;
            performance.mark("paint", { detail: calls });
          });
        });
      },
      { capture: true, once: true },
    );
  }, index);
  await button.click();
  await page.waitForFunction(() => performance.getEntriesByName("paint", "mark").length > 0);
  return page.evaluate(() => {
    const mark = (name: string) => performance.getEntriesByName(name, "mark")[0] as PerformanceMark;
    const result = {
      down: mark("paint").startTime - mark("down").startTime,
      click: mark("paint").startTime - mark("click").startTime,
      calls: Number(mark("paint").detail),
    };
    for (const name of ["down", "click", "paint"]) performance.clearMarks(name);
    return result;
  });
}

async function checkTallBlock(page: Page) {
  // Six one-minute Monday cells share the height of a single Tuesday interval.
  const block = page.getByRole("button", { name: /Tue, Mar 10 09:30.*Studio/ });
  await block.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.getByTestId("week-timeline-viewport").evaluate((el) => el.scrollBy(0, 130));
  const header = await page
    .getByTestId("week-col-header-2026-03-10")
    .evaluate((el) => el.getBoundingClientRect().bottom);
  const rect = await block.evaluate((el) => el.getBoundingClientRect().toJSON());
  const label = await block
    .getByText("Studio", { exact: true })
    .evaluate((el) => el.getBoundingClientRect().toJSON());
  expect(rect.top).toBeLessThan(header);
  expect(label.top).toBeGreaterThanOrEqual(header);
  expect(label.bottom).toBeLessThanOrEqual(rect.bottom);
}

for (const view of ["day", "week"]) {
  test(`dense ${view} selection keeps interval details local`, async ({ page }) => {
    const fake = await denseWeek();
    try {
      const server = await startBuiltLoopbackServer({
        activityWatchUrl: fake.url,
        reportingTimeZone: "UTC",
      });
      try {
        await page.goto(`${server.baseUrl}/${view}/2026-03-09?device=work-mac`);
        // Explicitly benchmark the full interval list, including offscreen rows.
        await page.getByRole("button", { name: "Intervals", exact: true }).click();
        const day = view === "day";
        const buttons = page.locator(
          day ? '[data-kind="active"] button[aria-expanded]' : 'button[data-kind="active"][aria-pressed]',
        );
        const count = day ? 480 : 960;
        await expect(buttons).toHaveCount(count, { timeout: 15000 });
        const samples = [];
        for (const index of [30, 32, 30, 32, 31, 35, 31, 35, 33, 34]) {
          const button = buttons.nth(index);
          const expanded = await button.getAttribute("aria-expanded");
          const height = day ? null : await button.evaluate((el) => el.getBoundingClientRect().height);
          samples.push(await sample(page, button, index));
          await expect(button).toHaveAttribute(
            day ? "aria-expanded" : "aria-pressed",
            String(expanded !== "true"),
          );
          if (!day) {
            const inspector = page.getByTestId("week-selection-inspector");
            await expect(inspector).toContainText(index % 2 ? "Studio" : "Notebook");
            await expect(inspector).toContainText(`Mon, Mar 9 · 09:${index} – 09:${index + 1}`);
            expect(await button.evaluate((el) => el.getBoundingClientRect().height)).toBe(height);
          }
        }
        const maxFormatCalls = Math.max(...samples.map((item) => item.calls));
        console.log(view, {
          pointerMs: median(samples.map((item) => item.down)),
          clickMs: median(samples.map((item) => item.click)),
          maxFormatCalls,
        });
        // Allow extra inspector fields without letting the budget grow with the fixture.
        expect(maxFormatCalls).toBeLessThan(day ? 100 : 300);
        await expect(page.getByTestId(day ? "edited-active-total" : "week-edited-active-total")).toHaveText(
          day ? "8h" : "56h",
        );
        const edit = day
          ? page
              .getByRole("group", { name: "Edit actions for Notebook 09:34 to 09:35" })
              .getByRole("button", { name: "Move / adjust" })
          : page.getByTestId("week-selection-inspector").getByRole("button", { name: "Edit", exact: true });
        await edit.press("Enter");
        const editor = page.getByTestId("entry-editor-panel");
        await expect(editor.getByLabel("Start time")).toHaveValue(/^09:34/);
        await expect(editor.getByLabel("End time")).toHaveValue(/^09:35/);
        await editor.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(edit).toBeFocused();
        await expect(buttons).toHaveCount(count);
        if (!day) await checkTallBlock(page);
      } finally {
        await server.stop();
      }
    } finally {
      await fake.close();
    }
  });
}

test("short captures show distinct endpoints in expanded Day and Week details", async ({ page }) => {
  const timestamp = "2026-03-09T09:08:30.000Z";
  const fake = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        { id: 1, timestamp, duration: 15, data: { app: "Studio", title: "Synthetic" } },
      ],
      "aw-watcher-afk_work-mac": [{ id: 1, timestamp, duration: 15, data: { status: "not-afk" } }],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
    try {
      const details = page.getByRole("list", { name: "Captured window details" });
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      await page.locator('[data-kind="active"] button[aria-expanded]').click();
      await expect(details).toContainText("09:08:30 – 09:08:45");
      await page.getByRole("button", { name: "Week", exact: true }).click();
      await page.locator('button[data-kind="active"][aria-pressed]').click();
      await page.getByRole("button", { name: /Show window details/ }).click();
      await expect(details).toContainText("09:08:30 – 09:08:45");
    } finally {
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});

test("forced colors keeps Week selection distinct from keyboard focus", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Uses Chromium's forced-colors emulation");
  const server = await startBuiltLoopbackServer();
  try {
    await page.emulateMedia({ forcedColors: "active" });
    await page.goto(`${server.baseUrl}/demo/week/2026-03-09`);
    const block = page.getByRole("button", { name: /Mon, Mar 9 09:00.*Code Studio/ });
    const marker = () => block.evaluate((el) => getComputedStyle(el, "::before").borderTopWidth);
    const height = await block.evaluate((el) => el.getBoundingClientRect().height);
    expect(await marker()).toBe("0px");
    await block.press("Enter");
    await expect(block).toHaveAttribute("aria-pressed", "true");
    expect(await marker()).toBe("2px");
    await expect(block).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Tab");
    await expect(block).not.toBeFocused();
    expect(await marker()).toBe("2px");
    expect(await block.evaluate((el) => el.getBoundingClientRect().height)).toBe(height);
  } finally {
    await server.stop();
  }
});
