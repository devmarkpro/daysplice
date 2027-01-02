import { chooseOrganization, createOrganization } from "./organization-picker.ts";
import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

test("organize unassigned time: prepare a rule from a group, dry run it, apply it and undo it", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const api: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/")) api.push(request.url()); });
  try {
    await page.goto(`${server.baseUrl}/demo/reports/week/2026-03-09`);
    await page.getByRole("button", { name: "Organize unassigned time" }).click();
    await expect(page).toHaveURL(/#organize$/);
    const section = page.locator("#organize");
    const coverage = section.getByTestId("organize-coverage");
    await expect(coverage).toContainText("65%");
    const unassigned = await page.getByTestId("report-unassigned-total").innerText();

    const orbit = section.getByRole("listitem", { name: "Orbit" });
    await expect(orbit).toContainText("Window title contains “Orbit”");
    await orbit.getByRole("button", { name: "Review rule" }).click();
    await expect(orbit.getByRole("status")).toHaveText("Choose a project or a category for this rule first.");
    await expect(orbit.getByRole("combobox", { name: "Project for Orbit" })).toBeFocused();

    await chooseOrganization(orbit.getByRole("combobox", { name: "Project for Orbit" }), "Orbit");
    await orbit.getByRole("button", { name: "Review rule" }).click();
    const rules = page.getByRole("dialog", { name: "Assignment rules" });
    await expect(rules.getByRole("textbox", { name: "Rule name" }).last()).toHaveValue("Title word: Orbit");
    await expect(rules.getByRole("textbox", { name: "Rule name" }).last()).toBeFocused();
    await expect(rules.getByLabel("Preview from")).toHaveValue("2026-03-09");
    await expect(rules.getByLabel("Preview to")).toHaveValue("2026-03-15");

    await rules.getByRole("button", { name: "Run dry-run preview" }).click();
    await expect(rules).toContainText("Title word: Orbit");
    await expect(rules).toContainText("12 project · 0 category · 4h 15m");
    await rules.getByRole("button", { name: "Apply ruleset to all history" }).click();

    await expect(rules).toBeHidden();
    const applied = section.getByTestId("organize-applied");
    await expect(applied).toHaveText(/Rule “Title word: Orbit” applied to all history\./);
    await expect(applied).toBeFocused();
    await expect(coverage).toContainText("73%");
    await expect(section.getByRole("listitem", { name: "Orbit" })).not.toContainText("missing project");
    await expect(page.getByTestId("report-unassigned-total")).not.toHaveText(unassigned);

    await applied.getByRole("button", { name: "Undo" }).click();
    await expect(applied).toBeHidden();
    await expect(coverage).toContainText("65%");
    await expect(section.getByRole("heading", { name: "How much of this time is organized?" })).toBeFocused();
    await expect(page.getByTestId("report-unassigned-total")).toHaveText(unassigned);
    expect(api).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("organize can create a project for a group and carry it into the rule", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/reports/week/2026-03-09#organize`);
    const beacon = page.locator("#organize").getByRole("listitem", { name: "Beacon" });
    await createOrganization(beacon.getByRole("combobox", { name: "Project for Beacon" }), "Beacon");
    await beacon.getByRole("button", { name: "Review rule" }).click();
    const rules = page.getByRole("dialog", { name: "Assignment rules" });
    const prepared = rules.locator('[data-testid^="rule-card-"]').last();
    await expect(prepared.getByRole("textbox", { name: "Rule name" })).toHaveValue("Title word: Beacon");
    await expect(prepared.getByRole("combobox", { name: /project/i })).toHaveValue("Beacon");
  } finally {
    await server.stop();
  }
});

test("organize on a phone keeps every control reachable without sideways scrolling", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server.baseUrl}/demo/reports/week/2026-03-09#organize`);
    const orbit = page.locator("#organize").getByRole("listitem", { name: "Orbit" });
    await expect(orbit).toBeVisible();
    for (const control of [
      orbit.getByRole("combobox", { name: "Project for Orbit" }),
      orbit.getByRole("combobox", { name: "Category for Orbit" }),
      orbit.getByRole("button", { name: "Review rule" }),
      orbit.getByText("Sample captures"),
    ]) {
      const box = await control.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally {
    await server.stop();
  }
});

test("organize asks the demo provider for new names, creates one into a rule and dismisses another", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const api: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/")) api.push(request.url()); });
  try {
    await page.goto(`${server.baseUrl}/demo/reports/week/2026-03-09#organize`);
    const names = page.getByTestId("organize-names");
    await names.getByRole("button", { name: "Suggest names" }).click();
    await expect(names.getByRole("region", { name: "Packet preview" })).toContainText("unassigned groups to name. No durations, sessions or activity times.");
    await expect(names).toContainText("Title word groups weren’t sent.");
    await names.getByRole("button", { name: "Send and get names" }).click();
    await expect(names.getByRole("status")).toHaveText(/names to review on the groups below\./);

    const canvas = page.locator("#organize").getByRole("listitem", { name: "Design Canvas" });
    const category = canvas.getByRole("group", { name: "AI suggests a new category: “Design”" });
    await category.getByRole("button", { name: "Create and review rule" }).click();
    const rules = page.getByRole("dialog", { name: "Assignment rules" });
    const prepared = rules.locator('[data-testid^="rule-card-"]').last();
    await expect(prepared.getByRole("textbox", { name: "Rule name" })).toHaveValue("App: Design Canvas");
    await expect(prepared.getByRole("combobox", { name: /category/i })).toHaveValue("Design");
    // The created category stays even when the person leaves the rule unsaved.
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Discard changes?" }).getByRole("button", { name: "Discard changes" }).click();
    await expect(rules).toBeHidden();
    await expect(category).toBeHidden();

    const chat = page.locator("#organize").getByRole("listitem", { name: "Team Chat" });
    const project = chat.getByRole("group", { name: "AI suggests a new project: “Team updates”" });
    await project.getByRole("button", { name: "Dismiss" }).click();
    await expect(project).toBeHidden();
    await expect(names.getByRole("status")).toHaveText("Dismissed “Team updates”. It won’t come back for this range.");
    expect(api).toEqual([]);
  } finally {
    await server.stop();
  }
});
