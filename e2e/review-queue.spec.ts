import { chooseOrganization } from "./organization-picker.ts";
import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch, type FakeAwRawEvent } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>>;
test.beforeAll(async () => { server = await startBuiltLoopbackServer(); });
test.afterAll(async () => { await server.stop(); });

async function withCaptures(start: string, duration: number, events: FakeAwRawEvent[], run: (url: string) => Promise<void>) {
  const fake = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": events,
      "aw-watcher-afk_work-mac": [{ id: 1, timestamp: start, duration, data: { status: "not-afk" } }],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
  try {
    const local = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "UTC" });
    try {
      await run(local.baseUrl);
    } finally {
      await local.stop();
    }
  } finally {
    await fake.close();
  }
}

test("Day and Week keep clipped midnight gaps separate from isolated watcher seams", async ({ page }) => {
  const start = "2026-03-09T23:59:00.000Z";
  await withCaptures(start, 120, [
    { id: 1, timestamp: start, duration: 59.999, data: { app: "Studio", title: "Synthetic" } },
    { id: 2, timestamp: "2026-03-10T00:00:00.001Z", duration: 29.999, data: { app: "Studio", title: "Synthetic" } },
    { id: 3, timestamp: "2026-03-10T00:00:30.001Z", duration: 29.999, data: { app: "Notes", title: "Synthetic" } },
  ], async (url) => {
    await page.goto(`${url}/week/2026-03-09?device=work-mac`);
    await page.getByRole("button", { name: "Week agenda" }).click();
    await page.getByRole("button", { name: "Review queue" }).click();
    const queue = page.getByRole("region", { name: "Review queue" });
    await expect(queue.getByRole("button", { name: /One-millisecond gaps/ })).toContainText("1 ms");
    await queue.getByRole("button", { name: /Unknown coverage.*2 ms/ }).click();
    await expect(queue.getByRole("listitem")).toHaveCount(2);
    await expect(queue.getByRole("listitem").first()).toContainText("23:59:59.999");
    await expect(queue.getByRole("listitem").last()).toContainText("00:00:00.001");

    for (const date of ["2026-03-09", "2026-03-10"]) {
      await page.goto(`${url}/day/${date}?device=work-mac`);
      await page.getByRole("button", { name: "Find time" }).click();
      await page.getByRole("button", { name: "Review queue" }).click();
      await expect(queue.getByRole("button", { name: /Unknown coverage/ })).toContainText("1 ms");
      await expect(queue.getByRole("button", { name: /One-millisecond gaps/ })).toHaveCount(date === "2026-03-09" ? 0 : 1);
    }
  });
});

test("a manual entry inside one capture does not create repeated assignments in Day or Week", async ({ page }) => {
  const timestamp = "2026-03-09T09:00:00.000Z";
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await withCaptures(timestamp, 3600, [
    { id: 1, timestamp, duration: 3600, data: { app: "Studio", title: "Synthetic" } },
  ], async (url) => {
    await page.goto(`${url}/day/2026-03-09?device=work-mac`);
    await button("Sessions").click();
    const sessions = page.getByRole("region", { name: "Day sessions" });
    await sessions.getByRole("button", { name: /1 capture/ }).click();
    const plan = sessions.getByTestId("session-batch-assign");
    await chooseOrganization(plan.getByLabel(/Batch category/), "Development");
    await plan.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(plan.getByRole("button", { name: "Reset to auto" })).toBeVisible();

    await button("New entry").click();
    const panel = page.getByTestId("entry-editor-panel");
    await panel.getByLabel("Label", { exact: true }).fill("Planning");
    await panel.getByLabel("Start time").fill("09:15");
    await panel.getByLabel("End time").fill("09:30");
    await button("Save entry").click();
    await expect(panel).toHaveCount(0);

    for (const trigger of ["Find time", "Week agenda"]) {
      if (trigger === "Week agenda") await button("Week").click();
      await button(trigger).click();
      await button("Review queue").click();
      const queue = page.getByRole("region", { name: "Review queue" });
      await queue.getByRole("button", { name: /No project/ }).click();
      const fragments = queue.getByRole("listitem").filter({ hasText: "Development" });
      await expect(fragments).toHaveCount(2);
      await expect(fragments.first()).toContainText("09:00 – 09:15");
      await expect(fragments.last()).toContainText("09:30 – 10:00");
      await expect(queue.getByRole("button", { name: /Repeated assignments/ })).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
  });
});

test("queue links the same unassigned capture to the original session without editing it", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/")) requests.push(request.url()); });
  await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
  const action = (name: string) => page.getByRole("button", { name, exact: true });
  await action("Find time").press("Enter");
  await action("Review queue").press("Enter");
  const queue = page.getByRole("region", { name: "Review queue" });
  await expect(queue).toContainText("more than one group");
  await expect(queue).toContainText("25m");
  await expect(queue).toContainText("15m");
  await queue.getByRole("button", { name: /No project/ }).click();
  await expect(queue.getByRole("list")).toContainText("Team Chat");
  await queue.getByRole("button", { name: /No category/ }).click();
  const chat = queue.getByRole("listitem").filter({ hasText: "Team Chat" }).first();
  await expect(chat).toContainText("08:45");
  await chat.getByRole("button", { name: "Open session" }).press("Enter");
  const sessions = page.getByRole("region", { name: "Day sessions" });
  await expect(sessions.locator('[data-story-end] > button[aria-expanded="true"]')).toBeFocused();
  await expect(sessions.getByTestId("session-batch-assign")).toBeVisible();
  await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");
  await expect(action("Undo last edit")).toBeDisabled();
  expect(requests).toEqual([]);
});

test("a filtered Observed week keeps its device and range through queue inspection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${server.baseUrl}/demo/week/2026-03-09?device=workstation-alpha&basis=observed&project=proj-atlas`);
  const trigger = page.getByRole("button", { name: "Week agenda" });
  await expect(trigger).toBeVisible();
  const original = page.url();
  await trigger.press("Enter");
  const toggle = page.getByRole("button", { name: "Review queue" });
  await toggle.press("Enter");
  const queue = page.getByRole("region", { name: "Review queue" });
  await expect(queue).toContainText("Gaps cover the whole range");
  await expect(queue.getByRole("button", { name: /No project/ })).toHaveCount(0);
  await queue.getByRole("button", { name: /Confirmed idle/ }).click();
  await expect(queue.getByRole("listitem").first()).toContainText("Idle");
  await expect(queue.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(original);
  await trigger.click();
  await toggle.click();
  await queue.getByRole("button", { name: /Unknown coverage/ }).click();
  await queue.getByRole("button", { name: "Inspect" }).first().click();
  await expect(page.getByTestId("week-selection-inspector")).toContainText("Unknown");
  await expect(page.getByLabel("Filter by project")).toHaveAttribute("data-value", "proj-atlas");
  await expect(page.getByRole("button", { name: "Observed", exact: true })).toHaveAttribute("aria-pressed", "true");
});
