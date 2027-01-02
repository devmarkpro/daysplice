import { expect, test, type Locator } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>>;
test.beforeAll(async () => { server = await startBuiltLoopbackServer(); });
test.afterAll(async () => { await server.stop(); });

function chevron(summary: Locator) {
  return summary.evaluate((element) => {
    const marker = getComputedStyle(element, "::before");
    return { content: marker.content, transform: marker.transform, listStyle: getComputedStyle(element).listStyleType };
  });
}

test("labels the Day strip at clock times placed at their true positions (#137)", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  const strip = page.getByTestId("day-strip");
  await expect(strip.locator("[data-tick]")).toHaveText(["08:00", "10:00", "12:00", "14:00", "16:00"]);
});

test("every disclosure turns one shared chevron and the toolbar help keeps its own icon (#137)", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/reports/custom/2026-03-07/2026-03-10`);
  await page.getByRole("button", { name: "Rules", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Assignment rules" });
  const summary = dialog.locator("summary", { hasText: "Suggest assignments and rules" });
  const closed = await chevron(summary);
  expect(closed.listStyle).toBe("none");
  expect(closed.content).toBe('""');
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(summary.locator("xpath=..")).toHaveAttribute("open", "");
  // The chevron turns from pointing right to pointing down; poll because it animates.
  await expect.poll(async () => (await chevron(summary)).transform).toBe("matrix(0.707107, 0.707107, -0.707107, 0.707107, 0, 0)");
  expect(closed.transform).toBe("matrix(0.707107, -0.707107, 0.707107, 0.707107, 0, 0)");
  expect(await summary.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  expect(await summary.evaluate((element) => element.matches(":focus-visible") && getComputedStyle(element).outlineStyle)).toBe("solid");
  // A pointer closes it too, and the chevron turns back.
  await summary.click();
  await expect(summary.locator("xpath=..")).not.toHaveAttribute("open");
  await expect.poll(async () => (await chevron(summary)).transform).toBe(closed.transform);

  // Header actions sit on the right edge, like Done in Projects & categories.
  const header = await dialog.getByRole("heading", { name: "Assignment rules" }).boundingBox();
  const close = await dialog.getByRole("button", { name: "Close", exact: true }).boundingBox();
  const notice = await dialog.getByTestId("rules-scope-explanation").boundingBox();
  expect(close && notice && Math.abs(close.x + close.width - (notice.x + notice.width))).toBeLessThan(4);
  expect(close && header && close.x).toBeGreaterThan((header?.x ?? 0) + 600);

  // The range starts on an empty Saturday, so the preview starts on the latest day with activity.
  await expect(dialog.getByLabel("Preview date")).toHaveValue("2026-03-10");
  // A chosen date stays chosen.
  await dialog.getByLabel("Preview date").fill("2026-03-08");
  await expect(dialog.getByLabel("Preview date")).toHaveValue("2026-03-08");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();

  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  expect((await chevron(page.locator("summary", { hasText: "How to review" }))).content).toBe("none");
});

test("centers a secondary button's icon on its label (#137)", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  const brief = page.getByRole("button", { name: "Daily brief & standup" });
  const layout = await brief.evaluate((button) => {
    const icon = button.querySelector("svg")?.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(button);
    const label = [...range.getClientRects()].find((rect) => icon !== undefined && rect.left >= icon.right - 1);
    return icon && label
      ? { offset: Math.abs((icon.top + icon.bottom) / 2 - (label.top + label.bottom) / 2), gap: label.left - icon.right }
      : null;
  });
  expect(layout?.offset).toBeLessThan(1);
  expect(layout?.gap).toBeGreaterThanOrEqual(6);
});

test("keeps an expanded interval's Project and Category labels on one line (#159)", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await page.getByRole("button", { name: /Code Studio.*09:00/ }).click();
    const row = page.getByRole("button", { name: /Code Studio.*09:00/ }).locator("xpath=ancestor::li[1]");
    for (const name of ["Project", "Category"]) {
      const label = row.locator("label", { hasText: new RegExp(`^${name}$`) }).first();
      const lines = await label.evaluate((element) =>
        Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)));
      expect(lines, `${name} at ${String(width)} px`).toBe(1);
    }
  }
});
