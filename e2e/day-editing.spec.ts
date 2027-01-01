import { expect, test } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("day view CRUD: create from gap and captured interval, split, merge, persist across reload, undo, failed-save recovery, and contrast", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });

  try {
    const server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "America/New_York",
    });

    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=workstation-alpha`);
      await expect(page.getByRole("heading", { name: "Monday, March 9, 2026" })).toBeVisible();
      await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");
      await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");

      // 1. Create entry from an idle gap (11:45 – 12:00) with simulated transient failure -> recovery on Retry
      let interceptedOnce = false;
      await page.route("**/api/v1/edits/entries", async (route) => {
        if (!interceptedOnce && route.request().method() === "POST") {
          interceptedOnce = true;
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              contractVersion: "1.0",
              code: "internal-error",
              message: "Temporary storage busy (simulated).",
            }),
          });
          return;
        }
        await route.continue();
      });

      const privateNote = "Private design notes (synthetic-e2e-note)";
      await page.getByRole("button", { name: /Add entry for idle gap 11:45 to 12:00/ }).click();
      await page.getByLabel("Label").fill("Design sync");
      await page.getByLabel(/Notes/).fill(privateNote);
      await page.getByRole("button", { name: "Save entry" }).click();

      // Pending draft stays intact on failure
      await expect(page.getByTestId("edit-error-banner")).toContainText(
        "Temporary storage busy (simulated).",
      );
      await expect(page.getByLabel("Label")).toHaveValue("Design sync");
      await expect(page.getByLabel(/Notes/)).toHaveValue(privateNote);

      // Retry succeeds and recalculates Edited total while Observed stays 6h 20m
      await page.getByRole("button", { name: "Retry save" }).click();
      await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);
      await expect(page.getByTestId("edited-active-total")).toHaveText("6h 35m");
      await expect(page.getByTestId("edited-manual-total")).toHaveText("15m");
      await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");

      // Private entry note stays absent from DOM until expanded by keyboard (Enter)
      await expect(page.locator("body")).not.toContainText(privateNote);
      const designCard = page.getByRole("button", { name: /Design sync.*15m/ });
      await designCard.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText(privateNote)).toBeVisible();

      // 2. Split the 15m entry at 11:50 -> 5m + 10m with different label -> verify incompatible merge warning
      await page.getByRole("button", { name: "Split Design sync" }).click();
      await page.getByLabel("Split time").fill("11:50");
      await page.getByLabel("Second interval label").fill("Sync wrap-up");
      await page.getByLabel("Second interval notes").fill("");
      await page.getByRole("button", { name: "Confirm split" }).click();

      await expect(page.getByRole("button", { name: /Design sync.*5m/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /Sync wrap-up.*10m/ })).toBeVisible();

      // Incompatible labels explained before merge (first part stays expanded via stable entryId key)
      await expect(page.getByRole("button", { name: /Design sync.*5m/ })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      await page.getByRole("button", { name: "Merge Design sync" }).click();
      await expect(page.getByTestId("merge-incompatible-alert")).toContainText(
        "Labels do not match",
      );
      await expect(page.getByRole("button", { name: "Confirm merge" })).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);

      // Align label on second part, then merge back into one 15m entry
      await page.getByRole("button", { name: /Sync wrap-up.*10m/ }).click();
      await page.getByRole("button", { name: "Edit Sync wrap-up" }).click();
      await page.getByLabel("Label").fill("Design sync");
      await page.getByRole("button", { name: "Save changes" }).click();

      await expect(page.getByRole("button", { name: /Design sync.*10m/ })).toBeVisible();
      await page.getByRole("button", { name: "Merge Design sync" }).first().click();
      await expect(page.getByTestId("merge-preview-badge")).toHaveText("Merged: 15m");
      await page.getByRole("button", { name: "Confirm merge" }).click();
      await expect(page.getByRole("button", { name: /Design sync.*15m/ })).toBeVisible();

      // 3. Hide a captured interval (Calendar 08:30-08:45, 15m) -> Edited active drops by 15m, Observed stays 6h 20m
      await page.getByRole("button", { name: /Calendar.*08:30 – 08:45.*15m/ }).click();
      await page.getByRole("button", { name: "Hide interval" }).click();
      await expect(page.getByTestId("edited-hidden-total")).toHaveText("15m");
      await expect(page.getByTestId("edited-active-total")).toHaveText("6h 20m");
      const reportUrl = `${server.baseUrl}/api/v1/reports/summary?deviceId=workstation-alpha&date=2026-03-09`;
      const legacy = await page.request.get(reportUrl);
      expect(legacy.ok()).toBe(true);
      expect(await legacy.json()).not.toHaveProperty("hiddenCoverage");
      const detailed = await page.request.get(reportUrl, { headers: { "x-daysplice-hidden-coverage": "1" } });
      expect(detailed.ok()).toBe(true);
      expect(await detailed.json()).toHaveProperty("hiddenCoverage", [{
        localDate: "2026-03-09", start: "2026-03-09T12:30:00.000Z", end: "2026-03-09T12:45:00.000Z", durationMs: 900_000,
      }]);
      await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");

      // 4. Reload the page -> SQLite persistence keeps both the merged manual entry and the hidden gap
      await page.reload();
      await expect(page.getByRole("button", { name: /Design sync.*15m/ })).toBeVisible();
      await expect(page.getByTestId("edited-hidden-total")).toHaveText("15m");
      await expect(page.getByTestId("edited-manual-total")).toHaveText("15m");
      await expect(page.getByTestId("observed-active-total")).toHaveText("6h 20m");

      // Toggle to Observed view -> pure Observed Calendar card is intact; toggle back to Edited
      await page.getByRole("button", { name: "Observed" }).click();
      await expect(page.getByRole("button", { name: /Calendar.*08:30 – 08:45/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /Design sync/ })).toHaveCount(0);
      await page.getByRole("button", { name: "Edited" }).click();

      // 5. Verify real computed contrast on manual-entry and hidden cards (>= 4.5:1 text, >= 3:1 borders)
      const contrastFailures = await page.getByRole("region", { name: "Day timeline" }).evaluate((root) => {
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
        const manualTargets = root.querySelectorAll('[data-kind="manual-entry"]');
        const hiddenTargets = root.querySelectorAll('[data-kind="hidden"]');
        if (manualTargets.length === 0) {
          failures.push("expected at least one manual-entry card for contrast verification");
        }
        if (hiddenTargets.length === 0) {
          failures.push("expected at least one hidden gap card for contrast verification");
        }
        for (const el of [...manualTargets, ...hiddenTargets]) {
          const style = getComputedStyle(el);
          const bg = style.backgroundColor === "rgba(0, 0, 0, 0)" ? ink : style.backgroundColor;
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

      // 6. Undo the hide after reload -> Calendar reappears, Hidden drops to 0m, Edited active returns to 6h 35m
      await page.getByRole("button", { name: "Undo last edit" }).click();
      await expect(page.getByTestId("edited-hidden-total")).toHaveText("0m");
      await expect(page.getByTestId("edited-active-total")).toHaveText("6h 35m");

      // 7. Keyboard-only delete of the manual entry (focus + Enter) -> focus moves cleanly to Undo
      const mergedCard = page.getByRole("button", { name: /Design sync.*15m/ });
      await mergedCard.focus();
      await page.keyboard.press("Enter");
      const deleteButton = page.getByRole("button", { name: "Delete Design sync" });
      await deleteButton.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("edited-manual-total")).toHaveText("0m");
      await expect(page.getByRole("button", { name: "Undo last edit" })).toBeFocused();

      // 8. Verify zero horizontal overflow across responsive widths
      for (const width of [1440, 1024, 390, 195]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(overflow, `horizontal overflow at ${String(width)}px`).toBe(false);
      }

      // 9. ActivityWatch received strictly read-only GET traffic
      expect(fakeAw.requests.length).toBeGreaterThan(0);
      expect(fakeAw.requests.every((r) => r.method === "GET")).toBe(true);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
