import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { chooseOrganization } from "./organization-picker.ts";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("a local watcher condition previews and assigns matching captures without changing Observed", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const requests: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/")) requests.push(r.url()); });
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const total = page.getByTestId("observed-active-total");
    await expect(total).toBeVisible();
    const before = await total.innerText();
    await button("Edited").click();
    const report = page.getByRole("region", { name: "Watcher report" });
    async function findNotebook() {
      await button("Find time").click();
      await button("Watchers").press("Enter");
      await report.getByRole("combobox", { name: "Watcher", exact: true }).selectOption("demo-notebook");
      await report.getByRole("combobox", { name: "Watcher field" }).selectOption("workspace");
      await report.getByRole("searchbox").fill("studio");
      await expect(report.getByRole("table")).toContainText("Design studio");
    }
    await findNotebook();
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await report.getByRole("button", { name: "Design studio" }).click();
    await button("Preview assignment").click();
    await chooseOrganization(report.getByLabel(/Batch category/), "Research");
    await report.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(report).toHaveCount(0);
    await expect(total).toHaveText(before);
    await page.getByRole("button", { name: /^Undo/ }).first().click();
    await button("Observed").click();
    await findNotebook();
    await expect(button("Preview assignment")).toHaveCount(0);
    await page.keyboard.press("Escape");
    expect(requests).toEqual([]);
  } finally { await server.stop(); }
});

test("incomplete watcher results never offer batch assignment", async ({ page }) => {
  const base = { timestamp: "2026-03-09T09:00:00.000Z", duration: 600 };
  const fake = await startFakeActivityWatch({
    buckets: { ...createStandardWebBuckets(), jobs: { id: "jobs", client: "Jobs", type: "custom.task", hostname: "work-mac" } },
    eventsByBucket: {
      "aw-watcher-window_work-mac": [{ ...base, id: 1, data: { app: "Studio", title: "Sketch" } }],
      "aw-watcher-afk_work-mac": [{ ...base, id: 2, data: { status: "not-afk" } }],
      jobs: Array.from({ length: 103 }, (_, id) => ({ ...base, id, data: { job: "Sketch" } })),
    },
  });
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "UTC" });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      await page.getByRole("button", { name: "Edited", exact: true }).click();
      await page.getByRole("button", { name: "Find time", exact: true }).click();
      await page.getByRole("button", { name: "Watchers", exact: true }).click();
      const report = page.getByRole("region", { name: "Watcher report" });
      await report.getByRole("combobox", { name: "Watcher", exact: true }).selectOption("jobs");
      await expect(report).not.toContainText("Sketch");
      await report.getByRole("combobox", { name: "Watcher field" }).selectOption("job");
      await expect(report).toContainText("Partial watcher results");
      await expect(report.getByRole("table")).toContainText("Sketch");
      await expect(report.getByRole("button", { name: "Preview assignment" })).toHaveCount(0);
      await report.getByRole("button", { name: "Retry" }).click();
      await expect(report).toBeFocused();
      const choose = report.getByRole("combobox", { name: "Watcher", exact: true });
      await choose.selectOption("aw-watcher-window_work-mac");
      await report.getByRole("combobox", { name: "Watcher field" }).selectOption("title");
      await expect(report).not.toContainText("Sketch");
      await report.getByRole("button", { name: "Reveal values" }).click();
      await expect(report.getByRole("table")).toContainText("Sketch");
      await report.getByRole("button", { name: /Show capture/ }).first().click();
      await expect(report).toHaveCount(0);
    } finally { await server.stop(); }
  } finally { await fake.close(); }
});

test("a rejected watcher assignment keeps the choice, then changes only the matched range and undoes it", async ({ page }) => {
  const base = { timestamp: "2026-03-09T09:00:00.000Z", duration: 1200 };
  const fake = await startFakeActivityWatch({
    buckets: { ...createStandardWebBuckets(), notes: { id: "notes", hostname: "work-mac", type: "notes", client: "Notebook" } },
    eventsByBucket: {
      "aw-watcher-window_work-mac": [{ ...base, id: 1, data: { app: "Studio", title: "Work" } }],
      "aw-watcher-afk_work-mac": [{ ...base, id: 2, data: { status: "not-afk" } }],
      notes: [{ ...base, id: 3, duration: 600, data: { topic: "Illustration" } }],
    },
  });
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "UTC" });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=work-mac`);
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      await button("Edited").click();
      const assigned = async () => {
        const result = await page.request.get(`${server.baseUrl}/api/v1/edits/timeline?deviceId=work-mac&date=2026-03-09`);
        expect(result.ok()).toBe(true);
        const data = await result.json() as { edited: { spans: { start: string; end: string; kind: string; categoryId?: string }[] };
          categories: { id: string; name: string }[] };
        return ["09:05", "09:15"].map((time) => {
          const at = `2026-03-09T${time}:00.000Z`;
          const span = data.edited.spans.find((row) => row.kind === "active" && row.start <= at && row.end > at);
          if (!span) throw new Error("Missing synthetic capture");
          return data.categories.find((c) => c.id === span.categoryId)?.name ?? "Unassigned";
        });
      };
      const before = await assigned();
      await button("Find time").click();
      await button("Watchers").click();
      const report = page.getByRole("region", { name: "Watcher report" });
      await report.getByRole("combobox", { name: "Watcher", exact: true }).selectOption("notes");
      await expect(report).not.toContainText("Illustration");
      await report.getByRole("combobox", { name: "Watcher field" }).selectOption("topic");
      await button("Preview assignment").click();
      await chooseOrganization(report.getByLabel(/Batch category/), "Research");
      await page.route("**/api/v1/edits/batch-assign", (route) => route.fulfill({ status: 503, body: "Unavailable" }), { times: 1 });
      await button("Apply").click();
      await expect(report.getByRole("alert")).toBeVisible();
      expect(await assigned()).toEqual(before);
      await button("Apply").click();
      await expect(report).toHaveCount(0);
      await expect.poll(assigned).toEqual(["Research", before[1]]);
      await button("Undo last edit").click();
      await expect.poll(assigned).toEqual(before);
    } finally { await server.stop(); }
  } finally { await fake.close(); }
});
