import { expect, test } from "@playwright/test";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import receipt from "../fixtures/contracts/autopilot-run.v1.json" with { type: "json" };

test("Demo filters the inbox and focuses the original result without requesting notification permission", async ({ page }, info) => {
  const server = await startBuiltLoopbackServer();
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const calls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/") || !r.url().startsWith(server.baseUrl)) calls.push(r.url()); });
  try {
    await page.goto(`${server.baseUrl}/demo/organize/autopilot`);
    await click("Set up Autopilot");
    await click("Review permissions");
    await click("Enable Autopilot");
    await click("Preview first run");
    await click("Apply this run");
    await page.getByText("Notifications", { exact: true }).click();
    const mode = page.getByLabel("Notify me about");
    await expect(mode).toHaveValue("off");
    await mode.selectOption("selected");
    await expect(page.getByText("No matching results yet.")).toBeVisible();
    const titles = page.getByLabel("Session titles", { exact: true });
    await titles.click();
    await expect(titles).toBeChecked();
    await expect(page.getByText("Demo keeps notifications in the app.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Enable desktop alerts" })).toHaveCount(0);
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
        await page.screenshot({ path: info.outputPath(`alerts-${theme}-${width}.png`), fullPage: true, animations: "disabled" });
      }
    }
    await page.getByRole("button", { name: /^Review result/ }).click();
    await expect(page.locator('[id^="run-"]:focus')).toContainText("applied");
    await mode.selectOption("digest");
    await expect(page.getByLabel("Daily digest time")).toHaveValue("09:00");
    expect(calls).toEqual([]);
  } finally { await server.stop(); }
});

for (const support of ["denied", "unsupported", "granted", "recover", "storage"]) {
  test(`desktop alerts: ${support}, no permission request before opt-in`, async ({ context, page }) => {
    const aw = await startFakeActivityWatch({ buckets: {}, eventsByBucket: {} });
    const server = await startBuiltLoopbackServer({ activityWatchUrl: aw.url, reportingTimeZone: "UTC" });
    const prompts: string[] = [];
    const notices: string[] = [];
    await context.exposeFunction("recordAlert", (text: string) => text === "permission" ? prompts.push(text) : notices.push(text));
    await context.addInitScript((mode) => {
      const record = (text: string) => (window as unknown as { recordAlert(value: string): void }).recordAlert(text);
      class MockNotification {
        static permission = mode === "denied" ? "denied" : "granted";
        static requestPermission() { record("permission"); return Promise.resolve(this.permission); }
        onclick: (() => void) | undefined;
        close() { this.onclick = undefined; }
        constructor(title: string, data: { body: string }) {
          if (mode === "recover" && !localStorage.getItem("testDeliveryAttempt")) {
            localStorage.setItem("testDeliveryAttempt", "1");
            throw new Error("Synthetic delivery error");
          }
          record(`${title}: ${data.body}`);
          window.addEventListener("test-click-notice", () => this.onclick?.());
        }
      }
      Object.defineProperty(window, "Notification", { value: mode === "unsupported" ? undefined : MockNotification });
    }, support);
    let startedAt = "";
    await context.route("**/api/v1/ai/autopilot/status", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, runs: startedAt ? [{ ...receipt, startedAt }] : [] } });
    });
    try {
      const url = `${server.baseUrl}/organize/autopilot`;
      await page.goto(url);
      await page.getByText("Notifications", { exact: true }).click();
      await page.getByLabel("Notify me about").selectOption("every");
      await page.getByLabel("Quiet from").fill("08:00");
      expect(prompts).toEqual([]);
      if (support === "unsupported") {
        await expect(page.getByText(/cannot show desktop alerts/)).toBeVisible();
        return;
      }
      await page.getByRole("button", { name: "Enable desktop alerts" }).click();
      await expect.poll(() => prompts.length).toBe(1);
      if (support === "denied") {
        await expect(page.getByText(/permission was not granted/)).toBeVisible();
        expect(notices).toEqual([]);
        return;
      }
      await expect(page.getByRole("button", { name: "Disable desktop alerts" })).toBeVisible();
      startedAt = new Date().toISOString();
      if (support === "storage") {
        await page.addInitScript(() => {
          const write = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (key.startsWith("daysplice.alerts.")) {
              window.dispatchEvent(new Event("test-storage-error"));
              throw new Error("Synthetic storage failure");
            }
            write.call(this, key, value);
          };
          window.addEventListener("test-storage-error", () => document.body.dataset.failedWrite = "true");
        });
        await page.reload();
        await expect(page.locator("body")).toHaveAttribute("data-failed-write", "true");
        expect(notices).toEqual([]);
        return;
      }
      if (support === "recover") {
        await page.reload();
        await expect.poll(() => page.evaluate(() => localStorage.getItem("testDeliveryAttempt"))).toBe("1");
        expect(notices).toEqual([]);
        await page.reload();
        await expect.poll(() => notices.length).toBe(1);
        return;
      }
      const second = await context.newPage();
      await Promise.all([page.reload(), second.goto(url)]);
      for (const tab of [page, second]) await expect(tab.getByText(/Latest activity: .*applied/)).toBeVisible();
      await expect.poll(() => notices.length).toBe(1);
      for (const tab of [page, second]) {
        await tab.getByRole("button", { name: "Review", exact: true }).click();
        await tab.evaluate(() => window.dispatchEvent(new Event("test-click-notice")));
      }
      await expect.poll(async () => (await Promise.all([page, second].map((tab) => tab.locator('[id^="run-"]:focus').count()))).reduce((a, b) => a + b)).toBe(1);
      await second.goto(url);
      await expect(second.getByText(/Latest activity: .*applied/)).toBeVisible();
      expect(notices).toEqual(["Daysplice: An Autopilot result is ready."]);
      expect(prompts).toHaveLength(1);
      await second.getByText("Notifications", { exact: true }).click();
      await second.evaluate(() => { Object.defineProperty(Notification, "permission", { value: "denied" }); window.dispatchEvent(new Event("focus")); });
      await expect(second.getByText(/permission was revoked/)).toBeVisible();
    } finally { await server.stop(); await aw.close(); }
  });
}

test("two actions queued behind a delivery lock keep both choices", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/organize/autopilot`);
    await page.getByText("Notifications", { exact: true }).click();
    await page.getByLabel("Notify me about").selectOption("selected");
    const projects = page.getByLabel("New projects", { exact: true });
    const categories = page.getByLabel("New categories", { exact: true });
    await expect(projects).toBeVisible();
    await page.evaluate(() => new Promise<void>((ready) => {
      void navigator.locks.request("daysplice.alerts.v1:demo", () => new Promise<void>((release) => {
        window.addEventListener("unlock-alerts", () => release(), { once: true });
        ready();
      }));
    }));
    await projects.click();
    await categories.click();
    await page.evaluate(() => window.dispatchEvent(new Event("unlock-alerts")));
    await expect(categories).toBeChecked();
    await expect(projects).toBeChecked();
  } finally { await server.stop(); }
});
