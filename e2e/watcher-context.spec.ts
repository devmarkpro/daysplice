import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer, assertZeroOverflowAtWidths } from "./server.ts";

test("watcher fields start selected, stay local and can be tuned by feature", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const traffic: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/")) traffic.push(request.url()); });
  try {
    await page.addInitScript(() => localStorage.setItem("daysplice.appearance.v1", JSON.stringify({
      mode: "system", density: "comfortable", accent: "#8040bc",
    })));
    await page.goto(`${server.baseUrl}/demo/settings`);
    await page.getByRole("tab", { name: "Data", exact: true }).click();
    const group = page.getByRole("region", { name: "Watcher context" });
    await expect(group.getByRole("checkbox", { name: "Watcher context", exact: true })).toBeChecked();
    await group.getByText("Choose watcher fields").press("Enter");
    await group.getByRole("button", { name: "Discover fields" }).press("Enter");
    await group.locator("summary").filter({ hasText: "Notebook" }).press("Enter");
    await expect(group.getByRole("combobox", { name: "workspace", exact: true })).toHaveValue("auto");
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    }
    const preview = page.getByRole("button", { name: "Preview data" });
    await preview.click();
    await page.getByText("View packet JSON").click();
    const packet = page.getByRole("region", { name: "Packet preview" }).locator("pre");
    await expect(packet).toContainText("Design studio");
    await page.getByRole("combobox", { name: "Edit fields for", exact: true }).selectOption("feature");
    await group.getByRole("combobox", { name: "workspace", exact: true }).selectOption("off");
    await expect(preview).toBeDisabled();
    await page.getByRole("button", { name: "Save data settings" }).click();
    await preview.click();
    await page.getByText("View packet JSON").click();
    await expect(packet).toContainText("Sketchbook");
    await expect(packet).not.toContainText("Design studio");
    await page.getByRole("combobox", { name: "Feature", exact: true }).selectOption("session-titles");
    await expect(group.getByRole("combobox", { name: "workspace", exact: true })).toHaveValue("auto");
    await page.getByRole("combobox", { name: "Feature", exact: true }).selectOption("daily-brief");
    await page.getByRole("button", { name: /Use defaults for Daily brief/i }).click();
    await expect(group.getByRole("combobox", { name: "workspace", exact: true })).toHaveValue("auto");
    await page.getByRole("combobox", { name: "Edit fields for", exact: true }).selectOption("defaults");
    const external = group.locator("details").filter({ has: page.locator("summary", { hasText: "External agents (MCP)" }) });
    await external.getByText("External agents (MCP)", { exact: true }).click();
    await external.getByRole("button", { name: "Discover fields" }).click();
    await external.locator("summary").filter({ hasText: "Notebook" }).click();
    await external.getByRole("combobox", { name: "workspace", exact: true }).selectOption("off");
    await page.getByRole("button", { name: "Save data settings" }).click();
    await preview.click();
    await page.getByText("View packet JSON").click();
    await expect(packet).toContainText("Design studio");
    expect(traffic).toEqual([]);
  } finally { await server.stop(); }
});
