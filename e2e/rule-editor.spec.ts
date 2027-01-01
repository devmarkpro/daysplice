import { chooseOrganization } from "./organization-picker.ts";
import { expect, test } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("rule editor end-to-end: live validation, sample match, accessible order, read-only preview + privacy, real 409 stale rejection, apply to all history, Day & Week explanations + reset to automatic, undo preserving manual overrides, and 390px layout (#16)", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: {
      "aw-watcher-window_work-mac": {
        id: "aw-watcher-window_work-mac",
        type: "currentwindow",
        client: "aw-watcher-window",
        hostname: "work-mac",
      },
      "aw-watcher-afk_work-mac": {
        id: "aw-watcher-afk_work-mac",
        type: "afkstatus",
        client: "aw-watcher-afk",
        hostname: "work-mac",
      },
      "aw-watcher-web-chrome_work-mac": {
        id: "aw-watcher-web-chrome_work-mac",
        type: "web.tab.current",
        client: "aw-watcher-web-chrome",
        hostname: "work-mac",
      },
    },
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        {
          id: 1,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 1200,
          data: { app: "Code Studio", title: "Atlas - parser.ts (synthetic)" },
        },
        {
          id: 2,
          timestamp: "2026-03-09T09:20:00.000Z",
          duration: 1200,
          data: { app: "Code Studio", title: "Orbit - chart.ts (synthetic)" },
        },
        {
          id: 3,
          timestamp: "2026-03-09T09:40:00.000Z",
          duration: 600,
          data: { app: "Google Chrome", title: "Docs (synthetic)" },
        },
        // Earlier historical date outside preview sample range
        {
          id: 4,
          timestamp: "2026-03-02T10:00:00.000Z",
          duration: 900,
          data: { app: "Code Studio", title: "Atlas - historical.ts (synthetic)" },
        },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 10, timestamp: "2026-03-09T09:00:00.000Z", duration: 3000, data: { status: "not-afk" } },
        { id: 11, timestamp: "2026-03-02T10:00:00.000Z", duration: 900, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [
        {
          id: 20,
          timestamp: "2026-03-09T09:40:00.000Z",
          duration: 600,
          data: { url: "https://docs.example.test/api?token=hide#top" },
        },
      ],
    },
  });

  try {
    const server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "UTC",
    });

    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=work-mac`);
      await expect(page.getByTestId("observed-active-total")).toHaveText("50m");

      // 1) Create project "Atlas" via Projects & categories panel
      await page.getByRole("button", { name: "Projects & categories" }).click();
      const orgPanel = page.getByTestId("organization-panel");
      await orgPanel.getByLabel("New project name").fill("Atlas");
      await orgPanel.getByRole("button", { name: "Add project" }).click();
      await expect(orgPanel).toContainText("Atlas");
      await orgPanel.getByRole("button", { name: "Done" }).click();

      // 2) Add a manual Edited category override ("Code review") on the 40m Code Studio card (09:00-09:40)
      await page.getByRole("button", { name: /Code Studio.*40m/ }).click();
      await chooseOrganization(page.getByLabel(/Category for Code Studio/), "Code review");
      await expect(page.getByTestId("org-override-badge").first()).toBeVisible();

      // 3) Open Rules editor, test inline validation, sample match, accessible Move up/down, and read-only preview + privacy
      await page.getByRole("button", { name: "Rules" }).click();
      const panel = page.getByTestId("rules-editor-panel");
      await expect(panel.getByTestId("rules-scope-explanation")).toContainText(
        "Preview dates limit the sample only",
      );

      // Add Rule #1 -> Code Studio dev (app equals Code Studio -> Development)
      await panel.getByRole("button", { name: "+ Add rule" }).click();
      const card0 = panel.getByTestId("rule-card-0");
      await card0.getByLabel("Rule name").fill("Code Studio dev");
      await card0.getByLabel(/Condition 1 field/).selectOption("url");
      await card0.getByLabel(/Condition 1 pattern/).fill("https://docs.example.test?bad=1");
      await expect(card0).toContainText("cannot contain query strings");
      await expect(panel.getByRole("button", { name: "Run dry-run preview" })).toBeDisabled();

      await card0.getByLabel(/Condition 1 field/).selectOption("app");
      await card0.getByLabel(/Condition 1 operator/).selectOption("equals");
      await card0.getByLabel(/Condition 1 pattern/).fill("Code Studio");
      await chooseOrganization(card0.getByLabel("Assign category"), "Development");

      // Add Rule #2 -> Atlas project (title contains "Atlas -" -> Project Atlas), then move UP to priority #1!
      await panel.getByRole("button", { name: "+ Add rule" }).click();
      const card1 = panel.getByTestId("rule-card-1");
      await card1.getByLabel("Rule name").fill("Atlas project");
      await card1.getByLabel(/Condition 1 pattern/).fill("Atlas -");
      await chooseOrganization(card1.getByLabel("Assign project"), "Atlas");
      await chooseOrganization(card1.getByLabel("Assign category"), "Leave unchanged");
      await card1.getByRole("button", { name: /Move Atlas project up/ }).click();
      await expect(panel.getByTestId("rule-card-0").getByLabel("Rule name")).toHaveValue(
        "Atlas project",
      );
      await expect(panel.getByTestId("rules-sample-result")).toContainText(
        'Matched rule "Atlas project"',
      );

      // Dry-run preview on Selected day: verify counts, conflicts, and STRICT privacy (no raw window titles or query strings!)
      await panel.getByRole("button", { name: "Run dry-run preview" }).click();
      const preview = panel.getByTestId("rules-preview-results");
      await expect(preview.getByTestId("preview-matched-spans")).toHaveText("2");
      await expect(preview.getByTestId("preview-override-conflicts")).toHaveText("2");
      await expect(preview).toContainText("Manual override preserved");
      await expect(preview).not.toContainText("parser.ts");
      await expect(preview).not.toContainText("chart.ts");
      await expect(preview).not.toContainText("token=hide");

      // Reload WITHOUT clicking Apply -> nothing was persisted!
      await page.reload();
      await expect(page.getByTestId("observed-active-total")).toHaveText("50m");
      await expect(page.getByRole("button", { name: /Code Studio.*40m/ })).toBeVisible();

      // 4) Re-open Rules, compose the two rules, run preview, trigger REAL 409 revision conflict via intervening API edit, re-preview, and explicitly Apply!
      await page.getByRole("button", { name: "Rules" }).click();
      const panel2 = page.getByTestId("rules-editor-panel");
      await panel2.getByRole("button", { name: "+ Add rule" }).click();
      const r0 = panel2.getByTestId("rule-card-0");
      await r0.getByLabel("Rule name").fill("Atlas project");
      await r0.getByLabel(/Condition 1 pattern/).fill("Atlas -");
      await chooseOrganization(r0.getByLabel("Assign project"), "Atlas");
      await chooseOrganization(r0.getByLabel("Assign category"), "Leave unchanged");

      await panel2.getByRole("button", { name: "+ Add rule" }).click();
      const r1 = panel2.getByTestId("rule-card-1");
      await r1.getByLabel("Rule name").fill("Code Studio dev");
      await r1.getByLabel(/Condition 1 field/).selectOption("app");
      await r1.getByLabel(/Condition 1 operator/).selectOption("equals");
      await r1.getByLabel(/Condition 1 pattern/).fill("Code Studio");
      await chooseOrganization(r1.getByLabel("Assign category"), "Development");

      await panel2.getByRole("button", { name: "Run dry-run preview" }).click();
      await expect(panel2.getByTestId("rules-preview-results")).toBeVisible();

      // Intervening edit advances server revision -> Apply MUST fail with 409 stale preview alert!
      const sessionRes = await page.request.get(`${server.baseUrl}/api/v1/session`);
      const sessionBody = (await sessionRes.json()) as { readonly csrfToken: string };
      const bumpRes = await page.request.post(`${server.baseUrl}/api/v1/edits/projects`, {
        headers: {
          Origin: server.baseUrl,
          "x-daysplice-csrf": sessionBody.csrfToken,
        },
        data: { name: "Concurrent project", color: "indigo" },
      });
      expect(bumpRes.status()).toBe(201);

      const applyButton = panel2.getByRole("button", { name: "Apply ruleset to all history" });
      await applyButton.click();
      await expect(panel2.getByTestId("rules-stale-preview-alert")).toBeVisible();
      await expect(applyButton).toBeDisabled();

      // Re-run dry-run preview at the new revision -> Apply succeeds cleanly and settles before closing
      await panel2.getByRole("button", { name: "Run dry-run preview" }).click();
      await expect(panel2.getByTestId("rules-preview-results")).toBeVisible();
      await expect(applyButton).toBeEnabled();
      await applyButton.click();
      await expect(applyButton).toBeDisabled();
      await expect(panel2.getByTestId("rules-preview-results")).toHaveCount(0);

      // Verify 390px narrow layout has zero horizontal overflow while Rules panel is open
      await page.setViewportSize({ width: 390, height: 900 });
      const narrowOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(narrowOverflow).toBe(0);
      await page.setViewportSize({ width: 1440, height: 900 });

      await panel2.getByRole("button", { name: "Close" }).click();

      // Code Studio (40m) split into TWO 20m cards (Atlas vs Unassigned Orbit), while manual Code review override wins!
      const atlasCard = page.getByRole("button", { name: /Code Studio.*Atlas.*20m/ });
      await expect(atlasCard).toBeVisible();
      await atlasCard.click();
      const explanation = page.getByTestId("assignment-explanation");
      await expect(explanation).toContainText('Matched rule "Atlas project"');
      await expect(explanation).toContainText('overrides rule "Code Studio dev"');

      // Check Week view Selected Interval Inspector ALSO shows the rule explanation + Reset to automatic!
      await page.getByRole("button", { name: "Week", exact: true }).click();
      await expect(page.getByTestId("week-timeline-grid")).toBeVisible();
      const weekAtlasBlock = page.getByRole("button", { name: /Mon, Mar 9.*Code Studio.*Atlas/ });
      await weekAtlasBlock.click();
      const weekExplanation = page.getByTestId("assignment-explanation");
      await expect(weekExplanation).toContainText('Matched rule "Atlas project"');
      await expect(weekExplanation).toContainText('overrides rule "Code Studio dev"');

      // Clicking "Reset to automatic" resumes automatic Development classification!
      await page.getByRole("button", { name: "Reset to automatic" }).click();
      await expect(page.getByTestId("assignment-explanation")).toContainText(
        'Matched rule "Code Studio dev"',
      );

      // 5) Historical date (2026-03-02, outside the Mar 9 preview sample) is ALSO classified automatically!
      await page.getByRole("button", { name: "Day", exact: true }).click();
      await page.getByLabel("Select date").fill("2026-03-02");
      await expect(page.getByRole("button", { name: /Code Studio.*Atlas.*15m/ })).toBeVisible();

      // 6) Undo twice: first restores the manual override reset, second undoes Apply ruleset while keeping the manual override intact!
      await page.getByLabel("Select date").fill("2026-03-09");
      await expect(page.getByTestId("observed-active-total")).toHaveText("50m");
      await page.getByRole("button", { name: "Undo last edit" }).click();
      await expect(page.getByTestId("org-override-badge").first()).toBeVisible();
      await page.getByRole("button", { name: "Undo last edit" }).click();
      // Ruleset undone -> Code Studio merges back to 40m while manual Code review override stays preserved!
      await expect(page.getByRole("button", { name: /Code Studio.*Code review.*40m/ })).toBeVisible();

      // Verify strictly GET-only upstream ActivityWatch traffic
      expect(fakeAw.requests.length).toBeGreaterThan(0);
      expect(fakeAw.requests.every((req) => req.method === "GET")).toBe(true);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
