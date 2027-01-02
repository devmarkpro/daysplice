// @vitest-environment jsdom
import { chooseOrganization } from "./chooseOrganization.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CategoryV1, EditedTimelineSpanV1, ProjectV1 } from "../../src/contracts/index.ts";
import {
  EMPTY_ORGANIZATION_FILTER,
  planRangeSelection,
  type EditedTimelineSpan,
} from "../../src/domain/index.ts";
import { BatchAssignControls } from "../../src/client/day-review/BatchAssignControls.tsx";
import { DaySessions } from "../../src/client/day-review/SessionReview.tsx";
import {
  TimelineCardList,
  type TimelineCardEditHandlers,
} from "../../src/client/day-review/TimelineCardList.tsx";
import { getTimelineRowKey } from "../../src/client/day-review/daySelection.ts";

afterEach(() => {
  cleanup();
});

const PROJECTS: readonly ProjectV1[] = [
  {
    id: "proj-atlas",
    name: "Atlas",
    color: "teal",
    archivedAt: null,
    createdAt: "2026-03-09T00:00:00.000Z",
    updatedAt: "2026-03-09T00:00:00.000Z",
  },
  {
    id: "proj-orbit",
    name: "Orbit",
    color: "indigo",
    archivedAt: null,
    createdAt: "2026-03-09T00:00:00.000Z",
    updatedAt: "2026-03-09T00:00:00.000Z",
  },
];

const CATEGORIES: readonly CategoryV1[] = [
  {
    id: "cat-development",
    name: "Development",
    color: "teal",
    scope: "global",
    projectId: null,
    archivedAt: null,
    createdAt: "2026-03-09T00:00:00.000Z",
    updatedAt: "2026-03-09T00:00:00.000Z",
  },
  {
    id: "cat-research",
    name: "Research",
    color: "violet",
    scope: "global",
    projectId: null,
    archivedAt: null,
    createdAt: "2026-03-09T00:00:00.000Z",
    updatedAt: "2026-03-09T00:00:00.000Z",
  },
];

const BASE_MS = Date.parse("2026-03-09T09:00:00.000Z");
function iso(offsetMs: number): string {
  return new Date(BASE_MS + offsetMs).toISOString();
}

function makeActiveV1(
  startMs: number,
  endMs: number,
  overrides: Partial<Extract<EditedTimelineSpanV1, { kind: "active" }>> = {},
): Extract<EditedTimelineSpanV1, { kind: "active" }> {
  const start = iso(startMs);
  const end = iso(endMs);
  const app = overrides.app ?? "Studio";
  return {
    kind: "active",
    start,
    end,
    durationMs: endMs - startMs,
    app,
    continuesBefore: false,
    continuesAfter: false,
    sources: [
      {
        eventId: `ev-${String(startMs)}`,
        bucketId: "b-win",
        app,
        title: "Synthetic draft",
        start,
        end,
        durationMs: endMs - startMs,
        originalStart: start,
        originalEnd: end,
        continuesBefore: false,
        continuesAfter: false,
      },
    ],
    projectId: null,
    categoryId: null,
    projectSource: "unassigned",
    categorySource: "unassigned",
    ...overrides,
  };
}

function makeIdleV1(startMs: number, endMs: number): Extract<EditedTimelineSpanV1, { kind: "idle" }> {
  return {
    kind: "idle",
    start: iso(startMs),
    end: iso(endMs),
    durationMs: endMs - startMs,
    continuesBefore: false,
    continuesAfter: false,
    sourceEventIds: ["afk-1"],
  };
}

function makeStubHandlers(onBatchAssign = vi.fn()): TimelineCardEditHandlers {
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
    onBatchAssign,
    onCommitGesture: vi.fn(),
  };
}

describe("batch session & multi-interval UI controls (#88)", () => {
  it("supports Keep mixed, Only unassigned, Reset to auto, and read-only Observed mode", () => {
    const spans: EditedTimelineSpan[] = [
      makeActiveV1(0, 10 * 60_000, {
        projectId: "proj-atlas",
        projectSource: "manual",
        categoryId: "cat-development",
        categorySource: "manual",
      }),
      makeActiveV1(10 * 60_000, 20 * 60_000, {
        projectId: null,
        projectSource: "unassigned",
        categoryId: null,
        categorySource: "unassigned",
      }),
    ];
    const plan = planRangeSelection({ spans });
    const onApply = vi.fn();

    render(
      <BatchAssignControls
        heading="Assign session"
        scopeLabel="Studio session"
        variant="inline"
        plan={plan}
        projects={PROJECTS}
        categories={CATEGORIES}
        isMutating={false}
        includedEntryIds={new Set()}
        onApply={onApply}
      />,
    );

    const projectSelect = screen.getByLabelText("Batch project for Studio session");
    const categorySelect = screen.getByLabelText("Batch category for Studio session");
    const applyBtn = screen.getByRole("button", { name: "Apply" });

    // Defaults to Keep mixed -> Apply is disabled
    expect(projectSelect.getAttribute("data-value")).toBe("__keep__");
    expect(categorySelect.getAttribute("data-value")).toBe("__keep__");
    expect((applyBtn as HTMLButtonElement).disabled).toBe(true);

    // Selecting Unassigned ("") on a mixed field hides the Only unassigned checkbox (never pins unassigned to manual null)
    chooseOrganization(projectSelect, "");
    expect(screen.queryByLabelText(/Only unassigned projects/)).toBeNull();

    // Pick Project = Orbit AND check "Only unassigned projects" -> leaves Atlas capture untouched!
    chooseOrganization(projectSelect, "proj-orbit");
    const onlyUnassigned = screen.getByLabelText(/Only unassigned projects \(1 of 2\)/);
    fireEvent.click(onlyUnassigned);
    fireEvent.click(applyBtn);

    expect(onApply).toHaveBeenCalledTimes(1);
    const submission = onApply.mock.calls[0]?.[0];
    expect(submission.ranges).toHaveLength(1);
    expect(submission.ranges[0]).toMatchObject({
      start: iso(10 * 60_000),
      end: iso(20 * 60_000),
      project: { mode: "manual", value: "proj-orbit" },
    });
    expect(submission.ranges[0].category).toBeUndefined();

    // Reset to auto submits automatic for both fields across the full run
    fireEvent.click(screen.getByRole("button", { name: "Reset to auto" }));
    expect(onApply).toHaveBeenCalledTimes(2);
    const resetSub = onApply.mock.calls[1]?.[0];
    expect(resetSub.ranges[0]).toMatchObject({
      start: iso(0),
      end: iso(20 * 60_000),
      project: { mode: "automatic" },
      category: { mode: "automatic" },
    });

    // Read-only Observed cue
    cleanup();
    const onSwitchToEdited = vi.fn();
    render(
      <BatchAssignControls
        heading="Assign session"
        scopeLabel="Studio session"
        variant="inline"
        plan={plan}
        projects={PROJECTS}
        categories={CATEGORIES}
        isMutating={false}
        includedEntryIds={new Set()}
        readOnly={true}
        onSwitchToEdited={onSwitchToEdited}
        onApply={vi.fn()}
      />,
    );
    expect(screen.getByText(/Observed view is read-only/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch to Edited" }));
    expect(onSwitchToEdited).toHaveBeenCalledTimes(1);
  });

  it("keeps overlapping saved entries opt-in by default when extending beyond a Week slot", () => {
    const slotStartMs = BASE_MS + 30 * 60_000;
    const slotEndMs = BASE_MS + 60 * 60_000;
    const spans: EditedTimelineSpan[] = [
      makeActiveV1(30 * 60_000, 45 * 60_000, { app: "Studio" }),
      {
        kind: "manual-entry",
        entryId: "entry-long",
        entryKind: "manual",
        label: "Long workshop",
        note: "",
        start: iso(45 * 60_000),
        end: iso(60 * 60_000),
        durationMs: 15 * 60_000,
        originalStart: iso(45 * 60_000),
        originalEnd: iso(90 * 60_000),
        continuesBefore: false,
        continuesAfter: true,
        projectId: null,
        categoryId: null,
        hiddenSpanId: null,
        sourceAnchors: [],
        sourceStatus: "none",
      },
    ];
    const onToggleEntryId = vi.fn();
    const onApply = vi.fn();
    const planWithoutEntry = planRangeSelection({
      spans,
      clipRange: { startMs: slotStartMs, endMs: slotEndMs },
      includedEntryIds: new Set(),
    });

    const { rerender } = render(
      <BatchAssignControls
        heading="Assign this half hour"
        scopeLabel="Mon, Mar 9 09:30–10:00"
        variant="inline"
        plan={planWithoutEntry}
        projects={PROJECTS}
        categories={CATEGORIES}
        isMutating={false}
        includedEntryIds={new Set()}
        showEntryOptIn={true}
        onToggleEntryId={onToggleEntryId}
        reportingTimeZone="UTC"
        localDate="2026-03-09"
        onApply={onApply}
      />,
    );

    const optInCheckbox = screen.getByLabelText(/Include saved entry Long workshop/);
    expect((optInCheckbox as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/extends beyond slot/)).toBeTruthy();

    fireEvent.click(optInCheckbox);
    expect(onToggleEntryId).toHaveBeenCalledWith("entry-long");

    // Once opted in, Apply includes entryUpdates alongside the clipped active range
    const included = new Set(["entry-long"]);
    const planWithEntry = planRangeSelection({
      spans,
      clipRange: { startMs: slotStartMs, endMs: slotEndMs },
      includedEntryIds: included,
    });
    rerender(
      <BatchAssignControls
        heading="Assign this half hour"
        scopeLabel="Mon, Mar 9 09:30–10:00"
        variant="inline"
        plan={planWithEntry}
        projects={PROJECTS}
        categories={CATEGORIES}
        isMutating={false}
        includedEntryIds={included}
        showEntryOptIn={true}
        onToggleEntryId={onToggleEntryId}
        reportingTimeZone="UTC"
        localDate="2026-03-09"
        onApply={onApply}
      />,
    );
    chooseOrganization(screen.getByLabelText(/Batch project for Mon, Mar 9 09:30–10:00/), "proj-atlas");
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledTimes(1);
    const sub = onApply.mock.calls[0]?.[0];
    expect(sub.ranges).toHaveLength(1);
    expect(sub.entryUpdates).toEqual([{ entryId: "entry-long", projectId: "proj-atlas" }]);
  });

  it("collapses >=3 consecutive sub-second captures in DaySessions and reveals raw rows on click", () => {
    const spans: EditedTimelineSpanV1[] = [
      makeActiveV1(0, 60_000, { app: "Studio" }),
      makeActiveV1(60_000, 60_150, { app: "Browser" }),
      makeActiveV1(60_150, 60_350, { app: "Docs" }),
      makeActiveV1(60_350, 60_500, { app: "Browser" }),
      makeActiveV1(60_500, 60_750, { app: "Docs" }),
      makeActiveV1(60_750, 120_000, { app: "Studio" }),
    ];

    render(
      <DaySessions
        spans={spans}
        date="2026-03-09"
        zone="UTC"
        filter={EMPTY_ORGANIZATION_FILTER}
        projects={PROJECTS}
        categories={CATEGORIES}
        basis="edited"
        colorBy="tool"
        handlers={makeStubHandlers()}
        anchor={spans[0]?.start ?? null}
        onAnchor={vi.fn()}
        onInspect={vi.fn()}
        scrollRef={{ current: null }}
        onScrollPosition={vi.fn()}
      />,
    );

    expect(screen.getByTestId("session-batch-assign")).toBeTruthy();
    const flickerGroup = screen.getByTestId("session-flicker-group");
    expect(flickerGroup.textContent).toContain("4 quick switches (<1s each)");

    // Raw millisecond capture is hidden until expanded
    expect(screen.queryByText(/09:01:00\.150/)).toBeNull();

    // Expand quick switches -> all 4 raw captures appear with exact millisecond timestamps
    fireEvent.click(screen.getByRole("button", { name: "Show 4" }));
    expect(screen.getByText(/09:01:00\.150 – 09:01:00\.350/)).toBeTruthy();
    expect(screen.getByText(/09:01:00\.500 – 09:01:00\.750/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hide switches" })).toBeTruthy();
  });

  it("supports checkbox + Shift-click multi-select across an Idle span in TimelineCardList and excludes Idle from batch ranges", () => {
    const spans: EditedTimelineSpanV1[] = [
      makeActiveV1(0, 20 * 60_000, { app: "Studio" }),
      makeIdleV1(20 * 60_000, 30 * 60_000),
      makeActiveV1(30 * 60_000, 50 * 60_000, { app: "Docs" }),
    ];
    const onBatchAssign = vi.fn();

    render(
      <TimelineCardList
        deviceId="dev-1"
        spans={spans}
        reportingTimeZone="UTC"
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        projects={PROJECTS}
        categories={CATEGORIES}
        editHandlers={makeStubHandlers(onBatchAssign)}
      />,
    );

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);

    const firstBox = checkboxes[0];
    const thirdBox = checkboxes[2];
    if (!firstBox || !thirdBox) throw new Error("Expected 3 selection checkboxes");

    // Click first active row, then Shift-click third row (crossing Idle row #2)
    fireEvent.click(firstBox);
    fireEvent.click(thirdBox, { shiftKey: true });

    const bar = screen.getByTestId("intervals-batch-assign-bar");
    expect(bar.textContent).toContain("3 selected");
    expect(bar.textContent).toContain("2 active captures (2 runs)");
    expect(bar.textContent).toContain("40m active");
    expect(bar.textContent).toContain("10m idle unchanged");

    chooseOrganization(screen.getByLabelText(/Batch project for 3 selected intervals/), "proj-atlas");
    chooseOrganization(screen.getByLabelText(/Batch category for 3 selected intervals/), "cat-research");
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(onBatchAssign).toHaveBeenCalledTimes(1);
    const payload = onBatchAssign.mock.calls[0]?.[0];
    expect(payload.ranges).toHaveLength(2);
    expect(payload.ranges[0]).toMatchObject({
      start: iso(0),
      end: iso(20 * 60_000),
      project: { mode: "manual", value: "proj-atlas" },
      category: { mode: "manual", value: "cat-research" },
    });
    expect(payload.ranges[1]).toMatchObject({
      start: iso(30 * 60_000),
      end: iso(50 * 60_000),
      project: { mode: "manual", value: "proj-atlas" },
      category: { mode: "manual", value: "cat-research" },
    });
  });

  it("leaves a sub-second unknown flicker out of the summary, as the Day list folds it away (#156)", () => {
    const unknown = (startMs: number, endMs: number): EditedTimelineSpanV1 => ({
      kind: "unknown", reason: "missing-window-data", sources: [], sourceEventIds: [], start: iso(startMs), end: iso(endMs),
      durationMs: endMs - startMs, continuesBefore: false, continuesAfter: false,
    });
    const summary = (spans: EditedTimelineSpan[]) => {
      render(
        <BatchAssignControls heading="Batch assign selected intervals" scopeLabel="2 selected intervals" variant="sticky"
          plan={planRangeSelection({ spans })} projects={PROJECTS} categories={CATEGORIES} isMutating={false}
          includedEntryIds={new Set()} onApply={vi.fn()} />,
      );
      const text = screen.getByTestId("batch-assign-controls").textContent ?? "";
      cleanup();
      return text;
    };
    expect(summary([makeActiveV1(0, 60_000), unknown(60_000, 60_400)])).not.toContain("unknown unchanged");
    expect(summary([makeActiveV1(0, 60_000), unknown(60_000, 120_000)])).toContain("1m unknown unchanged");
  });

  it("shows a strip selection in Sessions and hands it to Intervals once no save is running (#156)", () => {
    const spans: EditedTimelineSpanV1[] = [makeActiveV1(0, 30 * 60_000), makeActiveV1(30 * 60_000, 60 * 60_000, { app: "Notebook" })];
    const selection = new Set(spans.map((span) => getTimelineRowKey(span)));
    const onAssign = vi.fn();
    const onClear = vi.fn();
    const sessions = (isMutating: boolean) => (
      <DaySessions spans={spans} date="2026-03-09" zone="UTC" filter={EMPTY_ORGANIZATION_FILTER} projects={PROJECTS}
        categories={CATEGORIES} basis="edited" colorBy="tool" handlers={{ ...makeStubHandlers(), isMutating }}
        anchor={null} onAnchor={vi.fn()} onInspect={vi.fn()} scrollRef={{ current: null }} onScrollPosition={vi.fn()}
        selection={selection} onAssignSelection={onAssign} onClearSelection={onClear} />
    );
    const { rerender } = render(sessions(true));
    const notice = screen.getByTestId("sessions-selection-notice");
    expect(notice.textContent).toContain("2 intervals selected");
    expect(notice.textContent).toContain("09:00 – 10:00 · 1h active");
    // While a save runs, the Intervals controls are disabled, so the hand-over waits.
    const assign = screen.getByRole("button", { name: "Assign in Intervals" });
    expect(assign).toHaveProperty("disabled", true);
    rerender(sessions(false));
    fireEvent.click(screen.getByRole("button", { name: "Assign in Intervals" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onAssign).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("hides multi-select checkboxes in Observed view (when editHandlers is undefined)", () => {
    const spans: EditedTimelineSpanV1[] = [makeActiveV1(0, 20 * 60_000, { app: "Studio" })];
    render(
      <TimelineCardList
        deviceId="dev-1"
        spans={spans}
        reportingTimeZone="UTC"
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        projects={PROJECTS}
        categories={CATEGORIES}
      />,
    );
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("keeps midnight-crossing saved entries opt-in inside DaySessions", () => {
    const overnightSpan: EditedTimelineSpanV1 = {
      kind: "manual-entry",
      entryId: "entry-midnight",
      entryKind: "manual",
      label: "Overnight deploy",
      note: "",
      start: "2026-03-09T00:00:00.000Z",
      end: "2026-03-09T00:30:00.000Z",
      durationMs: 30 * 60_000,
      originalStart: "2026-03-08T23:30:00.000Z",
      originalEnd: "2026-03-09T00:30:00.000Z",
      continuesBefore: true,
      continuesAfter: false,
      projectId: null,
      categoryId: null,
      hiddenSpanId: null,
      sourceAnchors: [],
      sourceStatus: "none",
    };
    const onBatchAssign = vi.fn();

    render(
      <DaySessions
        spans={[overnightSpan]}
        date="2026-03-09"
        zone="UTC"
        filter={EMPTY_ORGANIZATION_FILTER}
        projects={PROJECTS}
        categories={CATEGORIES}
        basis="edited"
        colorBy="tool"
        handlers={makeStubHandlers(onBatchAssign)}
        anchor={overnightSpan.start}
        onAnchor={vi.fn()}
        onInspect={vi.fn()}
        scrollRef={{ current: null }}
        onScrollPosition={vi.fn()}
      />,
    );

    const optIn = screen.getByLabelText(/Include saved entry Overnight deploy/);
    expect((optIn as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/extends beyond day/)).toBeTruthy();

    // Opting in reveals the Project/Category dropdowns and submits entryUpdates on Apply
    fireEvent.click(optIn);
    chooseOrganization(screen.getByLabelText(/Batch category for Overnight deploy/), "cat-development");
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onBatchAssign).toHaveBeenCalledTimes(1);
    expect(onBatchAssign.mock.calls[0]?.[0]?.entryUpdates).toEqual([
      { entryId: "entry-midnight", categoryId: "cat-development" },
    ]);
  });
});
