import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { expect, test } from "@playwright/test";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("Organize preserves a filtered review and guards unfinished setup", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await page.goto(`${server.baseUrl}/demo/week/2026-03-09?device=workstation-alpha&basis=observed&project=__unassigned__`);
    await expect(button("Organize")).toBeVisible();
    await button("Organize").press("Enter");
    await expect(page).toHaveURL(/\/demo\/organize\/autopilot\?.*basis=observed&project=__unassigned__/);
    await expect(button("Projects & categories")).toBeEnabled();
    await button("Rules").click();
    await expect(page.getByRole("dialog", { name: "Assignment rules" })).toBeVisible();
    await page.keyboard.press("Escape");
    await button("Set up Autopilot").click();
    await page.goBack();
    await button("Keep editing").click();
    await expect(button("Review permissions")).toBeVisible();
    await button("← Back to review").click();
    await button("Discard changes").click();
    await expect(page).toHaveURL(/\/demo\/week\/2026-03-09\?.*basis=observed&project=__unassigned__/);
    await page.goBack();
    await expect(button("Set up Autopilot")).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/\/demo\/week\/2026-03-09/);
  } finally { await server.stop(); }
});

test("Organize opens directly, explains exceptions and reverses changes offline", async ({ page }, info) => {
  const server = await startBuiltLoopbackServer();
  const requests: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/") || !r.url().startsWith(server.baseUrl)) requests.push(r.url()); });
  const home = page.getByRole("region", { name: "Daysplice organize" });
  const action = (name: string) => home.getByRole("button", { name, exact: true }).click();
  try {
    await page.goto(`${server.baseUrl}/demo/organize/autopilot?device=workstation-alpha`);
    await action("Full Autopilot preset");
    await action("Review permissions");
    await action("Enable Autopilot");
    await action("Preview first run");
    await action("Apply this run");
    await expect(home).toContainText("Latest activity:");
    await action("Pause");
    await expect(home).toContainText("Autopilot · paused");
    await action("Resume");
    await home.getByText("Review individual changes").click();
    await action("Revert label 1");
    await action("Confirm rollback");
    await home.getByText("Review individual changes").click();
    await expect(home.getByText("Reverted", { exact: true })).toBeVisible();
    await action("Simulate quarantine");
    await home.getByText("Needs you (1)").click();
    await expect(home).toContainText("anomaly");
    for (const theme of ["Light", "Dark"]) {
      await page.getByRole("button", { name: "Appearance", exact: true }).click();
      await page.getByRole("button", { name: theme, exact: true }).click();
      await page.getByLabel("Custom accent").evaluate((input) => {
        (input as HTMLInputElement).value = "#2b7a78";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.keyboard.press("Escape");
      for (const width of [1440, 1024, 390]) {
        await assertZeroOverflowAtWidths(page, [width]);
        await page.screenshot({ path: info.outputPath(`organize-${theme}-${width}.png`), fullPage: true, animations: "disabled" });
      }
    }
    await action("Undo this Autopilot run");
    await action("Confirm rollback");
    await expect(home).toContainText("undone");
    await page.getByRole("button", { name: "Day", exact: true }).click();
    await page.getByRole("button", { name: "Organize", exact: true }).click();
    await expect(home.getByRole("heading", { level: 2, name: /Autopilot/ })).toBeVisible();
    await expect(home).toContainText("undone");
    expect(requests).toEqual([]);
  } finally { await server.stop(); }
});

test("Organize keeps the local catalog usable without any devices", async ({ page }) => {
  const aw = await startFakeActivityWatch({ buckets: {}, eventsByBucket: {} });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: aw.url });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/v1/devices*", (route) => route.abort(), { times: 1 });
    await page.goto(`${server.baseUrl}/organize/autopilot`);
    await expect(page.getByText(/Device discovery failed/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Projects & categories" })).toBeEnabled();
    await page.getByRole("button", { name: "Retry discovery" }).click();
    await expect(page.getByText("Connect a device to preview rules.")).toBeVisible();
    const catalog = page.getByRole("button", { name: "Projects & categories" });
    await expect(catalog).toBeEnabled();
    await catalog.click();
    await page.getByLabel("New project name").fill("Atlas");
    await page.getByRole("button", { name: "Add project" }).click();
    await expect(page.getByRole("button", { name: "Edit Atlas" })).toBeVisible();
    await page.reload();
    await catalog.click();
    await expect(page.getByRole("button", { name: "Edit Atlas" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Rules", exact: true })).toBeDisabled();
  } finally { await server.stop(); await aw.close(); }
});

test("direct Organize previews rules and keeps a project created after the last visit", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await page.goto(`${server.baseUrl}/demo/organize/autopilot?device=workstation-alpha`);
    await button("Rules").click();
    await button("Run dry-run preview").click();
    await expect(page.getByTestId("rules-preview-results")).toBeVisible();
    await page.keyboard.press("Escape");
    await button("Review").click();
    await button("Projects & categories").click();
    await page.getByLabel("New project name").fill("Solar studies");
    await button("Add project").click();
    await expect(button("Edit Solar studies")).toBeVisible();
    await button("Done").click();
    await page.getByLabel("Filter by project").click();
    await page.getByRole("option", { name: "Solar studies", exact: true }).click();
    await expect(page).toHaveURL(/project=/);
    await button("Organize").click();
    await expect(button("Projects & categories")).toBeEnabled();
    await expect(page).toHaveURL(/organize\/autopilot\?.*project=/);
    await button("Review").click();
    await expect(page.getByLabel("Filter by project")).toHaveValue("Solar studies");
  } finally { await server.stop(); }
});
