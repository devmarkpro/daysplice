import { expect, test, type Page } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";
import { stripPoint } from "./day-strip.ts";

let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>>;
test.beforeAll(async () => { server = await startBuiltLoopbackServer(); });
test.afterAll(async () => { await server.stop(); });

function action(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function find(page: Page, start: string, end = "") {
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Start time", { exact: true }).fill(start);
  await dialog.getByLabel("End (optional)").fill(end);
  await action(page, "Find").press("Enter");
}

test("inspect a range, zoom and reveal the exact Day selection without private details", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  const trigger = action(page, "Find time");
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Find time" });
  await expect(dialog).toContainText("6h 20m active");
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog).toContainText("9–16 of");
  await action(page, "15m").press("Enter");
  await expect(dialog).toContainText("1–2 of 2");
  await find(page, "10:30", "10:50");
  await expect(dialog).toContainText("10m active");
  await expect(dialog).toContainText("10m unknown");
  await find(page, "09:30:00");
  await expect(dialog).toContainText("09:00 – 09:55");
  await action(page, "15m").press("Enter");
  await expect(dialog).toContainText("09:22:30 – 09:37:30");
  const ruler = dialog.getByRole("slider");
  await ruler.press("ArrowRight");
  await ruler.press("Shift+ArrowLeft");
  await expect(ruler).toHaveAttribute("aria-valuetext", "09:30:59");
  await expect(dialog.getByRole("list").getByRole("button", { name: /Code Studio/ })).toHaveAttribute("aria-pressed", "true");
  await action(page, "Show in timeline").press("Enter");
  await expect(page.getByRole("button", { name: /Code Studio.*09:00/ })).toBeFocused();
  await expect(page.getByTestId("selected-time-mark")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("interval-partitioner.ts");
  // 09:30 sits three quarters of the way from the 08:00 label to the 10:00 label on the Day strip.
  const point = await stripPoint(page, "08:00", "10:00", 0.75);
  await page.mouse.click(point.x, point.y);
  await trigger.click();
  await expect(dialog).toContainText("Atlas · Development");
});

test("an external filter update refreshes the open agenda and its summary together", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  await action(page, "Find time").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Calendar");
  // Simulate an external change while the modal makes the range controls inert.
  await page.getByLabel("Filter by project").dispatchEvent("click");
  await page.locator('[role="option"][data-value="proj-atlas"]').dispatchEvent("click");
  await expect(dialog).toContainText("Filtered");
  await expect(dialog).not.toContainText("Calendar");
  await expect(dialog).not.toContainText("6h 20m active");
});

test("the phone agenda restores the grid or reveals a chosen date without losing the week", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${server.baseUrl}/demo/week/2026-03-09`);
  const trigger = action(page, "Week agenda");
  const viewport = page.getByTestId("week-timeline-viewport");
  await viewport.evaluate((node) => node.scrollTo(100, 70));
  const position = () => viewport.evaluate((node) => [node.scrollLeft, node.scrollTop]);
  const before = await position();
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog");
  const dates = dialog.getByRole("group", { name: "Agenda dates" }).getByRole("button");
  await expect(dates).toHaveCount(7);
  await expect(dates.last()).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate((el) => el.getBoundingClientRect().bottom)).toBe(844);
  await dates.nth(1).press("Enter");
  await expect(dates.nth(1)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(await position()).toEqual(before);
  await trigger.press("Enter");
  await dates.nth(1).press("Enter");
  await dialog.getByRole("list").getByRole("button").first().press("Enter");
  await action(page, "Show in grid").press("Enter");
  await expect(page.getByTestId("week-selection-inspector")).toContainText("Tue, Mar 10");
  await expect(page.getByTestId("week-timeline-grid").locator('[data-selected="true"] button').first()).toBeFocused();
});

test("Observed report lookup keeps the filter and question on the trip through Day", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/reports/week/2026-03-09?basis=observed&project=proj-atlas#focus`);
  await action(page, "Find time").click();
  await find(page, "08:30");
  await expect(page.getByRole("dialog")).toContainText("No matching interval");
  await find(page, "09:30");
  await page.getByRole("dialog").getByRole("button", { name: "Open in Day view" }).press("Enter");
  await expect(page.getByTestId("selected-time-mark")).toBeVisible();
  await expect(page.getByRole("button", { name: /Edit captured interval/ })).toHaveCount(0);
  await page.getByTestId("back-to-report-banner").getByRole("button", { name: /Back to report/ }).press("Enter");
  await expect(page).toHaveURL(/basis=observed&project=proj-atlas#focus$/);
  await expect(page.locator("#focus")).toBeVisible();
});

test("clock gaps and repeated hours require a valid local occurrence", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-08`);
  await action(page, "Find time").click();
  await find(page, "02:30");
  await expect(page.getByRole("alert")).toContainText("does not exist");
  await page.goto(`${server.baseUrl}/demo/day/2026-11-01`);
  await action(page, "Find time").click();
  await find(page, "01:30");
  await expect(page.getByRole("alert")).toContainText("earlier or later");
  await page.getByLabel("Start time occurrence").selectOption({ index: 2 });
  await action(page, "Find").click();
  await expect(page.getByRole("slider", { name: "Inspect position" })).toHaveAttribute("aria-valuetext", "01:30 (later)");
});

test("Observed gap inspection focuses the read-only row with no edit button", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09?basis=observed`);
  await action(page, "Find time").press("Enter");
  await find(page, "10:40");
  await expect(page.getByRole("dialog")).toContainText("Unknown");
  await action(page, "Show in timeline").press("Enter");
  const row = page.getByRole("listitem").filter({ has: page.locator('[data-kind="unknown"][data-selected="true"]') });
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();
  await expect(row.getByRole("button")).toHaveCount(0);
});

test("split hidden fragments keep separate selections and report bounds", async ({ page }) => {
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  await page.getByRole("button", { name: /Code Studio.*09:00/ }).click();
  await action(page, "Hide interval").click();
  await expect(page.getByTestId("edited-hidden-total")).toHaveText("55m");
  await action(page, "New entry").click();
  await page.getByLabel("Label", { exact: true }).fill("Planning");
  await page.getByLabel("Start time").fill("09:15");
  await page.getByLabel("End time").fill("09:30");
  await action(page, "Save entry").click();
  await expect(page.getByTestId("edited-hidden-total")).toHaveText("40m");
  await action(page, "Find time").click();
  await find(page, "09:35");
  await action(page, "Show in timeline").click();
  const selected = page.locator('[data-kind="hidden"][data-selected="true"]');
  await expect(selected).toHaveCount(1);
  await expect(selected).toHaveAttribute("aria-label", /09:30/);
  await action(page, "Find time").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("09:30 – 09:55");
  await page.keyboard.press("Escape");
  await action(page, "Reports").click();
  await action(page, "Find time").click();
  await expect(dialog).toContainText("40m hidden");
  await find(page, "09:35");
  await expect(dialog).toContainText("Hidden");
  await expect(dialog).toContainText("09:30 – 09:55");
  await expect(dialog).not.toContainText("interval-partitioner.ts");
});
