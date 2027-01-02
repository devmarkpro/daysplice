import { expect, test, type Page } from "@playwright/test";
import { stripPoint } from "./day-strip.ts";
import { chooseOrganization } from "./organization-picker.ts";
import { startBuiltLoopbackServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>>;
test.beforeAll(async () => { server = await startBuiltLoopbackServer(); });
test.afterAll(async () => { await server.stop(); });

const DAY = "/demo/day/2026-03-09";

/** Drags across the strip from one point to another with the mouse. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}
const checked = (page: Page) => page.getByRole("region", { name: "Day timeline" }).locator('input[type="checkbox"]:checked');

test("a drag across the morning ticks its rows, and one Undo reverts the assignment (#156)", async ({ page }) => {
  await page.goto(`${server.baseUrl}${DAY}`);
  await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");
  const strip = page.getByTestId("day-strip");
  await drag(page, await stripPoint(page, "08:00", "10:00", 0.3), await stripPoint(page, "08:00", "10:00", 0.75));

  await expect(strip.getByTestId("selected-range")).toHaveCount(1);
  await expect(strip.getByRole("status")).toHaveText("3 intervals selected, 08:30 to 09:55, 1h 25m active");
  for (const name of [/Calendar 08:30/, /Team Chat 08:45/, /Code Studio 09:00/]) {
    await expect(page.getByRole("checkbox", { name })).toBeChecked();
  }
  await expect(page.getByRole("checkbox", { name: /Terminal 09:55/ })).not.toBeChecked();
  // A drag selects and doesn't jump.
  await expect(page.locator('[data-landed="true"]')).toHaveCount(0);
  await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");

  // Unticking a row inside the band splits it.
  await page.getByRole("checkbox", { name: /Team Chat 08:45/ }).click();
  await expect(strip.getByTestId("selected-range")).toHaveCount(2);
  await page.getByRole("checkbox", { name: /Team Chat 08:45/ }).click();

  const bar = page.getByTestId("intervals-batch-assign-bar");
  await chooseOrganization(bar.getByLabel(/Batch project for 3 selected intervals, 08:30 – 09:55/), "Orbit");
  await bar.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("button", { name: /Calendar.*08:30/ }).locator("xpath=ancestor::li[1]")).toContainText("Orbit");
  await expect(page.getByRole("button", { name: /Code Studio.*09:00/ }).locator("xpath=ancestor::li[1]")).toContainText("Orbit");
  await page.getByRole("button", { name: "Undo last edit" }).click();
  await expect(page.getByRole("button", { name: /Code Studio.*09:00/ }).locator("xpath=ancestor::li[1]")).toContainText("Atlas");
  await expect(page.getByRole("button", { name: /Calendar.*08:30/ }).locator("xpath=ancestor::li[1]")).not.toContainText("Orbit");
  await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");
});

test("Shift with the arrow keys selects, and Escape hides the readout before it clears (#156)", async ({ page }) => {
  await page.goto(`${server.baseUrl}${DAY}`);
  const strip = page.getByTestId("day-strip");
  const slider = page.getByRole("slider", { name: "Jump to time" });
  await slider.focus();
  await slider.press("Home");
  await slider.press("Shift+ArrowRight");
  await slider.press("Shift+ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", /^Code Studio, 09:00 to 09:55.*, in the selection$/);
  await expect(strip.getByRole("status")).toHaveText("3 intervals selected, 08:30 to 09:55, 1h 25m active");
  await expect(checked(page)).toHaveCount(3);

  await slider.press("Escape");
  await expect(page.getByTestId("strip-readout")).toBeHidden();
  await expect(checked(page)).toHaveCount(3);
  await slider.press("Escape");
  await expect(checked(page)).toHaveCount(0);
  await expect(strip.getByRole("status")).toHaveText("Selection cleared");
});

test("Shift-click extends from the landed row (#156)", async ({ page }) => {
  await page.goto(`${server.baseUrl}${DAY}`);
  const calendar = await stripPoint(page, "08:00", "10:00", 0.3);
  await page.mouse.click(calendar.x, calendar.y);
  await expect(page.locator('[data-landed="true"]')).toContainText("Calendar");
  const codeStudio = await stripPoint(page, "08:00", "10:00", 0.75);
  await page.keyboard.down("Shift");
  await page.mouse.click(codeStudio.x, codeStudio.y);
  await page.keyboard.up("Shift");
  await expect(page.getByTestId("day-strip").getByRole("status")).toHaveText("3 intervals selected, 08:30 to 09:55, 1h 25m active");
  expect(await page.evaluate(() => String(window.getSelection()))).toBe("");
});

test("a stretch across nothing recorded selects the intervals on both sides (#156)", async ({ page }) => {
  await page.goto(`${server.baseUrl}${DAY}`);
  // Nothing is recorded from 12:00 to 13:00. Idle time from 11:45 leads into it and Calendar follows at 13:00.
  await drag(page, await stripPoint(page, "10:00", "12:00", 0.95), await stripPoint(page, "12:00", "14:00", 0.55));
  const strip = page.getByTestId("day-strip");
  await expect(strip.getByTestId("selected-range")).toHaveCount(1);
  await expect(strip.getByRole("status")).toContainText("intervals selected, 11:45 to 13:");
  await expect(page.getByRole("checkbox", { name: /Idle 11:45/ })).toBeChecked();
});

test("Add entry offers the times of a selection with no activity (#156)", async ({ page }) => {
  await page.goto(`${server.baseUrl}${DAY}`);
  // The unknown stretch from 10:35 to 10:45 is one target on the strip.
  await drag(page, await stripPoint(page, "10:00", "12:00", 0.31), await stripPoint(page, "10:00", "12:00", 0.355));
  await expect(page.getByTestId("day-strip").getByRole("status")).toHaveText("1 interval selected, 10:35 to 10:45");
  await page.getByTestId("intervals-batch-assign-bar").getByRole("button", { name: "Add entry for 10:35 to 10:45" }).click();
  const editor = page.getByRole("dialog", { name: "Entry editor" });
  await expect(editor).toContainText("Duration: 10m");
  await editor.getByRole("button", { name: "Cancel" }).click();
});

test("Sessions keeps a strip selection and hands it to Intervals (#156)", async ({ page }) => {
  await page.goto(`${server.baseUrl}${DAY}`);
  await page.getByRole("button", { name: "Sessions" }).click();
  await drag(page, await stripPoint(page, "08:00", "10:00", 0.3), await stripPoint(page, "08:00", "10:00", 0.75));
  const notice = page.getByTestId("sessions-selection-notice");
  await expect(notice).toContainText("3 intervals selected");
  await expect(notice).toContainText("08:30 – 09:55 · 1h 25m active");
  await notice.getByRole("button", { name: "Assign in Intervals" }).click();
  await expect(page.getByRole("button", { name: "Intervals" })).toHaveAttribute("aria-pressed", "true");
  await expect(checked(page)).toHaveCount(3);
  await expect(page.getByRole("combobox", { name: /Batch project for 3 selected intervals/ })).toBeFocused();
});

test("Observed keeps plain jumps (#156)", async ({ page }) => {
  await page.goto(`${server.baseUrl}${DAY}`);
  await page.getByRole("button", { name: "Observed" }).click();
  await drag(page, await stripPoint(page, "08:00", "10:00", 0.3), await stripPoint(page, "08:00", "10:00", 0.75));
  await expect(page.getByTestId("day-strip").getByTestId("selected-range")).toHaveCount(0);
  await expect(page.locator('[data-landed="true"]')).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("a sideways swipe selects and the batch bar sits below the sticky strip (#156)", async ({ page }) => {
    await page.goto(`${server.baseUrl}${DAY}`);
    const strip = page.getByTestId("day-strip");
    const from = await stripPoint(page, "08:00", "12:00", 0.1);
    const to = await stripPoint(page, "08:00", "12:00", 0.4);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number) => cdp.send("Input.dispatchTouchEvent",
      { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: from.y }] });
    await touch("touchStart", from.x);
    for (let step = 1; step <= 8; step += 1) await touch("touchMove", from.x + ((to.x - from.x) * step) / 8);
    await touch("touchEnd", to.x);

    await expect(strip.getByRole("status")).toContainText("intervals selected, 08:30 to");
    await expect(page.locator('[data-landed="true"]')).toHaveCount(0);
    await page.evaluate(() => window.scrollBy(0, 600));
    const bar = page.getByTestId("intervals-batch-assign-bar");
    await expect(bar).toBeVisible();
    const [stripBox, barBox] = await Promise.all([strip.boundingBox(), bar.boundingBox()]);
    if (!stripBox || !barBox) throw new Error("The strip or the batch bar isn't rendered.");
    expect(barBox.y).toBeGreaterThanOrEqual(stripBox.y + stripBox.height - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
});
