import { expect, test, type Worker } from "@playwright/test";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import receipt from "../fixtures/contracts/autopilot-run.v1.json" with { type: "json" };

// Dispatch only synthetic events inside the built worker. Never contact a browser push service.
async function simulatePush(worker: Worker, runId: string) {
  return worker.evaluate((id) => {
    const result = { title: "", body: "", url: "", tag: "" };
    let data: unknown;
    const scope = globalThis as unknown as { registration: object; clients: object };
    Object.defineProperty(scope.registration, "showNotification", { configurable: true, value: (title: string, notice: NotificationOptions) => {
      Object.assign(result, { title, body: notice.body, tag: notice.tag });
      data = notice.data;
      return Promise.resolve();
    } });
    Object.defineProperty(scope.clients, "openWindow", { configurable: true, value: (url: string) => { result.url = url; return Promise.resolve(); } });
    const waitUntil = () => undefined;
    dispatchEvent(Object.assign(new Event("push"), { data: { text: () => id }, waitUntil }));
    dispatchEvent(Object.assign(new Event("notificationclick"), { notification: { data: data ?? id, close: () => undefined }, waitUntil }));
    return result;
  }, runId);
}

test("closed-tab alerts require separate consent, focus the local result and stop on revocation", async ({ page, context }, info) => {
  const aw = await startFakeActivityWatch({ buckets: {}, eventsByBucket: {} });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: aw.url, reportingTimeZone: "UTC" });
  const actions: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/v1/ai/push")) actions.push(request.postDataJSON().action);
  });
  await context.addInitScript(() => {
    const syntheticNotification = {
      permission: "denied",
      requestPermission() {
        document.body.dataset.prompted = "true";
        return Promise.resolve(this.permission);
      },
    };
    Object.defineProperty(window, "Notification", { value: syntheticNotification });
    const subscription = {
      toJSON: () => ({ endpoint: "https://fcm.googleapis.com/wp/synthetic:browser", expirationTime: null,
        keys: { p256dh: `B${"A".repeat(86)}`, auth: "A".repeat(22) } }),
      unsubscribe: () => { document.body.dataset.removed = "true"; return Promise.resolve(true); },
    };
    Object.defineProperties(PushManager.prototype, {
      subscribe: { value: (options: PushSubscriptionOptionsInit) => {
        if (!options.userVisibleOnly || typeof options.applicationServerKey !== "string" || options.applicationServerKey.length !== 87) {
          throw new Error("Missing subscription settings");
        }
        return Promise.resolve(subscription);
      } },
      getSubscription: { value: () => Promise.resolve(subscription) },
    });
  });
  const url = `${server.baseUrl}/organize/autopilot`;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const disclosure = page.getByText("Notifications", { exact: true });
  const enable = button("Enable Web Push in this browser");
  const disable = button("Disable Web Push");
  const mode = page.getByLabel("Notify me about");
  try {
    await page.goto(`${server.baseUrl}/demo/organize/autopilot`);
    await disclosure.click();
    await mode.selectOption("every");
    await expect(page.getByText("Demo keeps notifications in the app.")).toBeVisible();
    await expect(enable).toHaveCount(0);
    await page.goto(url);
    await disclosure.click();
    await expect(mode).toHaveValue("off");
    await expect(enable).toHaveCount(0);
    await mode.selectOption("every");
    await expect(page.getByText(/external push service sees delivery timing/)).toBeVisible();
    await expect(page.locator("body")).not.toHaveAttribute("data-prompted");
    expect(actions).toEqual([]);
    await enable.click();
    await expect(page.getByText(/Web Push permission was not granted/)).toBeVisible();
    expect(actions).toEqual([]);
    for (const theme of ["Light", "Dark"]) {
      await button("Appearance").click();
      await button(theme).click();
      await page.getByLabel("Custom accent").evaluate((input) => {
        (input as HTMLInputElement).value = "#2b7a78";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.keyboard.press("Escape");
      for (const width of [1440, 390]) {
        await assertZeroOverflowAtWidths(page, [width]);
        await page.screenshot({ path: info.outputPath(`push-${theme}-${width}.png`), fullPage: true, animations: "disabled" });
      }
    }
    await page.evaluate(() => { Object.defineProperty(Notification, "permission", { value: "granted", configurable: true }); });
    const ready = context.waitForEvent("serviceworker");
    await enable.click();
    const worker = await ready;
    await expect(page.getByText("Web Push is on for this browser.")).toBeVisible();
    expect(actions.slice(0, 2)).toEqual(["key", "enroll"]);
    await expect(mode).toBeDisabled();
    await expect(button("Enable desktop alerts")).toHaveCount(0);
    for (const width of [1440, 390]) {
      await assertZeroOverflowAtWidths(page, [width]);
      await page.screenshot({ path: info.outputPath(`enrolled-${width}.png`), fullPage: true, animations: "disabled" });
    }
    const pushUrl = "**/api/v1/ai/push";
    await page.route(pushUrl, (route) => route.request().postDataJSON().action === "remove" ? route.abort() : route.continue());
    await disable.click();
    await expect(page.getByText(/Could not confirm removal/)).toBeVisible();
    await expect(page.locator("body")).toHaveAttribute("data-removed", "true");
    await expect(disable).toBeVisible();
    await page.unroute(pushUrl);
    await disable.click();
    await expect(enable).toBeVisible();
    await page.route(pushUrl, (route) => {
      if (route.request().postDataJSON().action !== "status") return route.continue();
      // Leave this response pending to exercise the client's timeout while it holds the lock.
    });
    await enable.click();
    await expect(page.getByText("Web Push is on for this browser.")).toBeVisible();
    await expect(page.getByText(/Could not check Web Push/)).toBeVisible({ timeout: 9000 });
    await page.unroute(pushUrl);
    await page.evaluate(() => {
      Object.defineProperty(Notification, "permission", { value: "denied" });
      window.dispatchEvent(new Event("focus"));
    });
    await expect(page.getByText(/Web Push expired or permission was revoked/)).toBeVisible();
    await expect(mode).toBeEnabled();
    expect(actions.filter((action) => action === "remove")).toHaveLength(3);
    expect((await simulatePush(worker, "not-a-run")).url).toBe("");
    const notice = await simulatePush(worker, receipt.id);
    expect(notice).toEqual({ title: "Daysplice", body: "An Autopilot result is ready.", tag: `daysplice-${receipt.id}`,
      url: `/organize/autopilot#run-${receipt.id}` });
    await page.route("**/api/v1/ai/autopilot/status", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, runs: [receipt] } });
    });
    await page.goto("about:blank");
    await page.goto(`${server.baseUrl}${notice.url}`);
    await expect(page.locator('[id^="run-"]:focus')).toContainText("Undo this Autopilot run");
  } finally { await server.stop(); await aw.close(); }
});
