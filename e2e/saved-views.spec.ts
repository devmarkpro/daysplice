import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer, assertZeroOverflowAtWidths } from "./server.ts";
import { chooseOrganization } from "./organization-picker.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";

test("saved views restore just filters and preserve manual choices across reload and navigation", async ({ page }, info) => {
  const server = await startBuiltLoopbackServer();
  const calls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/") || !r.url().startsWith(server.baseUrl)) calls.push(r.url()); });
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Saved views" });
  try {
    await page.goto(`${server.baseUrl}/demo/week/2026-03-09?basis=observed`);
    await chooseOrganization(page.getByLabel("Filter by project"), "Atlas");
    await click("Saved views");
    await click("Save current filters");
    await page.getByLabel("View name").fill("Atlas this week");
    await click("Save view");
    await click("Pin Atlas this week");
    await click("Close");
    await click("Clear filters");
    await click("Reports");
    await page.reload();
    await click("Saved views");
    await expect(dialog.getByRole("button", { name: "Unpin Atlas this week" })).toBeVisible();
    await click("Open Atlas this week");
    await expect(page).toHaveURL(/\/demo\/reports\/week\/2026-03-09\?.*basis=observed&project=proj-atlas/);
    await click("Organize");
    await click("Saved views");
    await page.getByLabel("Create up to three automatic views").check();
    await expect(dialog.getByText(/· Automatic/).first()).toBeVisible();
    await expect(page).toHaveURL(/basis=observed&project=proj-atlas/);
    const auto = dialog.getByRole("listitem").filter({ hasText: "· Automatic" }).first();
    await auto.getByRole("button", { name: /^Rename/ }).click();
    await page.getByLabel("View name").fill("Pinned combination");
    await click("Save view");
    await click("Pin Pinned combination");
    for (const theme of ["Light", "Dark"]) {
      await click("Close");
      await click("Appearance");
      await click(theme);
      await page.getByLabel("Custom accent").evaluate((input) => {
        (input as HTMLInputElement).value = "#2b7a78";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.keyboard.press("Escape");
      await click("Saved views");
      for (const width of [1440, 390]) {
        await assertZeroOverflowAtWidths(page, [width]);
        await page.screenshot({ path: info.outputPath(`views-${theme}-${width}.png`), animations: "disabled" });
      }
    }
    await click("Dismiss Pinned combination");
    await click("Undo view change");
    await expect(dialog).toContainText("Pinned combination");
    await click("Dismiss Pinned combination");
    await page.keyboard.press("Escape");
    await page.reload();
    await click("Saved views");
    await expect(dialog.getByText("Checking recent combinations…")).toHaveCount(0);
    await expect(dialog).not.toContainText("Pinned combination");
    await expect(dialog).toContainText("Atlas this week");
    expect(calls).toEqual([]);
  } finally { await server.stop(); }
});

test("automatic views ask first and recover from a failed read", async ({ page }) => {
  const aw = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: aw.url });
  try {
    await page.goto(`${server.baseUrl}/organize/autopilot`);
    await page.getByRole("button", { name: "Saved views" }).click();
    const toggle = page.getByLabel("Create up to three automatic views");
    await expect(toggle).not.toBeChecked();
    await page.route("**/api/v1/edits/timeline*", (route) => route.abort(), { times: 1 });
    await toggle.check();
    await expect(page.getByText(/Could not read a complete week/)).toBeVisible();
    const retried = page.waitForResponse((r) => r.url().includes("/api/v1/edits/timeline") && r.ok());
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await retried;
    await expect(page.getByText("Checking recent combinations…")).toHaveCount(0);
    await expect(page.getByText(/No saved views yet/)).toBeVisible();
    await expect(page.getByText(/Could not read a complete week/)).toHaveCount(0);
  } finally { await server.stop(); await aw.close(); }
});

test("a stale view rename never replaces a pin from another tab", async ({ page, context }) => {
  const server = await startBuiltLoopbackServer();
  const second = await context.newPage();
  try {
    const path = `${server.baseUrl}/demo/day/2026-03-09?device=workstation-alpha&project=proj-atlas`;
    await page.goto(path);
    await page.getByRole("button", { name: "Saved views" }).click();
    await page.getByRole("button", { name: "Save current filters" }).click();
    await page.getByLabel("View name").fill("Baseline");
    const save = page.getByRole("button", { name: "Save view", exact: true });
    await save.click();
    await page.getByRole("button", { name: "Rename Baseline" }).click();
    await page.getByLabel("View name").fill("Stale draft");
    await second.goto(path);
    await second.getByRole("button", { name: "Saved views" }).click();
    await second.getByRole("button", { name: "Pin Baseline" }).click();
    await expect(second.getByRole("button", { name: "Unpin Baseline" })).toBeVisible();
    await save.click();
    await expect(page.getByRole("alert")).toContainText("another tab");
    await expect(second.getByRole("button", { name: "Unpin Baseline" })).toBeVisible();
  } finally { await second.close(); await server.stop(); }
});

test("failed storage does not discard the loaded automatic list", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/organize/autopilot`);
    await page.getByRole("button", { name: "Saved views" }).click();
    const toggle = page.getByLabel("Create up to three automatic views");
    await toggle.check();
    const pair = page.getByText(/· Automatic/).first();
    await expect(pair).toBeVisible();
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error("Storage unavailable"); }; });
    await toggle.click();
    await expect(page.getByRole("alert")).toContainText("Could not save");
    await expect(toggle).toBeChecked();
    await expect(pair).toBeVisible();
  } finally { await server.stop(); }
});

test("a saved view can reopen archived work but never falls back to all work after Undo removes its item", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09?device=workstation-alpha`);
    await click("Projects & categories");
    await page.getByLabel("New project name").fill("Seasonal");
    await click("Add project");
    await expect(page.getByRole("button", { name: "Edit Seasonal" })).toBeVisible();
    await click("Done");
    await chooseOrganization(page.getByLabel("Filter by project"), "Seasonal");
    await click("Saved views");
    await click("Save current filters");
    await click("Save view");
    await click("Close");
    await click("Projects & categories");
    await click("Archive Seasonal");
    await expect(page.getByRole("button", { name: /Show archived projects/ })).toBeVisible();
    await click("Done");
    await click("Clear filters");
    await click("Saved views");
    await expect(page.getByRole("dialog")).toContainText("Seasonal · Archived");
    await click("Open Seasonal");
    await expect(page).toHaveURL(/project=/);
    await click("Clear filters");
    await click("Undo last edit");
    await click("Undo last edit");
    await click("Saved views");
    await expect(page.getByRole("button", { name: "Open Seasonal" })).toBeDisabled();
    await expect(page.getByRole("dialog")).toContainText("Item removed");
  } finally { await server.stop(); }
});
