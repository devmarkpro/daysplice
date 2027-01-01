import { expect, test } from "@playwright/test";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("copy setup for external agents offline in Demo", async ({ page, context }, info) => {
  const server = await startBuiltLoopbackServer();
  const calls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/") || !r.url().startsWith(server.baseUrl)) calls.push(r.url()); });
  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.baseUrl });
    await page.goto(`${server.baseUrl}/demo/settings`);
    await page.getByRole("tab", { name: "MCP", exact: true }).click();
    const panel = page.getByRole("region", { name: "Connect external agents (MCP)" });
    for (const id of ["claude", "codex", "agy", "opencode"]) {
      await panel.getByRole("combobox", { name: "Agent" }).selectOption(id);
      await panel.getByRole("button", { name: "Copy agent setup" }).press("Enter");
      await expect(panel.getByRole("status")).toHaveText("Copied agent setup.");
      const text = await page.evaluate(() => navigator.clipboard.readText());
      expect(text).toContain(`${id}.token`);
      expect(text).not.toMatch(/dsp_mcp_|--allow-write-proposals/);
    }
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await page.getByLabel("Custom accent").evaluate((input) => {
      (input as HTMLInputElement).value = "#2b7a78";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await panel.screenshot({ path: info.outputPath("mcp-setup.png") });
    expect(calls).toEqual([]);
  } finally { await server.stop(); }
});
