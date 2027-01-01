import { expect, test, type Page } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("desktop Review remembers the selected range when leaving Reports", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09?basis=observed&project=proj-atlas`);
    await button(page, "Month").click();
    await expect(page.getByTestId("horizon-rollup-workspace")).toBeVisible();
    await button(page, "Reports").click();
    await expect(page.getByLabel("Report presentation")).toBeVisible();
    await expect(page.getByRole("group", { name: "Open in Review" })).toContainText("Open in Review");
    await button(page, "Review").click();
    await expect(page).toHaveURL(/\/demo\/month\/2026-03\?basis=observed&project=proj-atlas$/);
    await expect(button(page, "Month")).toHaveAttribute("aria-pressed", "true");
    await page.goBack();
    await expect(page.getByLabel("Report presentation")).toBeVisible();
    await page.goForward();
    await expect(button(page, "Month")).toHaveAttribute("aria-pressed", "true");
  } finally {
    await server.stop();
  }
});

for (const width of [390, 1440]) {
  test(`tools keep unsaved work and the timeline in place at ${width}px`, async ({ page }) => {
    const server = await startBuiltLoopbackServer();
    const api: string[] = [];
    page.on("request", (req) => { if (req.url().includes("/api/")) api.push(req.url()); });
    const open = async (name: string) => {
      if (width === 390) await button(page, "More").click();
      await button(page, name).click();
    };
    try {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
      const day = page.locator('[aria-label="Day timeline"]');
      await expect(day).toBeVisible();
      const before = await day.boundingBox();
      await open("Rules");
      await expect(page.getByTestId("rules-editor-panel")).toBeVisible();
      expect(await day.boundingBox()).toEqual(before);
      const dialog = page.getByRole("dialog", { name: "Assignment rules" });
      await page.setViewportSize({ width: 195, height: 844 });
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      await page.setViewportSize({ width, height: 844 });
      await page.getByLabel("Preview date", { exact: true }).fill("2026-03-10");
      await expect(page.getByLabel("Preview date", { exact: true })).toHaveValue("2026-03-10");
      await expect(page).toHaveURL(/\/demo\/day\/2026-03-09$/);
      await button(page, "Run dry-run preview").click();
      await expect(page.getByTestId("preview-sampled-range")).toContainText("Tue, Mar 10");
      await button(page, "Custom range").click();
      const from = page.getByLabel("Preview from");
      const to = page.getByLabel("Preview to");
      for (const input of [from, to]) {
        await expect(input).toHaveCSS("opacity", "1");
        await input.click();
        await expect(input).toBeFocused();
      }
      await from.fill("2026-03-11");
      await to.fill("2026-03-13");
      await button(page, "Run dry-run preview").click();
      await expect(page.getByTestId("preview-sampled-range")).toContainText("Wed, Mar 11 – Fri, Mar 13");
      await button(page, "+ Add rule").click();
      const rule = page.getByLabel("Rule name", { exact: true }).last();
      await rule.fill("Sample rule draft");
      await button(page, "Close").click();
      await button(page, "Keep editing").click();
      await expect(rule).toHaveValue("Sample rule draft");
      await button(page, "Close").click();
      await button(page, "Discard changes").click();
      await expect(button(page, width === 390 ? "More" : "Rules")).toBeFocused();
      await open("Projects & categories");
      const project = page.getByLabel("New project name");
      await project.fill("Sketchbook");
      await project.press("Escape");
      await expect(button(page, "Keep editing")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(project).toHaveValue("Sketchbook");
      await button(page, "Done").click();
      await button(page, "Discard changes").click();
      await expect(page.getByTestId("organization-panel")).toHaveCount(0);
      await expect(button(page, width === 390 ? "More" : "Projects & categories")).toBeFocused();
      await open("Projects & categories");
      await expect(page.getByLabel("New project name")).toHaveValue("");
      await expect(button(page, "Edit Sketchbook")).toHaveCount(0);
      await button(page, "Done").click();
      await open("Agent approvals");
      const approvals = page.getByTestId("agent-approvals-panel");
      await expect(approvals).toBeVisible();
      expect(await approvals.evaluate((el) => el.clientHeight)).toBeLessThanOrEqual(844 * 0.55);
      await button(page, "Week").click();
      await expect(page.getByRole("region", { name: "Week timeline" })).toBeVisible();
      await expect(approvals).toBeVisible();
      await button(page, "Reports").click();
      await expect(page.getByLabel("Report presentation")).toBeVisible();
      await expect(approvals).toBeVisible();
      await button(page, "Close").click();
      await expect(button(page, width === 390 ? "More" : "Agent approvals")).toBeFocused();
      expect(api).toEqual([]);
    } finally {
      await server.stop();
    }
  });
}

test("Escape protects a changed rename and Back keeps the catalog on its original date", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await button(page, "Next day").click();
    await button(page, "Projects & categories").click();
    await button(page, "Edit Atlas").click();
    const rename = page.getByLabel("Rename Atlas");
    await rename.fill("Atlas draft");
    await rename.press("Escape");
    await expect(button(page, "Keep editing")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(rename).toHaveValue("Atlas draft");
    await page.goBack();
    await expect(page).toHaveURL(`${server.baseUrl}/demo/day/2026-03-10`);
    await expect(button(page, "Keep editing")).toBeFocused();
    await button(page, "Keep editing").click();
    await expect(rename).toHaveValue("Atlas draft");
    await button(page, "Cancel").click();
    await button(page, "Discard changes").click();
    await expect(button(page, "Edit Atlas")).toBeVisible();
    await button(page, "Done").click();
    await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
  } finally {
    await server.stop();
  }
});

test("a new project color is a draft until creation succeeds", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await button(page, "Projects & categories").click();
    const indigo = page.getByRole("group", { name: "Color for new project" }).getByRole("button", { name: "Indigo" });
    await indigo.click();
    await button(page, "Done").click();
    await button(page, "Keep editing").click();
    await expect(indigo).toHaveAttribute("aria-pressed", "true");
    const name = page.getByLabel("New project name");
    await name.fill("Sketchbook");
    await button(page, "Add project").click();
    await expect(name).toHaveValue("");
    await expect(button(page, "Edit Sketchbook")).toBeVisible();
    await expect(indigo).toHaveAttribute("aria-pressed", "true");
    await button(page, "Done").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await server.stop();
  }
});

test("a cancelled rule preview can be retried on its original date", async ({ page }) => {
  const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const slow = Promise.withResolvers<undefined>();
  try {
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "America/New_York" });
    try {
      await page.goto(`${server.baseUrl}/day/2026-03-09?device=workstation-alpha`);
      await button(page, "Rules").click();
      const path = "**/api/v1/edits/rules/preview";
      await page.route(path, async (route) => {
        await slow.promise;
        await route.abort();
      }, { times: 1 });
      const first = page.waitForRequest(path);
      const preview = button(page, "Run dry-run preview");
      await preview.click();
      await first;
      const date = page.getByLabel("Preview date", { exact: true });
      await date.fill("2026-03-10");
      await expect(preview).toBeEnabled();
      await date.fill("2026-03-09");
      await expect(preview).toBeEnabled();
      await preview.click();
      await expect(page.getByTestId("preview-sampled-range")).toContainText("Mon, Mar 9");
      slow.resolve(undefined);
      await expect(preview).toBeEnabled();
      await expect(page.getByTestId("rules-editor-panel").getByRole("alert")).toHaveCount(0);
    } finally {
      slow.resolve(undefined);
      await server.stop();
    }
  } finally {
    await fake.close();
  }
});
