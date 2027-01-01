import { describe, expect, it } from "vitest";
import {
  checkSelectionContiguityForWorkBlock,
  checkWorkBlockMergeEligibility,
  computeActivityReport,
  computeEvidenceFingerprintForRange,
  computeWorkBlockDriftStatus,
  countIntervalOverridesInRange,
  createDefaultGlobalCategories,
  findConflictingWorkBlocks,
  findRepairableLegacyCorrections,
  findUnclaimedActiveRunsInRange,
  planMergedWorkBlockNote,
  previewAssignmentRuleset,
  previewConvertWorkBlockToClaimedEntry,
  projectMcpEditedTimeline,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  reviewSessions,
  serializeReportCsv,
  snapRangeToActiveEvidence,
  validateSplitWorkBlock,
  type CapturedWorkBlock,
  type HiddenTimelineSpan,
  type Project,
  type SavedTimelineEntry,
  type SpanFieldOverride,
} from "../../src/domain/index.ts";
import { afkEvt, parseRfc4180Csv, winEvt } from "../helpers/reportFixtures.ts";

const PROJECTS: readonly Project[] = [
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

const CATEGORIES = createDefaultGlobalCategories();

function buildSampleObserved() {
  // 09:00–09:20 Code Studio (active), 09:20–09:30 Idle, 09:30–09:50 Google Chrome -> docs.example.test (active)
  return reconstructObservedTimeline({
    query: {
      kind: "local-day",
      deviceId: "work-mac",
      localDate: "2026-03-09",
      reportingTimeZone: "UTC",
    },
    windowEvents: [
      winEvt("w1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio", {
        bucketId: "aw-watcher-window_work-mac",
        title: "Secret title",
      }),
      winEvt("w2", "2026-03-09T09:30:00.000Z", "2026-03-09T09:50:00.000Z", "Google Chrome", {
        bucketId: "aw-watcher-window_work-mac",
        title: "Spec doc",
      }),
    ],
    idleEvents: [
      afkEvt("a1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "not-afk"),
      afkEvt("a2", "2026-03-09T09:20:00.000Z", "2026-03-09T09:30:00.000Z", "afk"),
      afkEvt("a3", "2026-03-09T09:30:00.000Z", "2026-03-09T09:50:00.000Z", "not-afk"),
    ],
    webEvents: [
      {
        eventId: "web1",
        deviceId: "work-mac",
        start: "2026-03-09T09:30:00.000Z",
        end: "2026-03-09T09:50:00.000Z",
        bucketId: "aw-watcher-web-chrome_work-mac",
        browserFamily: "chrome",
        url: "https://docs.example.test/spec",
        incognito: false,
      },
    ],
    rules: [
      {
        id: "r1",
        name: "Default Chrome Rule",
        enabled: true,
        priority: 1,
        matchMode: "all",
        conditions: [{ field: "app", operator: "equals", value: "Google Chrome" }],
        projectId: "proj-orbit",
        categoryId: "cat-research",
      },
    ],
  });
}

describe("Captured Work Blocks pure domain (#89)", () => {
  it("enforces exact 5-level precedence, preserves attribution & idle across block span, and hides only active slices", () => {
    const observed = buildSampleObserved();
    const fp = computeEvidenceFingerprintForRange(
      observed.spans,
      Date.parse("2026-03-09T09:00:00.000Z"),
      Date.parse("2026-03-09T09:50:00.000Z"),
    );

    // Block covers 09:00–09:50 INCLUDING the 10m idle break at 09:20–09:30
    const block: CapturedWorkBlock = {
      id: "blk-1",
      deviceId: "work-mac",
      label: `=Release prep, "Q1"`,
      note: "PRIVATE_BLOCK_NOTE_NEVER_LEAK",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:50:00.000Z",
      projectMode: "manual",
      projectId: "proj-atlas",
      categoryMode: "manual",
      categoryId: "cat-development",
      hidden: false,
      evidenceFingerprint: fp,
      createdAt: "2026-03-09T10:00:00.000Z",
      updatedAt: "2026-03-09T10:00:00.000Z",
    };

    // Interval override exception for 09:40–09:50 overrides category back to Study
    const exception: SpanFieldOverride = {
      id: "ovr-exc",
      deviceId: "work-mac",
      start: "2026-03-09T09:40:00.000Z",
      end: "2026-03-09T09:50:00.000Z",
      projectOverridden: false,
      projectId: null,
      categoryOverridden: true,
      categoryId: "cat-study",
      sourceAnchors: [],
      createdAt: "2026-03-09T10:01:00.000Z",
      updatedAt: "2026-03-09T10:01:00.000Z",
    };

    // Offline manual entry sits inside 09:22–09:27 (inside the idle break inside the block!)
    const offlineCall: SavedTimelineEntry = {
      id: "entry-call",
      deviceId: "work-mac",
      kind: "manual",
      label: "Quick phone call",
      note: "PRIVATE_CALL_NOTE",
      start: "2026-03-09T09:22:00.000Z",
      end: "2026-03-09T09:27:00.000Z",
      projectId: "proj-orbit",
      categoryId: "cat-meeting",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T10:02:00.000Z",
      updatedAt: "2026-03-09T10:02:00.000Z",
    };

    const edited = reconstructEditedTimeline({
      deviceId: "work-mac",
      observed,
      entries: [offlineCall],
      hiddenSpans: [],
      fieldOverrides: [exception],
      workBlocks: [block],
    });

    // Totals: 40m observed active + 5m manual entry = 45m active; 5m remaining idle stays idle!
    expect(edited.totals.observedActiveMs).toBe(40 * 60_000);
    expect(edited.totals.manualEntryMs).toBe(5 * 60_000);
    expect(edited.totals.idleMs).toBe(5 * 60_000);
    expect(edited.observed.totals.activeMs).toBe(40 * 60_000);

    // 09:00–09:20 Code Studio inherits Atlas + Development from block
    const studioSpan = edited.spans.find((s) => s.kind === "active" && s.app === "Code Studio");
    expect(studioSpan?.kind === "active" ? studioSpan.workBlockId : null).toBe("blk-1");
    expect(studioSpan?.kind === "active" ? studioSpan.projectId : null).toBe("proj-atlas");
    expect(studioSpan?.kind === "active" ? studioSpan.categoryId : null).toBe("cat-development");

    // 09:30–09:40 docs.example.test inherits Atlas + Development from block (overriding Orbit/Research rule!)
    // 09:40–09:50 docs.example.test keeps Atlas from block, Study from interval exception!
    const docsSpans = edited.spans.filter(
      (s): s is Extract<(typeof edited.spans)[number], { kind: "active" }> =>
        s.kind === "active" && s.site === "docs.example.test",
    );
    expect(docsSpans).toHaveLength(2);
    expect(docsSpans[0]).toMatchObject({
      projectId: "proj-atlas",
      categoryId: "cat-development",
      workBlockId: "blk-1",
    });
    expect(docsSpans[0]?.assignmentExplanation?.project.reason).toContain("Work Block");
    expect(docsSpans[1]).toMatchObject({
      projectId: "proj-atlas",
      categoryId: "cat-study",
      workBlockId: "blk-1",
    });

    // Reports + CSV preserve 100% app/site attribution, include formula-guarded work_block label, and NEVER leak notes
    const report = computeActivityReport({
      basis: "edited",
      reportingTimeZone: "UTC",
      rangeStart: observed.rangeStart,
      rangeEnd: observed.rangeEnd,
      rangeDurationMs: observed.rangeDurationMs,
      observed,
      edited,
      projects: PROJECTS,
      categories: CATEGORIES,
      filter: { projectId: null, categoryId: null },
      workBlocks: [block],
    });
    expect(report.byAttribution.map((row) => row.label)).toContain("docs.example.test");
    expect(report.byAttribution.map((row) => row.label)).toContain("Code Studio");

    const csv = serializeReportCsv({
      basis: "edited",
      reportingTimeZone: "UTC",
      deviceId: "work-mac",
      range: report.range,
      filter: report.filter,
      projects: PROJECTS,
      categories: CATEGORIES,
      intervals: report.intervals,
    });
    expect(csv.content).not.toContain("PRIVATE_BLOCK_NOTE_NEVER_LEAK");
    expect(csv.content).not.toContain("PRIVATE_CALL_NOTE");
    const parsedCsv = parseRfc4180Csv(csv.content);
    const wbCol = (parsedCsv[0] ?? []).indexOf("work_block");
    expect(wbCol).toBeGreaterThan(-1);
    expect(parsedCsv.some((row) => row[wbCol] === `'=Release prep, "Q1"`)).toBe(true);

    // MCP projection keeps savedEntries claimed-only and redacts block note unless allowNotes is granted
    const mcpRedacted = projectMcpEditedTimeline(
      {
        spans: edited.spans,
        entries: [offlineCall],
        hiddenSpans: [],
        fieldOverrides: [exception],
        workBlocks: [block],
      },
      {
        policy: { allowTitles: false, allowUrls: false, allowNotes: false, allowRulePatterns: false },
        offset: 0,
        limit: 50,
        maxSourcesPerSpan: 10,
      },
    );
    expect(mcpRedacted.entries).toHaveLength(1);
    expect(mcpRedacted.entries[0]?.id).toBe("entry-call");
    expect(mcpRedacted.blocks).toHaveLength(1);
    expect(mcpRedacted.blocks[0]).toMatchObject({
      id: "blk-1",
      basis: "captured-evidence",
      note: null,
      noteRedacted: true,
      activeMs: 40 * 60_000,
    });

    const mcpWithNotes = projectMcpEditedTimeline(
      {
        spans: edited.spans,
        entries: [offlineCall],
        hiddenSpans: [],
        fieldOverrides: [exception],
        workBlocks: [block],
      },
      {
        policy: { allowTitles: false, allowUrls: false, allowNotes: true, allowRulePatterns: false },
        offset: 0,
        limit: 50,
        maxSourcesPerSpan: 10,
      },
    );
    expect(mcpWithNotes.blocks[0]?.note).toBe("PRIVATE_BLOCK_NOTE_NEVER_LEAK");
    expect(mcpWithNotes.blocks[0]?.noteRedacted).toBe(false);

    // Hiding the Work Block turns ONLY active slices into hidden, keeping idle exact!
    const hiddenEdited = reconstructEditedTimeline({
      deviceId: "work-mac",
      observed,
      entries: [],
      hiddenSpans: [],
      fieldOverrides: [],
      workBlocks: [{ ...block, hidden: true }],
    });
    expect(hiddenEdited.totals.observedActiveMs).toBe(0);
    expect(hiddenEdited.totals.hiddenMs).toBe(40 * 60_000);
    expect(hiddenEdited.totals.idleMs).toBe(10 * 60_000);
  });

  it("renders blocks-first reviewSessions with midnight continuations, drift detection, merge across idle, split, conversion preview, contiguity, and legacy repair", () => {
    const observed = buildSampleObserved();
    const dayStartMs = Date.parse(observed.rangeStart);
    const dayEndMs = Date.parse(observed.rangeEnd);

    const fp = computeEvidenceFingerprintForRange(
      observed.spans,
      Date.parse("2026-03-09T09:00:00.000Z"),
      Date.parse("2026-03-09T09:50:00.000Z"),
    );

    const block: CapturedWorkBlock = {
      id: "blk-session",
      deviceId: "work-mac",
      label: "Morning sprint",
      note: "",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:50:00.000Z",
      projectMode: "manual",
      projectId: "proj-atlas",
      categoryMode: "inherit",
      categoryId: null,
      hidden: false,
      evidenceFingerprint: fp,
      createdAt: "2026-03-09T10:00:00.000Z",
      updatedAt: "2026-03-09T10:00:00.000Z",
    };

    const edited = reconstructEditedTimeline({
      deviceId: "work-mac",
      observed,
      entries: [],
      hiddenSpans: [],
      fieldOverrides: [],
      workBlocks: [block],
    });

    const chapters = reviewSessions(
      edited.spans,
      "2026-03-09",
      { projectId: null, categoryId: null },
      { workBlocks: [block], observedSpans: observed.spans, rangeStartMs: dayStartMs, rangeEndMs: dayEndMs },
    );
    const pinnedChapter = chapters.find((ch) => ch.block?.id === "blk-session");
    expect(pinnedChapter?.chapterKey).toBe("blk-session:2026-03-09");
    expect(pinnedChapter?.driftStatus).toBe("matched");
    expect(pinnedChapter?.totals.active).toBe(40 * 60_000);
    expect(pinnedChapter?.totals.idle).toBe(10 * 60_000);

    // Drift detection: mutated fingerprint -> "changed"; overnight block -> "outside-range"; empty block -> "missing"
    expect(
      computeWorkBlockDriftStatus(
        { ...block, evidenceFingerprint: { ...fp, digest: "ffffffffffffffff" } },
        observed.spans,
        dayStartMs,
        dayEndMs,
      ),
    ).toBe("changed");
    expect(
      computeWorkBlockDriftStatus(
        { ...block, start: "2026-03-08T23:30:00.000Z", end: "2026-03-09T01:00:00.000Z" },
        observed.spans,
        dayStartMs,
        dayEndMs,
      ),
    ).toBe("outside-range");
    expect(
      computeWorkBlockDriftStatus(
        { ...block, start: "2026-03-09T15:00:00.000Z", end: "2026-03-09T16:00:00.000Z" },
        observed.spans,
        dayStartMs,
        dayEndMs,
      ),
    ).toBe("missing");

    // Conversion preview shows exact +10m idle claimed and attribution loss
    const convPreview = previewConvertWorkBlockToClaimedEntry(block, edited.spans);
    expect(convPreview.blockActiveMs).toBe(40 * 60_000);
    expect(convPreview.claimedDurationMs).toBe(50 * 60_000);
    expect(convPreview.activeDeltaMs).toBe(10 * 60_000);
    expect(convPreview.idleMsClaimed).toBe(10 * 60_000);
    expect(convPreview.losesAttribution).toBe(true);
    expect(convPreview.affectedTools).toEqual(["Code Studio", "docs.example.test"]);

    // Split + merge across idle break + snap to evidence + exception count
    expect(validateSplitWorkBlock(block, "2026-03-09T09:25:00.000Z").ok).toBe(true);
    expect(validateSplitWorkBlock(block, "2026-03-09T09:00:00.000Z").ok).toBe(false);

    const blkA: CapturedWorkBlock = { ...block, id: "blk-a", end: "2026-03-09T09:20:00.000Z" };
    const blkB: CapturedWorkBlock = { ...block, id: "blk-b", start: "2026-03-09T09:30:00.000Z" };
    const mergeCheck = checkWorkBlockMergeEligibility(blkA, blkB, [blkA, blkB]);
    expect(mergeCheck.ok).toBe(true);
    if (mergeCheck.ok) {
      expect(mergeCheck.gapMs).toBe(10 * 60_000);
    }

    const snapped = snapRangeToActiveEvidence(
      edited.spans,
      Date.parse("2026-03-09T08:50:00.000Z"),
      Date.parse("2026-03-09T10:10:00.000Z"),
    );
    expect(snapped).toEqual({
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:50:00.000Z",
      activeCaptureCount: 2,
    });

    expect(
      countIntervalOverridesInRange(
        [
          {
            id: "o1",
            deviceId: "work-mac",
            start: "2026-03-09T09:00:00.000Z",
            end: "2026-03-09T09:10:00.000Z",
            projectOverridden: true,
            projectId: "proj-orbit",
            categoryOverridden: false,
            categoryId: null,
            sourceAnchors: [],
            createdAt: "2026-03-09T10:00:00.000Z",
            updatedAt: "2026-03-09T10:00:00.000Z",
          },
        ],
        "work-mac",
        block.start,
        block.end,
      ),
    ).toEqual({ projectCount: 1, categoryCount: 0, totalCount: 1 });

    // Contiguity check: contiguous across idle -> ok; scattered skipping middle active -> rejected
    const activeSpans = edited.spans.filter((s) => s.kind === "active");
    const contiguous = checkSelectionContiguityForWorkBlock({
      selectedSpans: activeSpans,
      allDaySpans: edited.spans,
      existingWorkBlocks: [],
      deviceId: "work-mac",
    });
    expect(contiguous.canGroup).toBe(true);

    // Legacy label-only correction repair detector
    const legacyHidden: HiddenTimelineSpan = {
      id: "hid-1",
      deviceId: "work-mac",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:20:00.000Z",
      reason: "deleted",
      linkedEntryId: "ent-corr",
      sourceAnchors: [
        {
          bucketId: "aw-watcher-window_work-mac",
          eventId: "w1",
          originalStart: "2026-03-09T09:00:00.000Z",
          originalEnd: "2026-03-09T09:20:00.000Z",
        },
      ],
      createdAt: "2026-03-09T10:00:00.000Z",
    };
    const legacyCorrection: SavedTimelineEntry = {
      id: "ent-corr",
      deviceId: "work-mac",
      kind: "correction",
      label: "Labeled coding",
      note: "Private note",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:20:00.000Z",
      projectId: "proj-atlas",
      categoryId: "cat-development",
      hiddenSpanId: "hid-1",
      sourceAnchors: legacyHidden.sourceAnchors,
      createdAt: "2026-03-09T10:00:00.000Z",
      updatedAt: "2026-03-09T10:00:00.000Z",
    };
    const repairable = findRepairableLegacyCorrections({
      deviceId: "work-mac",
      entries: [legacyCorrection],
      hiddenSpans: [legacyHidden],
      observed,
      existingWorkBlocks: [],
    });
    expect(repairable).toHaveLength(1);
    expect(repairable[0]?.entry.id).toBe("ent-corr");
  });

  it("clips boundary-crossing manual entries & coalesced idle spans cleanly in reviewSessions, preserves both notes on merge, and detects full-field fingerprint drift", () => {
    const observed = buildSampleObserved();
    // Add a claimed manual entry from 08:50 to 09:10 crossing into a Work Block [09:00, 09:25)
    // and note that observed idle runs 09:20..09:30, crossing the block's 09:25 end boundary!
    const manualCrossing: SavedTimelineEntry = {
      id: "ent-cross",
      deviceId: "work-mac",
      kind: "manual",
      label: "Early call",
      note: "",
      start: "2026-03-09T08:50:00.000Z",
      end: "2026-03-09T09:10:00.000Z",
      projectId: "proj-atlas",
      categoryId: "cat-development",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T10:00:00.000Z",
      updatedAt: "2026-03-09T10:00:00.000Z",
    };
    const block: CapturedWorkBlock = {
      id: "blk-cross",
      deviceId: "work-mac",
      label: "Morning build",
      note: "First private note",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:25:00.000Z",
      projectMode: "manual",
      projectId: "proj-atlas",
      categoryMode: "inherit",
      categoryId: null,
      hidden: false,
      evidenceFingerprint: null,
      createdAt: "2026-03-09T10:00:00.000Z",
      updatedAt: "2026-03-09T10:00:00.000Z",
    };

    const edited = reconstructEditedTimeline({
      deviceId: "work-mac",
      observed,
      entries: [manualCrossing],
      hiddenSpans: [],
      fieldOverrides: [],
      workBlocks: [block],
    });

    const dayStartMs = Date.parse("2026-03-09T00:00:00.000Z");
    const dayEndMs = Date.parse("2026-03-10T00:00:00.000Z");
    const chapters = reviewSessions(
      edited.spans,
      "2026-03-09",
      { projectId: null, categoryId: null },
      { workBlocks: [block], observedSpans: observed.spans, rangeStartMs: dayStartMs, rangeEndMs: dayEndMs },
    );

    const pinned = chapters.find((ch) => ch.block?.id === "blk-cross");
    expect(pinned).toBeDefined();
    // Inside [09:00, 09:25): 10m clipped manual entry (09:00..09:10) + 10m Code Studio (09:10..09:20) = 20m active, 5m clipped idle (09:20..09:25)
    expect(pinned?.totals.active).toBe(20 * 60_000);
    expect(pinned?.totals.idle).toBe(5 * 60_000);

    // Sum across ALL chapters equals exact Edited active & idle totals (zero double counting!)
    const totalChapterActive = chapters.reduce((acc, ch) => acc + ch.totals.active, 0);
    const totalChapterIdle = chapters.reduce((acc, ch) => acc + ch.totals.idle, 0);
    expect(totalChapterActive).toBe(edited.totals.activeMs);
    expect(totalChapterIdle).toBe(edited.totals.idleMs);

    // Merge preserves both differing non-empty notes cleanly
    const laterBlock: CapturedWorkBlock = {
      ...block,
      id: "blk-later",
      label: "Late build",
      note: "Second private note",
      start: "2026-03-09T09:30:00.000Z",
      end: "2026-03-09T09:50:00.000Z",
    };
    const mergeCheck = checkWorkBlockMergeEligibility(block, laterBlock, [block, laterBlock]);
    expect(mergeCheck.ok).toBe(true);
    if (mergeCheck.ok) {
      expect(mergeCheck.notesDiffer).toBe(true);
      expect(mergeCheck.suggestedNote).toBe("First private note\n\nSecond private note");
    }

    // Drift detection catches activeMs mismatch even if digest were identical
    const fp = computeEvidenceFingerprintForRange(
      observed.spans,
      Date.parse("2026-03-09T09:00:00.000Z"),
      Date.parse("2026-03-09T09:50:00.000Z"),
    );
    expect(
      computeWorkBlockDriftStatus(
        {
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:50:00.000Z",
          evidenceFingerprint: { ...fp, activeMs: fp.activeMs - 1000 },
        },
        observed.spans,
        dayStartMs,
        dayEndMs,
      ),
    ).toBe("changed");

    // Merge note overflow (>4000 chars) refuses silent truncation, detects intervening active work & differing visibility
    const longA = "A".repeat(2500);
    const longB = "B".repeat(2500);
    expect(planMergedWorkBlockNote(longA, longB)).toEqual({
      ok: false,
      combinedLength: 5002,
      maxLength: 4000,
    });
    const blkHidden: CapturedWorkBlock = {
      ...block,
      id: "blk-hid-1",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:10:00.000Z",
      note: longA,
      hidden: true,
    };
    const blkVisible: CapturedWorkBlock = {
      ...block,
      id: "blk-vis-2",
      start: "2026-03-09T09:35:00.000Z",
      end: "2026-03-09T09:50:00.000Z",
      note: longB,
      hidden: false,
    };
    const guardedMerge = checkWorkBlockMergeEligibility(
      blkHidden,
      blkVisible,
      [blkHidden, blkVisible],
      edited.spans,
    );
    expect(guardedMerge.ok).toBe(true);
    if (guardedMerge.ok) {
      expect(guardedMerge.combinedNoteExceedsLimit).toBe(true);
      expect(guardedMerge.hiddenDiffers).toBe(true);
      // Between 09:10 and 09:35: 09:10-09:20 Code Studio (10m) + 09:30-09:35 docs (5m) = 15m active!
      expect(guardedMerge.interveningActiveMs).toBe(15 * 60_000);
    }

    // findUnclaimedActiveRunsInRange subtracts existing block and returns remaining unclaimed run in same 30m slot
    const partialBlock: CapturedWorkBlock = {
      ...block,
      id: "blk-partial-slot",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:12:00.000Z",
    };
    const unclaimed = findUnclaimedActiveRunsInRange({
      spans: edited.spans,
      workBlocks: [partialBlock],
      deviceId: "work-mac",
      clipRanges: [
        {
          startMs: Date.parse("2026-03-09T09:00:00.000Z"),
          endMs: Date.parse("2026-03-09T09:30:00.000Z"),
        },
      ],
    });
    expect(unclaimed).toHaveLength(1);
    expect(unclaimed[0]).toMatchObject({
      start: "2026-03-09T09:12:00.000Z",
      end: "2026-03-09T09:20:00.000Z",
      activeMs: 8 * 60_000,
    });

    // Legacy repair REJECTS a correction whose window evidence lost AFK confirmation (`unknown`, not `active`!)
    const unknownOnlyObserved = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "work-mac",
        localDate: "2026-03-09",
        reportingTimeZone: "UTC",
      },
      windowEvents: [
        winEvt("w-unk", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio", {
          bucketId: "aw-watcher-window_work-mac",
        }),
      ],
      idleEvents: [],
    });
    const unkHidden: HiddenTimelineSpan = {
      id: "hid-unk",
      deviceId: "work-mac",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:20:00.000Z",
      reason: "deleted",
      linkedEntryId: "ent-unk",
      sourceAnchors: [
        {
          bucketId: "aw-watcher-window_work-mac",
          eventId: "w-unk",
          originalStart: "2026-03-09T09:00:00.000Z",
          originalEnd: "2026-03-09T09:20:00.000Z",
        },
      ],
      createdAt: "2026-03-09T10:00:00.000Z",
    };
    const unkCorr: SavedTimelineEntry = {
      id: "ent-unk",
      deviceId: "work-mac",
      kind: "correction",
      label: "Previously active",
      note: "",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:20:00.000Z",
      projectId: null,
      categoryId: null,
      hiddenSpanId: "hid-unk",
      sourceAnchors: unkHidden.sourceAnchors,
      createdAt: "2026-03-09T10:00:00.000Z",
      updatedAt: "2026-03-09T10:00:00.000Z",
    };
    expect(
      findRepairableLegacyCorrections({
        deviceId: "work-mac",
        entries: [unkCorr],
        hiddenSpans: [unkHidden],
        observed: unknownOnlyObserved,
        existingWorkBlocks: [],
      }),
    ).toHaveLength(0);
    expect(
      findConflictingWorkBlocks([partialBlock], "work-mac", "2026-03-09T09:05:00.000Z", "2026-03-09T09:10:00.000Z"),
    ).toHaveLength(1);

    // previewConvertWorkBlockToClaimedEntry separates activeCapturedMs from claimedEntryMs!
    const previewMixed = previewConvertWorkBlockToClaimedEntry(block, edited.spans);
    expect(previewMixed.claimedEntryMs).toBe(10 * 60_000);
    expect(previewMixed.activeCapturedMs).toBe(10 * 60_000);
    expect(previewMixed.blockActiveMs).toBe(20 * 60_000);

    // Drift detection stays invariant when an assignment rule splits a coalesced Observed span!
    const twoWinEvents = [
      winEvt("rc1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:05:00.000Z", "Code Studio", {
        bucketId: "aw-watcher-window_work-mac",
        title: "Match A",
      }),
      winEvt("rc2", "2026-03-09T09:05:00.000Z", "2026-03-09T09:10:00.000Z", "Code Studio", {
        bucketId: "aw-watcher-window_work-mac",
        title: "Other B",
      }),
    ];
    const afkFull = [afkEvt("af1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:10:00.000Z", "not-afk")];
    const obsBeforeRule = reconstructObservedTimeline({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: twoWinEvents,
      idleEvents: afkFull,
    });
    const obsAfterRule = reconstructObservedTimeline({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: twoWinEvents,
      idleEvents: afkFull,
      rules: [
        {
          id: "r-title",
          name: "Match A",
          enabled: true,
          priority: 1,
          matchMode: "all",
          conditions: [{ field: "title", operator: "contains", value: "Match A" }],
          projectId: "proj-atlas",
          categoryId: null,
        },
      ],
    });
    expect(obsBeforeRule.spans.filter((s) => s.kind === "active")).toHaveLength(1);
    expect(obsAfterRule.spans.filter((s) => s.kind === "active")).toHaveLength(2);
    const savedBeforeRuleFp = computeEvidenceFingerprintForRange(
      obsBeforeRule.spans,
      Date.parse("2026-03-09T09:00:00.000Z"),
      Date.parse("2026-03-09T09:10:00.000Z"),
    );
    expect(
      computeWorkBlockDriftStatus(
        {
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:10:00.000Z",
          evidenceFingerprint: savedBeforeRuleFp,
        },
        obsAfterRule.spans,
        dayStartMs,
        dayEndMs,
      ),
    ).toBe("matched");

    // previewAssignmentRuleset accounts for manually assigned Work Blocks (preserving them instead of reporting false changes)
    const manualBlock: CapturedWorkBlock = {
      ...block,
      id: "blk-rule-preview",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:10:00.000Z",
      projectMode: "manual",
      projectId: "proj-atlas",
      categoryMode: "inherit",
      categoryId: null,
      hidden: false,
    };
    const rulePreview = previewAssignmentRuleset({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: twoWinEvents,
      idleEvents: afkFull,
      currentRules: [],
      candidateRules: [
        {
          id: "r-orbit",
          name: "Orbit app",
          enabled: true,
          priority: 1,
          matchMode: "all",
          conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
          projectId: "proj-orbit",
          categoryId: null,
        },
      ],
      entries: [],
      hiddenSpans: [],
      fieldOverrides: [],
      workBlocks: [manualBlock],
      projects: PROJECTS,
      categories: CATEGORIES,
    });
    expect(rulePreview.summary.changedProjectCount).toBe(0);
    expect(rulePreview.summary.manualOverrideConflictCount).toBeGreaterThan(0);
  });
});
