// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDayspliceClient,
  type ClientTransport,
  type TransportRequest,
  type TransportResponse,
} from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import { getTimelineRowKey, type DaySelection } from "../../src/client/day-review/daySelection.ts";
import { DaySessions } from "../../src/client/day-review/SessionReview.tsx";
import {
  TimelineCardList,
  type TimelineCardEditHandlers,
} from "../../src/client/day-review/TimelineCardList.tsx";
import type { SelectedIntervalRef } from "../../src/client/day-review/WeekTimelineGrid.tsx";
import {
  DEFAULT_ICON_SETTINGS_V1,
  DEVICES_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  EDIT_ORGANIZATION_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  ICON_CACHE_ENDPOINT_PATH,
  ICON_CACHE_REFRESH_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
  SETTINGS_ENDPOINT_PATH,
  type EditedTimelineSpanV1,
  type ReviewSettingsV1,
} from "../../src/contracts/index.ts";
import {
  computeEditedTimelineTotals,
  computeObservedTimelineTotals,
  EMPTY_ORGANIZATION_FILTER,
  getTimelineSpanContinuationGroupId,
  getTimelineSpanSelectionKey,
  type ObservedTimelineSpan,
} from "../../src/domain/index.ts";

const DAY_1 = "2026-03-09";
const DAY_2 = "2026-03-10";

function at(date: string, hours: number, minutes = 0, seconds = 0, ms = 0): string {
  const base = Date.parse(`${date}T00:00:00.000Z`);
  return new Date(base + ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms).toISOString();
}

function makeActive(date: string, start: string, end: string, app: string): EditedTimelineSpanV1 {
  const durationMs = Date.parse(end) - Date.parse(start);
  return {
    kind: "active",
    app,
    start,
    end,
    durationMs,
    continuesBefore: false,
    continuesAfter: false,
    sources: [
      {
        eventId: `win-${date}-${app}-${start}`,
        bucketId: "aw-watcher-window_workstation-alpha",
        app,
        title: `Synthetic ${app} document`,
        start,
        end,
        originalStart: start,
        originalEnd: end,
        durationMs,
        continuesBefore: false,
        continuesAfter: false,
      },
    ],
    projectId: null,
    categoryId: null,
    projectSource: "unassigned",
    categorySource: "unassigned",
  };
}

function makeIdle(start: string, end: string): EditedTimelineSpanV1 {
  return {
    kind: "idle",
    start,
    end,
    durationMs: Date.parse(end) - Date.parse(start),
    continuesBefore: false,
    continuesAfter: false,
    sourceEventIds: [`idle-${start}`],
  };
}

function makeUnknown(
  start: string,
  end: string,
  options: {
    readonly reason?: "missing-window-data" | "missing-idle-status";
    readonly continuesBefore?: boolean;
    readonly continuesAfter?: boolean;
  } = {},
): EditedTimelineSpanV1 {
  const durationMs = Date.parse(end) - Date.parse(start);
  const reason = options.reason ?? "missing-window-data";
  return {
    kind: "unknown",
    reason,
    start,
    end,
    durationMs,
    continuesBefore: options.continuesBefore ?? false,
    continuesAfter: options.continuesAfter ?? false,
    sources:
      reason === "missing-idle-status"
        ? [
            {
              eventId: `win-unknown-${start}`,
              bucketId: "aw-watcher-window_workstation-alpha",
              app: "Notebook",
              title: "Synthetic capture without idle status",
              start,
              end,
              originalStart: start,
              originalEnd: end,
              durationMs,
              continuesBefore: options.continuesBefore ?? false,
              continuesAfter: options.continuesAfter ?? false,
            },
          ]
        : [],
    sourceEventIds:
      reason === "missing-idle-status" ? [`win-unknown-${start}`] : [`unk-${start}`],
  };
}

function createDayTransport(options: {
  readonly days: Readonly<Record<string, readonly EditedTimelineSpanV1[]>>;
  readonly initialFoldSeconds?: number;
}): ClientTransport {
  let review: ReviewSettingsV1 = { foldGapsUnderSeconds: options.initialFoldSeconds ?? 1 };
  const device = {
    deviceId: "workstation-alpha",
    hostname: "workstation-alpha",
    watchers: { window: "present" as const, afk: "present" as const, web: "missing" as const },
    windowBucketId: "aw-watcher-window_workstation-alpha",
    afkBucketId: "aw-watcher-afk_workstation-alpha",
    webBucketIds: [],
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
      if (req.path === SESSION_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            authenticated: true,
            csrfToken: "csrf-fold-intervals-token",
            expiresAt: "2027-01-02T00:00:00.000Z",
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
      if (req.path === ICON_CACHE_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            enabled: true,
            fetchOnline: false,
            source: "auto",
            cacheVersion: 0,
            cacheDir: "/srv/daysplice-example/data/icon-cache",
            entryCount: 0,
            negativeEntryCount: 0,
            failedLookups: [],
            totalBytes: 0,
            maxEntries: 500,
            maxBytes: 26_214_400,
            lastRefreshedAt: null,
          },
        };
      }
      if (req.path === SETTINGS_ENDPOINT_PATH && req.method === "GET") {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            settings: { icons: { ...DEFAULT_ICON_SETTINGS_V1 }, review: { ...review } },
            service: {
              appVersion: "0.1.0",
              host: "127.0.0.1",
              port: 43110,
              reportingTimeZone: "UTC",
              activityWatchUrl: "http://127.0.0.1:5600",
              hasActivityWatchApiKey: false,
              mcpTokenCount: 0,
              mcpProposalTtlMs: 600_000,
              serveClient: true,
            },
            paths: {
              dataDir: "/srv/daysplice-example/data",
              configPath: "/srv/daysplice-example/data/config.json",
              databasePath: "/srv/daysplice-example/data/daysplice.sqlite",
              backupsDir: "/srv/daysplice-example/data/backups",
              configExists: true,
              configPermissionsOk: true,
              configPermissionWarning: null,
              databaseExists: true,
            },
          },
        };
      }
      if (req.path === SETTINGS_ENDPOINT_PATH && req.method === "PATCH") {
        const body = req.body as { readonly review?: Partial<ReviewSettingsV1> };
        if (body.review?.foldGapsUnderSeconds !== undefined) {
          review = { foldGapsUnderSeconds: body.review.foldGapsUnderSeconds };
        }
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            settings: { icons: { ...DEFAULT_ICON_SETTINGS_V1 }, review: { ...review } },
            service: {
              appVersion: "0.1.0",
              host: "127.0.0.1",
              port: 43110,
              reportingTimeZone: "UTC",
              activityWatchUrl: "http://127.0.0.1:5600",
              hasActivityWatchApiKey: false,
              mcpTokenCount: 0,
              mcpProposalTtlMs: 600_000,
              serveClient: true,
            },
            paths: {
              dataDir: "/srv/daysplice-example/data",
              configPath: "/srv/daysplice-example/data/config.json",
              databasePath: "/srv/daysplice-example/data/daysplice.sqlite",
              backupsDir: "/srv/daysplice-example/data/backups",
              configExists: true,
              configPermissionsOk: true,
              configPermissionWarning: null,
              databaseExists: true,
            },
          },
        };
      }
      if (req.path.startsWith(EDITED_TIMELINE_ENDPOINT_PATH)) {
        const url = new URL(`http://127.0.0.1${req.path}`);
        const date = url.searchParams.get("date") ?? DAY_1;
        const spans = options.days[date] ?? [];
        const observedSpans = spans as readonly ObservedTimelineSpan[];
        const rangeStart = `${date}T00:00:00.000Z`;
        const nextDate = date === DAY_1 ? DAY_2 : "2026-03-11";
        const rangeEnd = `${nextDate}T00:00:00.000Z`;
        const rangeDurationMs = Date.parse(rangeEnd) - Date.parse(rangeStart);
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            reportingTimeZone: "UTC",
            device,
            query: { kind: "local-day", localDate: date },
            range: { start: rangeStart, end: rangeEnd, durationMs: rangeDurationMs },
            state: spans.length > 0 ? "ok" : "empty",
            truncated: false,
            incompleteRanges: [],
            revision: 0,
            canUndo: false,
            projects: [],
            categories: [],
            observed: {
              basis: "observed",
              spans,
              totals: computeObservedTimelineTotals(observedSpans),
            },
            edited: {
              basis: "edited",
              spans,
              totals: computeEditedTimelineTotals(spans),
              entries: [],
              hiddenSpans: [],
              fieldOverrides: [],
              workBlocks: [],
            },
          },
        };
      }
      return {
        status: 404,
        body: { contractVersion: "1.0", code: "not-found", message: "Not found" },
      };
    },
  };
}

function createNoopEditHandlers(): TimelineCardEditHandlers {
  return {
    savedEntries: [],
    isMutating: false,
    onCreateFromSpan: vi.fn(),
    onCorrectCaptured: vi.fn(),
    onHideCaptured: vi.fn(),
    onEditEntry: vi.fn(),
    onSplitEntry: vi.fn(),
    onMergeEntry: vi.fn(),
    onDeleteEntry: vi.fn(),
    onRestoreSpan: vi.fn(),
    onUpdateEntryOrganization: vi.fn(),
    onSetSpanFieldOverride: vi.fn(),
    onBatchAssign: vi.fn(),
    onCommitGesture: vi.fn(),
  };
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.history.replaceState(null, "", `/day/${DAY_1}?device=workstation-alpha`);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Fold short Unknown gaps in Intervals (#163)", () => {
  it("folds a 1 ms seam between captures at 1 s without changing the Unknown total", async () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0, 0), at(DAY_1, 9, 0, 8), "Notebook"),
      makeUnknown(at(DAY_1, 9, 0, 8), at(DAY_1, 9, 0, 8, 1)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 8, 1), at(DAY_1, 9, 0, 16), "Terminal"),
    ];
    const client = createDayspliceClient(createDayTransport({ days: { [DAY_1]: spans } }));
    render(<App client={client} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);

    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    const rows = within(timeline).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Notebook");
    expect(rows[1]).toHaveTextContent("Terminal");
    expect(rows[0]).toHaveAttribute("data-span-index", "0");
    expect(rows[1]).toHaveAttribute("data-span-index", "2");
    expect(within(timeline).queryByText("No window data")).toBeNull();

    const bar = within(timeline).getByTestId("folded-gaps-bar");
    const status = within(bar).getByRole("status");
    expect(status).toHaveAttribute("aria-atomic", "true");
    expect(status).toHaveTextContent("1 gap under a second folded, <1s in all");
    const showButton = within(bar).getByRole("button", { name: "Show gaps" });
    expect(showButton).not.toHaveAttribute("aria-pressed");

    // The Unknown total still includes the 1 ms seam (<1s).
    expect(screen.getByTestId("edited-unknown-total")).toHaveTextContent("<1s");
  });

  it("folds a 4 s gap with a 10 s setting and folds nothing when set to 0", async () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0, 0), at(DAY_1, 9, 0, 8), "Notebook"),
      makeUnknown(at(DAY_1, 9, 0, 8), at(DAY_1, 9, 0, 12)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 12), at(DAY_1, 9, 0, 20), "Terminal"),
    ];
    const client10 = createDayspliceClient(
      createDayTransport({ days: { [DAY_1]: spans }, initialFoldSeconds: 10 }),
    );
    render(<App client={client10} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);

    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    await waitFor(() => {
      expect(within(timeline).getByTestId("folded-gaps-bar")).toHaveTextContent(
        "1 gap under 10 seconds folded, 4s in all",
      );
    });
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(2);

    // At 0 seconds, Intervals folds nothing and shows no line.
    cleanup();
    const client0 = createDayspliceClient(
      createDayTransport({ days: { [DAY_1]: spans }, initialFoldSeconds: 0 }),
    );
    render(<App client={client0} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);
    const timeline0 = await screen.findByRole("region", { name: "Day timeline" });
    await waitFor(() => {
      expect(within(timeline0).getAllByRole("listitem")).toHaveLength(3);
    });
    expect(within(timeline0).queryByTestId("folded-gaps-bar")).toBeNull();
  });

  it("keeps Show gaps across days for the visit and folds them again on Fold gaps", async () => {
    const day1Spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0, 0), at(DAY_1, 9, 0, 8), "Notebook"),
      makeUnknown(at(DAY_1, 9, 0, 8), at(DAY_1, 9, 0, 8, 400)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 8, 400), at(DAY_1, 9, 0, 16), "Terminal"),
    ];
    const day2Spans = [
      makeActive(DAY_2, at(DAY_2, 10, 0, 0), at(DAY_2, 10, 0, 8), "Studio"),
      makeUnknown(at(DAY_2, 10, 0, 8), at(DAY_2, 10, 0, 8, 250)),
      makeActive(DAY_2, at(DAY_2, 10, 0, 8, 250), at(DAY_2, 10, 0, 16), "Mail Desk"),
    ];
    const client = createDayspliceClient(
      createDayTransport({ days: { [DAY_1]: day1Spans, [DAY_2]: day2Spans } }),
    );
    render(<App client={client} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);

    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(2);

    fireEvent.click(within(timeline).getByRole("button", { name: "Show gaps" }));
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(3);
    expect(within(timeline).getByText("No window data")).toBeInTheDocument();
    expect(within(timeline).getByRole("button", { name: "Fold gaps" })).not.toHaveAttribute("aria-pressed");

    // Navigate to the next day: gaps stay shown for the visit.
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => {
      const nextTimeline = screen.getByRole("region", { name: "Day timeline" });
      expect(within(nextTimeline).getByText("Mail Desk")).toBeInTheDocument();
    });
    const day2Timeline = screen.getByRole("region", { name: "Day timeline" });
    expect(within(day2Timeline).getAllByRole("listitem")).toHaveLength(3);
    expect(within(day2Timeline).getByText("No window data")).toBeInTheDocument();

    // Choosing Fold gaps folds them again.
    fireEvent.click(within(day2Timeline).getByRole("button", { name: "Fold gaps" }));
    expect(within(day2Timeline).getAllByRole("listitem")).toHaveLength(2);
    expect(within(day2Timeline).queryByText("No window data")).toBeNull();
  });

  it("keeps Unknown cards that are at or above the limit, have captures without idle status, or continue across midnight", async () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0), at(DAY_1, 10, 0), "Notebook"),
      makeUnknown(at(DAY_1, 10, 0, 0), at(DAY_1, 10, 0, 2)),
      makeActive(DAY_1, at(DAY_1, 10, 0, 2), at(DAY_1, 11, 0), "Terminal"),
      makeUnknown(at(DAY_1, 11, 0, 0), at(DAY_1, 11, 0, 0, 500), { reason: "missing-idle-status" }),
      makeActive(DAY_1, at(DAY_1, 11, 0, 0, 500), at(DAY_1, 23, 59, 59, 500), "Studio"),
      makeUnknown(at(DAY_1, 23, 59, 59, 500), at(DAY_2, 0, 0, 0), { continuesAfter: true }),
    ];
    const client = createDayspliceClient(createDayTransport({ days: { [DAY_1]: spans } }));
    render(<App client={client} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);

    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(6);
    expect(within(timeline).queryByTestId("folded-gaps-bar")).toBeNull();
    expect(within(timeline).getByText("No idle status")).toBeInTheDocument();
    expect(within(timeline).getByText("Continues into next day")).toBeInTheDocument();
  });

  it("reveals one folded gap selected and focused from Sessions Inspect and Find time while keeping other gaps folded", async () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0), at(DAY_1, 9, 30), "Notebook"),
      makeIdle(at(DAY_1, 9, 30), at(DAY_1, 9, 35)),
      makeUnknown(at(DAY_1, 9, 35, 0), at(DAY_1, 9, 35, 0, 400)),
      makeActive(DAY_1, at(DAY_1, 9, 35, 0, 400), at(DAY_1, 10, 0), "Terminal"),
      makeUnknown(at(DAY_1, 10, 0, 0), at(DAY_1, 10, 0, 0, 300)),
      makeActive(DAY_1, at(DAY_1, 10, 0, 0, 300), at(DAY_1, 10, 30), "Studio"),
    ];
    const client = createDayspliceClient(createDayTransport({ days: { [DAY_1]: spans } }));
    render(<App client={client} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);

    await screen.findByRole("region", { name: "Day timeline" });

    // 1. Switch to Sessions, expand the break of 5m Idle + 400ms Unknown, and choose Inspect on the 400ms Unknown.
    fireEvent.click(screen.getByRole("button", { name: "Sessions" }));
    const sessions = await screen.findByRole("region", { name: "Day sessions" });
    fireEvent.click(within(sessions).getByRole("button", { name: /Idle 5m/ }));
    const details = within(within(sessions).getByRole("region", { name: "Interval details" }));
    const unknownMember = details.getByRole("group", { name: /Unknown/ });
    fireEvent.click(within(unknownMember).getByRole("button", { name: "Inspect" }));

    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    const revealed = timeline.querySelector<HTMLElement>('[data-selected="true"]');
    expect(revealed).toBeInstanceOf(HTMLElement);
    expect(revealed).toHaveTextContent("No window data");
    expect(revealed).toHaveTextContent("09:35:00.000");
    expect(document.activeElement).toBe(revealed?.closest("li"));
    // The other 300 ms folded gap stays folded.
    expect(timeline.querySelectorAll("li[data-span-index]")).toHaveLength(5);
    expect(within(timeline).getByTestId("folded-gaps-bar")).toHaveTextContent(
      "1 gap under a second folded, <1s in all",
    );

    // 2. Click Notebook to move selection off the 400ms gap, then reveal it via Find time -> Show in timeline.
    fireEvent.click(within(timeline).getByRole("button", { name: /Notebook/ }));
    expect(timeline.querySelectorAll("li[data-span-index]")).toHaveLength(4);

    fireEvent.click(screen.getByRole("button", { name: "Find time" }));
    const agenda = await screen.findByRole("list", { name: "Activity agenda" });
    const unknownAgendaItem = within(agenda).getAllByRole("button", { name: /Unknown/ })[0];
    if (!unknownAgendaItem) throw new Error("Expected Unknown agenda item in Find time");
    fireEvent.click(unknownAgendaItem);
    fireEvent.click(await screen.findByRole("button", { name: "Show in timeline" }));

    await waitFor(() => {
      const selected = timeline.querySelector<HTMLElement>('[data-selected="true"]');
      expect(selected).toHaveTextContent("09:35:00.000");
      expect(document.activeElement).toBe(selected?.closest("li"));
    });
    // The other folded gap still stays folded.
    expect(timeline.querySelectorAll("li[data-span-index]")).toHaveLength(5);
  });

  it("jumps into folded time onto Terminal, selects past it with 1 band and 2 intervals, and drops ticked gaps on Fold gaps", async () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0), at(DAY_1, 9, 10), "Notebook"),
      makeUnknown(at(DAY_1, 9, 10, 0), at(DAY_1, 9, 10, 0, 400)),
      makeActive(DAY_1, at(DAY_1, 9, 10, 0, 400), at(DAY_1, 9, 20), "Terminal"),
    ];
    const client = createDayspliceClient(createDayTransport({ days: { [DAY_1]: spans } }));
    render(<App client={client} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);

    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    const strip = screen.getByTestId("day-strip");
    const svg = strip.querySelector("svg");
    if (!svg) throw new Error("Missing strip SVG");
    svg.getBoundingClientRect = () => ({
      left: 0, width: 1000, top: 0, height: 24, right: 1000, bottom: 24, x: 0, y: 0, toJSON: () => ({}),
    });
    const surface = screen.getByTestId("strip-surface");
    surface.setPointerCapture = vi.fn();

    const marks = [...strip.querySelectorAll('rect[data-kind="active"]')];
    expect(marks).toHaveLength(2);
    const notebookEndX = Number(marks[0]?.getAttribute("x") ?? "0") + Number(marks[0]?.getAttribute("width") ?? "0");
    const notebookX = Number(marks[0]?.getAttribute("x") ?? "0") + Number(marks[0]?.getAttribute("width") ?? "0") / 2;
    const terminalStartX = Number(marks[1]?.getAttribute("x") ?? "0");
    const terminalMidX = terminalStartX + Number(marks[1]?.getAttribute("width") ?? "0") / 2;
    expect(terminalStartX).toBeGreaterThan(notebookEndX);

    // Click strictly inside the 400 ms folded gap between Notebook's mark and Terminal's mark.
    fireEvent.click(surface, { clientX: (notebookEndX + terminalStartX) / 2 });
    const terminalRow = timeline.querySelector<HTMLElement>('li[data-span-index="2"]');
    expect(terminalRow).toHaveAttribute("data-landed", "true");
    expect(terminalRow?.querySelector('[data-selected="true"]')).toBeInstanceOf(HTMLElement);

    // Drag across the strip from Notebook to Terminal: ticks both, counts 2 intervals, draws 1 band.
    fireEvent.pointerDown(surface, { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: notebookX, clientY: 10 });
    fireEvent.pointerMove(surface, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: terminalMidX, clientY: 10 });
    fireEvent.pointerUp(surface, { pointerId: 1, pointerType: "mouse", clientX: terminalMidX, clientY: 10 });
    fireEvent.click(surface, { clientX: terminalMidX });

    expect(strip.querySelectorAll('[data-testid="selected-range"]')).toHaveLength(1);
    const batchBar = screen.getByTestId("intervals-batch-assign-bar");
    expect(batchBar).toHaveAttribute("aria-label", "Batch assign 2 selected intervals, 09:00 – 09:20");
    expect(batchBar).toHaveTextContent("2 selected");
    const checkboxes = within(timeline).getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).toBeChecked();

    // Scenario: Fold after ticking a gap. Show gaps, select the stretch including the gap (3 intervals), then Fold gaps.
    fireEvent.click(within(timeline).getByRole("button", { name: "Show gaps" }));
    fireEvent.pointerDown(surface, { pointerId: 2, pointerType: "mouse", button: 0, buttons: 1, clientX: notebookX, clientY: 10 });
    fireEvent.pointerMove(surface, { pointerId: 2, pointerType: "mouse", buttons: 1, clientX: terminalMidX, clientY: 10 });
    fireEvent.pointerUp(surface, { pointerId: 2, pointerType: "mouse", clientX: terminalMidX, clientY: 10 });
    fireEvent.click(surface, { clientX: terminalMidX });
    expect(screen.getByTestId("intervals-batch-assign-bar")).toHaveAttribute(
      "aria-label",
      "Batch assign 3 selected intervals, 09:00 – 09:20",
    );
    expect(screen.getByTestId("intervals-batch-assign-bar")).toHaveTextContent("3 selected");

    fireEvent.click(within(timeline).getByRole("button", { name: "Fold gaps" }));
    expect(screen.getByTestId("intervals-batch-assign-bar")).toHaveAttribute(
      "aria-label",
      "Batch assign 2 selected intervals, 09:00 – 09:20",
    );
    expect(screen.getByTestId("intervals-batch-assign-bar")).toHaveTextContent("2 selected");

    // Showing gaps again confirms Fold gaps actually dropped the gap from the selection rather than merely hiding it.
    fireEvent.click(within(timeline).getByRole("button", { name: "Show gaps" }));
    expect(screen.getByTestId("intervals-batch-assign-bar")).toHaveTextContent("2 selected");
    const reShownCheckboxes = within(timeline).getAllByRole("checkbox");
    expect(reShownCheckboxes).toHaveLength(3);
    expect(reShownCheckboxes[0]).toBeChecked();
    expect(reShownCheckboxes[1]).not.toBeChecked();
    expect(reShownCheckboxes[2]).toBeChecked();
  });

  it("skips folded gaps in Shift-click ranges and moves a gesture drop marker off a folded row", () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0), at(DAY_1, 9, 30), "Notebook"),
      makeUnknown(at(DAY_1, 9, 30), at(DAY_1, 9, 30, 0, 400)),
      makeActive(DAY_1, at(DAY_1, 9, 30, 0, 400), at(DAY_1, 10, 0), "Terminal"),
      makeUnknown(at(DAY_1, 10, 0), at(DAY_1, 10, 0, 0, 400)),
    ];
    let latestSelection: DaySelection = new Set();

    function Harness() {
      const [selection, setSelection] = useState<DaySelection>(new Set());
      latestSelection = selection;
      return (
        <TimelineCardList
          deviceId="workstation-alpha"
          spans={spans}
          reportingTimeZone="UTC"
          rangeStartIso={`${DAY_1}T00:00:00.000Z`}
          rangeEndIso={`${DAY_2}T00:00:00.000Z`}
          editHandlers={createNoopEditHandlers()}
          selection={selection}
          onSelectionChange={(update) => setSelection((current) => update(current))}
          foldBelowMs={1000}
          foldSettingSeconds={1}
        />
      );
    }

    render(<Harness />);
    const timeline = screen.getByRole("region", { name: "Day timeline" });
    const checkboxes = within(timeline).getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(2);

    // Shift-click from Notebook to Terminal skips the folded 400 ms gap between them.
    fireEvent.click(checkboxes[0] as HTMLElement);
    fireEvent.mouseDown(checkboxes[1] as HTMLElement, { shiftKey: true });
    fireEvent.click(checkboxes[1] as HTMLElement, { shiftKey: true });
    expect([...latestSelection]).toEqual([
      getTimelineRowKey(spans[0] as EditedTimelineSpanV1),
      getTimelineRowKey(spans[2] as EditedTimelineSpanV1),
    ]);

    // Keyboard-nudge Notebook later so its drop slot lands on the folded gap at index 1 -> moves to top of Terminal (index 2).
    const notebookTrigger = within(timeline).getByRole("button", { name: /Notebook/ });
    fireEvent.keyDown(notebookTrigger, { key: "ArrowDown", code: "ArrowDown", altKey: true });
    const marker1 = screen.getByTestId("timeline-destination-marker");
    expect(marker1.dataset["position"]).toBe("top");
    expect(marker1.closest("li")).toHaveAttribute("data-span-index", "2");

    // Nudge further past Terminal onto the trailing folded gap at index 3 -> moves to bottom of Terminal (index 2).
    for (let step = 0; step < 6; step += 1) {
      fireEvent.keyDown(notebookTrigger, { key: "ArrowDown", code: "ArrowDown", altKey: true });
    }
    const marker2 = screen.getByTestId("timeline-destination-marker");
    expect(marker2.dataset["position"]).toBe("bottom");
    expect(marker2.closest("li")).toHaveAttribute("data-span-index", "2");
  });

  it("keeps the top visible row in view when Show gaps inserts rows above it", () => {
    const computed = globalThis.getComputedStyle.bind(globalThis);
    vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element, pseudo) => {
      const real = computed(element, pseudo);
      if (element.getAttribute("aria-label") !== "Day timeline") return real;
      return new Proxy(real, {
        get(target, prop) {
          if (prop === "overflowY") return "auto";
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    });
    const spans = [
      makeUnknown(at(DAY_1, 9, 0), at(DAY_1, 9, 0, 0, 400)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 0, 400), at(DAY_1, 9, 10), "Notebook"),
      makeUnknown(at(DAY_1, 9, 10), at(DAY_1, 9, 10, 0, 400)),
      makeActive(DAY_1, at(DAY_1, 9, 10, 0, 400), at(DAY_1, 9, 20), "Terminal"),
    ];
    const savedScrollTopRef: RefObject<{ page: boolean; top: number } | null> = { current: null };

    function ScrollHarness() {
      const [shown, setShown] = useState(false);
      return (
        <TimelineCardList
          deviceId="workstation-alpha"
          spans={spans}
          reportingTimeZone="UTC"
          rangeStartIso={`${DAY_1}T00:00:00.000Z`}
          rangeEndIso={`${DAY_2}T00:00:00.000Z`}
          savedScrollTopRef={savedScrollTopRef}
          foldBelowMs={shown ? 0 : 1000}
          foldSettingSeconds={1}
          showFoldedGaps={shown}
          onToggleFoldedGaps={() => setShown((prev) => !prev)}
        />
      );
    }

    render(<ScrollHarness />);
    const viewport = screen.getByRole("region", { name: "Day timeline" });

    // Compute row geometry from current DOM order and scrollTop, like a real browser layout pass.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this === viewport) {
        return { top: 0, bottom: 300, left: 0, right: 600, width: 600, height: 300, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      if (this.dataset["spanIndex"] !== undefined) {
        const siblings = Array.from(this.parentElement?.children ?? []);
        const pos = siblings.indexOf(this);
        const top = pos * 58 - viewport.scrollTop + 54;
        return { top, bottom: top + 54, left: 0, right: 600, width: 600, height: 54, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
      }
      return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });

    // Scroll so row 3 (Terminal) sits at y = 0 (pos 1 -> top = 58 - 112 + 54 = 0, while row 1 is off-screen).
    viewport.scrollTop = 112;
    fireEvent.click(screen.getByRole("button", { name: "Show gaps" }));
    // After Show gaps, 2 gap rows mount above row 3 (+116 px), so scrollTop adjusts from 112 to 228.
    expect(viewport.scrollTop).toBe(228);
  });

  it("keeps Sessions' 1 s separator rule regardless of foldBelowMs, adjusts seam copy and counts only shown intervals", () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0), at(DAY_1, 9, 10), "Notebook"),
      makeUnknown(at(DAY_1, 9, 10), at(DAY_1, 9, 10, 0, 1)),
      makeActive(DAY_1, at(DAY_1, 9, 10, 0, 1), at(DAY_1, 9, 20), "Notebook"),
      makeUnknown(at(DAY_1, 9, 20), at(DAY_1, 9, 20, 4)),
      makeActive(DAY_1, at(DAY_1, 9, 20, 4), at(DAY_1, 9, 30), "Terminal"),
      makeUnknown(at(DAY_1, 9, 30), at(DAY_1, 9, 30, 0, 400)),
      makeActive(DAY_1, at(DAY_1, 9, 30, 0, 400), at(DAY_1, 9, 40), "Studio"),
    ];
    const selection: DaySelection = new Set(spans.slice(0, 3).map(getTimelineRowKey));
    function SessionsHarness({ foldBelowMs }: { readonly foldBelowMs: number }) {
      const [anchor, setAnchor] = useState<string | null>(null);
      return (
        <DaySessions
          spans={spans}
          date={DAY_1}
          zone="UTC"
          filter={EMPTY_ORGANIZATION_FILTER}
          projects={[]}
          categories={[]}
          basis="edited"
          colorBy="tool"
          handlers={createNoopEditHandlers()}
          anchor={anchor}
          onAnchor={setAnchor}
          onInspect={vi.fn()}
          scrollRef={{ current: null }}
          onScrollPosition={vi.fn()}
          selection={selection}
          foldBelowMs={foldBelowMs}
        />
      );
    }
    // At 10 s Intervals fold limit, Sessions still keeps the 4 s separator and skips the 400 ms gap.
    const { rerender } = render(<SessionsHarness foldBelowMs={10_000} />);
    expect(screen.getByTestId("sessions-selection-notice")).toHaveTextContent("2 intervals selected");
    expect(screen.getAllByTestId("session-gap")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Unknown 4s/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Notebook/ }));
    expect(
      screen.getByText(/See Intervals and choose Show gaps for raw evidence\./),
    ).toBeInTheDocument();

    // At 0 s (folding off / Show gaps), Sessions still gives the 400 ms gap no separator and drops Show gaps from the seam note.
    rerender(<SessionsHarness foldBelowMs={0} />);
    expect(screen.getAllByTestId("session-gap")).toHaveLength(1);
    expect(screen.getByText(/See Intervals for raw evidence\./)).toBeInTheDocument();
  });

  it("updates Intervals folding after changing Fold Unknown gaps shorter than in Settings and keeps the 4 s Unknown hatch on the strip", async () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0, 0), at(DAY_1, 9, 0, 8), "Notebook"),
      makeUnknown(at(DAY_1, 9, 0, 8), at(DAY_1, 9, 0, 12)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 12), at(DAY_1, 9, 0, 20), "Terminal"),
    ];
    const client = createDayspliceClient(createDayTransport({ days: { [DAY_1]: spans } }));
    render(<App client={client} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);

    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    expect(timeline.querySelectorAll("li[data-span-index]")).toHaveLength(3);
    expect(within(timeline).queryByTestId("folded-gaps-bar")).toBeNull();

    // Open Settings, set Fold Unknown gaps shorter than to 10 seconds, save, and return to review.
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const input = (await screen.findByLabelText("Fold Unknown gaps shorter than")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save review settings" }));
    await waitFor(() => {
      expect(screen.getByTestId("settings-review-save-status")).toHaveTextContent(
        "Saved review preferences",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "← Back to review" }));
    const updatedTimeline = await screen.findByRole("region", { name: "Day timeline" });
    expect(updatedTimeline.querySelectorAll("li[data-span-index]")).toHaveLength(2);
    expect(within(updatedTimeline).getByTestId("folded-gaps-bar")).toHaveTextContent(
      "1 gap under 10 seconds folded, 4s in all",
    );
    // The 4 s folded gap keeps its hatched Unknown mark on the strip rather than being painted as Terminal.
    expect(
      screen.getByTestId("day-strip").querySelector('rect[data-kind="unknown"]')?.getAttribute("fill"),
    ).toMatch(/^url\(#strip-hatch-/);
  });

  it("includes an explicitly revealed gap in Shift-range selection", () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0, 0), at(DAY_1, 9, 0, 8), "Notebook"),
      makeUnknown(at(DAY_1, 9, 0, 8), at(DAY_1, 9, 0, 8, 400)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 8, 400), at(DAY_1, 9, 0, 16), "Terminal"),
    ];
    const gap = spans[1];
    if (!gap) throw new Error("Expected gap span");
    const selectedInterval: SelectedIntervalRef = {
      localDate: DAY_1,
      selectionKey: getTimelineSpanSelectionKey(gap),
      continuationGroupId: getTimelineSpanContinuationGroupId(gap),
    };
    let latestSelection: DaySelection = new Set();
    function Harness() {
      const [selection, setSelection] = useState<DaySelection>(new Set());
      latestSelection = selection;
      return (
        <TimelineCardList
          deviceId="workstation-alpha"
          spans={spans}
          reportingTimeZone="UTC"
          rangeStartIso={`${DAY_1}T00:00:00.000Z`}
          rangeEndIso={`${DAY_2}T00:00:00.000Z`}
          selectedInterval={selectedInterval}
          editHandlers={createNoopEditHandlers()}
          selection={selection}
          onSelectionChange={(update) => setSelection((current) => update(current))}
          foldBelowMs={1000}
          foldSettingSeconds={1}
          showFoldedGaps={false}
          onToggleFoldedGaps={vi.fn()}
        />
      );
    }
    render(<Harness />);
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);
    fireEvent.click(checkboxes[0] as HTMLElement);
    fireEvent.mouseDown(checkboxes[2] as HTMLElement, { shiftKey: true });
    fireEvent.click(checkboxes[2] as HTMLElement, { shiftKey: true });
    expect(latestSelection).toEqual(new Set(spans.map(getTimelineRowKey)));
  });

  it("clears the Show gaps override on setting transitions so returning to 1s starts folded again", async () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0, 0), at(DAY_1, 9, 0, 8), "Notebook"),
      makeUnknown(at(DAY_1, 9, 0, 8), at(DAY_1, 9, 0, 8, 1)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 8, 1), at(DAY_1, 9, 0, 16), "Terminal"),
    ];
    const client = createDayspliceClient(createDayTransport({ days: { [DAY_1]: spans } }));
    render(<App client={client} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);

    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    fireEvent.click(within(timeline).getByRole("button", { name: "Show gaps" }));
    expect(within(timeline).getByRole("button", { name: "Fold gaps" })).toBeInTheDocument();

    // Change setting to 0, return to review, then change back to 1 and return to review.
    for (const nextValue of ["0", "1"]) {
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      const input = (await screen.findByLabelText("Fold Unknown gaps shorter than")) as HTMLInputElement;
      fireEvent.change(input, { target: { value: nextValue } });
      fireEvent.click(screen.getByRole("button", { name: "Save review settings" }));
      await waitFor(() => {
        expect(screen.getByTestId("settings-review-save-status")).toHaveTextContent(
          "Saved review preferences",
        );
      });
      fireEvent.click(screen.getByRole("button", { name: "← Back to review" }));
      await screen.findByRole("region", { name: "Day timeline" });
    }

    const finalTimeline = screen.getByRole("region", { name: "Day timeline" });
    expect(finalTimeline.querySelectorAll("li[data-span-index]")).toHaveLength(2);
    expect(within(finalTimeline).getByRole("button", { name: "Show gaps" })).toBeInTheDocument();
  });

  it("ignores an older overlapping settings read after focus revalidation loads a newer fold limit", async () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0, 0), at(DAY_1, 9, 0, 8), "Notebook"),
      makeUnknown(at(DAY_1, 9, 0, 8), at(DAY_1, 9, 0, 11)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 11), at(DAY_1, 9, 0, 20), "Terminal"),
    ];
    const pendingInitial: { resolve: (() => void) | null } = { resolve: null };
    let settingsGetCount = 0;
    const baseTransport = createDayTransport({ days: { [DAY_1]: spans } });
    const transport: ClientTransport = {
      async request(req: TransportRequest): Promise<TransportResponse> {
        if (req.path === SETTINGS_ENDPOINT_PATH && req.method === "GET") {
          settingsGetCount += 1;
          const callIndex = settingsGetCount;
          const baseResponse = await baseTransport.request(req);
          if (callIndex === 1) {
            return await new Promise<TransportResponse>((resolve) => {
              pendingInitial.resolve = () => resolve(baseResponse);
            });
          }
          const body = baseResponse.body as {
            settings: { icons: unknown; review: { foldGapsUnderSeconds: number } };
          };
          return {
            ...baseResponse,
            body: {
              ...body,
              settings: { ...body.settings, review: { foldGapsUnderSeconds: 5 } },
            },
          };
        }
        return baseTransport.request(req);
      },
    };

    const client = createDayspliceClient(transport);
    render(<App client={client} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);
    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    await waitFor(() => {
      expect(pendingInitial.resolve).not.toBeNull();
    });

    // Focus revalidation runs while initial settings hydration is still pending and returns 5 s.
    fireEvent(window, new Event("focus"));
    await waitFor(() => {
      expect(within(timeline).getByTestId("folded-gaps-bar")).toHaveTextContent(
        "1 gap under 5 seconds folded, 3s in all",
      );
    });

    // Now the older initial hydration (1 s) resolves and must not overwrite the newer 5 s read.
    if (pendingInitial.resolve === null) throw new Error("Expected pending initial settings read");
    pendingInitial.resolve();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(timeline).getByTestId("folded-gaps-bar")).toHaveTextContent(
      "1 gap under 5 seconds folded, 3s in all",
    );
    expect(timeline.querySelectorAll("li[data-span-index]")).toHaveLength(2);
  });

  it("still applies successful initial settings hydration when a newer overlapping focus read fails", async () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0, 0), at(DAY_1, 9, 0, 8), "Notebook"),
      makeUnknown(at(DAY_1, 9, 0, 8), at(DAY_1, 9, 0, 8, 400)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 8, 400), at(DAY_1, 9, 0, 16), "Terminal"),
    ];
    const pendingInitial: { resolve: (() => void) | null } = { resolve: null };
    let settingsGetCount = 0;
    const baseTransport = createDayTransport({ days: { [DAY_1]: spans }, initialFoldSeconds: 0 });
    const transport: ClientTransport = {
      async request(req: TransportRequest): Promise<TransportResponse> {
        if (req.path === SETTINGS_ENDPOINT_PATH && req.method === "GET") {
          settingsGetCount += 1;
          if (settingsGetCount === 1) {
            const baseResponse = await baseTransport.request(req);
            return await new Promise<TransportResponse>((resolve) => {
              pendingInitial.resolve = () => resolve(baseResponse);
            });
          }
          return {
            status: 503,
            body: {
              contractVersion: "1.0",
              code: "service-unavailable",
              message: "Temporary settings read failure.",
            },
          };
        }
        return baseTransport.request(req);
      },
    };

    const client = createDayspliceClient(transport);
    render(<App client={client} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);
    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    await waitFor(() => {
      expect(pendingInitial.resolve).not.toBeNull();
    });
    // Before hydration resolves, the default 1 s limit folds the 400 ms gap.
    expect(timeline.querySelectorAll("li[data-span-index]")).toHaveLength(2);

    // Focus revalidation starts a newer settings read that fails.
    fireEvent(window, new Event("focus"));
    await waitFor(() => {
      expect(settingsGetCount).toBe(2);
    });

    // Initial hydration (saved value 0) then succeeds and must still disable folding.
    if (pendingInitial.resolve === null) throw new Error("Expected pending initial settings read");
    pendingInitial.resolve();
    await waitFor(() => {
      expect(timeline.querySelectorAll("li[data-span-index]")).toHaveLength(3);
    });
    expect(within(timeline).queryByTestId("folded-gaps-bar")).toBeNull();
  });

  it("keeps a ticked revealed gap in the Sessions selection summary matching Intervals", () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0, 0), at(DAY_1, 9, 0, 8), "Notebook"),
      makeUnknown(at(DAY_1, 9, 0, 8), at(DAY_1, 9, 0, 12)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 12), at(DAY_1, 9, 0, 20), "Terminal"),
    ];
    const gap = spans[1];
    if (!gap) throw new Error("Expected gap span");
    const selectedInterval: SelectedIntervalRef = {
      localDate: DAY_1,
      selectionKey: getTimelineSpanSelectionKey(gap),
      continuationGroupId: getTimelineSpanContinuationGroupId(gap),
    };
    const selection: DaySelection = new Set([
      getTimelineRowKey(spans[0] as EditedTimelineSpanV1),
      getTimelineRowKey(gap),
    ]);
    render(
      <DaySessions
        spans={spans}
        date={DAY_1}
        zone="UTC"
        filter={EMPTY_ORGANIZATION_FILTER}
        projects={[]}
        categories={[]}
        basis="edited"
        colorBy="tool"
        handlers={createNoopEditHandlers()}
        anchor={null}
        onAnchor={vi.fn()}
        onInspect={vi.fn()}
        scrollRef={{ current: null }}
        onScrollPosition={vi.fn()}
        selection={selection}
        selectedInterval={selectedInterval}
        foldBelowMs={10_000}
      />,
    );
    expect(screen.getByTestId("sessions-selection-notice")).toHaveTextContent("2 intervals selected");
  });

  it("still applies a fold-threshold update from focus revalidation when an icon-cache refresh finishes during the read", async () => {
    const spans = [
      makeActive(DAY_1, at(DAY_1, 9, 0, 0), at(DAY_1, 9, 0, 8), "Notebook"),
      makeUnknown(at(DAY_1, 9, 0, 8), at(DAY_1, 9, 0, 11)),
      makeActive(DAY_1, at(DAY_1, 9, 0, 11), at(DAY_1, 9, 0, 20), "Terminal"),
    ];
    let currentFoldSeconds = 1;
    let settingsGetCount = 0;
    const pendingReads: (() => void)[] = [];
    const baseTransport = createDayTransport({ days: { [DAY_1]: spans }, initialFoldSeconds: 1 });
    const transport: ClientTransport = {
      async request(req: TransportRequest): Promise<TransportResponse> {
        if (req.path === ICON_CACHE_REFRESH_ENDPOINT_PATH && req.method === "POST") {
          return {
            status: 200,
            body: {
              contractVersion: "1.0",
              scope: "all",
              refreshedCount: 0,
              failedCount: 0,
              skippedCount: 0,
              status: {
                contractVersion: "1.0",
                enabled: true,
                fetchOnline: true,
                source: "auto",
                cacheDir: "/tmp/daysplice-test/icon-cache",
                cacheVersion: 2,
                entryCount: 0,
                negativeEntryCount: 0,
                failedLookups: [],
                totalBytes: 0,
                maxEntries: 500,
                maxBytes: 25 * 1024 * 1024,
                lastRefreshedAt: "2026-03-09T10:00:00.000Z",
              },
            },
          };
        }
        if (req.path === SETTINGS_ENDPOINT_PATH && req.method === "GET") {
          settingsGetCount += 1;
          const baseResponse = await baseTransport.request(req);
          const body = baseResponse.body as {
            settings: { icons: unknown; review: { foldGapsUnderSeconds: number } };
          };
          const response: TransportResponse = {
            ...baseResponse,
            body: {
              ...body,
              settings: { ...body.settings, review: { foldGapsUnderSeconds: currentFoldSeconds } },
            },
          };
          if (settingsGetCount === 3) {
            await new Promise<void>((resolve) => {
              pendingReads.push(resolve);
            });
          }
          return response;
        }
        return baseTransport.request(req);
      },
    };

    const client = createDayspliceClient(transport);
    render(<App client={client} initialMode="live" initialDate={DAY_1} initialDeviceId="workstation-alpha" />);
    await screen.findByRole("region", { name: "Day timeline" });

    // Open Settings (triggers settings GET #2), then simulate external CLI update to 5 s.
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByLabelText("Fold Unknown gaps shorter than");
    currentFoldSeconds = 5;

    // Trigger focus revalidation (GET #3, held pending) and finish an icon-cache refresh while it is in flight.
    fireEvent(window, new Event("focus"));
    await waitFor(() => {
      expect(pendingReads).toHaveLength(1);
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh icon cache" }));
    await waitFor(() => {
      expect(screen.getByTestId("settings-icon-cache")).toHaveTextContent("v2");
    });

    // Now the in-flight focus settings read finishes and must still update the review fold limit to 5 s.
    const finishRead = pendingReads.shift();
    if (finishRead === undefined) throw new Error("Expected pending settings read");
    finishRead();

    fireEvent.click(screen.getByRole("button", { name: "← Back to review" }));
    const timeline = await screen.findByRole("region", { name: "Day timeline" });
    await waitFor(() => {
      expect(within(timeline).getByTestId("folded-gaps-bar")).toHaveTextContent(
        "1 gap under 5 seconds folded, 3s in all",
      );
    });
  });
});
