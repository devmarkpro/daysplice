import type { Page } from "@playwright/test";

/**
 * A point on the Day strip a fraction of the way from one tick label to the next, in page coordinates.
 * Each label sits at the start of its column, so the labels give the strip's real time positions.
 */
export async function stripPoint(page: Page, from: string, to: string, fraction: number) {
  const strip = page.getByTestId("day-strip");
  const [start, end, bar] = await Promise.all([
    strip.locator(`[data-tick^="${from}"]`).boundingBox(),
    strip.locator(`[data-tick^="${to}"]`).boundingBox(),
    strip.locator("svg").boundingBox(),
  ]);
  if (!start || !end || !bar) throw new Error("The Day strip isn't visible.");
  return { x: start.x + (end.x - start.x) * fraction, y: bar.y + bar.height / 2 };
}
