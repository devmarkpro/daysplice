import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

test("built single-process loopback shell renders and checks health without ActivityWatch", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  try {
    const healthResponsePromise = page.waitForResponse(
      (response) => response.url().endsWith("/api/v1/health") && response.request().method() === "GET",
    );

    const pageResponse = await page.goto(server.baseUrl);
    expect(pageResponse?.headers()["cache-control"]).toBe("no-store");

    const healthResponse = await healthResponsePromise;
    expect(healthResponse.status()).toBe(200);
    expect(healthResponse.headers()["cache-control"]).toBe("no-store");

    await expect(page.getByRole("heading", { name: "Daysplice", level: 1 })).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Ready");
    await expect(page.getByText("v1.0")).toBeVisible();
    await expect(page.getByText("UTC")).toBeVisible();
    await expect(page.getByText("Not contacted")).toBeVisible();

    const refreshButton = page.getByRole("button", { name: "Refresh status" });
    await refreshButton.focus();
    await expect(refreshButton).toBeFocused();

    const refreshResponsePromise = page.waitForResponse(
      (response) => response.url().endsWith("/api/v1/health") && response.request().method() === "GET",
    );
    await page.keyboard.press("Enter");
    const refreshResponse = await refreshResponsePromise;
    expect(refreshResponse.status()).toBe(200);
    expect(refreshResponse.headers()["cache-control"]).toBe("no-store");
    await expect(page.getByRole("status")).toHaveText("Ready");

    // Verify no horizontal overflow at narrow effective width (390px at 200% zoom = 195px)
    await page.setViewportSize({ width: 195, height: 640 });
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasOverflow).toBe(false);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally {
    const exitCode = await server.stop();
    expect(exitCode).toBe(0);
  }
});
