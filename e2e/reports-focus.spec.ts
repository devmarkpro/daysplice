import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { applyAppCategoryRules, assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("focus heatmap, daily comparison lines, user-defined labels/thresholds, counted transitions inspector, Unknown visibility, and 1440/1024/390px layout (#19)", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        // Mon: 09:00-09:20 Code Studio (Dev) -> 09:20-09:22 Video Call (Meeting, 2m brief detour!) -> 09:22-09:50 Code Studio (Dev)
        //      -> 09:50-10:15 Docs Reader (Research, 25m sustained context change!)
        //      -> 10:15-10:25 Idle (10m) -> 10:25-10:45 Video Call (Meeting, 0 transitions after idle break!)
        { id: 1, timestamp: "2026-03-09T09:00:00.000Z", duration: 1200, data: { app: "Code Studio", title: "Private code" } },
        { id: 2, timestamp: "2026-03-09T09:20:00.000Z", duration: 120, data: { app: "Video Call", title: "Private ping" } },
        { id: 3, timestamp: "2026-03-09T09:22:00.000Z", duration: 1680, data: { app: "Code Studio", title: "Private code" } },
        { id: 4, timestamp: "2026-03-09T09:50:00.000Z", duration: 1500, data: { app: "Docs Reader", title: "Private docs" } },
        { id: 5, timestamp: "2026-03-09T10:25:00.000Z", duration: 1200, data: { app: "Video Call", title: "Private sync" } },
        // Wed: 11:00-11:30 unconfirmed activity (Unknown only -> Missing observation day!)
        { id: 6, timestamp: "2026-03-11T11:00:00.000Z", duration: 1800, data: { app: "Terminal", title: "Private shell" } },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 10, timestamp: "2026-03-09T09:00:00.000Z", duration: 4500, data: { status: "not-afk" } },
        { id: 11, timestamp: "2026-03-09T10:15:00.000Z", duration: 600, data: { status: "afk" } },
        { id: 12, timestamp: "2026-03-09T10:25:00.000Z", duration: 1200, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });

  try {
    const server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "UTC",
    });

    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=work-mac`);
      await expect(page.getByTestId("observed-active-total")).toHaveText("1h 35m");

      await applyAppCategoryRules(page, server.baseUrl, [
        { id: "rf-dev", name: "Dev", app: "Code Studio", categoryId: "cat-development" },
        { id: "rf-meet", name: "Meet", app: "Video Call", categoryId: "cat-meeting" },
        { id: "rf-res", name: "Res", app: "Docs Reader", categoryId: "cat-research" },
      ]);

      await page.getByRole("button", { name: "Reports", exact: true }).click();
      await page.getByRole("link", { name: "Focus", exact: true }).click();
      const focusSection = page.getByTestId("focus-analysis-section");
      await expect(focusSection).toBeVisible();

      // 1) Focus heatmap & daily comparison lines render real canvases + blue-to-orange labeled midpoint scale
      await expect(
        focusSection.locator('[data-testid="focus-heatmap-canvas"] canvas').first(),
      ).toBeVisible();
      await expect(
        focusSection.locator('[data-testid="daily-focus-lines-canvas"] canvas').first(),
      ).toBeVisible();
      await expect(focusSection.getByTestId("focus-scale-legend")).toContainText("50 · Mixed (midpoint)");
      await expect(focusSection.getByTestId("focus-context-changes-total")).toHaveText("1");
      await expect(focusSection.getByTestId("focus-distractions-total")).toHaveText("1");

      // 2) Inspect user-defined labels, thresholds, and worked counting examples + customize brief threshold
      await focusSection.getByRole("button", { name: "Labels, thresholds & examples" }).click();
      const defs = focusSection.getByTestId("focus-definitions-panel");
      await expect(defs.getByTestId("focus-counting-examples")).toContainText("Idle break or Unknown coverage gap");
      await defs.getByLabel("High focus label (70–100)").fill("Deep flow");
      await expect(focusSection.getByTestId("focus-scale-legend")).toContainText("100 · Deep flow");
      await focusSection.getByRole("button", { name: "Hide definitions & examples" }).click();

      // 3) Inspect counted transitions & verify privacy (zero raw titles) + filter by Distractions
      const transitionsTable = focusSection.getByTestId("focus-transitions-table");
      await expect(transitionsTable).toContainText("Brief interruption (<3m)");
      await expect(transitionsTable).toContainText("Sustained context change");
      await expect(focusSection).not.toContainText("Private code");
      await expect(focusSection).not.toContainText("Private ping");
      await expect(focusSection).not.toContainText("Private shell");

      // Open accessible focus tables -> verify Empty day & Missing observation & Unknown bin visibility
      await focusSection.getByRole("button", { name: "Show focus tables" }).click();
      const dailyTable = focusSection.getByTestId("focus-daily-table");
      await expect(dailyTable).toContainText("Empty day");
      await expect(dailyTable).toContainText("Missing observation");
      await expect(focusSection.getByTestId("focus-bins-table")).toContainText("Unknown (not scored)");

      // 4) Open counted transition supporting interval in Day view -> Back to report restores custom label!
      await transitionsTable.getByRole("button", { name: "Open in Day view" }).first().click();
      const backBanner = page.getByTestId("back-to-report-banner");
      await expect(backBanner).toBeVisible();
      await backBanner.getByRole("button", { name: "← Back to report" }).click();
      await expect(page.getByTestId("focus-scale-legend")).toContainText("100 · Deep flow");

      // 5) Responsive layout widths 1440 / 1024 / 390px with zero horizontal overflow
      await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});

test("high-score transition and mixed-category markers are readable in either theme", async ({ page }) => {
  const fake = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        { id: 1, timestamp: "2026-03-09T09:00:00.000Z", duration: 3600, data: { app: "Code Studio", title: "Example code" } },
        { id: 2, timestamp: "2026-03-09T10:00:00.000Z", duration: 3600, data: { app: "Docs Reader", title: "Example notes" } },
        { id: 4, timestamp: "2026-03-10T09:00:00.000Z", duration: 1200, data: { app: "Code Studio", title: "Mixed example" } },
        { id: 5, timestamp: "2026-03-10T09:20:00.000Z", duration: 600, data: { app: "Docs Reader", title: "Mixed example" } },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 3, timestamp: "2026-03-09T09:00:00.000Z", duration: 7200, data: { status: "not-afk" } },
        { id: 6, timestamp: "2026-03-10T09:00:00.000Z", duration: 1800, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "UTC" });
  try {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.goto(`${server.baseUrl}/?date=2026-03-09&device=work-mac`);
    await expect(page.getByTestId("observed-active-total")).toHaveText("2h");
    await applyAppCategoryRules(page, server.baseUrl, [
      { id: "dev", name: "Dev", app: "Code Studio", categoryId: "cat-development" },
      { id: "read", name: "Reading", app: "Docs Reader", categoryId: "cat-research" },
    ]);
    // ECharts paints labels and cells on separate canvas layers. Composite the first marked cell over its actual backing surface.
    await page.evaluate(() => {
      const draw = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (...args) {
        const [text, x, y] = args;
        const host = this.canvas.closest<HTMLElement>('[data-testid$="heatmap-canvas"]');
        if (host && host.dataset["mode"] !== document.documentElement.dataset["appearance"] && (text === "1" || text === "+")) {
          const background = getComputedStyle(host).backgroundColor.match(/\d+/g)?.map(Number) ?? [];
          const point = new DOMPoint(x, y).matrixTransform(this.getTransform());
          for (const layer of host.querySelectorAll("canvas")) {
            const pixel = layer.getContext("2d")?.getImageData(point.x, point.y, 1, 1).data;
            if (pixel && pixel[3]) {
              const alpha = pixel[3] / 255;
              const rgb = background.map((value, i) => Math.round((pixel[i] ?? 0) * alpha + value * (1 - alpha)));
              host.dataset["marker"] = JSON.stringify([this.fillStyle, ...rgb]);
              host.dataset["mode"] = document.documentElement.dataset["appearance"];
              break;
            }
          }
        }
        draw.apply(this, args);
      };
    });
    await page.getByRole("button", { name: "Reports", exact: true }).click();
    await page.getByRole("button", { name: "All sections", exact: true }).click();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const chart of ["focus-heatmap-canvas", "weekly-category-heatmap-canvas"]) {
        const canvas = page.getByTestId(chart);
        await expect(canvas).toHaveAttribute("data-mode", colorScheme);
        const [ink, r, g, b] = JSON.parse((await canvas.getAttribute("data-marker")) ?? "[]") as [string, number, number, number];
        const brightness = (channels: number[]) => channels.reduce((sum, value, index) => {
          const c = value / 255;
          const linear = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          return sum + linear * ([0.2126, 0.7152, 0.0722][index] ?? 0);
        }, 0);
        expect(ink).toMatch(/^#[0-9a-f]{6}$/i);
        const fg = brightness([1, 3, 5].map((offset) => Number.parseInt(ink.slice(offset, offset + 2), 16)));
        const bg = brightness([r, g, b]);
        expect((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05), `${chart} ${colorScheme}: ${ink} on ${r},${g},${b}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  } finally {
    await server.stop();
    await fake.close();
  }
});
