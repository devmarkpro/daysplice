import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createFakeAiCliExecutable } from "../tests/helpers/fakeAiCli.ts";
import { startBuiltLoopbackServer } from "./server.ts";

async function assertZeroOverflowAtWidths(page: Page, widths: readonly number[]): Promise<void> {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `Unexpected horizontal overflow at ${String(width)}px`).toBeLessThanOrEqual(1);
  }
}

test("Demo /settings renders labeled Demo provider, tests locally, and stays overflow-free across themes and widths with zero API requests (#105)", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const apiRequests: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/")) {
      apiRequests.push(req.url());
    }
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.baseUrl}/demo/settings`);
    await expect(page.getByTestId("ai-providers-section")).toBeVisible();
    await expect(page.getByTestId("ai-demo-provider-notice")).toBeVisible();
    await expect(page.getByTestId("ai-provider-card-demo")).toBeVisible();

    // Master switch starts OFF
    const aiToggle = page.getByRole("group", { name: "Enable local AI features" });
    await expect(aiToggle.getByRole("button", { name: "Off", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Toggle ON, change Demo model/effort, verify unsaved navigation guard, save in memory, and run synthetic Demo Test connection
    await aiToggle.getByRole("button", { name: "On", exact: true }).click();
    await page.locator("#ai-model-demo").selectOption("demo-fast");
    await page.locator("#ai-effort-demo").selectOption("high");
    await expect(page.getByTestId("ai-providers-dirty-badge")).toBeVisible();

    // Attempting to navigate away while AI settings are dirty opens DiscardDialog with Keep editing focused
    await page.getByRole("link", { name: "Daysplice" }).click();
    await expect(page.getByRole("button", { name: "Keep editing", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Keep editing", exact: true }).click();
    await expect(page.getByTestId("ai-providers-dirty-badge")).toBeVisible();

    await page.getByRole("button", { name: "Save AI settings", exact: true }).click();
    await expect(page.getByTestId("ai-providers-save-status")).toBeVisible();
    await expect(page.locator("#ai-model-demo")).toHaveValue("demo-fast");

    await page
      .getByTestId("ai-provider-card-demo")
      .getByRole("button", { name: "Test connection", exact: true })
      .click();
    await expect(page.getByTestId("ai-provider-test-ok-demo")).toBeVisible();

    // Light, dark, and custom accent responsive checks
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await page.getByLabel("Custom accent").evaluate((el) => {
      const input = el as HTMLInputElement;
      input.value = "#2b7a78";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);

    expect(apiRequests).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("Live /settings detects Fake CLI providers from 0600 config.json, persists preferences across reload, and runs synthetic Test connection (#105)", async ({
  page,
}) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-e2e-ai-"));
  const dataDir = path.join(tempRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const claudeExe = createFakeAiCliExecutable(tempRoot, "fake-claude", {
    provider: "claude",
    scenario: "ok",
    version: "2.1.358",
  });
  const codexExe = createFakeAiCliExecutable(tempRoot, "fake-codex", {
    provider: "codex",
    scenario: "auth-error",
    version: "0.180.0",
  });

  const configPath = path.join(dataDir, "config.json");
  fs.writeFileSync(
    configPath,
    `${JSON.stringify(
      {
        reportingTimeZone: "UTC",
        ai: {
          providers: {
            claude: { executablePath: claudeExe },
            codex: { executablePath: codexExe },
          },
        },
      },
      null,
      2,
    )}\n`,
    { encoding: "utf8", mode: 0o600 },
  );

  const server = await startBuiltLoopbackServer({ dataDir });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.baseUrl}/settings`);
    await expect(page.getByTestId("ai-providers-section")).toBeVisible();
    await expect(page.getByTestId("ai-provider-status-claude")).toHaveText("Ready");
    await expect(page.getByTestId("ai-provider-status-codex")).toHaveText("Ready");

    // Enable AI, pick Claude Code + sonnet + high, save, and reload to verify persistence
    const aiToggle = page.getByRole("group", { name: "Enable local AI features" });
    await aiToggle.getByRole("button", { name: "On", exact: true }).click();
    await page
      .getByTestId("ai-provider-card-claude")
      .getByRole("button", { name: "Use provider", exact: true })
      .click();
    await page.locator("#ai-model-claude").selectOption("sonnet");
    await page.locator("#ai-effort-claude").selectOption("high");
    await page.getByRole("button", { name: "Save AI settings", exact: true }).click();
    await expect(page.getByTestId("ai-providers-save-status")).toBeVisible();

    await page.reload();
    await expect(page.getByTestId("ai-providers-section")).toBeVisible();
    await expect(
      page
        .getByRole("group", { name: "Enable local AI features" })
        .getByRole("button", { name: "On", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#ai-model-claude")).toHaveValue("sonnet");
    await expect(page.locator("#ai-effort-claude")).toHaveValue("high");

    // Run synthetic ping on ready Claude Fake CLI -> OK
    await page
      .getByTestId("ai-provider-card-claude")
      .getByRole("button", { name: "Test connection", exact: true })
      .click();
    await expect(page.getByTestId("ai-provider-test-ok-claude")).toBeVisible();

    // Run synthetic ping on auth-error Codex Fake CLI -> actionable not-authenticated error
    await page
      .getByTestId("ai-provider-card-codex")
      .getByRole("button", { name: "Test connection", exact: true })
      .click();
    await expect(page.getByTestId("ai-provider-test-error-codex")).toContainText(
      "not-authenticated",
    );

    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await page.getByLabel("Custom accent").evaluate((el) => {
      const input = el as HTMLInputElement;
      input.value = "#2b7a78";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
  } finally {
    await server.stop();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
