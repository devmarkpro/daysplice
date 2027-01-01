import { chooseOrganization } from "./organization-picker.ts";
import { expect, test } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("projects, reusable global categories, Edited-only field overrides, archived history, filtering, and reload persistence (#13)", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const server = await startBuiltLoopbackServer({
    activityWatchUrl: fakeAw.url,
    reportingTimeZone: "America/New_York",
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.baseUrl}/?date=2026-03-09&device=workstation-alpha&view=day`);
    await expect(page.getByRole("button", { name: /Code Studio.*09:00/ })).toBeVisible();

    // 1. Create projects Atlas & Orbit + custom global category Docs, verify zero client/billing fields
    await page.getByRole("button", { name: "Projects & categories" }).click();
    const orgPanel = page.getByTestId("organization-panel");
    await expect(orgPanel).toBeVisible();
    await expect(orgPanel).not.toContainText(/client|billing|invoice/i);

    await page.getByLabel("New project name").fill("Atlas");
    await page.getByRole("button", { name: "Add project" }).click();
    await expect(page.getByTestId("org-section-projects")).toContainText("Atlas");

    await page.getByLabel("New project name").fill("Orbit");
    await page
      .getByTestId("org-section-projects")
      .getByRole("group", { name: "Color for new project" })
      .getByRole("button", { name: "Indigo" })
      .click();
    await page.getByRole("button", { name: "Add project" }).click();
    await expect(page.getByTestId("org-section-projects")).toContainText("Orbit");

    await page.getByLabel("New category name").fill("Docs");
    await page.getByRole("button", { name: "Add category" }).click();
    await expect(page.getByTestId("org-section-categories")).toContainText("Docs");

    await page.getByRole("button", { name: "Done" }).click();

    // 2. Assign the SAME global Meeting category across Atlas, Orbit, and an unassigned entry
    await page.getByRole("button", { name: "New entry" }).click();
    await page.getByLabel("Label").fill("Atlas standup");
    await page.getByLabel("Start time").fill("07:00");
    await page.getByLabel("End time").fill("07:15");
    await chooseOrganization(page.getByTestId("entry-editor-panel").getByLabel("Project"), "Atlas");
    await chooseOrganization(page.getByTestId("entry-editor-panel").getByLabel("Category"), "Meeting");
    await page.getByRole("button", { name: "Save entry" }).click();
    await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);

    await page.getByRole("button", { name: "New entry" }).click();
    await page.getByLabel("Label").fill("Open townhall");
    await page.getByLabel("Start time").fill("07:15");
    await page.getByLabel("End time").fill("07:30");
    await chooseOrganization(page.getByTestId("entry-editor-panel").getByLabel("Category"), "Meeting");
    await page.getByRole("button", { name: "Save entry" }).click();
    await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);

    // 3. Assign a captured span field override on Code Studio 09:00-09:55 WITHOUT creating a manual entry
    await expect(page.getByTestId("edited-manual-total")).toHaveText("30m");
    await page.getByRole("button", { name: /Code Studio.*09:00/ }).click();
    await chooseOrganization(page.getByLabel(/Project for Code Studio 09:00/), "Orbit");
    await expect(page.getByRole("button", { name: "New entry" })).toBeEnabled();
    await chooseOrganization(page.getByLabel(/Category for Code Studio 09:00/), "Development");
    await expect(page.getByTestId("org-override-badge")).toBeVisible();
    // Manual entries total stays 30m — zero fixed time entry created!
    await expect(page.getByTestId("edited-manual-total")).toHaveText("30m");

    // Verify Observed ignores manual field overrides and keeps automatic classification only
    await page.getByRole("button", { name: "Observed" }).click();
    await expect(page.getByTestId("org-override-badge")).toHaveCount(0);
    await expect(page.getByTestId("sidebar-categories-card")).not.toContainText("Development");
    await page.getByRole("button", { name: "Edited" }).click();
    await expect(page.getByTestId("org-override-badge")).toBeVisible();

    // 4. Switch to Week view, create Orbit + Meeting on Tue, rename & archive Atlas without losing history
    await page.getByRole("button", { name: "Week" }).click();
    await expect(page.getByTestId("week-timeline-grid")).toBeVisible();

    await page.getByRole("button", { name: "New entry" }).click();
    await page.getByLabel("Label").fill("Orbit kickoff");
    await page.getByLabel("Start date").fill("2026-03-10");
    await page.getByLabel("Start time").fill("07:00");
    await page.getByLabel("End date").fill("2026-03-10");
    await page.getByLabel("End time").fill("07:15");
    await chooseOrganization(page.getByTestId("entry-editor-panel").getByLabel("Project"), "Orbit");
    await chooseOrganization(page.getByTestId("entry-editor-panel").getByLabel("Category"), "Meeting");
    await page.getByRole("button", { name: "Save entry" }).click();
    await expect(page.getByTestId("entry-editor-panel")).toHaveCount(0);

    // Rename & archive Atlas
    await page.getByRole("button", { name: "Projects & categories" }).click();
    await page.getByRole("button", { name: "Edit Atlas" }).click();
    await page.getByLabel("Rename Atlas").fill("Atlas Core");
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByRole("button", { name: "Archive Atlas Core" }).click();
    await expect(page.getByRole("button", { name: /Show archived projects \(1\)/ })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();

    await expect(
      page.getByRole("button", { name: /Atlas standup.*Meeting.*Atlas Core \(Archived\)/ }),
    ).toBeVisible();

    // 5. Filter by Meeting category -> 45m across all 3 entries -> full browser reload preserves everything!
    await chooseOrganization(page.getByLabel("Filter by category"), "Meeting");
    await expect(page.getByTestId("organization-filter-summary")).toContainText("45m");
    await expect(page.locator('[data-muted="true"]').first()).toBeVisible();

    // Reload page -> verify SQLite persistence of renamed/archived history, colors, manual overrides, and URL filter!
    await page.reload();
    await expect(page.getByTestId("week-timeline-grid")).toBeVisible();
    await expect(page.getByTestId("organization-filter-summary")).toContainText("45m");
    await expect(
      page.getByRole("button", { name: /Atlas standup.*Meeting.*Atlas Core \(Archived\)/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Mon, Mar 9 09:00 – 09:55, Code Studio.*Development.*Orbit/ }),
    ).toBeVisible();

    // Verify zero horizontal overflow at narrow 390px viewport
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow390 = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow390).toBe(false);

    // ActivityWatch stayed strictly GET-only
    expect(fakeAw.requests.every((r) => r.method === "GET")).toBe(true);
  } finally {
    await server.stop();
    await fakeAw.close();
  }
});
