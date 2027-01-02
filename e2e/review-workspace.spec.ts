import { chooseOrganization, createOrganization } from "./organization-picker.ts";
import { expect, test, type Page } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { stripPoint } from "./day-strip.ts";
import { startBuiltLoopbackServer } from "./server.ts";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

test("Day and Week grow with the desktop and keep the phone page within its viewport", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo`);
    for (const view of ["Day", "Week"]) {
      await page.setViewportSize({ width: 1920, height: 1200 });
      await button(page, view).click();
      const viewport = page.getByRole("region", { name: `${view} timeline`, exact: true });
      await expect(viewport).toBeVisible();
      expect(await viewport.evaluate((el) => el.clientWidth)).toBeGreaterThan(1250);
      expect(await viewport.evaluate((el) => el.clientHeight)).toBeGreaterThan(760);
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(1200);
      await button(page, "Full width timeline").click();
      expect(await viewport.evaluate((el) => el.clientWidth)).toBeGreaterThan(1700);
      await button(page, "Full width timeline").click();
      if (view === "Week") {
        expect(await page.getByLabel("Jump to time in week").evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(80);
        await page.getByLabel("Jump to time in week").selectOption({ index: 5 });
        expect(await viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      }
      for (const width of [1024, 961, 390, 195]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        if (view === "Day" && width < 960) {
          expect(await viewport.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
        }
        await expect(page.getByTestId("demo-badge")).toBeVisible();
        if (width >= 961) expect(await viewport.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      }
    }
  } finally {
    await server.stop();
  }
});

test("Week keeps project and category badges inside their own interval", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo/week/2026-03-09`);
    const grid = page.getByTestId("week-timeline-grid");
    const badges = grid.getByTestId(/^org-(category|project)-badge$/);
    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(grid.getByTestId("org-category-badge").first()).toBeVisible();
      await expect(grid.getByTestId("org-project-badge").first()).toBeVisible();
      const overlaps = await badges.evaluateAll((elements) => elements.filter((badge) => {
        const card = badge.closest("button")?.getBoundingClientRect();
        const box = badge.getBoundingClientRect();
        return !card || !box.width || !box.height || box.left < card.left || box.right > card.right;
      }).map((badge) => badge.textContent));
      expect(overlaps, `Week badges at ${width}px`).toEqual([]);
    }
  } finally {
    await server.stop();
  }
});

test("day map jumps into the list and direct editing preserves position and privacy", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo`);
    const viewport = page.getByRole("region", { name: "Day timeline" });
    const strip = page.getByRole("slider", { name: "Jump to time" });
    await strip.focus();
    await strip.press("End");
    await strip.press("Enter");
    await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const edit = button(page, "Edit captured interval at 09:00");
    // The keyboard starts on the first capture, not on the whole step the strip widens to.
    await strip.focus();
    await strip.press("Home");
    await expect(strip).toHaveAttribute("aria-valuetext", /^Calendar, 08:30 to 08:45/);
    await strip.press("Enter");
    await expect(page.locator(":focus")).toHaveAccessibleName(/08:30/);
    // Pointing at 09:30 names the interval there before the click jumps to it.
    const point = await stripPoint(page, "08:00", "10:00", 0.75);
    await page.mouse.move(point.x, point.y);
    await expect(page.getByTestId("strip-readout")).toContainText("Code Studio");
    await expect(page.getByTestId("strip-readout")).toContainText("09:00 – 09:55 · 55m");
    await page.mouse.click(point.x, point.y);
    await expect(page.getByRole("button", { name: /Code Studio.*09:00/ })).toBeFocused();
    await expect(edit).toBeInViewport();
    await expect(page.locator('[data-landed="true"]')).toContainText("Code Studio");
    await expect(page.locator('[data-landed="true"]')).toHaveCSS("outline-style", "solid");
    const before = await viewport.boundingBox();
    const offset = await viewport.evaluate((el) => el.scrollTop);
    await edit.click();
    await expect(page.getByRole("dialog", { name: "Entry editor" })).toBeVisible();
    await expect(page.getByLabel("Label", { exact: true })).toHaveValue("Code Studio");
    await expect(page.locator("body")).not.toContainText("interval-partitioner.ts");
    expect(await viewport.boundingBox()).toEqual(before);
    expect(await viewport.evaluate((el) => el.scrollTop)).toBe(offset);
    await page.keyboard.press("Escape");
    await expect(edit).toBeFocused();
  } finally {
    await server.stop();
  }
});

test("new project and category survive saving, reload and private-note-safe editing", async ({ page }) => {
  const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "America/New_York" });
  try {
    await page.goto(`${server.baseUrl}/?date=2026-03-09&device=workstation-alpha&view=week`);
    await button(page, "New entry").click();
    const panel = page.getByTestId("entry-editor-panel");
    await panel.getByLabel("Label").fill("Quarterly planning");
    await panel.getByLabel("Start time").fill("07:00");
    await panel.getByLabel("End time").fill("07:25");
    await panel.getByLabel(/Notes/).fill("Invented planning note");
    for (const [kind, name] of [["project", "Compass"], ["category", "Planning"]] as const) {
      await createOrganization(panel.getByRole("combobox", { name: kind }), name);
      await expect(panel.getByRole("combobox", { name: kind, exact: false })).toHaveValue(name);
    }
    await expect(panel.getByLabel("Label")).toHaveValue("Quarterly planning");
    await expect(panel.getByLabel(/Notes/)).toHaveValue("Invented planning note");
    await expect(panel.getByTestId("editor-duration-preview")).toContainText("25m");
    await button(page, "Save entry").click();
    await expect(panel).toHaveCount(0);
    await page.reload();
    await button(page, "Day").click();
    const saved = page.getByRole("button", { name: /Quarterly planning.*Planning.*Compass.*25m/ });
    await expect(saved).toBeVisible();
    await button(page, "Edit saved entry at 07:00").click();
    await expect(page.locator("body")).not.toContainText("Invented planning note");
    const category = panel.getByLabel("Category", { exact: true });
    await category.fill("Review session");
    await category.press("Enter");
    await expect(category).toHaveAttribute("aria-expanded", "false");
    await expect(panel.getByLabel("Category", { exact: true })).toHaveValue("Review session");
    await button(page, "Save changes").click();
    await page.getByRole("button", { name: /Quarterly planning.*Review session.*Compass.*25m/ }).click();
    await expect(page.getByText("Invented planning note")).toBeVisible();
    await page.reload();
    await button(page, "Edit saved entry at 07:00").click();
    await expect(panel.getByLabel(/Notes/)).toHaveCount(0);
    await chooseOrganization(panel.getByLabel("Project", { exact: true }), "Unassigned");
    const patch = page.waitForRequest((request) => request.method() === "PATCH");
    await button(page, "Save changes").click();
    expect((await patch).postDataJSON()).toEqual({ projectId: null, expectedRevision: expect.any(Number) });
    await expect(panel).toHaveCount(0);
    await page.reload();
    await button(page, "Edit saved entry at 07:00").click();
    await expect(panel.getByLabel("Label")).toHaveValue("Quarterly planning");
    await expect(panel.getByLabel("Project", { exact: true })).toHaveValue("Unassigned");
    await button(page, "Show saved note").click();
    await expect(panel.getByLabel(/Notes/)).toHaveValue("Invented planning note");
  } finally {
    await server.stop();
    await fake.close();
  }
});

test("failed inline creation cannot submit the draft and Escape cancels just the assignment", async ({ page }) => {
  const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "America/New_York" });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server.baseUrl}/day/2026-03-09?device=workstation-alpha`);
    await page.route("**/edits/projects", (route) => route.abort(), { times: 1 });
    await button(page, "New entry").click();
    const panel = page.getByTestId("entry-editor-panel");
    await panel.getByLabel("Label").fill("Draft remains");
    const project = panel.getByLabel("Project", { exact: true });
    await project.fill("Atlas");
    await panel.getByRole("option", { name: /^Create project/ }).click();
    await expect(panel.getByRole("alert")).toBeVisible();
    await expect(button(page, "Save entry")).toBeDisabled();
    await expect(project).toHaveValue("Atlas");
    await project.press("Escape");
    await expect(panel.getByLabel("Label")).toHaveValue("Draft remains");
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await expect(button(page, "Save entry")).toBeEnabled();
    await button(page, "Cancel").click();
    await expect(button(page, "Keep editing")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Discard changes?" })).toHaveCount(0);
    await expect(button(page, "Cancel")).toBeFocused();
    await expect(panel.getByLabel("Label")).toHaveValue("Draft remains");
    await panel.getByLabel("Label").press("Escape");
    await button(page, "Discard changes").click();
    await expect(button(page, "New entry")).toBeFocused();
    await expect(button(page, "Undo last edit")).toBeDisabled();
  } finally {
    await server.stop();
    await fake.close();
  }
});

test("Glow follows the resolved workspace theme and keeps a local tab icon", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${server.baseUrl}/demo`);
    const home = page.getByRole("link", { name: "Daysplice", exact: true });
    await expect(home).toHaveAttribute("href", "/demo");
    const mark = home.locator("img");
    const icon = page.locator('link[rel="icon"]');
    await expect(icon).toHaveAttribute("href", "/assets/daysplice-favicon.svg");
    const tabSize = await icon.evaluate(async (link: HTMLLinkElement) => {
      const image = new Image();
      image.src = link.href;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    expect(tabSize).toEqual([16, 16]);

    async function expectMark(src: string) {
      await expect(mark).toHaveAttribute("src", src);
      await mark.evaluate((image: HTMLImageElement) => image.decode());
      await expect(mark).toHaveCSS("width", "34px");
      await expect(mark).toHaveCSS("height", "34px");
    }
    await expectMark("/assets/daysplice-dark.svg");
    await page.emulateMedia({ colorScheme: "light" });
    await expectMark("/assets/daysplice.svg");
    await button(page, "Appearance").click();
    await expect(button(page, "Glow")).toHaveAttribute("aria-pressed", "true");
    await button(page, "Dark").click();
    await button(page, "Lagoon").click();
    await button(page, "Done").click();
    await button(page, "Week").click();
    await page.reload();
    await expectMark("/assets/daysplice-dark.svg");
    await button(page, "Appearance").click();
    await expect(button(page, "Lagoon")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Custom accent")).toHaveValue("#008575");
    await button(page, "Reset appearance").click();
    await expect(button(page, "Glow")).toHaveAttribute("aria-pressed", "true");
    await button(page, "Done").click();
    await expectMark("/assets/daysplice.svg");
  } finally {
    await server.stop();
  }
});

test("appearance tracks the system, persists custom choices, and resets without leaving reports", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo`);
    const root = page.locator("html");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(root).toHaveAttribute("data-appearance", "light");
    await button(page, "Appearance").click();
    await button(page, "Dark").click();
    await button(page, "Compact").click();
    await button(page, "Warm").click();
    await button(page, "Iris").click();
    await expect(button(page, "Iris")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Custom accent")).toHaveValue("#8653df");
    await page.getByLabel("Custom accent").fill("#182137");
    await button(page, "Done").click();
    await page.reload();
    await expect(root).toHaveAttribute("data-appearance", "dark");
    await expect(root).toHaveAttribute("data-density", "compact");
    await expect(root).toHaveAttribute("data-surface", "warm");
    await button(page, "Reports").click();
    await expect(page.getByTestId("reports-workspace")).toBeVisible();
    await page.getByRole("link", { name: "Time flow" }).click();
    await expect(page.getByTestId("report-sankey-section")).toBeInViewport();
    await button(page, "Appearance").click();
    await expect(page.getByLabel("Custom accent")).toHaveValue("#182137");
    await button(page, "Reset appearance").click();
    await button(page, "Done").click();
    await expect(root).toHaveAttribute("data-appearance", "light");
    await expect(root).toHaveAttribute("data-density", "comfortable");
    await expect(page.getByTestId("report-sankey-canvas")).toBeVisible();
    await expect(page.getByTestId("report-sankey-section")).toBeInViewport();
  } finally {
    await server.stop();
  }
});

for (const view of ["day", "week"]) {
  test(`keep the ${view} editor mounted when refreshing a saved catalog item fails`, async ({ page }) => {
    const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "America/New_York" });
    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=workstation-alpha&view=${view}`);
      await button(page, "New entry").click();
      const panel = page.getByTestId("entry-editor-panel");
      await panel.getByLabel("Label").fill("Keep this draft");
      await panel.getByLabel(/Notes/).fill("Sample private text");
      await panel.getByLabel("Start time").fill("08:13");
      let writes = 0;
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().endsWith("/edits/projects")) writes++;
      });
      const pending = Promise.withResolvers<undefined>();
      await page.route("**/api/v1/edits/timeline?*", async (route) => {
        await pending.promise;
        await route.abort();
      }, { times: 1 });
      try {
        await createOrganization(panel.getByLabel("Project", { exact: true }), "Book club");
        await expect(panel.getByRole("option", { name: /^Create project/ })).toHaveCount(0);
        await expect(panel.getByLabel("Project", { exact: true })).toHaveValue("Book club");
      } finally {
        pending.resolve(undefined);
      }
      await expect(button(page, "Retry refresh")).toBeVisible({ timeout: 2500 });
      await expect(panel.getByLabel("Project", { exact: true })).toBeDisabled();
      await expect(panel.getByLabel("Label")).toHaveValue("Keep this draft");
      await expect(button(page, "Save entry")).toBeDisabled();
      await expect(panel.getByLabel("Project", { exact: true })).toHaveValue("Book club");
      await button(page, "Retry refresh").click();
      await expect(button(page, "Save entry")).toBeEnabled();
      await expect(panel.getByLabel("Label")).toHaveValue("Keep this draft");
      await expect(panel.getByLabel(/Notes/)).toHaveValue("Sample private text");
      await expect(panel.getByLabel("Start time")).toHaveValue(/^08:13/);
      await expect(panel.getByLabel("Project", { exact: true })).toHaveValue("Book club");
      expect(writes).toBe(1);
    } finally {
      await server.stop();
      await fake.close();
    }
  });
}

test("the day strip, coverage chart and primary action meet contrast targets", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo`);
    await button(page, "Appearance").click();
    for (const mode of ["Light", "Dark"]) {
      await button(page, mode).click();
      for (const tone of ["Warm", "Neutral", "Cool"]) {
        await button(page, tone).click();
        const failures = await page.evaluate(() => {
          const probe = document.createElement("span");
          document.body.appendChild(probe);
          const luminance = (name: string) => {
            probe.style.color = `var(--ds-${name})`;
            const rgb = getComputedStyle(probe).color.match(/\d+/g) ?? [];
            return rgb.reduce((sum, part, i) => {
              const c = Number(part) / 255;
              const linear = c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
              return sum + linear * ([0.2126, 0.7152, 0.0722][i] ?? 0);
            }, 0);
          };
          const contrast = (a: number, b: number) =>
            (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          const results: string[] = [];
          if (contrast(luminance("accent-apricot"), luminance("accent-ink")) < 4.5) {
            results.push("primary action text");
          }
          for (const name of ["tool-teal", "tool-iris", "tool-blue", "tool-marigold", "tool-rose", "tool-leaf", "chart-idle", "edge-strong"]) {
            if (!getComputedStyle(document.documentElement).getPropertyValue(`--ds-${name}`)) results.push(name);
            const fg = luminance(name);
            for (const surface of ["surface-slate", "bg-ink"]) {
              const bg = luminance(surface);
              if (contrast(fg, bg) < 3) results.push(name);
            }
          }
          probe.remove();
          return results;
        });
        expect(failures, `${mode} / ${tone}`).toEqual([]);
      }
    }
  } finally {
    await server.stop();
  }
});

test("Escape cannot discard a rule draft while Apply is in flight", async ({ page }) => {
  const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "America/New_York" });
  const response = Promise.withResolvers<undefined>();
  try {
    await page.goto(`${server.baseUrl}/?date=2026-03-09&device=workstation-alpha`);
    await button(page, "Rules").click();
    const panel = page.getByTestId("rules-editor-panel");
    await button(page, "+ Add rule").click();
    const card = panel.getByTestId("rule-card-0");
    await button(page, "Custom range").click();
    await card.getByLabel("Rule name").fill("Review work");
    await card.getByLabel(/Condition 1 field/).selectOption("app");
    await card.getByLabel(/Condition 1 pattern/).fill("Code Studio");
    await chooseOrganization(card.getByLabel("Assign category"), "Development");
    await button(page, "Run dry-run preview").click();
    await expect(panel.getByTestId("rules-preview-results")).toBeVisible();
    await page.route("**/api/v1/edits/rules", async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      await response.promise;
      await route.abort();
    });
    const request = page.waitForRequest((req) => req.method() === "PUT" && req.url().endsWith("/edits/rules"));
    await button(page, "Apply ruleset to all history").click();
    await request;
    await panel.dispatchEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(panel).toBeVisible();
    await expect(button(page, "Close")).toBeDisabled();
    await expect(panel.getByLabel("Preview from")).toBeDisabled();
    await expect(panel.getByLabel("Preview to")).toBeDisabled();
    response.resolve(undefined);
    await expect(panel.getByRole("alert")).toBeVisible();
    await expect(card.getByLabel("Rule name")).toHaveValue("Review work");
    await expect(button(page, "Close")).toBeEnabled();
    await button(page, "Close").click();
    await expect(button(page, "Keep editing")).toBeFocused();
    await button(page, "Discard changes").click();
    await expect(panel).toHaveCount(0);
  } finally {
    response.resolve(undefined);
    await server.stop();
    await fake.close();
  }
});

for (const editing of ["entry", "project"] as const) {
  test(`repeated Escape during a pending ${editing} write keeps the failed draft available`, async ({ page }) => {
    const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
    const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "America/New_York" });
    const response = Promise.withResolvers<undefined>();
    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=workstation-alpha`);
      const entry = editing === "entry";
      await button(page, entry ? "New entry" : "Projects & categories").click();
      const panel = page.getByTestId(entry ? "entry-editor-panel" : "organization-panel");
      const input = panel.getByLabel(entry ? "Label" : "New project name", { exact: true });
      await input.fill("Keep this example");
      const path = `/api/v1/edits/${entry ? "entries" : "projects"}`;
      await page.route(`**${path}`, async (route) => {
        await response.promise;
        await route.abort();
      }, { times: 1 });
      const request = page.waitForRequest((req) => req.method() === "POST" && req.url().endsWith(path));
      await button(page, entry ? "Save entry" : "Add project").click();
      await request;
      if (!entry) await expect(button(page, "Done")).toBeDisabled();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      response.resolve(undefined);
      await expect(panel.getByRole("alert")).toBeVisible();
      await expect(input).toHaveValue("Keep this example");
      await input.press("Escape");
      await expect(button(page, "Keep editing")).toBeFocused();
      await button(page, "Discard changes").click();
      await expect(panel).toHaveCount(0);
      await button(page, entry ? "New entry" : "Projects & categories").click();
      await expect(panel).toBeVisible();
    } finally {
      response.resolve(undefined);
      await server.stop();
      await fake.close();
    }
  });
}

test("report section jumps keep a single history entry for changing filters", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/design`);
    await page.goto(`${server.baseUrl}/demo?view=reports`);
    const links = page.getByRole("navigation", { name: "Report sections" }).getByRole("link");
    await expect(links).toHaveCount(10);
    await expect(links.filter({ hasText: "Narrative" })).toHaveAttribute("href", "#narrative");
    await expect(links.filter({ hasText: "Graph" })).toHaveAttribute("href", "#graph");
    const initialLength = await page.evaluate(() => window.history.length);
    for (const link of await links.all()) {
      const fragment = await link.getAttribute("href");
      if (!fragment) throw new Error("Report section link is missing its target");
      await link.press("Enter");
      await expect(page.locator(fragment)).toBeInViewport();
      expect(new URL(page.url()).hash).toBe(fragment);
    }
    const filter = page.getByLabel("Filter by category");
    await chooseOrganization(filter, "Meeting");
    const selected = await filter.getAttribute("data-value") ?? "";
    expect(selected).toBe("cat-meeting");
    expect(new URL(page.url()).searchParams.get("category")).toBe(selected);
    expect(await page.evaluate(() => window.history.length)).toBe(initialLength);
    await page.goBack();
    await expect(page).toHaveURL(`${server.baseUrl}/design`);
    await page.goForward();
    await expect(filter).toHaveAttribute("data-value", selected);
    await page.reload();
    await expect(filter).toHaveAttribute("data-value", selected);
  } finally {
    await server.stop();
  }
});

test("an inline catalog conflict cannot overwrite an entry changed in another tab", async ({ page }) => {
  const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "America/New_York" });
  const other = await page.context().newPage();
  try {
    const url = `${server.baseUrl}/?date=2026-03-09&device=workstation-alpha`;
    await page.goto(url);
    await button(page, "New entry").click();
    const editor = page.getByTestId("entry-editor-panel");
    await editor.getByLabel("Label").fill("Synthetic work");
    await editor.getByLabel(/Notes/).fill("Earlier example");
    await button(page, "Save entry").click();
    await button(page, "Edit saved entry at 09:00").click();
    await editor.getByLabel("Label").fill("First tab draft");
    await other.goto(url);
    await button(other, "Edit saved entry at 09:00").click();
    await button(other, "Show saved note").click();
    await other.getByLabel(/Notes/).fill("Later example");
    await button(other, "Save changes").click();
    await expect(other.getByTestId("entry-editor-panel")).toHaveCount(0);
    const project = editor.getByLabel("Project", { exact: true });
    await project.fill("Skylark");
    await project.press("Enter");
    await expect(editor.getByRole("alert").filter({ hasText: "changed" })).toBeVisible();
    await expect(project).toBeDisabled();
    await expect(editor.getByRole("listbox")).toHaveCount(0);
    await expect(editor.getByLabel("Label")).toHaveValue("First tab draft");
    await expect(editor).not.toContainText("Later example");
    await expect(button(page, "Save changes")).toBeDisabled();
    await expect(editor.getByRole("alert")).toContainText("changed");
    await button(page, "Cancel").click();
    await button(page, "Discard changes").click();
    await button(page, "Edit saved entry at 09:00").click();
    await button(page, "Show saved note").click();
    await expect(editor.getByLabel(/Notes/)).toHaveValue("Later example");
  } finally {
    await other.close();
    await server.stop();
    await fake.close();
  }
});

test("new entries explain the required label and protect changes on native cancel", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo`);
    await button(page, "New entry").click();
    const dialog = page.getByRole("dialog", { name: "Entry editor" });
    const input = dialog.getByLabel("Label", { exact: true });
    await expect(input).toHaveAccessibleDescription("Enter a label to save this entry.");
    await input.fill("Design");
    await dialog.dispatchEvent("cancel", { cancelable: true });
    await button(page, "Keep editing").click();
    await expect(input).toHaveValue("Design");
    await input.fill("");
    await input.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await server.stop();
  }
});

test("saved appearance applies before the client bundle runs", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.addInitScript(() => localStorage.setItem("daysplice.appearance.v1", JSON.stringify({
      mode: "light", density: "compact", surface: "warm", accent: "#152535",
    })));
    await page.route("**/assets/*.js", (route) => route.request().url().endsWith("/appearance-boot.js") ? route.continue() : route.abort());
    await page.goto(`${server.baseUrl}/demo`);
    await expect(page.locator("#root")).toBeEmpty();
    await expect(page.locator("html")).toHaveAttribute("data-appearance", "light");
    await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
    await expect(page.locator("html")).toHaveAttribute("data-surface", "warm");
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--ds-accent-apricot"))).toBe("#152535");
  } finally {
    await server.stop();
  }
});


test("tool and category colors agree across the strip, rows and Week", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.goto(`${server.baseUrl}/demo`);
    const selector = page.getByRole("combobox", { name: "Color by" });
    const segment = page.getByTestId("day-strip").locator("rect[data-kind]").first();
    const card = page.getByRole("region", { name: "Day timeline" }).locator('[data-kind="active"]').first();
    const tool = await segment.evaluate((el) => getComputedStyle(el).fill);
    await expect(card).toHaveCSS("border-left-color", tool);
    await selector.selectOption("category");
    const category = await segment.evaluate((el) => getComputedStyle(el).fill);
    expect(category).not.toBe(tool);
    await expect(card).toHaveCSS("border-left-color", category);
    await button(page, "Week").click();
    await expect(selector).toHaveValue("category");
    await page.reload();
    await expect(selector).toHaveValue("category");
    const calendar = page.getByTestId("week-timeline-grid").getByRole("button", { name: /Calendar/ }).first();
    await expect(calendar).toHaveCSS("border-left-color", category);
    await selector.selectOption("tool");
    await expect(calendar).toHaveCSS("border-left-color", tool);
  } finally {
    await server.stop();
  }
});

test("leaving Demo keeps shared filters on reload but drops the demo device and date", async ({ page }) => {
  const fake = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: fake.url, reportingTimeZone: "America/New_York" });
  try {
    await page.goto(`${server.baseUrl}/demo?date=2026-03-09&device=workstation-alpha&basis=observed&category=__unassigned__`);
    await button(page, "Exit demo").click();
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    const url = new URL(page.url());
    expect(url.pathname).toBe("/day");
    expect(url.searchParams.has("device")).toBe(false);
    expect(url.searchParams.has("date")).toBe(false);
    await page.reload();
    await expect(button(page, "Observed")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Filter by category")).toHaveAttribute("data-value", "__unassigned__");
  } finally {
    await server.stop();
    await fake.close();
  }
});

for (const [table, canvas] of [
  ["focus-bins-table", "focus-heatmap-canvas"],
  ["focus-daily-table", "daily-focus-lines-canvas"],
] as const) {
  test(`keyboard emphasis survives a ${canvas} theme redraw`, async ({ page }) => {
    const server = await startBuiltLoopbackServer();
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.goto(`${server.baseUrl}/demo?view=reports`);
      await page.getByRole("link", { name: "Focus", exact: true }).click();
      await button(page, "Show focus tables").click();
      const bin = page.getByTestId(table).getByRole("button").first();
      const chart = page.getByTestId(canvas);
      const pixels = () => chart.evaluate(async (el) => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        // The focus marker can move between canvas layers when a cell has no score.
        const layers = Array.from(el.querySelectorAll("canvas"));
        const top = layers.at(-1);
        if (!top || el.dataset["testid"] !== "focus-heatmap-canvas") return top?.toDataURL();
        const visible = document.createElement("canvas");
        visible.width = top.width;
        visible.height = top.height;
        const ctx = visible.getContext("2d");
        for (const layer of layers) ctx?.drawImage(layer, 0, 0);
        // Sample across the first day, including the emphasis borders but not
        // antialiased corners which change when ECharts recreates the layers.
        const firstRowCenter = Math.round(12 + (visible.height - 12 - 28) / 14);
        return ctx?.getImageData(0, firstRowCenter, visible.width, 1).data.join(",");
      });
      await expect(chart.locator("canvas").first()).toBeAttached();
      const baseline = async (colorScheme: "light" | "dark") => {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator("html")).toHaveAttribute("data-appearance", colorScheme);
        await bin.blur();
        const blurred = await pixels();
        await bin.focus();
        const focused = await pixels();
        expect(focused).toBeTruthy();
        expect(focused !== blurred).toBe(true);
        return focused;
      };
      const dark = await baseline("dark");
      const light = await baseline("light");
      expect(dark !== light).toBe(true);
      for (const [colorScheme, expected] of [["dark", dark], ["light", light]] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator("html")).toHaveAttribute("data-appearance", colorScheme);
        await expect.poll(async () => (await pixels()) === expected).toBe(true);
        await expect(bin).toBeFocused();
      }
    } finally {
      await server.stop();
    }
  });
}

test("returning from Week restores the mobile Day page position", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server.baseUrl}/demo`);
    await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 600));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600);
    // Activate the view directly without Playwright scrolling the header into view first.
    await button(page, "Week").evaluate((el: HTMLButtonElement) => el.click());
    await expect(page.getByRole("region", { name: "Week timeline" })).toBeVisible();
    await button(page, "Day").click();
    await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600);
    const laterRow = page.locator("button[aria-expanded]").filter({ hasText: "Docs Reader" }).last();
    await laterRow.evaluate((row) => row.scrollIntoView({ block: "center" }));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
    await laterRow.click();
    await expect(laterRow).toHaveAttribute("aria-expanded", "true");
    await expect(laterRow).toBeInViewport();
  } finally {
    await server.stop();
  }
});

for (const activation of ["click", "unfocused tap"] as const) {
  test(`saving an afternoon correction keeps focus on its mobile Day row after ${activation}`, async ({ page }) => {
    const server = await startBuiltLoopbackServer();
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${server.baseUrl}/demo`);
      const saved = button(page, "Edit saved entry at 14:30");
      const panel = page.getByTestId("entry-editor-panel");
      for (const [trigger, category, action] of [
        [button(page, "Edit captured interval at 14:30"), "Research", "Save entry"],
        [saved, "Meeting", "Save changes"],
      ] as const) {
        await trigger.evaluate((el) => el.scrollIntoView({ block: "center" }));
        const before = await page.evaluate(() => window.scrollY);
        if (activation === "unfocused tap") {
          await trigger.evaluate((el: HTMLButtonElement) => el.blur());
          await trigger.dispatchEvent("click");
          await button(page, "Cancel").click();
          await expect(trigger).toBeFocused();
          await expect(trigger).toBeInViewport();
          await trigger.evaluate((el: HTMLButtonElement) => el.blur());
          await trigger.dispatchEvent("click");
        } else {
          await trigger.click();
        }
        // A label change creates a correction; assignment alone preserves the capture.
        if (action === "Save entry") await panel.getByLabel("Label", { exact: true }).fill("Afternoon review");
        await chooseOrganization(panel.getByLabel("Category", { exact: true }), category);
        await button(page, action).click();
        await expect(panel).toHaveCount(0);
        await expect(saved).toBeFocused();
        await expect(saved).toBeInViewport();
        expect(await page.evaluate(() => window.scrollY)).toBe(before);
      }
    } finally {
      await server.stop();
    }
  });
}

test("phone basis, filters and keyboard selection carry across Daybreak views", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  const upstream: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) upstream.push(request.url());
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem("daysplice.appearance.v1", JSON.stringify({
      accent: "#8040bc", mode: "system", density: "comfortable",
    })));
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
      const select = async (group: RegExp, name: string) => {
        const choice = page.getByRole("group", { name: group }).getByRole("button", { name, exact: true });
        await choice.press("Enter");
        await expect(choice).toHaveAttribute("aria-pressed", "true");
        await expect(choice).toBeFocused();
        await expect(choice).toHaveCSS("outline-style", "solid");
        const selected = await choice.evaluate((el) => getComputedStyle(el).color);
        expect(selected).toBe(await page.getByTestId("demo-badge").evaluate((el) => getComputedStyle(el).color));
        await choice.hover();
        await expect(choice).toHaveCSS("color", selected);
      };
      await select(/^Timeline view$/, "Observed");
      await expect(page.getByRole("button", { name: /Observed active time/ })).toContainText(
        await page.getByTestId("observed-active-total").innerText(),
      );
      await button(page, "Filters").click();
      await chooseOrganization(page.getByLabel("Filter by project"), "Atlas");
      await button(page, "Filters (active)").click();
      await expect(page.getByLabel("Filter by project")).toBeHidden();
      await expect(page.getByTestId("organization-filter-summary")).toBeVisible();
      await expect(page.getByRole("button", { name: /Observed active time/ })).toContainText(
        await page.getByTestId("observed-active-total").innerText(),
      );
      await button(page, "More").press("Enter");
      await expect(page.getByLabel("Device", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(button(page, "More")).toBeFocused();
      await button(page, "More").click();
      await page.setViewportSize({ width: 1024, height: 844 });
      // Month is also visible inside More until the desktop controls mount.
      await expect(page.getByRole("dialog", { name: "More views and tools" })).toHaveCount(0);
      await expect(page.getByRole("group", { name: "Calendar range" })
        .getByRole("button", { name: "Month", exact: true })).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(button(page, "More")).toHaveAttribute("aria-expanded", "false");
      await button(page, "More").click();
      await button(page, "Month").click();
      await expect(page).toHaveURL(/\/demo\/month\/2026-03\?basis=observed&project=proj-atlas$/);
      await expect(button(page, "More")).toHaveAttribute("aria-current", "true");
      await select(/display mode$/, "Table only");
      await button(page, "Reports").click();
      await select(/^Report presentation$/, "Table only");
    }
    expect(upstream).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("phone navigation opens reports and tools at the top from deep in Day", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await page.getByRole("button", { name: /Edited active time/ }).click();
    const offset = await page.evaluate(() => window.scrollY);
    expect(offset).toBeGreaterThan(800);
    for (const tool of ["Projects & categories", "Rules", "Agent approvals"]) {
      await button(page, "More").click();
      await button(page, tool).click();
      if (tool === "Agent approvals") {
        await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
      } else {
        await expect(page.getByRole("dialog").getByRole("heading").first()).toBeInViewport();
        expect(await page.evaluate(() => window.scrollY)).toBe(offset);
      }
      await button(page, tool === "Projects & categories" ? "Done" : "Close").click();
      await expect(button(page, "More")).toBeFocused();
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(offset);
    }
    await button(page, "Reports").click();
    await expect(page.getByRole("heading", { level: 1, name: /Reports/ })).toBeInViewport();
    await button(page, "All sections").click();
    await page.locator("#breakdown").scrollIntoViewIfNeeded();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(800);
    await button(page, "More").click();
    await button(page, "Rules").click();
    const panel = page.getByTestId("rules-editor-panel");
    await expect(panel.getByRole("heading", { name: "Assignment rules" })).toBeInViewport();
    await panel.getByRole("button", { name: "Close", exact: true }).click();
    await expect(button(page, "More")).toBeFocused();
    await button(page, "Day").click();
    await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(offset);
  } finally {
    await server.stop();
  }
});

test("phone navigation leaves room for the final link and yields at high zoom", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await expect(page.getByRole("heading", { name: "Timeline", exact: true })).toBeAttached();
    const nav = page.getByRole("group", { name: "Calendar range" });
    await expect(nav).toHaveCSS("position", "fixed");
    await button(page, "More").press("Enter");
    await button(page, "Close").press("Enter");
    await expect(button(page, "More")).toBeFocused();
    const last = page.getByRole("link", { name: "Design showcase" });
    await last.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(last).toBeFocused();
    expect(await last.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
      await nav.evaluate((el) => el.getBoundingClientRect().top),
    );
    for (const size of [{ width: 390, height: 440 }, { width: 320, height: 844 }]) {
      await page.setViewportSize(size);
      await expect(nav).toHaveCSS("position", "static");
    }
  } finally {
    await server.stop();
  }
});
