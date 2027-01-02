import { expect, test } from "@playwright/test";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("first week discloses groups, adjusts names and reverses the reviewed Demo batch offline", async ({ page }, info) => {
  const server = await startBuiltLoopbackServer();
  const requests: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/") || !r.url().startsWith(server.baseUrl)) requests.push(r.url()); });
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  try {
    await page.goto(`${server.baseUrl}/demo/organize/autopilot?device=workstation-alpha`);
    await click("Organize my first week");
    await expect(page.getByLabel("Packet preview")).toContainText("No durations, sessions or activity times");
    await click("Send groups for naming");
    const first = page.getByRole("group", { name: "First week" });
    const fields = first.locator('input[list="starter-project"]');
    await expect(fields.first()).toBeVisible();
    for (const input of await fields.all()) await input.fill("Solar studies");
    await click("Preview assignments");
    await expect(first).toContainText("Create project Solar studies");
    await expect(first).toContainText("New category coverage");
    await click("Adjust names");
    await fields.first().fill("");
    await click("Preview assignments");
    await expect(first).toContainText("Create project Solar studies");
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
        await page.screenshot({ path: info.outputPath(`starter-${theme}-${width}.png`), animations: "disabled", fullPage: true });
      }
    }
    await click("Apply reviewed week");
    await expect(page.getByText(/Organized .* intervals/)).toBeVisible();
    await click("Projects & categories");
    await expect(page.getByRole("button", { name: "Edit Solar studies" })).toBeVisible();
    await click("Done");
    await click("Undo this Autopilot run");
    await click("Confirm rollback");
    await click("Projects & categories");
    await expect(page.getByTestId("organization-panel")).not.toContainText("Solar studies");
    await click("Done");
    await click("Organize my first week");
    await click("Send groups for naming");
    await expect(fields.first()).toBeVisible();
    for (const input of await fields.all()) await input.fill("Second project");
    await click("Preview assignments");
    await expect(first).toContainText("Create project Second project");
    await click("Apply reviewed week");
    await expect(page.getByText(/Organized .* intervals/)).toBeVisible();
    await click("Projects & categories");
    await click("Edit Second project");
    await page.getByLabel("Rename Second project").fill("My rename");
    await click("Save");
    await expect(page.getByRole("button", { name: "Edit My rename" })).toBeVisible();
    await click("Done");
    await click("Undo this Autopilot run");
    await click("Confirm rollback");
    await click("Projects & categories");
    await expect(page.getByTestId("organization-panel")).toContainText("My rename");
    expect(requests).toEqual([]);
  } finally { await server.stop(); }
});
