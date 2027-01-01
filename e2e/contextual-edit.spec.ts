import { expect, test, type Page } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

test("correct directly in a report and retain the selected day, basis and private details", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server.baseUrl}/demo/reports/week/2026-03-09`);
    await button(page, "Mon, Mar 9").click();
    const table = page.getByRole("table", { name: "Day ribbon intervals" });
    const row = table.getByRole("row").filter({ hasText: "Code Studio" }).first();
    const edit = row.getByRole("button", { name: "Edit", exact: true });
    const path = page.url();
    await edit.scrollIntoViewIfNeeded();
    expect(await table.evaluate((el) => el.clientWidth <= (el.parentElement?.clientWidth ?? 0))).toBe(true);
    await edit.press("Enter");
    const panel = page.getByTestId("entry-editor-panel");
    await expect(panel.getByLabel("Label", { exact: true })).toHaveValue("Code Studio");
    await expect(panel).not.toContainText("interval-partitioner.ts");
    await panel.getByLabel("Label", { exact: true }).fill("Planning practice");
    await panel.getByLabel(/Notes/).fill("Synthetic private note");
    await button(page, "New project").click();
    await panel.getByLabel("New project name").fill("Lighthouse");
    await button(page, "Create project").click();
    await expect(panel.getByLabel("Project", { exact: true }).locator("option:checked")).toHaveText(
      "Lighthouse",
    );
    await button(page, "Save entry").click();
    const saved = table.getByRole("row").filter({ hasText: "Planning practice" });
    await expect(saved).toContainText("Lighthouse");
    await expect(saved.getByRole("button", { name: "Edit", exact: true })).toBeFocused();
    await expect(page).toHaveURL(path);
    await expect(page.locator("body")).not.toContainText("Synthetic private note");
    await button(page, "Observed").click();
    await expect(table.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(table).not.toContainText("Planning practice");
    await expect(row).toBeVisible();
  } finally {
    await server.stop();
  }
});

test("edit the full overnight entry from either daily slice without losing the note", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await button(page, "New entry").click();
    const panel = page.getByTestId("entry-editor-panel");
    await panel.getByLabel("Label", { exact: true }).fill("Overnight review");
    await panel.getByLabel("Start time").fill("23:30");
    await panel.getByLabel("End date").fill("2026-03-10");
    await panel.getByLabel("End time").fill("00:30");
    await panel.getByLabel(/Notes/).fill("Synthetic overnight note");
    await button(page, "Save entry").click();
    await expect(panel).toHaveCount(0);
    await button(page, "Reports").click();
    await button(page, "Tue, Mar 10").click();
    const table = page.getByRole("table", { name: "Day ribbon intervals" });
    const edit = table
      .getByRole("row")
      .filter({ hasText: "Overnight review" })
      .getByRole("button", { name: "Edit", exact: true });
    await edit.click();
    await expect(panel.getByLabel("Start date")).toHaveValue("2026-03-09");
    await expect(panel.getByLabel("End time")).toHaveValue(/^00:30/);
    await expect(panel.getByTestId("editor-duration-preview")).toHaveText("Duration: 1h");
    await expect(page.locator("body")).not.toContainText("Synthetic overnight note");
    await panel.getByLabel("End time").fill("00:45");
    await button(page, "Save changes").click();
    await expect(table.getByRole("row").filter({ hasText: "Overnight review" })).toContainText("45m");
    await edit.click();
    await button(page, "Show saved note").click();
    await expect(panel.getByLabel(/Notes/)).toHaveValue("Synthetic overnight note");
  } finally {
    await server.stop();
  }
});

for (const fullWidth of [false, true]) {
  test(`Week keeps the corrected block selected (full width: ${fullWidth})`, async ({ page }) => {
    const server = await startBuiltLoopbackServer();
    try {
      await page.goto(`${server.baseUrl}/demo/week/2026-03-09`);
      const block = page.getByRole("button", { name: /Mon, Mar 9 09:00.*Code Studio/ });
      if (fullWidth) await button(page, "Full width timeline").click();
      await block.click();
      const inspector = page.getByTestId("week-selection-inspector");
      const edit = inspector.getByRole("button", { name: "Edit", exact: true });
      await expect(inspector.getByRole("button").first()).toHaveAccessibleName("Edit");
      await edit.click();
      await page
        .getByTestId("entry-editor-panel")
        .getByLabel("Label", { exact: true })
        .fill("Week correction");
      await button(page, "Save entry").click();
      await expect(inspector).toContainText("Week correction");
      await expect(edit).toBeFocused();
      await expect(page).toHaveURL(`${server.baseUrl}/demo/week/2026-03-09`);
    } finally {
      await server.stop();
    }
  });
}

test("failed or stale detail reads cannot open an unrelated report editor", async ({ page }) => {
  const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({
    activityWatchUrl: fake.url,
    reportingTimeZone: "America/New_York",
  });
  try {
    await page.goto(`${server.baseUrl}/reports/week/2026-03-09?device=workstation-alpha`);
    await button(page, "Mon, Mar 9").click();
    const table = page.getByRole("table", { name: "Day ribbon intervals" });
    const edit = table.getByRole("button", { name: "Edit", exact: true }).first();
    let reads = 0;
    await page.route("**/edits/timeline?*", async (route) => {
      reads++;
      if (reads === 1) return route.abort();
      if (reads === 2) {
        const response = await route.fetch();
        const body = await response.json();
        return route.fulfill({ response, json: { ...body, revision: body.revision + 1 } });
      }
      return route.continue();
    });
    await edit.click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Couldn’t load");
    await button(page, "Refresh report").click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("interval changed");
    await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);
    await button(page, "Cancel").click();
    await expect(edit).toBeFocused();
    await edit.click();
    await expect(page.getByTestId("entry-editor-panel")).toBeVisible();
  } finally {
    await server.stop();
    await fake.close();
  }
});

test("phone transition cards describe the switch and why it counted", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server.baseUrl}/demo/reports/week/2026-03-09`);
    await page.getByRole("link", { name: "Focus", exact: true }).click();
    const row = page.getByTestId("focus-transitions-table").locator("tbody tr").first();
    await expect(row).toBeVisible();
    const labels = await row
      .locator("td")
      .evaluateAll((cells) => cells.map((cell) => getComputedStyle(cell, "::before").content));
    expect(labels[2]).toContain("From");
    expect(labels[3]).toContain("Why counted");
  } finally {
    await server.stop();
  }
});

for (const detail of ["Breakdown", "Breakdown after moving the start", "Previous intervals"]) {
  test(`save returns focus to ${detail} even when the interval has other edit buttons`, async ({
    page,
  }) => {
    const server = await startBuiltLoopbackServer();
    try {
      await page.goto(`${server.baseUrl}/demo/reports/custom/2026-03-12/2026-03-14`);
      const breakdown = detail.startsWith("Breakdown");
      if (breakdown) {
        await button(page, "All sections").click();
        await button(page, "Thu, Mar 12").first().click();
        await page
          .getByRole("row")
          .filter({ hasText: "Development" })
          .getByText("Inspect intervals")
          .last()
          .click();
      } else {
        await button(page, "Compare periods").click();
        await page.locator("summary").filter({ hasText: detail }).click();
      }
      const section = breakdown
        ? page.getByTestId("report-drilldown-panel")
        : page.locator("details").filter({ has: page.locator("summary").filter({ hasText: detail }) });
      await section.getByRole("button", { name: "Edit", exact: true }).first().press("Enter");
      await page
        .getByTestId("entry-editor-panel")
        .getByLabel("Label", { exact: true })
        .fill("Review planning");
      if (detail === "Breakdown after moving the start")
        await page.getByTestId("entry-editor-panel").getByLabel("Start time").fill("08:56");
      await button(page, "Save entry").click();
      const saved = section.getByRole("row").filter({ hasText: "Review planning" });
      await expect(saved).toBeVisible();
      await expect(saved.getByRole("button", { name: "Edit", exact: true })).toBeFocused({ timeout: 2000 });
    } finally {
      await server.stop();
    }
  });
}
