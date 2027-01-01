import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

for (const [width, mode] of [[1440, "light"], [390, "dark"]] as const) {
  test(`working Day reference at ${width}px in ${mode}`, async ({ page }) => {
    test.skip(process.env["DAYSPLICE_VISUAL"] !== "1", "Pinned Linux Chromium only");
    expect([process.platform, process.arch]).toEqual(["linux", "x64"]);
    const server = await startBuiltLoopbackServer();
    try {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
      await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
      await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
      await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`working-day-${width}-${mode}.png`);
    } finally {
      await server.stop();
    }
  });
}
