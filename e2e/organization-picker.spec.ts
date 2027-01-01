import { expect, test as base, type Page } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { chooseOrganization, createOrganization } from "./organization-picker.ts";
import { startBuiltLoopbackServer } from "./server.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const test = base.extend<{ workspace: string; day: Page }>({
  day: async ({ page }, use) => {
    const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
    const app = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "America/New_York" });
    try {
      await page.goto(`${app.baseUrl}/day/2026-03-09?device=workstation-alpha`);
      await use(page);
    } finally {
      await app.stop();
      await fake.close();
    }
  },

  workspace: async ({ page }, use) => {
    const app = await startBuiltLoopbackServer();
    const calls: string[] = [];
    await page.route("**/api/**", async (route) => {
      calls.push(route.request().url());
      await route.abort();
    });
    try {
      await use(`${app.baseUrl}/demo/day/2026-03-09`);
      expect(calls).toEqual([]);
    } finally {
      await app.stop();
    }
  },
});

test("search uses the displayed name, confirms a choice and keeps Escape inside the editor", async ({ page, workspace }) => {
  await page.goto(workspace);
  await button(page, "New entry").click();
  const editor = page.getByTestId("entry-editor-panel");
  const field = editor.getByLabel("Project", { exact: true });
  await field.fill("  aTlAs ");
  const results = editor.getByRole("listbox").getByRole("option");
  await expect(results).toHaveCount(1);
  await expect(results).toHaveText("Atlas");
  await field.press("Enter");
  await expect(field).toHaveValue("Atlas");
  await field.fill("Orb");
  await expect(page.getByRole("option", { name: "Orbit" })).toBeVisible();
  await field.press("Escape");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Atlas");
  await field.fill("   ");
  await expect(results.filter({ hasText: "Create project" })).toHaveCount(0);
  await field.press("Tab");
  await expect(field).toHaveValue("Atlas");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(button(page, "Undo last edit")).toBeDisabled();
});

test("new names in sessions and the Week drawer wait for Apply", async ({ page, workspace }) => {
  await page.goto(workspace);
  await button(page, "Sessions").click();
  const sessions = page.getByRole("region", { name: "Day sessions" });
  await sessions.getByRole("button", { name: /captures/ }).first().click();
  const batch = page.getByTestId("session-batch-assign");
  const project = batch.getByLabel(/Batch project/);
  await createOrganization(project, "Reading room");
  await createOrganization(batch.getByLabel(/Batch category/), "Writing");
  await expect(project).toHaveValue("Reading room");
  await expect(batch.getByRole("button", { name: "Apply", exact: true })).toBeEnabled();
  await expect(sessions.getByRole("button", { name: /Reading room.*captures/ })).toHaveCount(0);
  await batch.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(sessions).toContainText("Reading room");
  await button(page, "Week").click();
  await button(page, "Overview").click();
  await page.getByRole("region", { name: "Week overview" }).locator('button[data-active="true"]').first().click();
  const drawer = page.getByTestId("week-slot-batch-assign");
  await createOrganization(drawer.getByLabel(/Batch category/), "Interview");
  await expect(drawer.getByRole("button", { name: "Apply", exact: true })).toBeEnabled();
  await drawer.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(drawer.getByRole("button", { name: "Reset to auto" })).toBeVisible();
});

test("creating in a sticky batch and Work Block retains the selection and the editor revision", async ({ page, workspace }) => {
  await page.goto(workspace);
  const boxes = page.getByRole("region", { name: "Day timeline" }).getByRole("checkbox");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  const bar = page.getByTestId("intervals-batch-assign-bar");
  await createOrganization(bar.getByLabel(/Batch project/), "Planning group");
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Group as Work Block" }).click();
  const block = page.getByTestId("work-block-editor");
  const name = block.getByLabel("Session label (optional)");
  await name.fill("Planning kickoff");
  await createOrganization(block.getByLabel("Category", { exact: true }), "Kickoff");
  await chooseOrganization(block.getByLabel("Project", { exact: true }), "Planning group");
  await expect(name).toHaveValue("Planning kickoff");
  await block.getByRole("button", { name: "Save Work Block" }).click();
  await expect(block).toHaveCount(0);
  await button(page, "Sessions").click();
  await expect(page.getByRole("region", { name: "Day sessions" })).toContainText("Planning kickoff");
});

test("a new rule target preserves the draft and requires a fresh preview", async ({ page, workspace }) => {
  await page.goto(workspace);
  await button(page, "Rules").click();
  const rules = page.getByTestId("rules-editor-panel");
  await rules.getByRole("button", { name: "+ Add rule" }).click();
  const card = rules.locator('[data-testid^="rule-card-"]').last();
  await card.getByLabel("Rule name").fill("New tool rule");
  await card.getByLabel(/Condition 1 pattern/).fill("Studio");
  await createOrganization(card.getByLabel("Assign project"), "Documentation");
  await expect(card.getByLabel("Rule name")).toHaveValue("New tool rule");
  await expect(card.getByLabel(/Condition 1 pattern/)).toHaveValue("Studio");
  await expect(rules.getByTestId("rules-preview-results")).toHaveCount(0);
  await rules.getByRole("button", { name: "Run dry-run preview" }).click();
  await expect(rules.getByTestId("rules-preview-results")).toBeVisible();
});

test.describe("touch assignment", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("Undo drops a deleted draft choice without losing the other field", async ({ page, workspace }) => {
    await page.goto(workspace);
    await button(page, "Sessions").tap();
    await page.getByRole("region", { name: "Day sessions" }).getByRole("button", { name: /captures/ }).first().tap();
    const batch = page.getByTestId("session-batch-assign");
    const field = batch.getByLabel(/Batch project/);
    const category = batch.getByLabel(/Batch category/);
    const original = await field.inputValue();
    await category.tap();
    await page.getByRole("option", { name: "Research", exact: true }).tap();
    await field.tap();
    await field.fill("Named on phone");
    const add = page.getByRole("option", { name: /Create project/ });
    await expect(add).toBeInViewport({ ratio: 1 });
    await add.tap();
    await expect(field).toHaveAttribute("aria-expanded", "false");
    await expect(field).toHaveValue("Named on phone");
    await button(page, "Undo last edit").tap();
    await expect(field).toHaveValue(original);
    await expect(category).toHaveValue("Research");
    await expect(batch.getByRole("button", { name: "Apply", exact: true })).toBeEnabled();
  });
});

test("color suggestions agree across contexts and archived names can only filter historical time", async ({ page, workspace }) => {
  await page.goto(workspace);
  await button(page, "New entry").click();
  const project = page.getByTestId("entry-editor-panel").getByLabel("Project", { exact: true });
  await project.fill("  Field notes  ");
  const add = page.getByRole("option", { name: /Create project/ });
  const color = await add.locator("small").innerText();
  await add.click();
  await expect(project).toHaveValue("Field notes");
  await button(page, "Cancel").click();
  await button(page, "Discard changes").click();
  await button(page, "Projects & categories").click();
  await button(page, "Edit Field notes").click();
  const palette = (name: string) => page.getByRole("group", { name, exact: true }).getByRole("button", { name: color });
  await expect(palette("Color for Field notes")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Cancel").click();
  // Suggestions skip colors used by the same kind, so compare the category catalog with the category picker.
  const name = page.getByLabel("New category name");
  await name.fill("Lab visits");
  const categoryColor = await page
    .getByRole("group", { name: "Color for new category", exact: true })
    .getByRole("button", { pressed: true })
    .getAttribute("title");
  expect(categoryColor).toMatch(/^[A-Z][a-z]+$/);
  await name.clear();
  await button(page, "Archive Field notes").click();
  await expect(page.getByRole("button", { name: /Show archived projects/ })).toBeVisible();
  await button(page, "Done").click();
  await button(page, "New entry").click();
  await project.fill("field notes");
  await expect(page.getByRole("status").filter({ hasText: /Restore this project/ })).toBeVisible();
  await expect(add).toHaveCount(0);
  await project.press("Escape");
  const category = page.getByTestId("entry-editor-panel").getByLabel("Category", { exact: true });
  await category.fill("  lab visits ");
  await expect(page.getByRole("option", { name: /Create category/ }).locator("small")).toHaveText(categoryColor ?? "");
  await category.press("Escape");
  await button(page, "Cancel").click();
  const filter = page.getByLabel("Filter by project");
  await filter.fill("field");
  await page.getByRole("option", { name: "Field notes (Archived)" }).click();
  await expect(filter).toHaveValue("Field notes (Archived)");
  await filter.fill("Another name");
  await expect(add).toHaveCount(0);
  await expect(page.getByText("No matching project.")).toBeVisible();
});

test("direct assignment saves the returned ID, never rewrites Observed, and undo keeps the new catalog item", async ({ day: page }) => {
  await page.getByRole("button", { name: /Code Studio.*09:00/ }).click();
  const field = page.getByLabel(/Project for Code Studio 09:00/);
  await createOrganization(field, "Signal log");
  await expect(page.getByTestId("org-override-badge")).toBeVisible();
  const project = await field.getAttribute("data-value");
  expect(project).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId("org-override-badge")).toBeVisible();
  await button(page, "Observed").click();
  await expect(page.getByTestId("org-override-badge")).toHaveCount(0);
  await button(page, "Edited").click();
  await button(page, "Undo last edit").click();
  await expect(page.getByTestId("org-override-badge")).toHaveCount(0);
  const filter = page.getByLabel("Filter by project");
  await filter.fill("SIGNAL");
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(1);
  await filter.press("Enter");
  await expect(filter).toHaveValue("Signal log");
  expect(new URL(page.url()).searchParams.get("project")).toBe(project);
});

test("a catalog conflict cannot advance a Work Block draft past another tab's override", async ({ day: page }) => {
  await button(page, "Sessions").click();
  const sessions = page.getByRole("region", { name: "Day sessions" });
  await sessions.getByRole("button", { name: /capture/ }).first().click();
  await sessions.getByRole("button", { name: "Edit session" }).click();
  const block = page.getByTestId("work-block-editor");
  const label = block.getByLabel("Session label (optional)");
  await label.fill("Keep this label");
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByRole("button", { name: /Code Studio.*09:00/ }).click();
  await chooseOrganization(other.getByLabel(/Category for Code Studio 09:00/), "Development");
  await expect(other.getByTestId("org-override-badge")).toBeVisible();
  const project = block.getByLabel("Project", { exact: true });
  await project.fill("New assignment");
  const conflict = page.waitForResponse((r) => r.url().endsWith("/edits/projects"));
  await project.press("Enter");
  expect((await conflict).status()).toBe(409);
  await expect(block.getByTestId("work-block-stale-banner")).toBeVisible();
  await expect(block.getByRole("listbox")).toHaveCount(0);
  await expect(project).toBeDisabled();
  await expect(button(page, "Save Work Block")).toBeDisabled();
  await expect(label).toHaveValue("Keep this label");
  await other.close();
});

for (const [path, endpoint] of [
  ["day/2026-03-09", "edits/timeline"],
  ["reports/week/2026-03-09", "reports/summary"],
  ["month/2026-03", "reports/rollup"],
] as const) {
  test(`a failed catalog refresh keeps the rule draft in ${path}`, async ({ day: page }) => {
    await page.goto(new URL(`/${path}?device=workstation-alpha`, page.url()).href);
    await button(page, "Rules").click();
    const panel = page.getByTestId("rules-editor-panel");
    await button(page, "+ Add rule").click();
    const rule = panel.getByTestId("rule-card-0");
    await rule.getByLabel("Rule name").fill("Follow up");
    await rule.getByLabel(/Condition 1 pattern/).fill("Studio");
    const field = rule.getByLabel("Assign project");
    let writes = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/edits/projects")) writes++;
    });
    await page.route(`**/${endpoint}?*`, (route) => route.abort(), { times: 1 });
    await field.fill("Field notes");
    await field.press("Enter");
    await expect(panel.getByRole("button", { name: "Retry refresh" })).toBeVisible();
    await expect(field).toHaveValue("Field notes");
    await expect(button(page, "Run dry-run preview")).toBeDisabled();
    await panel.getByRole("button", { name: "Retry refresh" }).click();
    await expect(button(page, "Run dry-run preview")).toBeEnabled();
    await expect(rule.getByLabel("Rule name")).toHaveValue("Follow up");
    await expect(field).toHaveValue("Field notes");
    expect(writes).toBe(1);
  });
}

test("failed creation blocks a batch until the person cancels the failed choice", async ({ day: page }) => {
  await button(page, "Sessions").click();
  const sessions = page.getByRole("region", { name: "Day sessions" });
  await sessions.getByRole("button", { name: /capture/ }).first().click();
  const batch = page.getByTestId("session-batch-assign");
  await chooseOrganization(batch.getByLabel(/Batch category/), "Research");
  const project = batch.getByLabel(/Batch project/);
  await page.route("**/edits/projects", (route) => route.abort(), { times: 1 });
  await project.fill("Keep my draft");
  await project.press("Enter");
  await expect(batch.getByRole("alert")).toBeVisible();
  const apply = batch.getByRole("button", { name: "Apply", exact: true });
  await expect(apply).toBeDisabled();
  await expect(project).toHaveValue("Keep my draft");
  await project.press("Escape");
  await expect(apply).toBeEnabled();
  await expect(batch.getByLabel(/Batch category/)).toHaveValue("Research");
});

test("the first enabled retry uses the refreshed revision and keeps the chosen project", async ({ day: page }) => {
  await button(page, "New entry").click();
  const editor = page.getByTestId("entry-editor-panel");
  await editor.getByLabel("Label", { exact: true }).fill("Local draft");
  await createOrganization(editor.getByLabel("Project", { exact: true }), "Lighthouse");
  await expect(button(page, "Save entry")).toBeEnabled();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await button(other, "New entry").click();
  await other.getByLabel("Label", { exact: true }).fill("External edit");
  await other.getByLabel("Start time").fill("10:00");
  await other.getByLabel("End time").fill("10:15");
  await button(other, "Save entry").click();
  await expect(other.getByTestId("entry-editor-panel")).toHaveCount(0);
  await other.close();

  const revisions: number[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/edits/entries")) {
      revisions.push((request.postDataJSON() as { expectedRevision: number }).expectedRevision);
    }
  });
  // Exercise the first instant the button is usable, before a passive effect could update the revision.
  await editor.evaluate((panel) => {
    const observer = new MutationObserver(() => {
      const retry = Array.from(panel.querySelectorAll("button")).find((b) => b.textContent === "Retry save" && !b.disabled);
      if (retry) {
        observer.disconnect();
        retry.click();
      }
    });
    observer.observe(panel, { subtree: true, attributes: true, childList: true });
  });
  await button(page, "Save entry").click();
  await expect.poll(() => revisions).toEqual([1, 2]);
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Local draft.*Lighthouse/ })).toBeVisible();
});

test("leaving a pending create closes search but keeps a late failure visible", async ({ day: page }) => {
  await button(page, "Sessions").click();
  const sessions = page.getByRole("region", { name: "Day sessions" });
  await sessions.getByRole("button", { name: /capture/ }).first().click();
  const batch = page.getByTestId("session-batch-assign");
  const field = batch.getByLabel(/Batch project/);
  const earlier = await field.inputValue();
  await chooseOrganization(batch.getByLabel(/Batch category/), "Research");
  const pending = Promise.withResolvers<undefined>();
  await page.route("**/edits/projects", async (route) => {
    await pending.promise;
    await route.abort();
  }, { times: 1 });
  try {
    await field.fill("Outreach");
    await field.press("Enter");
    await expect(field).toHaveAttribute("aria-busy", "true");
    await page.keyboard.press("Tab");
    await expect(field).not.toBeFocused();
  } finally {
    pending.resolve(undefined);
  }
  await expect(batch.getByRole("alert")).toBeVisible();
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect(field).toHaveValue(earlier);
  await expect(batch.getByRole("button", { name: "Apply", exact: true })).toBeEnabled();
  await expect(field).not.toBeFocused();
  await field.press("Enter");
  await expect(field).toHaveValue("Outreach");
  await expect(batch.getByRole("option", { name: /Create project.*Outreach/ })).toBeVisible();
  await field.press("Enter");
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect(field).toHaveValue("Outreach");
  await expect(batch.getByRole("alert")).toHaveCount(0);
});
