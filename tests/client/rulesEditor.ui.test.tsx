// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient, type ClientTransport } from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import { addCalendarDays } from "../../src/domain/index.ts";
import {
  DEVICES_ENDPOINT_PATH,
  EDIT_ORGANIZATION_ENDPOINT_PATH,
  EDIT_RULES_ENDPOINT_PATH,
  EDIT_RULES_PREVIEW_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";

afterEach(() => {
  cleanup();
});

function createRuleEditorTransport(options?: {
  readonly bumpRevisionBeforeFirstApply?: boolean;
  readonly failInitialRulesLoadOnce?: boolean;
}) {
  let revision = 2;
  let rulesGetCalls = 0;
  let putCalls = 0;
  let previewCalls = 0;
  const putExpectedRevisions: number[] = [];
  const previewQueries: Record<string, unknown>[] = [];
  let savedRules: Record<string, unknown>[] = [];

  const device = {
    deviceId: "workstation-alpha",
    hostname: "workstation-alpha",
    windowBucketId: "aw-watcher-window_workstation-alpha",
    afkBucketId: "aw-watcher-afk_workstation-alpha",
    webBucketIds: [],
    watchers: { window: "present" as const, afk: "present" as const, web: "missing" as const },
  };
  const projects = [
    {
      id: "proj-atlas",
      name: "Atlas",
      color: "teal" as const,
      archivedAt: null,
      createdAt: "2026-03-09T00:00:00.000Z",
      updatedAt: "2026-03-09T00:00:00.000Z",
    },
    {
      id: "proj-orbit",
      name: "Orbit",
      color: "indigo" as const,
      archivedAt: null,
      createdAt: "2026-03-09T00:00:00.000Z",
      updatedAt: "2026-03-09T00:00:00.000Z",
    },
  ];
  const categories = [
    {
      id: "cat-development",
      name: "Development",
      color: "teal" as const,
      scope: "global" as const,
      projectId: null,
      archivedAt: null,
      createdAt: "2026-03-09T00:00:00.000Z",
      updatedAt: "2026-03-09T00:00:00.000Z",
    },
    {
      id: "cat-review",
      name: "Code review",
      color: "sky" as const,
      scope: "global" as const,
      projectId: null,
      archivedAt: null,
      createdAt: "2026-03-09T00:00:00.000Z",
      updatedAt: "2026-03-09T00:00:00.000Z",
    },
  ];

  const transport: ClientTransport = {
    async request(req) {
      if (req.path === HEALTH_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            service: "daysplice",
            status: "ok",
            appVersion: "0.1.0",
            reportingTimeZone: "UTC",
            activityWatchMode: "not-contacted",
            checkedAt: "2026-03-09T12:00:00.000Z",
          },
        };
      }
      if (req.path === SESSION_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            authenticated: true,
            csrfToken: "synthetic-csrf-token-16",
            expiresAt: "2026-03-10T12:00:00.000Z",
          },
        };
      }
      if (req.path === DEVICES_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            reportingTimeZone: "UTC",
            status: "ready",
            devices: [device],
          },
        };
      }
      if (req.path === EDIT_ORGANIZATION_ENDPOINT_PATH) {
        return {
          status: 200,
          body: { contractVersion: "1.0", revision, canUndo: false, projects, categories },
        };
      }
      if (req.path === EDIT_RULES_ENDPOINT_PATH && req.method === "GET") {
        rulesGetCalls += 1;
        if (options?.failInitialRulesLoadOnce && rulesGetCalls === 1) {
          return {
            status: 500,
            body: {
              contractVersion: "1.0",
              code: "internal-error",
              message: "Simulated rules load outage.",
            },
          };
        }
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            revision,
            canUndo: savedRules.length > 0,
            rules: savedRules,
          },
        };
      }
      if (req.path === EDIT_RULES_PREVIEW_ENDPOINT_PATH && req.method === "POST") {
        previewCalls += 1;
        const body = req.body as {
          readonly query: Record<string, unknown>;
          readonly rules: readonly { readonly id: string; readonly name: string }[];
        };
        previewQueries.push(body.query);
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            reportingTimeZone: "UTC",
            deviceId: device.deviceId,
            baseRevision: revision,
            range: {
              start: "2026-03-09T00:00:00.000Z",
              end: "2026-03-10T00:00:00.000Z",
              durationMs: 24 * 60 * 60_000,
            },
            validation: { valid: true, issues: [] },
            summary: {
              totalActiveSpans: 2,
              matchedSpanCount: 2,
              changedSpanCount: 1,
              changedProjectCount: 1,
              changedCategoryCount: 0,
              manualOverrideConflictCount: 1,
              ruleMatchCounts: body.rules.map((r) => ({
                ruleId: r.id,
                ruleName: r.name,
                projectMatches: 1,
                categoryMatches: 0,
                totalDurationMs: 30 * 60_000,
              })),
            },
            examples: [
              {
                start: "2026-03-09T09:00:00.000Z",
                end: "2026-03-09T09:30:00.000Z",
                durationMs: 30 * 60_000,
                app: "Code Studio",
                before: {
                  projectId: null,
                  categoryId: "cat-review",
                  projectSource: "unassigned",
                  categorySource: "manual",
                  projectRuleId: null,
                  categoryRuleId: null,
                },
                after: {
                  projectId: "proj-atlas",
                  categoryId: "cat-review",
                  projectSource: "rule",
                  categorySource: "manual",
                  projectRuleId: body.rules[0]?.id ?? "r1",
                  categoryRuleId: null,
                  explanation: {
                    project: {
                      field: "project",
                      source: "rule",
                      valueId: "proj-atlas",
                      ruleId: body.rules[0]?.id ?? "r1",
                      ruleName: body.rules[0]?.name ?? "Atlas",
                      matchedConditions: [],
                      reason: `Matched rule "${body.rules[0]?.name ?? "Atlas"}"`,
                    },
                    category: {
                      field: "category",
                      source: "manual",
                      valueId: "cat-review",
                      ruleId: null,
                      ruleName: null,
                      overriddenRuleId: "r1",
                      overriddenRuleName: "Atlas",
                      matchedConditions: [],
                      reason: 'Manual override on Edited span (overrides rule "Atlas")',
                    },
                  },
                },
                changedFields: ["project"],
                blockedByManualOverride: { project: false, category: true },
              },
            ],
          },
        };
      }
      if (req.path === EDIT_RULES_ENDPOINT_PATH && req.method === "PUT") {
        putCalls += 1;
        const body = req.body as {
          readonly expectedRevision: number;
          readonly rules: readonly Record<string, unknown>[];
        };
        putExpectedRevisions.push(body.expectedRevision);
        // Simulate an intervening edit arriving just before the first apply attempt
        if (options?.bumpRevisionBeforeFirstApply && putCalls === 1) {
          revision += 1;
        }
        // Always enforce expectedRevision strictly like the real Fastify route
        if (body.expectedRevision !== revision) {
          return {
            status: 409,
            body: {
              contractVersion: "1.0",
              code: "revision-conflict",
              message: `Revision conflict: expected revision ${String(body.expectedRevision)}, but current revision is ${String(revision)}.`,
            },
          };
        }
        revision += 1;
        savedRules = body.rules.map((r) => ({
          ...r,
          createdAt: "2026-03-09T12:00:00.000Z",
          updatedAt: "2026-03-09T12:00:00.000Z",
        }));
        return {
          status: 200,
          body: { contractVersion: "1.0", revision, canUndo: true, rules: savedRules },
        };
      }
      if (req.path.startsWith(`${EDITED_TIMELINE_ENDPOINT_PATH}?`)) {
        const url = new URL(`http://127.0.0.1${req.path}`);
        const localDate = url.searchParams.get("date") ?? "2026-03-09";
        const nextDate = addCalendarDays(localDate, 1);
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            reportingTimeZone: "UTC",
            device,
            query: { kind: "local-day", localDate },
            range: {
              start: `${localDate}T00:00:00.000Z`,
              end: `${nextDate}T00:00:00.000Z`,
              durationMs: 24 * 60 * 60_000,
            },
            state: "empty",
            truncated: false,
            incompleteRanges: [],
            revision,
            canUndo: savedRules.length > 0,
            projects,
            categories,
            observed: {
              basis: "observed",
              spans: [],
              totals: { activeMs: 0, idleMs: 0, unknownMs: 0 },
            },
            edited: {
              basis: "edited",
              spans: [],
              totals: {
                activeMs: 0,
                observedActiveMs: 0,
                manualEntryMs: 0,
                hiddenMs: 0,
                idleMs: 0,
                unknownMs: 0,
              },
              entries: [],
              hiddenSpans: [],
              fieldOverrides: [],
            },
          },
        };
      }
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    },
  };

  return {
    transport,
    getState: () => ({
      revision,
      previewCalls,
      putCalls,
      putExpectedRevisions,
      previewQueries,
      savedRules,
    }),
  };
}

describe("RulesPanel visual rule editor with live validation, sample matches, accessible order, dry-run preview, and stale-preview rejection (#16)", () => {
  it("validates inline, tests live sample matches, reorders preserving focus, previews without writing, enforces expectedRevision on stale/fresh apply, and restores focus on Escape", async () => {
    window.history.replaceState(null, "", "/?date=2026-03-09&device=workstation-alpha");
    const mock = createRuleEditorTransport({ bumpRevisionBeforeFirstApply: true });
    render(<App client={createDayspliceClient(mock.transport)} />);

    await waitFor(() => {
      const btn = screen.getByRole("button", { name: "Rules" }) as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
    });

    const rulesToggle = screen.getByRole("button", { name: "Rules" });
    fireEvent.click(rulesToggle);

    const panel = await screen.findByTestId("rules-editor-panel");
    expect(within(panel).getByTestId("rules-scope-explanation").textContent).toContain(
      "Preview dates limit the sample only",
    );
    expect(within(panel).getByTestId("rules-scope-explanation").textContent).toContain(
      "all history",
    );

    // 1) Add first rule -> empty name & pattern immediately trigger inline validation and disable preview/apply
    fireEvent.click(within(panel).getByRole("button", { name: "+ Add rule" }));
    const card0 = within(panel).getByTestId("rule-card-0");
    expect(card0.textContent).toContain("Rule name cannot be empty");
    expect(card0.textContent).toContain("Condition pattern cannot be empty");
    expect(
      (within(panel).getByRole("button", { name: "Run dry-run preview" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (
        within(panel).getByRole("button", {
          name: "Apply ruleset to all history",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // Fill Rule #1 (Atlas title -> Project Atlas) and verify live sample match updates immediately
    fireEvent.change(within(card0).getByLabelText("Rule name"), {
      target: { value: "Atlas title" },
    });
    fireEvent.change(within(card0).getByLabelText(/Condition 1 pattern/), {
      target: { value: "Atlas -" },
    });
    fireEvent.change(within(card0).getByLabelText("Assign project"), {
      target: { value: "proj-atlas" },
    });
    expect(within(panel).getByTestId("rules-sample-result").textContent).toContain("Atlas");
    expect(within(panel).getByTestId("rules-sample-result").textContent).toContain(
      'Matched rule "Atlas title"',
    );

    // 2) Add Rule #2 (Code Studio -> Orbit + Code review), then Move up to priority #1 -> focus stays on the moved card's enabled Down button!
    fireEvent.click(within(panel).getByRole("button", { name: "+ Add rule" }));
    const card1 = within(panel).getByTestId("rule-card-1");
    fireEvent.change(within(card1).getByLabelText("Rule name"), {
      target: { value: "Code override" },
    });
    fireEvent.change(within(card1).getByLabelText(/Condition 1 field/), {
      target: { value: "app" },
    });
    fireEvent.change(within(card1).getByLabelText(/Condition 1 operator/), {
      target: { value: "equals" },
    });
    fireEvent.change(within(card1).getByLabelText(/Condition 1 pattern/), {
      target: { value: "Code Studio" },
    });
    fireEvent.change(within(card1).getByLabelText("Assign project"), {
      target: { value: "proj-orbit" },
    });
    fireEvent.change(within(card1).getByLabelText("Assign category"), {
      target: { value: "cat-review" },
    });

    const moveUpButton = within(card1).getByRole("button", { name: /Move Code override up/ });
    moveUpButton.focus();
    fireEvent.click(moveUpButton);
    expect(within(panel).getByTestId("rules-sample-result").textContent).toContain("Orbit");
    await waitFor(() => {
      const movedCard0 = within(panel).getByTestId("rule-card-0");
      expect(document.activeElement).toBe(
        within(movedCard0).getByRole("button", { name: /Move Code override down/ }),
      );
    });

    // 3) Run dry-run preview -> persists NOTHING (putCalls === 0) and displays counts, conflicts, and examples
    fireEvent.click(within(panel).getByRole("button", { name: "Run dry-run preview" }));
    const previewBox = await within(panel).findByTestId("rules-preview-results");
    expect(within(previewBox).getByTestId("preview-sampled-range").textContent).toContain(
      "workstation-alpha",
    );
    expect(within(previewBox).getByTestId("preview-matched-spans").textContent).toBe("2");
    expect(within(previewBox).getByTestId("preview-changed-spans").textContent).toBe("1");
    expect(within(previewBox).getByTestId("preview-override-conflicts").textContent).toBe("1");
    expect(previewBox.textContent).toContain("Manual override preserved");
    expect(mock.getState().previewCalls).toBe(1);
    expect(mock.getState().putCalls).toBe(0);

    // Changing preview scope invalidates freshness until re-previewed
    fireEvent.click(within(panel).getByRole("button", { name: "Selected week" }));
    expect(within(panel).getByTestId("rules-preview-outdated").textContent).toContain(
      "sample range or device changed",
    );
    expect(
      (
        within(panel).getByRole("button", {
          name: "Apply ruleset to all history",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "Selected day" }));

    // Editing draft invalidates preview freshness and disables Apply until re-previewed
    fireEvent.change(within(within(panel).getByTestId("rule-card-0")).getByLabelText("Rule name"), {
      target: { value: "Code override v2" },
    });
    expect(within(panel).getByTestId("rules-preview-outdated").textContent).toContain(
      "Draft rules changed",
    );
    expect(
      (
        within(panel).getByRole("button", {
          name: "Apply ruleset to all history",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // Re-preview at revision 2 -> Apply sends expectedRevision=2 -> server bumps to 3 & returns 409!
    fireEvent.click(within(panel).getByRole("button", { name: "Run dry-run preview" }));
    await waitFor(() => {
      expect(
        (
          within(panel).getByRole("button", {
            name: "Apply ruleset to all history",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false);
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Apply ruleset to all history" }));
    await waitFor(() => {
      expect(within(panel).getByTestId("rules-stale-preview-alert")).toBeTruthy();
    });
    expect(mock.getState().putExpectedRevisions).toEqual([2]);
    expect(mock.getState().savedRules).toHaveLength(0);
    expect(
      (
        within(panel).getByRole("button", {
          name: "Apply ruleset to all history",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // Fresh preview at revision 3 -> Apply sends expectedRevision=3 -> persists cleanly!
    await waitFor(() => {
      expect(
        (within(panel).getByRole("button", { name: "Run dry-run preview" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Run dry-run preview" }));
    await waitFor(() => {
      expect(
        (
          within(panel).getByRole("button", {
            name: "Apply ruleset to all history",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false);
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Apply ruleset to all history" }));
    await waitFor(() => {
      expect(mock.getState().putCalls).toBe(2);
    });
    expect(mock.getState().putExpectedRevisions).toEqual([2, 3]);
    expect(mock.getState().savedRules.map((r) => r["name"])).toEqual([
      "Code override v2",
      "Atlas title",
    ]);

    // Receiving the PUT is not the same as the editor acknowledging the save.
    await waitFor(() => {
      expect(within(panel).queryByTestId("rules-preview-results")).toBeNull();
      expect((within(panel).getByRole("button", { name: "Close" }) as HTMLButtonElement).disabled)
        .toBe(false);
    });
    fireEvent.keyDown(panel, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("rules-editor-panel")).toBeNull();
      expect(document.activeElement).toBe(rulesToggle);
    });
  });

  it("keeps unsaved draft mounted during Day-view date navigation, recovers from initial load errors, validates all condition codes, and supports custom/week ranges and Discard draft", async () => {
    window.history.replaceState(null, "", "/?date=2026-03-09&device=workstation-alpha");
    const mock = createRuleEditorTransport({ failInitialRulesLoadOnce: true });
    render(<App client={createDayspliceClient(mock.transport)} />);

    await waitFor(() => {
      const btn = screen.getByRole("button", { name: "Rules" }) as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
    });

    fireEvent.click(screen.getByRole("button", { name: "Rules" }));
    const panel = await screen.findByTestId("rules-editor-panel");

    // Initial load error shows Retry button and recovers cleanly
    const loadErrorBanner = await within(panel).findByTestId("rules-load-error");
    expect(loadErrorBanner.textContent).toContain("Simulated rules load outage.");
    fireEvent.click(within(loadErrorBanner).getByRole("button", { name: "Retry loading rules" }));
    await waitFor(() => {
      expect(within(panel).queryByTestId("rules-load-error")).toBeNull();
    });

    // Add multi-condition rule and test validation error codes + case-sensitive auto-disable
    fireEvent.click(within(panel).getByRole("button", { name: "+ Add rule" }));
    const card0 = within(panel).getByTestId("rule-card-0");
    fireEvent.change(within(card0).getByLabelText("Rule name"), {
      target: { value: "Docs or Code" },
    });

    // Missing assignment target validation
    fireEvent.change(within(card0).getByLabelText("Assign category"), { target: { value: "" } });
    expect(card0.textContent).toContain("Rule must assign at least a project or a category.");
    fireEvent.change(within(card0).getByLabelText("Assign project"), {
      target: { value: "proj-atlas" },
    });

    // Invalid operator for field (`domain-matches` on `app`)
    fireEvent.change(within(card0).getByLabelText(/Condition 1 field/), {
      target: { value: "app" },
    });
    fireEvent.change(within(card0).getByLabelText(/Condition 1 operator/), {
      target: { value: "domain-matches" },
    });
    fireEvent.change(within(card0).getByLabelText(/Condition 1 pattern/), {
      target: { value: "example.test" },
    });
    expect(card0.textContent).toContain('can only be used with "site" or "url"');
    expect(
      (within(card0).getByLabelText(/Case sensitive for condition 1/) as HTMLInputElement).disabled,
    ).toBe(true);

    // URL query/fragment forbidden
    fireEvent.change(within(card0).getByLabelText(/Condition 1 field/), {
      target: { value: "url" },
    });
    fireEvent.change(within(card0).getByLabelText(/Condition 1 operator/), {
      target: { value: "contains" },
    });
    fireEvent.change(within(card0).getByLabelText(/Condition 1 pattern/), {
      target: { value: "https://docs.example.test?secret=1" },
    });
    expect(card0.textContent).toContain("cannot contain query strings");

    // Too many glob wildcards
    fireEvent.change(within(card0).getByLabelText(/Condition 1 field/), {
      target: { value: "title" },
    });
    fireEvent.change(within(card0).getByLabelText(/Condition 1 operator/), {
      target: { value: "glob" },
    });
    fireEvent.change(within(card0).getByLabelText(/Condition 1 pattern/), {
      target: { value: "*a*b*c*d*e*f*g*h*i*" },
    });
    expect(card0.textContent).toContain("cannot contain more than 8 wildcards");

    // Invalid domain pattern on site
    fireEvent.change(within(card0).getByLabelText(/Condition 1 field/), {
      target: { value: "site" },
    });
    fireEvent.change(within(card0).getByLabelText(/Condition 1 operator/), {
      target: { value: "domain-matches" },
    });
    fireEvent.change(within(card0).getByLabelText(/Condition 1 pattern/), {
      target: { value: "https://bad/path" },
    });
    expect(card0.textContent).toContain("Provide a bare hostname");

    // Fix Condition 1 -> valid rule, then navigate to Next day in Day view -> unsaved draft MUST survive!
    fireEvent.change(within(card0).getByLabelText(/Condition 1 pattern/), {
      target: { value: "docs.example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => {
      expect((screen.getByLabelText("Select date") as HTMLInputElement).value).toBe("2026-03-10");
    });
    // Panel stayed mounted and kept the unsaved rule!
    expect(screen.getByTestId("rules-editor-panel")).toBe(panel);
    expect(
      (within(within(panel).getByTestId("rule-card-0")).getByLabelText("Rule name") as HTMLInputElement)
        .value,
    ).toBe("Docs or Code");

    // Switch preview scope to Selected week -> sends half-open-range for the week
    await waitFor(() => {
      expect(
        (within(panel).getByRole("button", { name: "Run dry-run preview" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Selected week" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Run dry-run preview" }));
    await within(panel).findByTestId("rules-preview-results");
    expect(mock.getState().previewQueries[0]).toEqual({
      kind: "half-open-range",
      deviceId: "workstation-alpha",
      start: "2026-03-09T00:00:00.000Z",
      end: "2026-03-16T00:00:00.000Z",
    });

    // Switch preview scope to Custom range -> reject inverted and >14-day ranges client-side
    fireEvent.click(within(panel).getByRole("button", { name: "Custom range" }));
    fireEvent.change(within(panel).getByLabelText("Preview from"), {
      target: { value: "2026-03-10" },
    });
    fireEvent.change(within(panel).getByLabelText("Preview to"), {
      target: { value: "2026-03-08" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Run dry-run preview" }));
    expect(panel.textContent).toContain("end date must be on or after start date");

    fireEvent.change(within(panel).getByLabelText("Preview to"), {
      target: { value: "2026-03-30" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Run dry-run preview" }));
    expect(panel.textContent).toContain("cannot exceed 14 days (336 hours)");
    expect(mock.getState().previewCalls).toBe(1);

    // Valid custom range succeeds
    fireEvent.change(within(panel).getByLabelText("Preview to"), {
      target: { value: "2026-03-12" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Run dry-run preview" }));
    await waitFor(() => {
      expect(mock.getState().previewCalls).toBe(2);
    });
    expect(mock.getState().previewQueries[1]).toEqual({
      kind: "half-open-range",
      deviceId: "workstation-alpha",
      start: "2026-03-10T00:00:00.000Z",
      end: "2026-03-13T00:00:00.000Z",
    });

    // Discard draft restores saved empty ruleset without writing
    fireEvent.click(within(panel).getByRole("button", { name: "Discard draft" }));
    expect(within(panel).queryByTestId("rule-card-0")).toBeNull();
    expect(mock.getState().putCalls).toBe(0);
  });
});
