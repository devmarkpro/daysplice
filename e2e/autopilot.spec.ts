import { expect, test } from "@playwright/test";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("Demo reviews standing consent, applies a run and selectively undoes it offline", async ({ page }, info) => {
  const server = await startBuiltLoopbackServer();
  const requests: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/") || !r.url().startsWith(server.baseUrl)) requests.push(r.url()); });
  try {
    await page.goto(`${server.baseUrl}/demo/settings?device=workstation-alpha&date=2026-03-09`);
    const tab = page.getByRole("tabpanel", { name: "Autopilot" });
    const action = (name: string) => tab.getByRole("button", { name, exact: true });
    await page.getByRole("tab", { name: "Autopilot" }).press("Enter");
    await expect(tab.getByText("Autopilot · off")).toBeVisible();
    await action("Full Autopilot preset").click();
    await expect(tab.getByLabel("Include private notes")).not.toBeChecked();
    await expect(tab.getByLabel(/Full context/)).toBeChecked();
    await action("Review permissions").click();
    await expect(tab).toContainText("hosted model");
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await action("Enable Autopilot").press("Enter");
    await action("Preview first run").click();
    await expect(tab).toContainText("What Autopilot would do");
    await action("Apply this run").click();
    await expect(tab).toContainText("Run complete");
    await tab.getByText("Review individual changes").click();
    await action("Revert label 1").click();
    await action("Confirm rollback").click();
    await tab.getByText("Review individual changes").click();
    await expect(tab.getByText("Reverted", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await page.getByLabel("Custom accent").evaluate((input) => {
      (input as HTMLInputElement).value = "#2b7a78";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await tab.screenshot({ path: info.outputPath("autopilot-phone.png") });
    await action("Simulate quarantine").click();
    await expect(tab).toContainText("Needs you: anomaly");
    await expect(tab).toContainText("Autopilot · paused");
    await action("Turn off").click();
    await expect(tab).toContainText("Autopilot · off");
    await action("Undo this Autopilot run").click();
    await action("Confirm rollback").click();
    await expect(tab).toContainText("undone");
    expect(requests).toEqual([]);
  } finally { await server.stop(); }
});
