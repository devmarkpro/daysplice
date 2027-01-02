import { expect, test } from "@playwright/test";
import { stripPoint } from "./day-strip.ts";
import { chooseOrganization } from "./organization-picker.ts";
import { startBuiltLoopbackServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>>;
test.beforeAll(async () => { server = await startBuiltLoopbackServer(); });
test.afterAll(async () => { await server.stop(); });

test("pointing at the Day strip reads out what is there without covering it (#145)", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  const strip = page.getByTestId("day-strip");
  const readout = page.getByTestId("strip-readout");
  await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");

  const codeStudio = await stripPoint(page, "08:00", "10:00", 0.75);
  await page.mouse.move(codeStudio.x, codeStudio.y);
  await expect(readout).toHaveText(["Code StudioAtlas · Development09:00 – 09:55 · 55mClick to jump, drag to select"]);
  await expect(page.getByTestId("pointed-time-mark")).toBeVisible();
  // Nothing on the strip takes a background on hover, so every mark stays visible.
  for (const tick of await strip.locator("[data-tick]").all()) {
    await expect(tick).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  }
  await expect(readout).toBeVisible();
  const readoutBox = await readout.boundingBox();
  const bar = await strip.locator("svg").boundingBox();
  if (!readoutBox || !bar) throw new Error("The readout or the strip isn't rendered.");
  expect(readoutBox.y + readoutBox.height).toBeLessThanOrEqual(bar.y);

  const lunch = await stripPoint(page, "12:00", "14:00", 0.25);
  await page.mouse.move(lunch.x, lunch.y);
  await expect(readout).toContainText("Nothing recorded");
  await expect(readout).toContainText("12:00 – 13:00 · 1h");
  await expect(readout).toContainText("Click to jump to the next activity");

  // A hover readout can be dismissed without moving the pointer.
  await page.keyboard.press("Escape");
  await expect(readout).toBeHidden();
  await page.mouse.move(0, 0);
  await expect(page.getByTestId("pointed-time-mark")).toBeHidden();
  await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");
});

test("idle stays solid, unknown keeps its hatch and the readout says what the filter hides (#145)", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  const strip = page.getByTestId("day-strip");
  expect(await strip.locator('rect[data-kind="idle"]').first().getAttribute("fill")).toBe("var(--ds-edge-strong)");
  expect(await strip.locator('rect[data-kind="unknown"]').first().getAttribute("fill")).toMatch(/^url\(#strip-hatch-/);

  await chooseOrganization(page.getByLabel("Filter by project"), "Atlas");
  const calendar = await stripPoint(page, "08:00", "10:00", 0.3);
  await page.mouse.move(calendar.x, calendar.y);
  await expect(page.getByTestId("strip-readout")).toContainText("Calendar");
  await expect(page.getByTestId("strip-readout")).toContainText("Outside the filter");
});

test("the keyboard steps through intervals and Enter lands on one (#145)", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  const slider = page.getByRole("slider", { name: "Jump to time" });
  await slider.focus();
  await slider.press("Home");
  await slider.press("ArrowRight");
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "Code Studio, 09:00 to 09:55, 55m, Atlas · Development");
  await expect(page.getByTestId("strip-readout")).toContainText("Press Enter to jump");
  await slider.press("PageDown");
  await expect(slider).toHaveAttribute("aria-valuetext", /^Web Browser, 10:05 to 10:15/);
  // Page Up skips the 10:00 label, which would land on the same interval, and reaches the 08:00 label.
  await slider.press("PageUp");
  await expect(slider).toHaveAttribute("aria-valuetext", /^Calendar, 08:30 to 08:45/);
  await slider.press("ArrowRight");
  await slider.press("ArrowRight");
  await slider.press("Enter");
  await expect(page.getByRole("button", { name: /Code Studio.*09:00/ })).toBeFocused();
  await expect(page.locator('[data-landed="true"]')).toContainText("Code Studio");
  // Shift+Tab returns to the same target.
  await page.keyboard.press("Shift+Tab");
  await slider.focus();
  await expect(slider).toHaveAttribute("aria-valuetext", /^Code Studio, 09:00 to 09:55/);
});

test("a narrow window with a mouse keeps the readout's action in the label row (#145)", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  const point = await stripPoint(page, "08:00", "10:00", 0.75);
  await page.mouse.move(point.x, point.y);
  const readout = page.getByTestId("strip-readout");
  await expect(readout).toBeVisible();
  await expect(readout).toContainText("Code Studio");
  await expect(readout.getByText("Click to jump")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("a tap jumps and the readout confirms where in the label row for a moment (#145)", async ({ page }) => {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    const point = await stripPoint(page, "08:00", "12:00", 0.375);
    await page.touchscreen.tap(point.x, point.y);
    await expect(page.getByRole("button", { name: /Code Studio.*09:00/ })).toBeFocused();
    const readout = page.getByTestId("strip-readout");
    await expect(readout).toBeVisible();
    await expect(readout).toContainText("Code Studio");
    await expect(readout).not.toContainText("Click to jump");
    // The readout sits inside the sticky strip, so it never covers the row the list landed on.
    const row = await page.getByRole("button", { name: /Code Studio.*09:00/ }).boundingBox();
    const box = await readout.boundingBox();
    if (!row || !box) throw new Error("The readout or the landed row isn't rendered.");
    expect(box.y + box.height).toBeLessThanOrEqual(row.y);
    await expect(readout).toBeHidden({ timeout: 4000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
});

test("a click between pixels lands on the interval the readout names (#161)", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  await page.getByRole("button", { name: "Intervals", exact: true }).click();
  const strip = page.getByTestId("day-strip");
  const bar = await strip.locator("svg").boundingBox();
  if (!bar) throw new Error("The Day strip isn't visible.");
  // Where one mark starts right where the one before it ends, off a whole pixel. Chromium rounds a click's position
  // down to a whole pixel, which would put it back in the earlier interval.
  const marks = await strip.locator('rect[data-kind="active"]').evaluateAll((rects) =>
    rects.map((rect) => ({ x: Number(rect.getAttribute("x")), width: Number(rect.getAttribute("width")) })));
  const edge = marks
    .filter((mark, index) => index > 0 && Math.abs((marks[index - 1]?.x ?? 0) + (marks[index - 1]?.width ?? 0) - mark.x) < 1e-6)
    .map((mark) => bar.x + (mark.x / 1000) * bar.width)
    .find((x) => x % 1 > 0.05 && x % 1 < 0.75);
  if (edge === undefined) throw new Error("No mark starts off a whole pixel at this width.");
  const point = { x: edge + 0.2, y: bar.y + bar.height / 2 };
  await page.mouse.move(point.x, point.y);
  const named = (await page.getByTestId("strip-readout").textContent())?.match(/\d{2}:\d{2}/)?.[0];
  expect(named).toBeDefined();
  await page.mouse.click(point.x, point.y);
  const selected = page.getByRole("region", { name: "Day timeline" }).locator('[data-selected="true"]');
  await expect(selected).toHaveCount(1);
  const selectedStart = await selected.evaluate((card) => card.textContent?.match(/\d{2}:\d{2}/)?.[0]);
  expect(selectedStart).toBe(named);
});
