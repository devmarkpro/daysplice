import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer, assertZeroOverflowAtWidths } from "./server.ts";
import { chooseOrganization } from "./organization-picker.ts";

test("Organize learns repeated direct choices in Demo without widening permissions", async ({ page }, info) => {
  const server = await startBuiltLoopbackServer();
  const calls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/") || !r.url().startsWith(server.baseUrl)) calls.push(r.url()); });
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    for (const i of [0, 1]) {
      if (i) await click("Next day");
      await page.getByRole("button", { name: /Team Chat/ }).first().click();
      const field = page.getByLabel(/Project for Team Chat/).first();
      await chooseOrganization(field, "Orbit");
      await expect(field).toHaveValue("Orbit");
    }
    await click("Organize");
    await click("Set up Autopilot");
    await click("Find repeated corrections");
    const suggestion = page.getByRole("checkbox", { name: /Team Chat · project from/ });
    await expect(suggestion).not.toBeChecked();
    await expect(page.getByText("You made matching project choices on 2 separate days.")).toBeVisible();
    await suggestion.check();
    await chooseOrganization(page.getByLabel(/Target for Team Chat/), "Atlas");
    await click("Fix similar this week");
    await expect(page.getByText(/[1-9]\d* unassigned intervals ·/)).toBeVisible();
    for (const theme of ["Light", "Dark"]) {
      await click("Appearance");
      await click(theme);
      await page.getByLabel("Custom accent").evaluate((input) => {
        (input as HTMLInputElement).value = "#2b7a78";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.keyboard.press("Escape");
      for (const width of [1440, 390]) {
        await assertZeroOverflowAtWidths(page, [width]);
        await page.screenshot({ path: info.outputPath(`corrections-${theme}-${width}.png`), animations: "disabled", fullPage: true });
      }
    }
    await click("Apply this week only");
    await expect(page.getByText(/Applied this week/)).toBeVisible();
    await click("Review permissions");
    await expect(page.getByText(/Team Chat · project from .*Atlas/)).toBeVisible();
    await click("Enable Autopilot");
    await click("Undo this Autopilot run");
    await click("Confirm rollback");
    await expect(page.getByText(/Latest activity: .*undone/)).toBeVisible();
    await click("More");
    await click("Settings");
    await page.getByRole("tab", { name: "Autopilot" }).click();
    await click("Change settings");
    await expect(suggestion).toBeChecked();
    await suggestion.uncheck();
    await expect(suggestion).not.toBeChecked();
    await click("Review permissions");
    await click("Enable Autopilot");
    await click("Change settings");
    await expect(suggestion).toHaveCount(0);
    expect(calls).toEqual([]);
  } finally { await server.stop(); }
});
