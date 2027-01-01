import { expect, test } from "@playwright/test";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";
import { loadDenseWeekFakeAwData, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";

test("Demo data settings retain a draft, inspect a real packet locally and clear history", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const requests: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/") || !r.url().startsWith(server.baseUrl)) requests.push(r.url()); });
  try {
    await page.goto(`${server.baseUrl}/demo/settings?device=removed-device`);
    const tab = (name: string) => page.getByRole("tab", { name, exact: true });
    await page.getByLabel("Model", { exact: true }).selectOption("demo-fast");
    await page.getByRole("button", { name: "Save AI settings" }).click();
    await expect(page.getByTestId("ai-providers-save-status")).toBeVisible();
    await tab("Providers").press("ArrowRight");
    await expect(tab("Data")).toBeFocused();
    const titles = page.getByLabel("Cleaned window titles");
    await expect(titles).not.toBeChecked();
    await titles.check();
    await page.getByLabel("Exact name").fill("Code Studio");
    await page.getByRole("button", { name: "Add exclusion" }).click();
    await tab("MCP").click();
    await expect(page.getByText("Registered MCP tokens")).toBeVisible();
    await page.getByRole("link", { name: "Daysplice" }).click();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await tab("Data").click();
    await expect(titles).toBeChecked();
    await page.getByRole("button", { name: "Save data settings" }).click();
    await page.getByRole("button", { name: "Preview data" }).click();
    const packet = page.getByRole("region", { name: "Packet preview" });
    await expect(packet).toContainText("demo-fast");
    await expect(packet.locator("pre")).toHaveCount(0);
    await packet.getByText("View packet JSON").click();
    await expect(packet.locator("pre")).toContainText("Device A");
    await expect(packet.locator("pre")).not.toContainText("Code Studio");
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await page.getByLabel("Custom accent").evaluate((input) => {
      (input as HTMLInputElement).value = "#2b7a78";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await packet.getByLabel(/Remember my approval/).check();
    await expect(packet.getByLabel(/Remember my approval/)).toBeChecked();
    await tab("Providers").click();
    await tab("Data").click();
    await expect(packet).toHaveCount(0);
    await tab("History").click();
    await page.getByRole("button", { name: "Forget AI history" }).click();
    await page.getByRole("button", { name: "Clear history" }).click();
    await expect(page.getByText("No AI runs yet.")).toBeVisible();
    expect(requests).toEqual([]);
  } finally { await server.stop(); }
});

test("local settings read the synthetic watcher only for a requested preview and recover from a failed save", async ({ page }) => {
  const fake = await startFakeActivityWatch(loadDenseWeekFakeAwData());
  const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url });
  try {
    await page.goto(`${server.baseUrl}/settings?device=workstation-alpha`);
    await page.getByRole("tab", { name: "Data" }).click();
    await page.getByLabel("App names").uncheck();
    await page.route("**/api/v1/ai/policy", (route) => route.fulfill({ status: 500, json: {
      contractVersion: "1.0", code: "internal-error", message: "Save failed. Try again.",
    } }), { times: 1 });
    const save = page.getByRole("button", { name: "Save data settings" });
    await save.click();
    await expect(page.getByText("Save failed. Try again.")).toBeFocused();
    await expect(page.getByLabel("App names")).not.toBeChecked();
    await page.getByRole("button", { name: "Reload saved settings" }).click();
    await expect(page.getByLabel("App names")).toBeChecked();
    await expect(save).toHaveCount(0);
    await page.getByLabel("App names").uncheck();
    await page.getByRole("tabpanel", { name: "Data" }).getByRole("button", { name: "Reset changes" }).click();
    await expect(page.getByLabel("App names")).toBeChecked();
    await page.getByLabel("App names").uncheck();
    await save.click();
    await expect(page.getByText("Data settings saved.")).toBeVisible();
    expect(fake.requests).toHaveLength(0);
    await page.getByLabel("Preview date").fill("2026-03-09");
    await page.getByRole("button", { name: "Preview data" }).click();
    await expect(page.getByRole("region", { name: "Packet preview" })).toContainText("bytes");
    expect(fake.requests.length).toBeGreaterThan(0);
    await page.reload();
    await page.getByRole("tab", { name: "Data" }).click();
    await expect(page.getByLabel("App names")).not.toBeChecked();
  } finally { await server.stop(); await fake.close(); }
});
