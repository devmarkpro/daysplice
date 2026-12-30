// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient, type ClientTransport } from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import {
  DEVICES_ENDPOINT_PATH,
  EDIT_CORRECT_ENDPOINT_PATH,
  EDIT_ORGANIZATION_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";

afterEach(() => {
  cleanup();
});

function createAttributedBrowserTransport(options?: {
  readonly includeWebIncomplete?: boolean;
  readonly onCorrectBody?: (body: Record<string, unknown>) => void;
}): ClientTransport {
  const reportingTimeZone = "UTC";
  const device = {
    deviceId: "workstation-alpha",
    hostname: "workstation-alpha",
    windowBucketId: "aw-watcher-window_workstation-alpha",
    afkBucketId: "aw-watcher-afk_workstation-alpha",
    webBucketIds: ["aw-watcher-web-chrome_workstation-alpha"],
    watchers: {
      window: "present" as const,
      afk: "present" as const,
      web: "present" as const,
    },
  };

  const spans = [
    {
      kind: "active" as const,
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:20:00.000Z",
      durationMs: 20 * 60_000,
      app: "Google Chrome",
      site: "docs.example.test",
      url: "https://docs.example.test/guide/intro",
      continuesBefore: false,
      continuesAfter: false,
      sources: [
        {
          eventId: "aw-watcher-window_workstation-alpha:1",
          bucketId: "aw-watcher-window_workstation-alpha",
          app: "Google Chrome",
          title: "Intro Guide - Docs (synthetic)",
          site: "docs.example.test",
          url: "https://docs.example.test/guide/intro",
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:20:00.000Z",
          durationMs: 20 * 60_000,
          originalStart: "2026-03-09T09:00:00.000Z",
          originalEnd: "2026-03-09T09:30:00.000Z",
          continuesBefore: false,
          continuesAfter: false,
        },
      ],
    },
    {
      kind: "active" as const,
      start: "2026-03-09T09:20:00.000Z",
      end: "2026-03-09T09:30:00.000Z",
      durationMs: 10 * 60_000,
      app: "Google Chrome",
      continuesBefore: false,
      continuesAfter: false,
      sources: [
        {
          eventId: "aw-watcher-window_workstation-alpha:1",
          bucketId: "aw-watcher-window_workstation-alpha",
          app: "Google Chrome",
          title: "Private browsing (synthetic)",
          start: "2026-03-09T09:20:00.000Z",
          end: "2026-03-09T09:30:00.000Z",
          durationMs: 10 * 60_000,
          originalStart: "2026-03-09T09:00:00.000Z",
          originalEnd: "2026-03-09T09:30:00.000Z",
          continuesBefore: false,
          continuesAfter: false,
        },
      ],
    },
  ];

  const totals = {
    activeMs: 30 * 60_000,
    idleMs: 0,
    unknownMs: 0,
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
            reportingTimeZone,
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
            csrfToken: "synthetic-csrf-token-14",
            expiresAt: "2026-03-10T12:00:00.000Z",
          },
        };
      }
      if (req.path === DEVICES_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            reportingTimeZone,
            status: "ready",
            devices: [device],
          },
        };
      }
      if (req.path === EDIT_ORGANIZATION_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            revision: 0,
            projects: [],
            categories: [],
          },
        };
      }
      if (req.path === EDIT_CORRECT_ENDPOINT_PATH && req.method === "POST") {
        options?.onCorrectBody?.((req.body ?? {}) as Record<string, unknown>);
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            operation: "correct-captured-span",
            revision: 1,
            canUndo: true,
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
            reportingTimeZone,
            device,
            query: isRange
              ? { kind: "half-open-range" }
              : { kind: "local-day", localDate: params.get("date") ?? "2026-03-09" },
            range: isRange
              ? {
                  start: params.get("start") ?? "2026-03-09T00:00:00.000Z",
                  end: params.get("end") ?? "2026-03-16T00:00:00.000Z",
                  durationMs: 7 * 24 * 60 * 60_000,
                }
              : {
                  start: "2026-03-09T00:00:00.000Z",
                  end: "2026-03-10T00:00:00.000Z",
                  durationMs: 24 * 60 * 60_000,
                },
            state: "ok",
            truncated: false,
            incompleteRanges: [],
            ...(options?.includeWebIncomplete
              ? {
                  webIncompleteRanges: [
                    {
                      bucketId: "aw-watcher-web-chrome_workstation-alpha",
                      start: "2026-03-09T09:20:00.000Z",
                      end: "2026-03-09T09:30:00.000Z",
                      reason: "read-failed" as const,
                    },
                  ],
                }
              : {}),
            revision: 0,
            canUndo: false,
            observed: {
              basis: "observed",
              spans,
              totals,
            },
            edited: {
              basis: "edited",
              spans,
              totals: {
                activeMs: 30 * 60_000,
                observedActiveMs: 30 * 60_000,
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
}

describe("Browser attribution UI in Day and Week views", () => {
  it("shows attributed site labels, Apps & sites breakdown, and web-incomplete notice while keeping sanitized URLs absent from DOM text and attributes until expanded, and preserves site label on gesture commit", async () => {
    window.history.replaceState(null, "", "/?date=2026-03-09&device=workstation-alpha");
    const submittedCorrections: Record<string, unknown>[] = [];
    const client = createDayspliceClient(
      createAttributedBrowserTransport({
        includeWebIncomplete: true,
        onCorrectBody: (body) => submittedCorrections.push(body),
      }),
    );
    render(<App client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId("observed-active-total").textContent).toBe("30m");
    });

    // Partial web attribution notice explains browser-app fallback without claiming idle periods were excluded
    const webNotice = screen.getByTestId("web-incomplete-notice");
    expect(webNotice.textContent).toContain("browser app name");
    expect(webNotice.textContent).not.toContain("Uncertain idle periods");

    // Sidebar switches heading to "Apps & sites" and replaces covered Chrome duration with docs.example.test
    expect(screen.getByRole("heading", { name: "Apps & sites" })).toBeTruthy();
    const table = screen.getByRole("table", {
      name: "Observed active time by application and site",
    });
    expect(table.textContent).toContain("docs.example.test");
    expect(table.textContent).toContain("20m");
    expect(table.textContent).toContain("Google Chrome");
    expect(table.textContent).toContain("10m");

    // Collapsed Day card shows site + "via Google Chrome", while sanitized URL and title stay absent from ALL DOM text & attributes
    const siteCard = screen.getByRole("button", { name: /docs\.example\.test.*via Google Chrome/ });
    expect(document.body.innerHTML).not.toContain("https://docs.example.test/guide/intro");
    expect(document.body.innerHTML).not.toContain("Intro Guide - Docs");

    // Keyboard gesture commit on attributed browser card preserves site label ("docs.example.test"), NOT "Google Chrome"
    fireEvent.keyDown(siteCard, { key: "ArrowDown", code: "ArrowDown", altKey: true });
    fireEvent.keyDown(siteCard, { key: "Enter", code: "Enter" });
    await waitFor(() => {
      expect(submittedCorrections).toHaveLength(1);
    });
    expect(submittedCorrections[0]?.["label"]).toBe("docs.example.test");

    // Expanding reveals plain-text sanitized URL (never a clickable link)
    fireEvent.click(siteCard);
    const urlLine = screen.getByTestId("source-sanitized-url");
    expect(urlLine.textContent).toBe("https://docs.example.test/guide/intro");
    expect(urlLine.closest("a")).toBeNull();

    // Switch to Week view and verify site label + inspector collapsed URL privacy (checking full DOM attributes via innerHTML)
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    await waitFor(() => {
      expect(screen.getByTestId("week-timeline-grid")).toBeTruthy();
    });
    expect(document.body.innerHTML).not.toContain("https://docs.example.test/guide/intro");
    expect(document.body.innerHTML).not.toContain("Intro Guide - Docs");

    const weekBlock = screen.getByRole("button", {
      name: /Mon, Mar 9 09:00 – 09:20, docs\.example\.test/,
    });
    fireEvent.click(weekBlock);
    const inspector = screen.getByTestId("week-selection-inspector");
    expect(inspector.textContent).toContain("docs.example.test");
    expect(inspector.textContent).toContain("via Google Chrome");
    expect(inspector.innerHTML).not.toContain("https://docs.example.test/guide/intro");
    expect(inspector.innerHTML).not.toContain("Intro Guide - Docs");

    fireEvent.click(screen.getByRole("button", { name: /Show window details/ }));
    expect(screen.getByTestId("source-sanitized-url").textContent).toBe(
      "https://docs.example.test/guide/intro",
    );
  });
});
