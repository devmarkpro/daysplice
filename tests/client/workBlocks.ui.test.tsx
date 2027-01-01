// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CapturedWorkBlockV1,
  CategoryV1,
  EditedTimelineResponseV1,
  EditedTimelineSpanV1,
  HiddenTimelineSpanV1,
  ProjectV1,
  SavedTimelineEntryV1,
  SpanFieldOverrideV1,
  TimelineSpanV1,
} from "../../src/contracts/index.ts";
import { EMPTY_ORGANIZATION_FILTER } from "../../src/domain/index.ts";
import { DaySessions } from "../../src/client/day-review/SessionReview.tsx";
import {
  TimelineCardList,
  type TimelineCardEditHandlers,
} from "../../src/client/day-review/TimelineCardList.tsx";
import { WorkBlockEditor } from "../../src/client/day-review/WorkBlockEditor.tsx";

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

function makeActive(
  id: string,
  start: string,
  end: string,
  app: string,
  site?: string,
  overrides: Partial<Extract<EditedTimelineSpanV1, { kind: "active" }>> = {},
): Extract<EditedTimelineSpanV1, { kind: "active" }> {
  return {
    kind: "active",
    start,
    end,
    durationMs: Date.parse(end) - Date.parse(start),
    app,
    ...(site !== undefined ? { site } : {}),
    continuesBefore: false,
    continuesAfter: false,
    sources: [
      {
        eventId: id,
        bucketId: "aw-watcher-window_work-mac",
        app,
        title: "Synthetic window",
        start,
        end,
        durationMs: Date.parse(end) - Date.parse(start),
        originalStart: start,
        originalEnd: end,
        continuesBefore: false,
        continuesAfter: false,
      },
    ],
    ...overrides,
  };
}

function makeIdle(start: string, end: string): Extract<EditedTimelineSpanV1, { kind: "idle" }> {
  return {
    kind: "idle",
    start,
    end,
    durationMs: Date.parse(end) - Date.parse(start),
    continuesBefore: false,
    continuesAfter: false,
    sourceEventIds: ["afk-1"],
  };
}

function makeHandlers(
  overrides: Partial<TimelineCardEditHandlers> = {},
): TimelineCardEditHandlers {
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
    onOpenWorkBlockEditor: vi.fn(),
    onUpdateWorkBlock: vi.fn(),
    onRepairCorrections: vi.fn(),
    onCommitGesture: vi.fn(),
    ...overrides,
  };
}

describe("Captured Work Blocks UI surfaces (#89)", () => {
  it("keeps private notes collapsed in WorkBlockEditor, previews exception replacement & conversion delta, and preserves both notes on merge", async () => {
    const editedSpans: EditedTimelineSpanV1[] = [
      makeActive("e1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio"),
      makeIdle("2026-03-09T09:20:00.000Z", "2026-03-09T09:30:00.000Z"),
      makeActive(
        "e2",
        "2026-03-09T09:30:00.000Z",
        "2026-03-09T09:50:00.000Z",
        "Google Chrome",
        "docs.example.test",
      ),
    ];
    const observedSpans: TimelineSpanV1[] = editedSpans as unknown as TimelineSpanV1[];

    const block: CapturedWorkBlockV1 = {
      id: "blk-1",
      deviceId: "work-mac",
      label: "Morning sprint",
      note: "PRIVATE_NOTE_MUST_STAY_COLLAPSED",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:50:00.000Z",
      projectMode: "manual",
      projectId: "proj-atlas",
      categoryMode: "manual",
      categoryId: "cat-development",
      hidden: false,
      evidenceFingerprint: null,
      createdAt: "2026-03-09T10:00:00.000Z",
      updatedAt: "2026-03-09T10:00:00.000Z",
    };

    const secondBlock: CapturedWorkBlockV1 = {
      ...block,
      id: "blk-2",
      label: "Late follow-up",
      note: "SECOND_BLOCK_NOTE",
      start: "2026-03-09T10:05:00.000Z",
      end: "2026-03-09T10:30:00.000Z",
    };

    const fieldOverrides: SpanFieldOverrideV1[] = [
      {
        id: "ovr-1",
        deviceId: "work-mac",
        start: "2026-03-09T09:05:00.000Z",
        end: "2026-03-09T09:10:00.000Z",
        projectOverridden: false,
        projectId: null,
        categoryOverridden: true,
        categoryId: "cat-research",
        sourceAnchors: [],
        createdAt: "2026-03-09T10:00:00.000Z",
        updatedAt: "2026-03-09T10:00:00.000Z",
      },
    ];

    const onUpdate = vi.fn().mockResolvedValue(true);
    const onMerge = vi.fn().mockResolvedValue(true);
    const onConvert = vi.fn().mockResolvedValue(true);
    const onClose = vi.fn();

    render(
      <WorkBlockEditor
        target={{ mode: "edit", block }}
        deviceId="work-mac"
        reportingTimeZone="UTC"
        localDate="2026-03-09"
        projects={PROJECTS}
        categories={CATEGORIES}
        editedSpans={editedSpans}
        observedSpans={observedSpans}
        fieldOverrides={fieldOverrides}
        allDeviceWorkBlocks={[block, secondBlock]}
        isMutating={false}
        onClose={onClose}
        onCreate={vi.fn().mockResolvedValue(true)}
        onUpdate={onUpdate}
        onDelete={vi.fn().mockResolvedValue(true)}
        onSplit={vi.fn().mockResolvedValue(true)}
        onMerge={onMerge}
        onConvertToEntry={onConvert}
      />,
    );

    // Private note text is NOT rendered until explicitly revealed!
    expect(screen.queryByText(/PRIVATE_NOTE_MUST_STAY_COLLAPSED/)).toBeNull();
    // Category exception checkbox is UNCHECKED by default on unrelated edits (Finding 5!)
    const catExceptionLabel = screen.getByTestId("work-block-replace-category-exceptions");
    expect(catExceptionLabel).toHaveTextContent(
      "Replaces 1 category interval exception inside this block (kept unless checked)",
    );
    const catExceptionInput = catExceptionLabel.querySelector("input");
    if (catExceptionInput === null) throw new Error("Expected checkbox input");
    expect(catExceptionInput.checked).toBe(false);

    expect(screen.getByTestId("work-block-conversion-preview")).toHaveTextContent(
      "40m → 50m (+10m idle claimed)",
    );
    expect(screen.getByTestId("work-block-conversion-preview")).toHaveTextContent(
      "Code Studio, docs.example.test",
    );
    expect(screen.getByTestId("work-block-delete-preview")).toHaveTextContent(
      "1 interval exception stays",
    );

    // Label-only save preserves interval exceptions (no clearIntervalOverrides!) and omits untouched bounds!
    fireEvent.change(screen.getByLabelText("Session label (optional)"), {
      target: { value: "Renamed sprint" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(onUpdate.mock.calls[0]?.[1]).not.toHaveProperty("clearIntervalOverrides");
    expect(onUpdate.mock.calls[0]?.[1]).not.toHaveProperty("start");
    expect(onUpdate.mock.calls[0]?.[1]).not.toHaveProperty("end");

    // Reveal note & edit it, then Merge -> STILL preserves BOTH edited draft note + second block note!
    fireEvent.click(screen.getByTestId("work-block-reveal-note"));
    expect(screen.getByLabelText("Private note")).toHaveValue("PRIVATE_NOTE_MUST_STAY_COLLAPSED");
    fireEvent.change(screen.getByLabelText("Private note"), {
      target: { value: "EDITED_FIRST_NOTE" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Merge blocks" }));
    await waitFor(() => expect(onMerge).toHaveBeenCalledTimes(1));
    expect(onMerge).toHaveBeenCalledWith(
      expect.objectContaining({
        firstBlockId: "blk-1",
        secondBlockId: "blk-2",
        note: "EDITED_FIRST_NOTE\n\nSECOND_BLOCK_NOTE",
      }),
    );

    // Changing Category automatically checks replace-category-exceptions and sends clearIntervalOverrides!
    fireEvent.change(screen.getByLabelText("Category"), {
      target: { value: "cat-research" },
    });
    expect(catExceptionInput.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2));
    expect(onUpdate).toHaveBeenLastCalledWith(
      "blk-1",
      expect.objectContaining({
        categoryId: "cat-research",
        clearIntervalOverrides: { category: true },
      }),
    );
  });

  it("preserves DST fall-back occurrence & milliseconds, handles cross-midnight partial evidence safely, blocks stale retries, and guards oversized/active-gap merges", async () => {
    // 1. Fall-back DST second 01:30 America/New_York (2026-11-01T06:30:00.999Z) + sub-second precision!
    const dstBlock: CapturedWorkBlockV1 = {
      id: "blk-dst",
      deviceId: "work-mac",
      label: "Late night deploy",
      note: "A".repeat(2500),
      start: "2026-11-01T06:30:00.999Z",
      end: "2026-11-01T07:00:00.500Z",
      projectMode: "inherit",
      projectId: null,
      categoryMode: "inherit",
      categoryId: null,
      hidden: false,
      evidenceFingerprint: {
        captureCount: 1,
        activeMs: 1_799_501,
        firstStart: "2026-11-01T06:30:00.999Z",
        lastEnd: "2026-11-01T07:00:00.500Z",
        digest: "1122334455667788",
      },
      createdAt: "2026-11-01T08:00:00.000Z",
      updatedAt: "2026-11-01T08:00:00.000Z",
    };
    const otherOversizedHidden: CapturedWorkBlockV1 = {
      ...dstBlock,
      id: "blk-dst-2",
      label: "Second block",
      note: "B".repeat(2500),
      start: "2026-11-01T07:20:00.000Z",
      end: "2026-11-01T07:40:00.000Z",
      hidden: true,
    };
    const spansWithActiveGap: EditedTimelineSpanV1[] = [
      makeActive("dst1", "2026-11-01T06:30:00.999Z", "2026-11-01T07:00:00.500Z", "Terminal"),
      makeActive("dst-gap", "2026-11-01T07:05:00.000Z", "2026-11-01T07:15:00.000Z", "Code Studio"),
      makeActive("dst2", "2026-11-01T07:20:00.000Z", "2026-11-01T07:40:00.000Z", "Notes"),
    ];
    const onUpdateDst = vi.fn().mockResolvedValue(true);

    render(
      <WorkBlockEditor
        target={{ mode: "edit", block: dstBlock }}
        deviceId="work-mac"
        reportingTimeZone="America/New_York"
        localDate="2026-11-01"
        rangeStartIso="2026-11-01T04:00:00.000Z"
        rangeEndIso="2026-11-02T05:00:00.000Z"
        openedAtRevision={7}
        liveBlock={dstBlock}
        projects={PROJECTS}
        categories={CATEGORIES}
        editedSpans={spansWithActiveGap}
        observedSpans={spansWithActiveGap as unknown as TimelineSpanV1[]}
        fieldOverrides={[]}
        allDeviceWorkBlocks={[dstBlock, otherOversizedHidden]}
        isMutating={false}
        onClose={vi.fn()}
        onCreate={vi.fn().mockResolvedValue(true)}
        onUpdate={onUpdateDst}
        onDelete={vi.fn().mockResolvedValue(true)}
        onSplit={vi.fn().mockResolvedValue(true)}
        onMerge={vi.fn().mockResolvedValue(true)}
        onConvertToEntry={vi.fn().mockResolvedValue(true)}
      />,
    );

    // Ambiguous 01:30 wall time exposes DST occurrence selector preselected to "later"!
    const dstSelect = screen.getByLabelText("Start DST occurrence") as HTMLSelectElement;
    expect(dstSelect.value).toBe("later");

    // Oversized note merge (>4000 chars) + active intervening gap + differing visibility disable Merge!
    expect(screen.getByTestId("work-block-merge-note-limit")).toHaveTextContent("5002 chars");
    expect(screen.getByTestId("work-block-merge-confirm")).toHaveTextContent("10m intervening active");
    expect(screen.getByRole("button", { name: "Merge blocks" })).toBeDisabled();

    // Label-only save sends expectedRevision: 7 and NEVER alters start/end timestamps!
    fireEvent.change(screen.getByLabelText("Session label (optional)"), {
      target: { value: "Late night deploy v2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onUpdateDst).toHaveBeenCalledTimes(1));
    expect(onUpdateDst).toHaveBeenCalledWith(
      "blk-dst",
      expect.objectContaining({
        label: "Late night deploy v2",
        expectedRevision: 7,
      }),
    );
    expect(onUpdateDst.mock.calls[0]?.[1]).not.toHaveProperty("start");
    expect(onUpdateDst.mock.calls[0]?.[1]).not.toHaveProperty("end");
    cleanup();

    // 2. Cross-midnight block without full-range loader shows partial-evidence guard and disables conversion!
    const crossMidnightBlock: CapturedWorkBlockV1 = {
      ...dstBlock,
      id: "blk-mid",
      note: "",
      start: "2026-03-09T23:30:00.000Z",
      end: "2026-03-10T00:30:00.000Z",
    };
    const onReloadLatest = vi.fn();
    render(
      <WorkBlockEditor
        target={{ mode: "edit", block: crossMidnightBlock }}
        deviceId="work-mac"
        reportingTimeZone="UTC"
        localDate="2026-03-09"
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        openedAtRevision={3}
        liveBlock={{ ...crossMidnightBlock, updatedAt: "2026-11-01T09:00:00.000Z" }}
        projects={PROJECTS}
        categories={CATEGORIES}
        editedSpans={[makeActive("m1", "2026-03-09T23:30:00.000Z", "2026-03-10T00:00:00.000Z", "Terminal")]}
        observedSpans={[makeActive("m1", "2026-03-09T23:30:00.000Z", "2026-03-10T00:00:00.000Z", "Terminal")] as unknown as TimelineSpanV1[]}
        fieldOverrides={[]}
        allDeviceWorkBlocks={[crossMidnightBlock]}
        isMutating={false}
        onReloadLatest={onReloadLatest}
        onClose={vi.fn()}
        onCreate={vi.fn().mockResolvedValue(true)}
        onUpdate={vi.fn().mockResolvedValue(true)}
        onDelete={vi.fn().mockResolvedValue(true)}
        onSplit={vi.fn().mockResolvedValue(true)}
        onMerge={vi.fn().mockResolvedValue(true)}
        onConvertToEntry={vi.fn().mockResolvedValue(true)}
      />,
    );

    expect(screen.getByTestId("work-block-partial-evidence")).toBeTruthy();
    expect(screen.queryByTestId("work-block-conversion-preview")).toBeNull();
    // Stale conflict banner blocks Save and offers Reload latest!
    expect(screen.getByTestId("work-block-stale-banner")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reload latest" }));
    expect(onReloadLatest).toHaveBeenCalledTimes(1);
  });

  it("renders pinned Day Sessions with badges, pins suggested sessions on inline Apply, and shows legacy repair banner", () => {
    const spans: EditedTimelineSpanV1[] = [
      makeActive("e1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio"),
      makeIdle("2026-03-09T09:20:00.000Z", "2026-03-09T10:00:00.000Z"),
      makeActive("e2", "2026-03-09T10:00:00.000Z", "2026-03-09T10:20:00.000Z", "Notes"),
    ];
    const observedSpans: TimelineSpanV1[] = [
      makeActive("e1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio"),
      makeIdle("2026-03-09T09:20:00.000Z", "2026-03-09T10:00:00.000Z"),
      makeActive("e2", "2026-03-09T10:00:00.000Z", "2026-03-09T10:20:00.000Z", "Notes"),
      makeActive("e3", "2026-03-09T11:00:00.000Z", "2026-03-09T11:15:00.000Z", "Terminal"),
    ] as unknown as TimelineSpanV1[];

    const pinnedBlock: CapturedWorkBlockV1 = {
      id: "blk-pinned",
      deviceId: "work-mac",
      label: "Architecture review",
      note: "SECRET_SESSION_NOTE_HIDDEN",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:20:00.000Z",
      projectMode: "manual",
      projectId: "proj-atlas",
      categoryMode: "inherit",
      categoryId: null,
      hidden: false,
      evidenceFingerprint: {
        captureCount: 1,
        activeMs: 1_200_000,
        firstStart: "2026-03-09T09:00:00.000Z",
        lastEnd: "2026-03-09T09:20:00.000Z",
        digest: "deadbeef00000000", // triggers drift cue!
      },
      createdAt: "2026-03-09T10:00:00.000Z",
      updatedAt: "2026-03-09T10:00:00.000Z",
    };

    const legacyHidden: HiddenTimelineSpanV1 = {
      id: "hid-legacy",
      deviceId: "work-mac",
      start: "2026-03-09T11:00:00.000Z",
      end: "2026-03-09T11:15:00.000Z",
      reason: "deleted",
      linkedEntryId: "ent-legacy",
      sourceAnchors: [
        {
          bucketId: "aw-watcher-window_work-mac",
          eventId: "e3",
          originalStart: "2026-03-09T11:00:00.000Z",
          originalEnd: "2026-03-09T11:15:00.000Z",
        },
      ],
      createdAt: "2026-03-09T11:30:00.000Z",
    };
    const legacyEntry: SavedTimelineEntryV1 = {
      id: "ent-legacy",
      deviceId: "work-mac",
      kind: "correction",
      label: "Old labeled run",
      note: "",
      start: "2026-03-09T11:00:00.000Z",
      end: "2026-03-09T11:15:00.000Z",
      projectId: "proj-atlas",
      categoryId: "cat-development",
      hiddenSpanId: "hid-legacy",
      sourceAnchors: legacyHidden.sourceAnchors,
      createdAt: "2026-03-09T11:30:00.000Z",
      updatedAt: "2026-03-09T11:30:00.000Z",
    };

    const onBatchAssign = vi.fn();
    const onRepairCorrections = vi.fn();
    const handlers = makeHandlers({
      savedEntries: [legacyEntry],
      onBatchAssign,
      onRepairCorrections,
    });

    render(
      <DaySessions
        spans={spans}
        zone="UTC"
        date="2026-03-09"
        filter={EMPTY_ORGANIZATION_FILTER}
        projects={PROJECTS}
        categories={CATEGORIES}
        basis="edited"
        colorBy="tool"
        handlers={handlers}
        onInspect={vi.fn()}
        deviceId="work-mac"
        workBlocks={[pinnedBlock]}
        observedSpans={observedSpans}
        hiddenSpans={[legacyHidden]}
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        anchor="2026-03-09T10:00:00.000Z"
        onAnchor={vi.fn()}
        scrollRef={{ current: null }}
        onScrollPosition={vi.fn()}
      />,
    );

    // Pinned chapter shows custom label, Pinned + Has note + drift cue, NEVER exposes private note!
    expect(screen.getByText("Architecture review")).toBeTruthy();
    expect(screen.getByText(/Pinned · Has note/)).toBeTruthy();
    expect(screen.getByText(/Activity changed since labeled/)).toBeTruthy();
    expect(screen.queryByText(/SECRET_SESSION_NOTE_HIDDEN/)).toBeNull();

    // Legacy repair banner triggers repair callback
    const repairBanner = screen.getByTestId("repair-corrections-banner");
    const repairBtn = repairBanner.querySelector("button");
    if (repairBtn === null) throw new Error("Expected repair button");
    fireEvent.click(repairBtn);
    expect(onRepairCorrections).toHaveBeenCalledWith(["ent-legacy"]);

    // Inline batch assign on expanded suggested session (10:00 Notes) pins it as a Work Block!
    const batchPanel = screen.getByTestId("session-batch-assign");
    fireEvent.change(batchPanel.querySelector("select[id*='category'], select:nth-of-type(2)") ?? screen.getByLabelText(/Batch category/), {
      target: { value: "cat-development" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onBatchAssign).toHaveBeenCalledWith(
      expect.objectContaining({
        pinWorkBlock: expect.objectContaining({
          start: "2026-03-09T10:00:00.000Z",
          end: "2026-03-09T10:20:00.000Z",
          categoryMode: "manual",
          categoryId: "cat-development",
        }),
      }),
    );
  });

  it("shows Group as Work Block for contiguous Day Intervals selection and guidance for scattered selection", () => {
    const spans: EditedTimelineSpanV1[] = [
      makeActive("e1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:10:00.000Z", "Code Studio"),
      makeActive("e2", "2026-03-09T09:10:00.000Z", "2026-03-09T09:20:00.000Z", "Terminal"),
      makeActive("e3", "2026-03-09T09:20:00.000Z", "2026-03-09T09:30:00.000Z", "Notes"),
    ];
    const onOpenWorkBlockEditor = vi.fn();

    render(
      <TimelineCardList
        deviceId="work-mac"
        spans={spans}
        workBlocks={[]}
        reportingTimeZone="UTC"
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        projects={PROJECTS}
        categories={CATEGORIES}
        organizationFilter={EMPTY_ORGANIZATION_FILTER}
        selectedInterval={null}
        onSelectInterval={vi.fn()}
        editHandlers={makeHandlers({ onOpenWorkBlockEditor })}
      />,
    );

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes.length).toBeGreaterThanOrEqual(3);
    const [cb0, cb1, cb2] = checkboxes;
    if (cb0 === undefined || cb1 === undefined || cb2 === undefined) {
      throw new Error("Expected at least 3 checkboxes");
    }

    // Select #1 and #3 (skipping #2 -> scattered!)
    fireEvent.click(cb0);
    fireEvent.click(cb2);
    expect(screen.queryByRole("button", { name: "Group as Work Block" })).toBeNull();
    expect(screen.getByText(/Scattered selection/i)).toBeTruthy();

    // Select #2 as well -> now contiguous!
    fireEvent.click(cb1);
    const groupBtn = screen.getByRole("button", { name: "Group as Work Block" });
    fireEvent.click(groupBtn);
    expect(onOpenWorkBlockEditor).toHaveBeenCalledWith(
      expect.any(HTMLButtonElement),
      expect.objectContaining({
        mode: "create",
        startIso: "2026-03-09T09:00:00.000Z",
        endIso: "2026-03-09T09:30:00.000Z",
      }),
    );
    // H1: Group as Work Block defaults to inherit rather than pinning rule-derived fields as manual
    expect(onOpenWorkBlockEditor.mock.calls[0]?.[1]).not.toHaveProperty("initialProjectMode");
    expect(onOpenWorkBlockEditor.mock.calls[0]?.[1]).not.toHaveProperty("initialCategoryMode");
  });

  it("loads async cross-midnight evidence (success, failure, incomplete coverage), enforces cross-midnight merge active-gap check, preserves exact ms deltas, rejects spring-forward gap, and handles Escape cancel", async () => {
    const makeRangeResponse = (
      start: string,
      end: string,
      spans: EditedTimelineSpanV1[],
      incomplete = false,
    ): EditedTimelineResponseV1 => ({
      contractVersion: "1.0",
      reportingTimeZone: "UTC",
      device: {
        deviceId: "work-mac",
        hostname: "work-mac",
        windowBucketId: "aw-watcher-window_work-mac",
        afkBucketId: "aw-watcher-afk_work-mac",
        watchers: { window: "present", afk: "present" },
      },
      query: { kind: "half-open-range" },
      range: { start, end, durationMs: Date.parse(end) - Date.parse(start) },
      state: "ok",
      truncated: incomplete,
      incompleteRanges: incomplete
        ? [{ watcher: "afk", bucketId: "aw-watcher-afk_work-mac", start, end, reason: "limit-saturated" }]
        : [],
      revision: 4,
      canUndo: true,
      observed: {
        basis: "observed",
        spans: spans as unknown as TimelineSpanV1[],
        totals: { activeMs: 3_600_000, idleMs: 0, unknownMs: 0 },
      },
      edited: {
        basis: "edited",
        spans,
        entries: [],
        hiddenSpans: [],
        fieldOverrides: [],
        workBlocks: [],
        totals: {
          activeMs: 3_600_000,
          observedActiveMs: 3_600_000,
          manualEntryMs: 0,
          hiddenMs: 0,
          idleMs: 0,
          unknownMs: 0,
        },
      },
    });

    // 1. Cross-midnight block 23:30..00:30 + adjacent block 01:30..02:00 with 30m active gap 00:45..01:15!
    const blockA: CapturedWorkBlockV1 = {
      id: "blk-mid-a",
      deviceId: "work-mac",
      label: "Late sprint",
      note: "",
      start: "2026-03-09T23:30:00.000Z",
      end: "2026-03-10T00:30:00.000Z",
      projectMode: "inherit",
      projectId: null,
      categoryMode: "inherit",
      categoryId: null,
      hidden: false,
      evidenceFingerprint: null,
      createdAt: "2026-03-10T02:00:00.000Z",
      updatedAt: "2026-03-10T02:00:00.000Z",
    };
    const blockB: CapturedWorkBlockV1 = {
      ...blockA,
      id: "blk-mid-b",
      label: "After-hours deploy",
      start: "2026-03-10T01:30:00.000Z",
      end: "2026-03-10T02:00:00.000Z",
    };
    const fullSpans: EditedTimelineSpanV1[] = [
      makeActive("m1", "2026-03-09T23:30:00.000Z", "2026-03-10T00:30:00.000Z", "Code Studio"),
      makeActive("m-gap", "2026-03-10T00:45:00.000Z", "2026-03-10T01:15:00.000Z", "Terminal"),
      makeActive("m2", "2026-03-10T01:30:00.000Z", "2026-03-10T02:00:00.000Z", "Notes"),
    ];
    const loadFullRangeOk = vi.fn().mockImplementation(async (s: string, e: string) =>
      makeRangeResponse(s, e, fullSpans, false),
    );
    const onCloseEsc = vi.fn();

    render(
      <WorkBlockEditor
        target={{ mode: "edit", block: blockA }}
        deviceId="work-mac"
        reportingTimeZone="UTC"
        localDate="2026-03-09"
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        projects={PROJECTS}
        categories={CATEGORIES}
        editedSpans={[makeActive("part", "2026-03-09T23:30:00.000Z", "2026-03-10T00:00:00.000Z", "Code Studio")]}
        observedSpans={[makeActive("part", "2026-03-09T23:30:00.000Z", "2026-03-10T00:00:00.000Z", "Code Studio")] as unknown as TimelineSpanV1[]}
        fieldOverrides={[]}
        allDeviceWorkBlocks={[blockA, blockB]}
        isMutating={false}
        loadFullRange={loadFullRangeOk}
        onClose={onCloseEsc}
        onCreate={vi.fn().mockResolvedValue(true)}
        onUpdate={vi.fn().mockResolvedValue(true)}
        onDelete={vi.fn().mockResolvedValue(true)}
        onSplit={vi.fn().mockResolvedValue(true)}
        onMerge={vi.fn().mockResolvedValue(true)}
        onConvertToEntry={vi.fn().mockResolvedValue(true)}
      />,
    );

    // Async full-range load resolves exact 1h -> 1h (no duration change!) conversion preview
    await waitFor(() =>
      expect(screen.getByTestId("work-block-conversion-preview")).toHaveTextContent(
        "1h → 1h (no duration change)",
      ),
    );

    // Open Merge disclosure -> triggers expanded full-range load across [23:30, 02:00) and requires active-gap confirmation!
    const mergeSummary = screen.getByText("Merge with adjacent Work Block");
    const mergeDetails = mergeSummary.closest("details");
    if (mergeDetails === null) throw new Error("Expected merge details");
    mergeDetails.open = true;
    fireEvent(mergeDetails, new Event("toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("work-block-merge-confirm")).toHaveTextContent(
        "30m of intervening active work",
      ),
    );
    expect(screen.getByRole("button", { name: "Merge blocks" })).toBeDisabled();

    // Native <dialog> cancel (Escape) invokes onClose cleanly
    const nativeDialog = document.querySelector("dialog");
    if (nativeDialog === null) throw new Error("Expected native dialog");
    fireEvent(nativeDialog, new Event("cancel", { cancelable: true }));
    expect(onCloseEsc).toHaveBeenCalledTimes(1);
    cleanup();

    // 2. Failed full-range load disables resize-save & split while allowing label-only save (M2)
    const onUpdateMetaOnly = vi.fn().mockResolvedValue(true);
    render(
      <WorkBlockEditor
        target={{ mode: "edit", block: blockA }}
        deviceId="work-mac"
        reportingTimeZone="UTC"
        localDate="2026-03-09"
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        projects={PROJECTS}
        categories={CATEGORIES}
        editedSpans={[]}
        observedSpans={[]}
        fieldOverrides={[]}
        allDeviceWorkBlocks={[blockA]}
        isMutating={false}
        loadFullRange={vi.fn().mockRejectedValue(new Error("offline"))}
        onClose={vi.fn()}
        onCreate={vi.fn().mockResolvedValue(true)}
        onUpdate={onUpdateMetaOnly}
        onDelete={vi.fn().mockResolvedValue(true)}
        onSplit={vi.fn().mockResolvedValue(true)}
        onMerge={vi.fn().mockResolvedValue(true)}
        onConvertToEntry={vi.fn().mockResolvedValue(true)}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("work-block-partial-evidence")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Split block" })).toBeDisabled();
    // Metadata-only save stays enabled!
    expect(screen.getByRole("button", { name: "Save changes" })).not.toBeDisabled();
    // Resizing end time blocks Save!
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "00:45:00" } });
    expect(screen.getByTestId("work-block-resize-blocked")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    cleanup();

    // 3. Incomplete coverage (M1) + Exact millisecond conversion preview (M3: +1ms vs +999ms) + Spring-forward gap!
    render(
      <WorkBlockEditor
        target={{ mode: "edit", block: blockA }}
        deviceId="work-mac"
        reportingTimeZone="UTC"
        localDate="2026-03-09"
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        projects={PROJECTS}
        categories={CATEGORIES}
        editedSpans={[]}
        observedSpans={[]}
        fieldOverrides={[]}
        allDeviceWorkBlocks={[blockA]}
        isMutating={false}
        loadFullRange={vi.fn().mockResolvedValue(makeRangeResponse(blockA.start, blockA.end, fullSpans, true))}
        onClose={vi.fn()}
        onCreate={vi.fn().mockResolvedValue(true)}
        onUpdate={vi.fn().mockResolvedValue(true)}
        onDelete={vi.fn().mockResolvedValue(true)}
        onSplit={vi.fn().mockResolvedValue(true)}
        onMerge={vi.fn().mockResolvedValue(true)}
        onConvertToEntry={vi.fn().mockResolvedValue(true)}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("work-block-incomplete-evidence")).toBeTruthy());
    expect(screen.queryByTestId("work-block-conversion-preview")).toBeNull();
    cleanup();

    // Exact millisecond conversion delta (+1ms unknown, NOT <1s!) + spring-forward nonexistent wall time
    const seamBlock: CapturedWorkBlockV1 = {
      ...blockA,
      id: "blk-seam",
      start: "2026-03-08T06:00:00.000Z",
      end: "2026-03-08T06:00:10.001Z",
    };
    const seamSpans: EditedTimelineSpanV1[] = [
      makeActive("s1", "2026-03-08T06:00:00.000Z", "2026-03-08T06:00:10.000Z", "Code Studio"),
      {
        kind: "unknown",
        reason: "missing-window-data",
        start: "2026-03-08T06:00:10.000Z",
        end: "2026-03-08T06:00:10.001Z",
        durationMs: 1,
        continuesBefore: false,
        continuesAfter: false,
        sources: [],
        sourceEventIds: [],
      },
    ];
    render(
      <WorkBlockEditor
        target={{ mode: "edit", block: seamBlock }}
        deviceId="work-mac"
        reportingTimeZone="America/New_York"
        localDate="2026-03-08"
        rangeStartIso="2026-03-08T05:00:00.000Z"
        rangeEndIso="2026-03-09T04:00:00.000Z"
        projects={PROJECTS}
        categories={CATEGORIES}
        editedSpans={seamSpans}
        observedSpans={seamSpans as unknown as TimelineSpanV1[]}
        fieldOverrides={[]}
        allDeviceWorkBlocks={[seamBlock]}
        isMutating={false}
        onClose={vi.fn()}
        onCreate={vi.fn().mockResolvedValue(true)}
        onUpdate={vi.fn().mockResolvedValue(true)}
        onDelete={vi.fn().mockResolvedValue(true)}
        onSplit={vi.fn().mockResolvedValue(true)}
        onMerge={vi.fn().mockResolvedValue(true)}
        onConvertToEntry={vi.fn().mockResolvedValue(true)}
      />,
    );
    expect(screen.getByTestId("work-block-conversion-preview")).toHaveTextContent(
      "10s → 10s 1ms (+1ms unknown claimed)",
    );
    // Spring-forward nonexistent wall time (02:30 on 2026-03-08 America/New_York) cleanly disables Save!
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "02:30:00" } });
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    cleanup();

    // 4. Opening Merge, receiving an incomplete expanded-range response, then closing Merge MUST NOT poison complete timeline props!
    const inDayBlock: CapturedWorkBlockV1 = {
      ...blockA,
      id: "blk-inday",
      start: "2026-03-09T23:00:00.000Z",
      end: "2026-03-09T23:30:00.000Z",
    };
    const nextDayBlock: CapturedWorkBlockV1 = {
      ...blockA,
      id: "blk-nextday",
      start: "2026-03-10T00:30:00.000Z",
      end: "2026-03-10T01:00:00.000Z",
    };
    const completeDaySpans: EditedTimelineSpanV1[] = [
      makeActive("inday-1", "2026-03-09T23:00:00.000Z", "2026-03-09T23:30:00.000Z", "Code Studio"),
    ];
    render(
      <WorkBlockEditor
        target={{ mode: "edit", block: inDayBlock }}
        deviceId="work-mac"
        reportingTimeZone="UTC"
        localDate="2026-03-09"
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        rangeIncomplete={false}
        projects={PROJECTS}
        categories={CATEGORIES}
        editedSpans={completeDaySpans}
        observedSpans={completeDaySpans as unknown as TimelineSpanV1[]}
        fieldOverrides={[]}
        allDeviceWorkBlocks={[inDayBlock, nextDayBlock]}
        isMutating={false}
        loadFullRange={vi.fn().mockResolvedValue(
          makeRangeResponse("2026-03-09T23:00:00.000Z", "2026-03-10T01:00:00.000Z", [], true),
        )}
        onClose={vi.fn()}
        onCreate={vi.fn().mockResolvedValue(true)}
        onUpdate={vi.fn().mockResolvedValue(true)}
        onDelete={vi.fn().mockResolvedValue(true)}
        onSplit={vi.fn().mockResolvedValue(true)}
        onMerge={vi.fn().mockResolvedValue(true)}
        onConvertToEntry={vi.fn().mockResolvedValue(true)}
      />,
    );
    expect(screen.getByTestId("work-block-conversion-preview")).toHaveTextContent(
      "30m → 30m (no duration change)",
    );
    const mergeEl = screen.getByText("Merge with adjacent Work Block").closest("details");
    if (mergeEl === null) throw new Error("Expected merge details");
    mergeEl.open = true;
    fireEvent(mergeEl, new Event("toggle"));
    await waitFor(() => expect(screen.getByTestId("work-block-incomplete-evidence")).toBeTruthy());
    // Close Merge -> original complete props restore exact 30m preview (NOT poisoned by empty incomplete cache!)
    mergeEl.open = false;
    fireEvent(mergeEl, new Event("toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("work-block-conversion-preview")).toHaveTextContent(
        "30m → 30m (no duration change)",
      ),
    );
    cleanup();

    // 5. Inline pinning on DaySessions with rangeIncomplete={true} MUST omit evidenceFingerprint!
    const onBatchIncomplete = vi.fn();
    render(
      <DaySessions
        spans={completeDaySpans}
        zone="UTC"
        date="2026-03-09"
        filter={EMPTY_ORGANIZATION_FILTER}
        projects={PROJECTS}
        categories={CATEGORIES}
        basis="edited"
        colorBy="tool"
        handlers={makeHandlers({ onBatchAssign: onBatchIncomplete })}
        onInspect={vi.fn()}
        deviceId="work-mac"
        workBlocks={[]}
        observedSpans={completeDaySpans as unknown as TimelineSpanV1[]}
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        rangeIncomplete={true}
        anchor="2026-03-09T23:00:00.000Z"
        onAnchor={vi.fn()}
        scrollRef={{ current: null }}
        onScrollPosition={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Batch category/), {
      target: { value: "cat-development" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onBatchIncomplete).toHaveBeenCalledTimes(1);
    expect(onBatchIncomplete.mock.calls[0]?.[0]?.pinWorkBlock).not.toHaveProperty(
      "evidenceFingerprint",
    );
    cleanup();

    // 6. 1ms Work Block renders without throwing, Snap works on hidden blocks via Observed, dirty Cancel confirms with Keep editing focused, and refreshError preserves draft!
    const oneMsBlock: CapturedWorkBlockV1 = {
      ...blockA,
      id: "blk-1ms",
      label: "Tiny",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:00:00.001Z",
      hidden: true,
    };
    const onCloseDirty = vi.fn();
    const onRetry = vi.fn();
    render(
      <WorkBlockEditor
        target={{ mode: "edit", block: oneMsBlock }}
        deviceId="work-mac"
        reportingTimeZone="UTC"
        localDate="2026-03-09"
        rangeStartIso="2026-03-09T00:00:00.000Z"
        rangeEndIso="2026-03-10T00:00:00.000Z"
        projects={PROJECTS}
        categories={CATEGORIES}
        editedSpans={[
          {
            kind: "hidden",
            hiddenSpanId: "blk-1ms",
            reason: "deleted",
            linkedEntryId: null,
            start: "2026-03-09T09:00:00.000Z",
            end: "2026-03-09T09:00:00.001Z",
            durationMs: 1,
            originalStart: "2026-03-09T09:00:00.000Z",
            originalEnd: "2026-03-09T09:00:00.001Z",
            continuesBefore: false,
            continuesAfter: false,
            sourceAnchors: [],
            sourceStatus: "matched",
          },
        ]}
        observedSpans={[
          makeActive("obs-1ms", "2026-03-09T09:00:00.000Z", "2026-03-09T09:00:00.001Z", "Terminal"),
        ] as unknown as TimelineSpanV1[]}
        fieldOverrides={[]}
        allDeviceWorkBlocks={[oneMsBlock]}
        isMutating={false}
        refreshError="Timeline refresh failed."
        onRetryRefresh={onRetry}
        onClose={onCloseDirty}
        onCreate={vi.fn().mockResolvedValue(true)}
        onUpdate={vi.fn().mockResolvedValue(true)}
        onDelete={vi.fn().mockResolvedValue(true)}
        onSplit={vi.fn().mockResolvedValue(true)}
        onMerge={vi.fn().mockResolvedValue(true)}
        onConvertToEntry={vi.fn().mockResolvedValue(true)}
      />,
    );

    // 1ms block renders cleanly and explains it cannot be split
    expect(screen.getByText(/too short \(<2ms\) to split/i)).toBeTruthy();
    // Refresh error shows Retry refresh and blocks Save
    expect(screen.getByTestId("work-block-refresh-error")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Retry refresh" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Snap works on hidden block via Observed evidence (no "No active captured activity" error!)
    fireEvent.click(screen.getByRole("button", { name: "Snap to active evidence" }));
    expect(screen.queryByText(/No active captured activity/i)).toBeNull();

    // Dirty draft Cancel triggers discard confirmation with Keep editing focused
    fireEvent.change(screen.getByLabelText("Session label (optional)"), {
      target: { value: "Changed tiny" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCloseDirty).not.toHaveBeenCalled();
    expect(screen.getByTestId("work-block-discard-confirm")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep editing" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(onCloseDirty).toHaveBeenCalledTimes(1);
  });
});
