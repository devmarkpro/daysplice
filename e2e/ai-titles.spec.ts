import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer, assertZeroOverflowAtWidths } from "./server.ts";

test("review, edit, dismiss and undo session titles locally in Demo", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const requests: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/")) requests.push(r.url()); });
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await page.getByRole("button", { name: "Title my day" }).click();
    const panel = page.getByRole("region", { name: "Session title suggestions" });
    const sessions = page.getByRole("region", { name: "Day sessions" });
    await panel.getByRole("button", { name: "Preview sessions" }).click();
    await panel.getByRole("button", { name: "Suggest titles" }).click();
    const choices = panel.getByRole("checkbox");
    await expect(choices).toHaveCount(18);
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await sessions.getByRole("button", { name: "Dismiss", exact: true }).first().click();
    await expect(choices).toHaveCount(17);
    await panel.getByRole("button", { name: "Edit title" }).first().click();
    await panel.getByLabel("Title at 08:45").fill("Plan the release");
    await panel.getByLabel("Title at 08:45").press("Escape");
    const trigger = page.getByRole("button", { name: "Title my day" });
    await expect(trigger).toBeFocused();
    await trigger.press("Enter");
    // Reopening moves focus to the panel heading and re-reads the suggestions with the actions disabled.
    // press() waits for neither, so let both settle before using the keyboard.
    await expect(panel.getByRole("heading", { name: "Title my day" })).toBeFocused();
    await expect(panel.getByLabel("Title at 08:45")).toHaveValue("Plan the release");
    const editAndAccept = panel.getByRole("button", { name: "Edit & accept" });
    await expect(editAndAccept).toBeEnabled();
    await editAndAccept.press("Enter");
    await expect(choices).toHaveCount(16);
    await expect(sessions.getByText("Plan the release", { exact: true })).toBeVisible();
    await choices.nth(0).check();
    await choices.nth(1).check();
    await panel.getByRole("button", { name: "Accept selected (2)" }).click();
    await expect(choices).toHaveCount(14);
    await expect(page.locator('[data-pinned="true"][data-story-end]')).toHaveCount(3);
    const undo = page.getByRole("button", { name: "Undo last edit" });
    await undo.click();
    await expect(page.locator('[data-pinned="true"][data-story-end]')).toHaveCount(1);
    await expect(sessions.getByText("Plan the release", { exact: true })).toBeVisible();
    await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");
    await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");
    await page.getByRole("button", { name: "Observed", exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Title my day" })).toHaveCount(0);
    expect(requests).toEqual([]);
  } finally { await server.stop(); }
});
