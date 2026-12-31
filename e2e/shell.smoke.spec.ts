import { expect, test } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

test("built single-process loopback server checks health without ActivityWatch, explains unavailable upstream, and switches to Demo cleanly", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const pageErrors: string[] = [];

  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  try {
    const healthResponsePromise = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/v1/health") && response.request().method() === "GET",
    );

    const pageResponse = await page.goto(server.baseUrl);
    expect(pageResponse?.headers()["cache-control"]).toBe("no-store");

    // Verify top-level navigation establishes an HttpOnly UI session invisible to document.cookie
    // and that mutations without the bound CSRF token are rejected even from the same-origin page
    const sessionProbe = await page.evaluate(async () => {
      const visibleCookies = document.cookie;
      const sessionRes = await fetch("/api/v1/session", { credentials: "same-origin" });
      const sessionJson = (await sessionRes.json()) as {
        readonly authenticated?: boolean;
        readonly csrfToken?: string;
      };
      const missingCsrfRes = await fetch("/api/v1/edits/entries", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: "workstation-alpha",
          label: "Blocked without CSRF",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T13:15:00.000Z",
        }),
      });
      return {
        visibleCookies,
        sessionStatus: sessionRes.status,
        authenticated: sessionJson.authenticated,
        hasCsrfToken: typeof sessionJson.csrfToken === "string" && sessionJson.csrfToken.length >= 16,
        missingCsrfStatus: missingCsrfRes.status,
      };
    });
    expect(sessionProbe.visibleCookies).not.toContain("daysplice_ui_session");
    expect(sessionProbe.sessionStatus).toBe(200);
    expect(sessionProbe.authenticated).toBe(true);
    expect(sessionProbe.hasCsrfToken).toBe(true);
    expect(sessionProbe.missingCsrfStatus).toBe(401);

    const healthResponse = await healthResponsePromise;
    expect(healthResponse.status()).toBe(200);
    expect(healthResponse.headers()["cache-control"]).toBe("no-store");

    await expect(page.getByRole("link", { name: "Daysplice" })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "ActivityWatch is unavailable" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry connection" })).toBeVisible();

    await expect(page.getByRole("group", { name: "Data source mode" })).toHaveCount(0);
    // Switching to Demo mode renders labeled synthetic activity without contacting ActivityWatch
    const demoButton = page.getByRole("button", { name: "Open Demo mode" });
    await demoButton.focus();
    await expect(demoButton).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(page.getByTestId("demo-badge")).toContainText("Demo");
    await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");

    await expect(page).toHaveURL(`${server.baseUrl}/demo/day`);
    await page.reload();
    await expect(page.getByTestId("demo-badge")).toBeVisible();
    // Verify no horizontal overflow at narrow effective width (390px at 200% zoom = 195px)
    await page.setViewportSize({ width: 195, height: 640 });
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasOverflow).toBe(false);

    await page.getByRole("button", { name: "Exit demo" }).click();
    await expect(page).toHaveURL(`${server.baseUrl}/day`);
    await expect(page.getByTestId("demo-badge")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "ActivityWatch is unavailable" })).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    const exitCode = await server.stop();
    expect(exitCode).toBe(0);
  }
});
