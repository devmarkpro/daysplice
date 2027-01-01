import { expect, test } from "@playwright/test";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("review assignments and a real rule sample with one-step Undo in Demo", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const requests: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/")) requests.push(r.url()); });
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    const open = async () => {
      await page.getByRole("button", { name: "Rules", exact: true }).click();
      await page.getByText("Suggest assignments and rules", { exact: true }).click();
    };
    await open();
    await page.getByRole("button", { name: "Preview assignments" }).click();
    await expect(page.getByRole("region", { name: "Packet preview" })).toContainText("active catalog choices");
    await page.getByRole("button", { name: "Get suggestions" }).click();
    const panel = page.locator("details").filter({ hasText: "Suggest assignments and rules" }).first();
    await expect(panel.getByRole("heading", { name: "Suggested rules" })).toBeVisible();
    await assertZeroOverflowAtWidths(page, [390, 1024, 1440]);
    const rows = panel.getByRole("checkbox", { name: /project:/ });
    await rows.first().check();
    await rows.nth(1).check();
    await panel.getByRole("button", { name: "Apply selected (2)" }).click();
    await expect(panel.getByRole("status")).toContainText("Applied 2");
    await page.getByRole("button", { name: "Close", exact: true }).first().click();
    await page.getByRole("button", { name: "Undo last edit" }).click();
    await open();
    await panel.getByText("Before and after", { exact: true }).first().click();
    await expect(panel).toContainText("Unassigned →");
    const accept = panel.getByRole("button", { name: "Accept rule" }).first();
    await expect(accept).toBeDisabled();
    await panel.getByRole("checkbox", { name: /all history/ }).first().check();
    await accept.click();
    await expect(panel.getByRole("status")).toContainText("Applied 1");
    await page.getByRole("button", { name: "Close", exact: true }).first().click();
    await page.getByRole("button", { name: "Undo last edit" }).click();
    await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");
    expect(requests).toEqual([]);
  } finally { await server.stop(); }
});
