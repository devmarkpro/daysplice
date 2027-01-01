import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

test("Demo /settings preserves filters, Back/Forward, dirty-draft protection, themes, and responsive widths with zero API traffic (#115)", async ({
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
    await page.goto(
      `${server.baseUrl}/demo/month/2026-03?device=studio-mini&basis=observed&project=proj-atlas`,
    );
    await expect(page.getByTestId("horizon-rollup-workspace")).toBeVisible();

    // Navigate to Settings via masthead button
    await button(page, "Settings").click();
    await expect(page).toHaveURL(
      /\/demo\/settings\?device=studio-mini&basis=observed&project=proj-atlas$/,
    );
    await expect(page.getByTestId("settings-view")).toBeVisible();
    await expect(page.getByTestId("settings-storage-details")).toBeVisible();

    // Reload directly on /demo/settings and confirm return context survives reload
    await page.reload();
    await expect(page.getByTestId("settings-view")).toBeVisible();

    // Customize appearance (Dark + custom accent) and verify theme updates immediately
    await button(page, "Dark").click();
    await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
    await page.getByLabel("Custom accent").evaluate((el) => {
      const input = el as HTMLInputElement;
      input.value = "#2b7a78";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // Modify Icons & privacy without saving yet
    const fetchOnline = page.getByRole("group", { name: "Fetch icons online" });
    await fetchOnline.getByRole("button", { name: "Off", exact: true }).click();
    await expect(page.getByTestId("settings-dirty-badge")).toBeVisible();

    // Clicking masthead brand link while dirty opens DiscardDialog with Keep editing focused first
    await page.getByRole("link", { name: "Daysplice" }).click();
    await expect(button(page, "Keep editing")).toBeFocused();
    await button(page, "Keep editing").click();
    await expect(page.getByTestId("settings-dirty-badge")).toBeVisible();

    // Pressing browser Back while dirty opens DiscardDialog with Keep editing focused first
    await page.goBack();
    await expect(button(page, "Keep editing")).toBeFocused();
    await expect(page).toHaveURL(
      /\/demo\/settings\?device=studio-mini&basis=observed&project=proj-atlas$/,
    );
    await button(page, "Keep editing").click();
    await expect(page.getByTestId("settings-dirty-badge")).toBeVisible();

    // Save changes in Demo memory
    await button(page, "Save changes").click();
    await expect(page.getByTestId("settings-save-status")).toContainText("Demo icon preferences");
    await expect(page.getByTestId("settings-dirty-badge")).toHaveCount(0);

    // Check zero horizontal overflow across desktop, tablet, phone, and 200% zoom widths in Dark and Light
    for (const theme of ["Dark", "Light"] as const) {
      await button(page, theme).click();
      for (const width of [1440, 1024, 961, 390, 195]) {
        await page.setViewportSize({ width, height: 844 });
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
          `Overflow at ${width}px (${theme})`,
        ).toBe(width);
      }
    }

    // Back to review restores filtered Month view & device cleanly after reload; Back/Forward round-trips
    await page.setViewportSize({ width: 1440, height: 900 });
    await button(page, "← Back to review").click();
    await expect(page).toHaveURL(
      /\/demo\/month\/2026-03\?device=studio-mini&basis=observed&project=proj-atlas$/,
    );
    await expect(page.getByTestId("horizon-rollup-workspace")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(
      /\/demo\/settings\?device=studio-mini&basis=observed&project=proj-atlas$/,
    );
    await expect(page.getByTestId("settings-view")).toBeVisible();
    await expect(
      page
        .getByRole("group", { name: "Fetch icons online" })
        .getByRole("button", { name: "Off", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    await page.goForward();
    await expect(page).toHaveURL(
      /\/demo\/month\/2026-03\?device=studio-mini&basis=observed&project=proj-atlas$/,
    );
    await expect(page.getByTestId("horizon-rollup-workspace")).toBeVisible();

    // Phone More menu reaches Settings cleanly
    await page.setViewportSize({ width: 390, height: 844 });
    await button(page, "More").click();
    await button(page, "Settings").click();
    await expect(page.getByTestId("settings-view")).toBeVisible();

    // Legacy ?view=settings link normalizes cleanly
    await page.goto(`${server.baseUrl}/demo?view=settings&category=cat-development`);
    await expect(page).toHaveURL(/\/demo\/settings\?category=cat-development$/);
    await expect(page.getByTestId("settings-view")).toBeVisible();

    expect(apiRequests).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("Live /settings works without ActivityWatch, persists to 0600 config.json across restart, and never exposes secrets (#115)", async ({
  page,
}) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-e2e-settings-"));
  const configPath = path.join(dataDir, "config.json");
  const awSecret = "e2e-settings-aw-secret-404";

  fs.writeFileSync(
    configPath,
    JSON.stringify(
      {
        reportingTimeZone: "Europe/Amsterdam",
        activityWatchApiKey: awSecret,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );

  // Point ActivityWatch to a closed loopback port so ActivityWatch is intentionally offline
  const firstServer = await startBuiltLoopbackServer({
    dataDir,
    activityWatchUrl: "http://127.0.0.1:1",
    reportingTimeZone: "Europe/Amsterdam",
  });
  let secondServer: Awaited<ReturnType<typeof startBuiltLoopbackServer>> | null = null;

  try {
    await page.goto(`${firstServer.baseUrl}/settings`);
    await expect(page.getByTestId("settings-view")).toBeVisible();
    await expect(page.getByTestId("settings-storage-details")).toContainText("Europe/Amsterdam");
    await expect(page.getByTestId("settings-storage-details")).toContainText("0600 owner-only");
    await expect(page.getByTestId("settings-storage-details")).toContainText(firstServer.baseUrl);
    await expect(page.locator("body")).not.toContainText(awSecret);

    // Concurrent CLI edit while Settings tab is open: set icons.fetchOnline=false on disk,
    // then change ONLY icons.source to DuckDuckGo in browser -> partial PATCH must preserve BOTH!
    const { updateLocalConfigFile } = await import("../src/server/configStore.ts");
    updateLocalConfigFile(configPath, (existing) => ({
      ...existing,
      icons: { ...existing.icons, fetchOnline: false },
    }));
    await page
      .getByRole("group", { name: "Icon source" })
      .getByRole("button", { name: "DuckDuckGo", exact: true })
      .click();
    await button(page, "Save changes").click();
    await expect(page.getByTestId("settings-save-status")).toContainText("Saved icon preferences");
    await expect(
      page
        .getByRole("group", { name: "Fetch icons online" })
        .getByRole("button", { name: "Off", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    // Verify 0600 config.json persisted with original secret AND both icon edits intact
    if (process.platform !== "win32") {
      expect(fs.statSync(configPath).mode & 0o777).toBe(0o600);
    }
    const disk = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
      activityWatchApiKey: string;
      icons: { fetchOnline: boolean; source: string };
    };
    expect(disk.activityWatchApiKey).toBe(awSecret);
    expect(disk.icons.fetchOnline).toBe(false);
    expect(disk.icons.source).toBe("duckduckgo");

    // Restart server against the exact same dataDir and verify persisted setting loads back
    await firstServer.stop();
    secondServer = await startBuiltLoopbackServer({
      dataDir,
      activityWatchUrl: "http://127.0.0.1:1",
      reportingTimeZone: "Europe/Amsterdam",
    });

    await page.goto(`${secondServer.baseUrl}/settings`);
    await expect(
      page
        .getByRole("group", { name: "Fetch icons online" })
        .getByRole("button", { name: "Off", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("body")).not.toContainText(awSecret);
  } finally {
    await firstServer.stop().catch(() => undefined);
    if (secondServer !== null) {
      await secondServer.stop().catch(() => undefined);
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
