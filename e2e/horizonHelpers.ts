import { expect, type Page } from "@playwright/test";

const HORIZON_APPEARANCES = [
  { mode: "light", surface: "cool", accent: "#ff501c" },
  { mode: "dark", surface: "neutral", accent: "#7c3aed" },
] as const;

const HORIZON_VIEWPORT_WIDTHS = [1440, 1024, 390, 195] as const;

export async function assertHorizonOverflowFreeAcrossThemes(
  page: Page,
  readyTestId: string,
  label: string,
): Promise<void> {
  for (const appearance of HORIZON_APPEARANCES) {
    await page.evaluate((cfg) => {
      window.localStorage.setItem(
        "daysplice.appearance.v1",
        JSON.stringify({ ...cfg, density: "comfortable", colorBy: "category" }),
      );
    }, appearance);
    await page.reload();
    await expect(page.getByTestId(readyTestId)).toBeVisible();

    for (const width of HORIZON_VIEWPORT_WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(
        overflow,
        `${label} overflow at ${String(width)}px (${appearance.mode})`,
      ).toBeLessThanOrEqual(1);
    }
  }
}
