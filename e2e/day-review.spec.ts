import { expect, test } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("demo mode works end-to-end by keyboard without contacting ActivityWatch or any API route", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const unexpectedRequests: string[] = [];
  const pageErrors: string[] = [];

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin === server.baseUrl &&
      (url.pathname === "/demo" || url.pathname === "/" || url.pathname.startsWith("/assets/"))
    ) {
      await route.continue();
      return;
    }
    unexpectedRequests.push(`${route.request().method()} ${url.pathname}`);
    await route.abort();
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  try {
    await page.goto(`${server.baseUrl}/demo`);

    await expect(page.getByTestId("demo-badge")).toContainText("Demo");
    await expect(page.getByRole("heading", { name: "Monday, March 9, 2026" })).toBeVisible();
    await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");

    // Private titles stay hidden in the DOM before expanding cards
    await expect(page.locator("body")).not.toContainText("Private note - household budget outline");
    await expect(page.locator("body")).not.toContainText("interval-partitioner.ts");

    // Expand merged same-app card by keyboard (Enter) to reveal both source documents
    const codeStudioCard = page
      .getByRole("button", { name: /Code Studio.*2 windows/ })
      .first();
    await codeStudioCard.focus();
    await expect(codeStudioCard).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(codeStudioCard).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText(/interval-partitioner\.ts/)).toBeVisible();
    await expect(page.getByText(/interval-partitioner\.test\.ts/)).toBeVisible();

    // Collapse by Space
    await page.keyboard.press("Space");
    await expect(codeStudioCard).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("body")).not.toContainText("interval-partitioner.ts");

    // Navigate to Tuesday -> Wednesday (midnight continuation) by keyboard
    const nextDay = page.getByRole("button", { name: "Next day" });
    await nextDay.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Tuesday, March 10, 2026" })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Wednesday, March 11, 2026" })).toBeVisible();

    const midnightCard = page
      .getByRole("button", { name: /Code Studio.*Continues from previous day.*10m/ })
      .first();
    await midnightCard.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText(/midnight-crossing-patch\.ts/)).toBeVisible();

    // Switch device to studio-mini (no idle watcher) on 2026-03-10 -> 0m active, expandable Unknown
    await page.getByRole("button", { name: "Previous day", exact: true }).click();
    await page.getByRole("combobox", { name: "Device" }).selectOption("studio-mini");
    await expect(page.getByTestId("observed-active-total")).toHaveText("0m");
    await expect(page.getByText(/Idle watcher missing for this device/)).toBeVisible();
    const miniUnknown = page.getByRole("button", { name: /Unknown.*No idle status.*45m/ });
    await miniUnknown.click();
    await expect(page.getByText(/Foundry - Lab Mini Summary/)).toBeVisible();

    // Navigate to empty Sunday on workstation-alpha
    await page.getByRole("combobox", { name: "Device" }).selectOption("workstation-alpha");
    await page.getByLabel("Select date").fill("2026-03-15");
    await expect(page.getByRole("heading", { name: "No activity recorded" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Previous day" })).toBeEnabled();

    expect(unexpectedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

test("live mode against fake ActivityWatch verifies read-only traffic, midnight crossing, private titles, incomplete coverage, errors, and browser timezone invariance", async ({
  browser,
}) => {
  const configuredClientKey = "synthetic-client-key-8841";
  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    requiredApiKey: configuredClientKey,
  });

  try {
    const server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "America/New_York",
      activityWatchApiKey: configuredClientKey,
    });

    try {
      // 1. Live review in America/Los_Angeles browser timezone against America/New_York service
      const laContext = await browser.newContext({
        locale: "en-US",
        timezoneId: "America/Los_Angeles",
        colorScheme: "dark",
        viewport: { width: 1440, height: 900 },
      });
      const page = await laContext.newPage();

      await page.goto(`${server.baseUrl}/?date=2026-03-09`);
      await expect(page.getByRole("heading", { name: "Monday, March 9, 2026" })).toBeVisible();
      // Switch from default device (laptop-bravo, 35m) to workstation-alpha (6h 20m)
      await expect(page.getByTestId("observed-active-total")).toHaveText("35m");
      await page.getByRole("combobox", { name: "Device" }).selectOption("workstation-alpha");
      await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");
      await expect(page.getByText("Reporting timezone: America/New_York")).toBeVisible();

      // Private title hidden before expand, revealed as plain text after expand
      await expect(page.locator("body")).not.toContainText(
        "Private note - household budget outline",
      );
      const notebookCard = page.getByRole("button", { name: /Notebook.*15m/ }).first();
      await notebookCard.click();
      await expect(page.getByText(/Private note - household budget outline/)).toBeVisible();

      // Several documents: two touching Code Studio windows merge into one unbroken 55m card (09:00-09:55),
      // excluding simultaneous laptop-bravo activity (09:10-09:30 Web Browser and 09:30-09:45 Notebook)
      const timelineRegion = page.getByRole("region", { name: "Day timeline" });
      await expect(timelineRegion.locator(":scope > ul > li")).toHaveCount(23);
      const mergedCard = page.getByRole("button", {
        name: /Code Studio.*2 windows.*09:00 – 09:55.*55m/,
      });
      await mergedCard.click();
      await expect(page.getByText(/interval-partitioner\.ts/)).toBeVisible();
      await expect(page.getByText(/interval-partitioner\.test\.ts/)).toBeVisible();
      await expect(timelineRegion).not.toContainText("09:10 – 09:30");
      await expect(timelineRegion).not.toContainText("09:30 – 09:45");

      // Incomplete coverage on Monday 13:00-13:30: 15m active, 10m idle, 5m unknown
      await expect(
        page.getByRole("button", { name: /Code Studio.*13:00 – 13:15.*15m/ }),
      ).toBeVisible();
      await expect(page.getByRole("group", { name: /Idle, 13:15 to 13:25, 10m/ })).toBeVisible();
      const unknownSlice = page.getByRole("button", { name: /Unknown.*No idle status.*5m/ });
      await expect(unknownSlice).toBeVisible();
      await unknownSlice.click();
      await expect(
        page.getByText(/Window evidence was captured without idle confirmation/),
      ).toBeVisible();

      // Midnight crossing on second date (2026-03-11): 10m card reveals window title when expanded
      await page.getByLabel("Select date").fill("2026-03-11");
      await expect(page.getByRole("heading", { name: "Wednesday, March 11, 2026" })).toBeVisible();
      // Wait for canonical loaded total ("5h", not placeholder "—") before comparing across browser timezones
      await expect(page.getByTestId("observed-active-total")).toHaveText("5h");
      const midnightCard = page
        .getByRole("button", {
          name: /Code Studio.*Continues from previous day.*00:00 – 00:10.*10m/,
        })
        .first();
      await midnightCard.click();
      await expect(page.getByText(/midnight-crossing-patch\.ts/)).toBeVisible();

      // 2. Consistent day boundaries: open same date in Asia/Tokyo browser timezone -> identical loaded total and boundaries
      const tokyoContext = await browser.newContext({
        locale: "en-US",
        timezoneId: "Asia/Tokyo",
        colorScheme: "dark",
        viewport: { width: 1440, height: 900 },
      });
      const tokyoPage = await tokyoContext.newPage();
      await tokyoPage.goto(`${server.baseUrl}/?date=2026-03-11&device=workstation-alpha`);
      await expect(
        tokyoPage.getByRole("heading", { name: "Wednesday, March 11, 2026" }),
      ).toBeVisible();
      await expect(tokyoPage.getByTestId("observed-active-total")).toHaveText("5h");
      await expect(
        tokyoPage
          .getByRole("button", {
            name: /Code Studio.*Continues from previous day.*00:00 – 00:10.*10m/,
          })
          .first(),
      ).toBeVisible();
      await tokyoContext.close();

      // 3. Empty day shows empty view with date navigation
      await page.getByLabel("Select date").fill("2026-03-15");
      await expect(page.getByRole("heading", { name: "No activity recorded" })).toBeVisible();
      await page.getByRole("button", { name: "Previous day", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Saturday, March 14, 2026" })).toBeVisible();
      await expect(page.getByTestId("observed-active-total")).toHaveText("45m");

      // 4. Authentication required state (neither server-configured key nor upstream-required key is exposed)
      const rotatedKey = "synthetic-e2e-aw-secret-401";
      fakeAw.behavior.requiredApiKey = rotatedKey;
      await page.getByRole("button", { name: "Refresh" }).click();
      await expect(
        page.getByRole("heading", { name: "ActivityWatch authentication required" }),
      ).toBeVisible();
      await expect(page.locator("body")).not.toContainText(configuredClientKey);
      await expect(page.locator("body")).not.toContainText(rotatedKey);
      await expect(page.locator("body")).not.toContainText("No activity recorded");
      fakeAw.behavior.requiredApiKey = configuredClientKey;

      // 5. Connection failure and Retry recovery
      fakeAw.behavior.bucketsStatusOverride = 503;
      await page.getByRole("button", { name: "Retry connection" }).click();
      await expect(
        page.getByRole("heading", { name: "ActivityWatch is unavailable" }),
      ).toBeVisible();
      fakeAw.behavior.bucketsStatusOverride = undefined;
      await page.getByRole("button", { name: "Retry connection" }).click();
      await expect(page.getByTestId("observed-active-total")).toHaveText("45m");

      // 6. Verify every upstream request was strictly read-only GET
      expect(fakeAw.requests.length).toBeGreaterThan(0);
      expect(fakeAw.requests.every((request) => request.method === "GET")).toBe(true);

      await laContext.close();
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});

test("day review satisfies layout widths, contrast, and reduced motion checks from docs/DESIGN.md", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();

  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${server.baseUrl}/demo`);
    await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");

    // Reduced motion sets transitions to 0s and date step buttons keep an unclipped focus ring
    const prevButton = page.getByRole("button", { name: "Previous day", exact: true });
    await prevButton.focus();
    const stepOverflow = await prevButton.evaluate(
      (el) => getComputedStyle(el.parentElement as HTMLElement).overflow,
    );
    expect(stepOverflow).toBe("visible");

    // Tab from the filter bar into the first card so :focus-visible activates and we can verify focus outline contrast
    await page.getByRole("combobox", { name: "Filter by category" }).focus();
    await page.keyboard.press("Tab");
    const firstCard = page.getByRole("button", { name: /Calendar/ }).first();
    await expect(firstCard).toBeFocused();
    await expect(firstCard).toHaveCSS("transition-duration", "0s");
    await expect(firstCard).toHaveCSS("outline-style", "solid");

    // Check contrast across timeline cards, focused outline, and gap labels (>= 4.5:1 text, >= 3:1 borders & focus outline)
    const timeline = page.getByRole("region", { name: "Day timeline" });
    const contrastFailures = await timeline.evaluate((root) => {
      function luminance(rgb: string): number {
        const channels = Array.from(rgb.matchAll(/\d+/g), (match) => {
          const v = Number(match[0]) / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return (
          0.2126 * Number(channels[0]) +
          0.7152 * Number(channels[1]) +
          0.0722 * Number(channels[2])
        );
      }
      function ratio(fg: string, bg: string): number {
        const a = luminance(fg);
        const b = luminance(bg);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      }

      const failures: string[] = [];
      const ink = getComputedStyle(root).backgroundColor;
      const focusedButton = root.querySelector("button:focus-visible");
      if (focusedButton === null) {
        failures.push("expected a :focus-visible button inside the Day timeline");
      } else {
        const focusedStyle = getComputedStyle(focusedButton);
        const outlineRatio = ratio(focusedStyle.outlineColor, ink);
        if (outlineRatio < 3) {
          failures.push(`focus outline ${focusedStyle.outlineColor} on ${ink} = ${String(outlineRatio)}`);
        }
      }
      for (const el of root.querySelectorAll("[data-kind]")) {
        const style = getComputedStyle(el);
        const bg =
          style.backgroundColor === "rgba(0, 0, 0, 0)" ? ink : style.backgroundColor;
        const borderRatio = ratio(style.borderTopColor, ink);
        if (borderRatio < 3) {
          failures.push(`border ${style.borderTopColor} on ${ink} = ${String(borderRatio)}`);
        }
        for (const textEl of el.querySelectorAll("strong, span")) {
          if (textEl.textContent?.trim() === "") {
            continue;
          }
          const textStyle = getComputedStyle(textEl);
          const textBg =
            textStyle.backgroundColor === "rgba(0, 0, 0, 0)" ? bg : textStyle.backgroundColor;
          const textRatio = ratio(textStyle.color, textBg);
          if (textRatio < 4.5) {
            failures.push(
              `text "${textEl.textContent?.trim() ?? ""}" ${textStyle.color} on ${textBg} = ${String(textRatio)}`,
            );
          }
        }
      }
      return failures;
    });
    expect(contrastFailures).toEqual([]);

    // Check responsive widths (1440, 1024, 390, and 195 = 390px at 200% zoom) for zero horizontal overflow
    for (const width of [1440, 1024, 390, 195]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `horizontal overflow at ${String(width)}px`).toBe(false);
      if (width === 390) {
        // Time range must stay available in the accessible name on narrow screens
        await expect(
          page.getByRole("button", { name: /Calendar.*08:30 – 08:45.*15m/ }),
        ).toBeVisible();
      }
    }
  } finally {
    expect(await server.stop()).toBe(0);
  }
});
