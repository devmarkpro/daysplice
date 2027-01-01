import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>>;
test.beforeAll(async () => { server = await startBuiltLoopbackServer(); });
test.afterAll(async () => { await server.stop(); });

test("Day and Week keep clipped midnight gaps separate from isolated watcher seams", async ({ page }) => {
  const start = "2026-03-09T23:59:00.000Z";
  const fake = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        { id: 1, timestamp: start, duration: 59.999, data: { app: "Studio", title: "Synthetic" } },
        { id: 2, timestamp: "2026-03-10T00:00:00.001Z", duration: 29.999, data: { app: "Studio", title: "Synthetic" } },
        { id: 3, timestamp: "2026-03-10T00:00:30.001Z", duration: 29.999, data: { app: "Notes", title: "Synthetic" } },
      ],
      "aw-watcher-afk_work-mac": [{ id: 1, timestamp: start, duration: 120, data: { status: "not-afk" } }],
      "aw-watcher-web-chrome_work-mac": [],
    },
  });
  try {
    const local = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "UTC" });
    try {
      await page.goto(`${local.baseUrl}/week/2026-03-09?device=work-mac`);
      await page.getByRole("button", { name: "Week agenda" }).click();
      await page.getByRole("button", { name: "Review queue" }).click();
      const queue = page.getByRole("region", { name: "Review queue" });
      await expect(queue.getByRole("button", { name: /One-millisecond gaps/ })).toContainText("1 ms");
      await queue.getByRole("button", { name: /Unknown coverage.*2 ms/ }).click();
      await expect(queue.getByRole("listitem")).toHaveCount(2);
      await expect(queue.getByRole("listitem").first()).toContainText("23:59:59.999");
      await expect(queue.getByRole("listitem").last()).toContainText("00:00:00.001");

      for (const date of ["2026-03-09", "2026-03-10"]) {
        await page.goto(`${local.baseUrl}/day/${date}?device=work-mac`);
        await page.getByRole("button", { name: "Find time" }).click();
        await page.getByRole("button", { name: "Review queue" }).click();
        await expect(queue.getByRole("button", { name: /Unknown coverage/ })).toContainText("1 ms");
        await expect(queue.getByRole("button", { name: /One-millisecond gaps/ })).toHaveCount(date === "2026-03-09" ? 0 : 1);
      }
    } finally {
      await local.stop();
    }
  } finally {
    await fake.close();
  }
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
  await expect(page.getByLabel("Filter by project")).toHaveValue("proj-atlas");
  await expect(page.getByRole("button", { name: "Observed", exact: true })).toHaveAttribute("aria-pressed", "true");
});
