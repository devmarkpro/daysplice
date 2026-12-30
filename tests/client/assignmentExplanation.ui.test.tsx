// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient, type ClientTransport } from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import {
  DEVICES_ENDPOINT_PATH,
  EDIT_ORGANIZATION_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";

afterEach(() => {
  cleanup();
});

function createRuleExplainedTransport(): ClientTransport {
  const device = {
    deviceId: "workstation-alpha",
    hostname: "workstation-alpha",
    windowBucketId: "aw-watcher-window_workstation-alpha",
    afkBucketId: "aw-watcher-afk_workstation-alpha",
    webBucketIds: [],
    watchers: { window: "present" as const, afk: "present" as const, web: "missing" as const },
  };
  const project = {
    id: "proj-atlas",
    name: "Atlas",
    color: "teal" as const,
    archivedAt: null,
    createdAt: "2026-03-09T00:00:00.000Z",
    updatedAt: "2026-03-09T00:00:00.000Z",
  };
  const category = {
    id: "cat-development",
    name: "Development",
    color: "teal" as const,
    scope: "global" as const,
    projectId: null,
    archivedAt: null,
    createdAt: "2026-03-09T00:00:00.000Z",
    updatedAt: "2026-03-09T00:00:00.000Z",
  };
  const span = {
    kind: "active" as const,
    start: "2026-03-09T09:00:00.000Z",
    end: "2026-03-09T09:30:00.000Z",
    durationMs: 30 * 60_000,
    app: "Code Studio",
    continuesBefore: false,
    continuesAfter: false,
    projectId: "proj-atlas",
    categoryId: "cat-development",
    projectSource: "rule" as const,
    categorySource: "manual" as const,
    projectRuleId: "rule-atlas",
    assignmentExplanation: {
      project: {
        field: "project" as const,
        source: "rule" as const,
        valueId: "proj-atlas",
        ruleId: "rule-atlas",
        ruleName: "Atlas repo",
        matchedConditions: [
          {
            field: "title" as const,
            operator: "contains" as const,
            pattern: "Atlas -",
            summary: 'title contains "Atlas -"',
          },
        ],
        reason: 'Matched rule "Atlas repo" (title contains "Atlas -")',
      },
      category: {
        field: "category" as const,
        source: "manual" as const,
        valueId: "cat-development",
        ruleId: null,
        ruleName: null,
        overriddenRuleId: "rule-review",
        overriddenRuleName: "PR review",
        matchedConditions: [],
        reason: 'Manual override on Edited span (overrides rule "PR review")',
      },
    },
    sources: [
      {
        eventId: "w1",
        bucketId: "aw-watcher-window_workstation-alpha",
        app: "Code Studio",
        title: "Atlas - confidential-secret-file.ts (synthetic)",
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T09:30:00.000Z",
        durationMs: 30 * 60_000,
        originalStart: "2026-03-09T09:00:00.000Z",
        originalEnd: "2026-03-09T09:30:00.000Z",
        continuesBefore: false,
        continuesAfter: false,
      },
    ],
  };

  return {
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
            csrfToken: "synthetic-csrf-token-15",
            expiresAt: "2026-03-10T12:00:00.000Z",
          },
        };
      }
      if (req.path === DEVICES_ENDPOINT_PATH) {
        return {
          status: 200,
          body: { contractVersion: "1.0", reportingTimeZone: "UTC", status: "ready", devices: [device] },
        };
      }
      if (req.path === EDIT_ORGANIZATION_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            revision: 1,
            canUndo: false,
            projects: [project],
            categories: [category],
          },
        };
      }
      if (req.path.startsWith(`${EDITED_TIMELINE_ENDPOINT_PATH}?`)) {
        const params = new URLSearchParams(req.path.slice(EDITED_TIMELINE_ENDPOINT_PATH.length + 1));
        const isRange = params.has("start");
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            reportingTimeZone: "UTC",
            device,
            query: isRange
              ? { kind: "half-open-range" }
              : { kind: "local-day", localDate: "2026-03-09" },
            range: {
              start: isRange ? (params.get("start") ?? "2026-03-09T00:00:00.000Z") : "2026-03-09T00:00:00.000Z",
              end: isRange ? (params.get("end") ?? "2026-03-16T00:00:00.000Z") : "2026-03-10T00:00:00.000Z",
              durationMs: (isRange ? 7 : 1) * 24 * 60 * 60_000,
            },
            state: "ok",
            truncated: false,
            incompleteRanges: [],
            revision: 1,
            canUndo: false,
            projects: [project],
            categories: [category],
            observed: {
              basis: "observed",
              spans: [{ ...span, categorySource: "rule", assignmentExplanation: { ...span.assignmentExplanation, category: { ...span.assignmentExplanation.category, source: "rule", ruleId: "rule-review", ruleName: "PR review" } } }],
              totals: { activeMs: 30 * 60_000, idleMs: 0, unknownMs: 0 },
            },
            edited: {
              basis: "edited",
              spans: [span],
              totals: { activeMs: 30 * 60_000, observedActiveMs: 30 * 60_000, manualEntryMs: 0, hiddenMs: 0, idleMs: 0, unknownMs: 0 },
              entries: [],
              hiddenSpans: [],
              fieldOverrides: [],
            },
          },
        };
      }
      throw new Error(`Unexpected request ${req.method} ${req.path}`);
    },
  };
}

describe("Assignment explanation UI in Day and Week views", () => {
  it("keeps rule explanations inside expanded details and preserves private window titles hidden until expanded", async () => {
    window.history.replaceState(null, "", "/?date=2026-03-09&device=workstation-alpha");
    render(<App client={createDayspliceClient(createRuleExplainedTransport())} />);

    await waitFor(() => {
      expect(screen.getByTestId("observed-active-total").textContent).toBe("30m");
    });

    // Collapsed Day card hides both private title and expanded explanation block
    expect(document.body.innerHTML).not.toContain("confidential-secret-file.ts");
    expect(screen.queryByTestId("assignment-explanation")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Code Studio.*30m/ }));
    const explanation = screen.getByTestId("assignment-explanation");
    expect(explanation.textContent).toContain('Matched rule "Atlas repo"');
    expect(explanation.textContent).toContain('overrides rule "PR review"');

    // Week view inspector shows the explanation without revealing private window title
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    await waitFor(() => {
      expect(screen.getByTestId("week-timeline-grid")).toBeTruthy();
    });
    expect(document.body.innerHTML).not.toContain("confidential-secret-file.ts");
    expect(screen.getByTestId("assignment-explanation").textContent).toContain(
      'Matched rule "Atlas repo"',
    );
  });
});
