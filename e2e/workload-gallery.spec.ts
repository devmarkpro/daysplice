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
  await expect(project).toHaveValue("");
  await expect(project.locator("option")).toHaveCount(204);
  await page.goto(`${origin}/design/controls?sample=unassigned`);
  await expect(page.getByTestId("sidebar-categories-card")).toContainText("Unassigned");
  await expect(page.getByTestId("edited-active-total")).toHaveText("4h");
  await page.goto(`${origin}/design/controls?sample=session`);
  await expect(page.getByRole("region", { name: "Day sessions" })).toContainText("480 captures");
  await expect(page.getByTestId("edited-active-total")).toHaveText("32m");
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
  await page.goto(`${origin}/design/controls?sample=partial`);
  await expect(page.getByText(/Partial coverage:/)).toBeVisible();
  await page.goto(`${origin}/design/controls?sample=offline`);
  await expect(page.getByRole("alert")).toContainText("Unable to load activity");
  await button("Retry connection").press("Enter");
  await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Unable to load activity");
});
