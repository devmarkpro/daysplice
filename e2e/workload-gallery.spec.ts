import { chooseOrganization } from "./organization-picker.ts";
import { expect, test, type Page } from "@playwright/test";
import { createServer } from "vite";
import { startBuiltLoopbackServer } from "./server.ts";

async function blockServiceRequests(page: Page, origin: string) {
  const unexpected: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith("/api/")) return route.continue();
    unexpected.push(url.pathname);
    return route.abort();
  });
  return unexpected;
}

test("copied gallery links open only the synthetic showcase in the built app", async ({ page }) => {
  const server = await startBuiltLoopbackServer();
  try {
    const unexpected = await blockServiceRequests(page, server.baseUrl);
    for (const path of ["/design/controls", "/design/controls/"]) {
      await page.goto(`${server.baseUrl}${path}?sample=quiet`);
      await expect(page.getByText("Synthetic data")).toBeVisible();
      await expect(page.getByText("Daybreak controls")).toHaveCount(0);
    }
    expect(unexpected).toEqual([]);
  } finally {
    await server.stop();
  }
});

// No Vite project config: the gallery test has neither the API proxy nor bootstrap hooks.
const gallery = test.extend<{ origin: string }>({
  origin: async ({ page }, use) => {
    const server = await createServer({
      configFile: false,
      server: { host: "127.0.0.1", port: 0, hmr: false },
      logLevel: "error",
    });
    try {
      await server.listen();
      const address = server.httpServer?.address();
      if (!address || typeof address === "string") throw new Error("Missing local gallery port");
      const origin = `http://127.0.0.1:${address.port}`;
      const requests = await blockServiceRequests(page, origin);
      await page.addInitScript(() => localStorage.setItem("daysplice.appearance.v1", JSON.stringify({
        mode: "system", density: "compact", accent: "#8040bc",
      })));
      await use(origin);
      expect(requests).toEqual([]);
    } finally {
      await server.close();
    }
  },
});

gallery("working examples stay local through edits, view changes and reset", async ({ page, origin }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto(`${origin}/design/controls?sample=unknown`);
  const basis = page.getByRole("button", { name: "Observed", exact: true });
  await basis.press("Enter");
  await expect(basis).toBeFocused();
  await expect(basis).toHaveAttribute("aria-pressed", "true");
  await expect(basis).toHaveCSS("outline-style", "solid");
  await expect(basis).toHaveCSS("transition-duration", "0s");
  await expect(basis).toHaveCSS("color", "rgb(120, 60, 177)");
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await page.getByRole("link", { name: /Quiet day/ }).press("Enter");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(page.getByTestId("demo-badge")).toContainText("Quiet day");
  await expect(button("Exit demo")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Edit captured interval at/ })).toHaveCount(3);
  await button("Edit captured interval at 09:00").click();
  await page.getByLabel("Label", { exact: true }).fill("Temporary example edit");
  await button("Save entry").click();
  await expect(page.getByRole("button", { name: /Temporary example edit/ }).first()).toBeVisible();
  await button("Reports").click();
  await expect(page.locator("#insights")).toBeVisible();
  await expect(page).toHaveURL(`${origin}/design/controls?sample=quiet`);
  await page.locator('a[href="#patterns"]').click();
  await expect(page.locator("#patterns")).toBeVisible();
  await button("Review").click();
  await expect(page).toHaveURL(`${origin}/design/controls?sample=quiet`);
  await page.reload();
  await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Temporary example edit");
  await page.getByRole("link", { name: "Gallery · Quiet day" }).click();
  await expect(page.getByRole("heading", { name: "Daybreak controls" })).toBeVisible();
});

gallery("samples ignore workspace filters and open the intended catalog and assignments", async ({ page, origin }) => {
  await page.goto(`${origin}/design/controls?sample=catalog&basis=observed&project=proj-atlas`);
  await expect(page.getByRole("button", { name: "Edited", exact: true })).toHaveAttribute("aria-pressed", "true");
  const project = page.getByLabel("Filter by project");
  await expect(project).toHaveValue("All projects");
  await project.click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(204);
  await project.fill("planning · 19");
  const results = page.getByRole("listbox").getByRole("option");
  await expect(results).toHaveCount(10);
  await project.press("ArrowUp");
  await expect(results.last()).toBeInViewport();
  await project.press("Enter");
  await expect(project).toHaveValue("Studio planning · 199");
  await expect(project).toHaveAttribute("data-value", "lab-198");
  await page.goto(`${origin}/design/controls?sample=unassigned`);
  await expect(page.getByTestId("sidebar-categories-card")).toContainText("Unassigned");
  await expect(page.getByTestId("edited-active-total")).toHaveText("4h");
  await page.goto(`${origin}/design/controls?sample=session`);
  await expect(page.getByRole("region", { name: "Day sessions" })).toContainText("480 captures");
  await expect(page.getByTestId("edited-active-total")).toHaveText("32m");
  await page.getByRole("button", { name: /480 captures/ }).click();
  const jump = page.getByRole("spinbutton", { name: "Interval page" });
  await jump.fill("30");
  await jump.press("Enter");
  await expect(page.getByRole("region", { name: "Interval details" })).toContainText("09:31:56");
  await expect(jump).toBeFocused();
});

gallery("quick switches stay bounded and preserve the original Day and Week evidence", async ({ page, origin }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/design/controls?sample=switches`);
  const action = (name: string) => page.getByRole("button", { name, exact: true });
  await action("Filters").click();
  await page.getByRole("combobox", { name: "Color by", exact: true }).selectOption("category");
  await action("Filters").click();
  await page.getByRole("button", { name: /480 captures/ }).click();
  const group = page.getByTestId("session-flicker-group");
  const switches = group.getByRole("group");
  const open = action("Show 480");
  await expect(group).toContainText("09:00:00.000 – 09:02:00.000");
  await expect(group).toContainText("Code Studio, Notebook, Terminal +1 more");
  await expect(group).toContainText("2m");
  await expect(switches).toHaveCount(0);
  await open.press("Enter");
  await expect(switches).toHaveCount(8);
  await expect(switches.first()).toContainText("250 ms");
  const pager = group.getByRole("navigation", { name: "Switch pages" });
  await pager.getByRole("button", { name: "Next" }).press("Enter");
  await expect(pager).toContainText("9–16 of 480");
  const jump = pager.getByRole("spinbutton");
  await jump.fill("61");
  await jump.press("Enter");
  await expect(pager).toContainText("9–16 of 480");
  await jump.press("Escape");
  await expect(jump).toHaveValue("2");
  await jump.fill("60");
  await jump.press("Enter");
  await expect(jump).toBeFocused();
  await expect(pager).toContainText("473–480 of 480");
  await expect(switches.last()).toContainText("09:01:59.750");
  const plan = page.getByTestId("session-batch-assign");
  await expect(plan).toContainText("480 active captures");
  const edit = switches.last().getByRole("button", { name: "Edit" });
  expect(await edit.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  await edit.press("Enter");
  await expect(page.getByTestId("entry-editor-panel")).toContainText("09:01:59.750");
  await action("Cancel").click();
  await expect(edit).toBeFocused();
  await expect(switches.last()).toContainText("Meeting");
  await edit.press("Enter");
  const editor = page.getByTestId("entry-editor-panel");
  await chooseOrganization(editor.getByLabel("Category", { exact: true }), "Research");
  await action("Save entry").click();
  await expect(switches.last()).toContainText("Research");
  await expect(jump).toHaveValue("60");
  await action("Hide switches").click();
  await expect(switches).toHaveCount(0);
  await expect(page.getByTestId("edited-active-total")).toHaveText("2m");
  await expect(plan).toContainText("480 active captures");
  await action("Observed").click();
  await action("Week").click();
  await page.getByRole("region", { name: "Week overview" }).getByRole("button", { name: /Mon, Mar 9.*09:00/ }).first().click();
  await open.press("Enter");
  await jump.fill("60");
  await jump.press("Enter");
  await expect(switches).toHaveCount(8);
  await expect(switches.last()).toContainText("09:01:59.750");
  await expect(switches.last()).toContainText("Meeting");
  await expect(group.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Synthetic window detail");
  await switches.last().getByRole("button", { name: "Inspect" }).press("Enter");
  await expect(page.getByTestId("week-timeline-grid")).toBeVisible();
  await expect(page.getByTestId("week-selection-inspector")).toContainText("Calendar");
});

gallery("review queue separates tiny seams and finds repeated assignments without auto-applying", async ({ page, origin }) => {
  const action = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto(`${origin}/design/controls?sample=fragmented`);
  await action("Find time").click();
  await action("Review queue").click();
  const queue = page.getByRole("region", { name: "Review queue" });
  await queue.getByRole("button", { name: /One-millisecond gaps/ }).click();
  await expect(queue.getByRole("listitem")).toHaveCount(6);
  await expect(queue.getByRole("listitem").first()).toContainText("1 ms");
  await page.goto(`${origin}/design/controls?sample=session`);
  await page.getByRole("button", { name: /480 captures/ }).click();
  const plan = page.getByTestId("session-batch-assign");
  await chooseOrganization(plan.getByLabel(/Batch category/), "Research");
  await plan.getByRole("button", { name: "Apply" }).click();
  await expect(action("Undo last edit")).toBeEnabled();
  await action("Find time").click();
  await action("Review queue").click();
  await queue.getByRole("button", { name: /Repeated assignments/ }).click();
  await expect(queue.getByRole("listitem").first()).toContainText("Research");
  await page.keyboard.press("Escape");
  await action("Undo last edit").click();
  await expect(action("Undo last edit")).toBeDisabled();
});

gallery("phone examples show long labels, dense activity and recoverable failures", async ({ page, origin }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto(`${origin}/design/controls`);
  await page.getByRole("link", { name: /Long labels/ }).click();
  await expect(page.getByRole("region", { name: "Day timeline" })).toContainText("設計レビュー");
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 32 } });
  const navigation = page.getByRole("group", { name: "Calendar range" });
  await expect(navigation).toHaveCSS("position", "fixed");
  expect(await navigation.evaluate((node) => parseFloat(getComputedStyle(node).paddingBottom))).toBeGreaterThanOrEqual(32);
  await button("More").press("Enter");
  await page.keyboard.press("Escape");
  await expect(button("More")).toBeFocused();
  expect(await button("More").evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(844 - 32);
  await page.evaluate(() => document.documentElement.style.setProperty("--ds-text-body-size", "24px"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator("body")).not.toContainText("Synthetic window detail");
  await page.goto(`${origin}/design/controls?sample=fragmented`);
  const sessions = page.getByRole("region", { name: "Day sessions" });
  await expect(sessions.getByRole("listitem").first()).toBeInViewport({ ratio: 1 });
  await page.goto(`${origin}/design/controls?sample=dense`);
  await expect(page.getByTestId("edited-active-total")).toHaveText("8h 20m");
  await page.goto(`${origin}/design/controls?sample=week`);
  await expect(page.getByRole("button", { name: "Week", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.goto(`${origin}/design/controls?sample=empty`);
  await expect(page.getByText("No activity recorded")).toBeVisible();
  await button("Find time").click();
  await button("Review queue").click();
  await expect(page.getByRole("region", { name: "Review queue" })).toContainText("No matching intervals to review");
  await page.keyboard.press("Escape");
  await page.goto(`${origin}/design/controls?sample=partial`);
  await expect(page.getByText(/Partial coverage:/)).toBeVisible();
  await page.goto(`${origin}/design/controls?sample=offline`);
  await expect(page.getByRole("alert")).toContainText("Unable to load activity");
  await button("Retry connection").press("Enter");
  await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Unable to load activity");
});
