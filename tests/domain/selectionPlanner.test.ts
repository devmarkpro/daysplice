import { describe, expect, it } from "vitest";
import {
  buildBatchAssignPlan,
  collapseSubSecondFlickers,
  computeEvidenceFingerprint,
  planRangeSelection,
  type EditedTimelineSpan,
  type ReviewMember,
} from "../../src/domain/index.ts";

const BASE_MS = Date.parse("2026-03-09T09:00:00.000Z");

function iso(offsetMs: number): string {
  return new Date(BASE_MS + offsetMs).toISOString();
}

function makeActive(
  startOffsetMs: number,
  endOffsetMs: number,
  opts: {
    readonly app?: string;
    readonly projectId?: string | null;
    readonly categoryId?: string | null;
    readonly projectSource?: "manual" | "rule" | "unassigned";
    readonly categorySource?: "manual" | "rule" | "unassigned";
    readonly eventId?: string;
  } = {},
): EditedTimelineSpan {
  const start = iso(startOffsetMs);
  const end = iso(endOffsetMs);
  const eventId = opts.eventId ?? `ev-${String(startOffsetMs)}`;
  return {
    kind: "active",
    app: opts.app ?? "Code Studio",
    start,
    end,
    durationMs: endOffsetMs - startOffsetMs,
    continuesBefore: false,
    continuesAfter: false,
    ...(opts.projectId !== undefined ? { projectId: opts.projectId } : {}),
    ...(opts.categoryId !== undefined ? { categoryId: opts.categoryId } : {}),
    ...(opts.projectSource !== undefined ? { projectSource: opts.projectSource } : {}),
    ...(opts.categorySource !== undefined ? { categorySource: opts.categorySource } : {}),
    sources: [
      {
        bucketId: "b-win",
        eventId,
        app: opts.app ?? "Code Studio",
        title: "synthetic-private-title",
        start,
        end,
        durationMs: endOffsetMs - startOffsetMs,
        originalStart: start,
        originalEnd: end,
        continuesBefore: false,
        continuesAfter: false,
      },
    ],
  };
}

function makeUnknown(startOffsetMs: number, endOffsetMs: number): EditedTimelineSpan {
  return {
    kind: "unknown",
    start: iso(startOffsetMs),
    end: iso(endOffsetMs),
    durationMs: endOffsetMs - startOffsetMs,
    reason: "missing-window-data",
    continuesBefore: false,
    continuesAfter: false,
    sourceEventIds: [],
    sources: [],
  };
}

function makeIdle(startOffsetMs: number, endOffsetMs: number): EditedTimelineSpan {
  return {
    kind: "idle",
    start: iso(startOffsetMs),
    end: iso(endOffsetMs),
    durationMs: endOffsetMs - startOffsetMs,
    continuesBefore: false,
    continuesAfter: false,
    sourceEventIds: [],
  };
}

function makeEntry(
  id: string,
  startOffsetMs: number,
  endOffsetMs: number,
  projectId: string | null = null,
  categoryId: string | null = null,
): EditedTimelineSpan {
  const start = iso(startOffsetMs);
  const end = iso(endOffsetMs);
  return {
    kind: "manual-entry",
    entryId: id,
    entryKind: "manual",
    label: "Standup",
    note: "",
    start,
    end,
    durationMs: endOffsetMs - startOffsetMs,
    originalStart: start,
    originalEnd: end,
    continuesBefore: false,
    continuesAfter: false,
    projectId,
    categoryId,
    hiddenSpanId: null,
    sourceAnchors: [],
    sourceStatus: "none",
  };
}

describe("selection planner, evidence fingerprints, and sub-second flicker collapsing (#88)", () => {
  it("merges adjacent captures across 1ms watcher seams without counting seams or idle as active", () => {
    const spans: EditedTimelineSpan[] = [
      makeActive(0, 10_000, { projectId: "proj-atlas", categoryId: "cat-development" }),
      makeUnknown(10_000, 10_001), // 1ms seam -> bridges run 1
      makeActive(10_001, 25_000, { projectId: null, categoryId: "cat-development" }),
      makeIdle(25_000, 60_000), // real 35s break -> starts run 2, stays unchanged
      makeActive(60_000, 90_000, { projectId: null, categoryId: null }),
      makeEntry("entry-1", 90_000, 120_000, null, "cat-meeting"),
    ];

    const plan = planRangeSelection({ spans });
    expect(plan.activeRuns).toHaveLength(2);
    expect(plan.activeRuns[0]).toMatchObject({
      start: iso(0),
      end: iso(25_000),
      activeMs: 24_999,
      captureCount: 2,
      seamCount: 1,
    });
    expect(plan.activeRuns[1]).toMatchObject({
      start: iso(60_000),
      end: iso(90_000),
      activeMs: 30_000,
      captureCount: 1,
      seamCount: 0,
    });
    expect(plan.activeMs).toBe(54_999);
    expect(plan.seamCount).toBe(1);
    expect(plan.unchangedIdleMs).toBe(35_000);
    expect(plan.unchangedUnknownMs).toBe(1);
    expect(plan.entries).toHaveLength(1);
    expect(plan.projectSummary.state).toBe("mixed");
    expect(plan.categorySummary.state).toBe("mixed");

    // "Only unassigned" project + "Keep" category only emits ranges for unassigned captures
    const onlyUnassigned = buildBatchAssignPlan({
      plan,
      project: { mode: "only-unassigned", value: "proj-orbit" },
      category: { mode: "keep" },
      includeEntryIds: new Set(["entry-1"]),
    });
    expect(onlyUnassigned.ranges).toHaveLength(2);
    expect(onlyUnassigned.ranges[0]).toMatchObject({
      start: iso(10_001),
      end: iso(25_000),
      project: { mode: "manual", value: "proj-orbit" },
    });
    expect(onlyUnassigned.ranges[0]?.category).toBeUndefined();
    expect(onlyUnassigned.ranges[1]).toMatchObject({
      start: iso(60_000),
      end: iso(90_000),
      project: { mode: "manual", value: "proj-orbit" },
    });
    expect(onlyUnassigned.entryUpdates).toEqual([{ entryId: "entry-1", projectId: "proj-orbit" }]);

    // "Set for all" on both fields combines cleanly into 2 shared runs
    const setAll = buildBatchAssignPlan({
      plan,
      project: { mode: "set-all", value: "proj-atlas" },
      category: { mode: "set-all", value: "cat-review" },
      includeEntryIds: new Set(),
    });
    expect(setAll.ranges).toHaveLength(2);
    expect(setAll.ranges[0]).toMatchObject({
      project: { mode: "manual", value: "proj-atlas" },
      category: { mode: "manual", value: "cat-review" },
    });
    expect(setAll.entryUpdates).toEqual([]);
  });

  it("clips Week 30-minute slot selections accurately and flags entries extending beyond the slot", () => {
    const slotStartMs = BASE_MS + 30 * 60_000;
    const slotEndMs = BASE_MS + 60 * 60_000;
    const spans: EditedTimelineSpan[] = [
      makeActive(20 * 60_000, 45 * 60_000), // starts before slot
      makeEntry("entry-long", 50 * 60_000, 75 * 60_000), // ends after slot
    ];

    const plan = planRangeSelection({
      spans,
      clipRange: { startMs: slotStartMs, endMs: slotEndMs },
    });
    expect(plan.activeRuns).toHaveLength(1);
    expect(plan.activeRuns[0]).toMatchObject({
      start: iso(30 * 60_000),
      end: iso(45 * 60_000),
      activeMs: 15 * 60_000,
    });
    expect(plan.entries[0]?.extendsBeyondBounds).toBe(true);
  });

  it("hashes >150 source events deterministically without losing middle events or leaking titles", () => {
    const dense = Array.from({ length: 160 }, (_, idx) =>
      makeActive(idx * 200, (idx + 1) * 200, { eventId: `ev-${String(idx)}` }),
    );
    const planA = planRangeSelection({ spans: dense });
    expect(planA.activeRuns).toHaveLength(1);
    expect(planA.activeRuns[0]?.sourceAnchors).toHaveLength(64);
    expect(planA.fingerprint.captureCount).toBe(160);
    expect(planA.fingerprint.digest).toHaveLength(16);

    // Mutate event #90 in the middle (outside the 64-anchor cap!) -> fingerprint MUST change
    const mutated = dense.map((span, idx) =>
      idx === 90 ? makeActive(idx * 200, (idx + 1) * 200, { eventId: "ev-90-replaced" }) : span,
    );
    const planB = planRangeSelection({ spans: mutated });
    expect(planB.fingerprint.digest).not.toBe(planA.fingerprint.digest);
    expect(computeEvidenceFingerprint([]).digest).toBe("0000000000000000");
  });

  it("collapses runs of >=3 sub-second captures without dropping any member", () => {
    const spans = [
      makeActive(0, 30_000, { app: "Herdr" }),
      makeActive(30_000, 30_100, { app: "Browser" }),
      makeActive(30_100, 30_250, { app: "Docs" }),
      makeActive(30_250, 30_400, { app: "Browser" }),
      makeActive(30_400, 30_600, { app: "Docs" }),
      makeActive(30_600, 45_000, { app: "Herdr" }),
    ];
    const members: ReviewMember[] = spans.map((span, idx) => ({
      span,
      selectionKey: `k-${String(idx)}`,
      continuationGroupId: `k-${String(idx)}`,
      localDate: "2026-03-09",
      durationMs: span.durationMs,
    }));

    const collapsed = collapseSubSecondFlickers(members);
    expect(collapsed).toHaveLength(3);
    expect(collapsed[0]?.kind).toBe("single");
    expect(collapsed[1]).toMatchObject({
      kind: "flicker-group",
      totalDurationMs: 600,
      distinctLabels: ["Browser", "Docs"],
    });
    expect(collapsed[1]?.kind === "flicker-group" ? collapsed[1].members : []).toHaveLength(4);
    expect(collapsed[2]?.kind).toBe("single");
  });

  it("never bridges an unverified 1ms gap (e.g., an intervening 1ms assigned capture during only-unassigned)", () => {
    const spans: EditedTimelineSpan[] = [
      makeActive(0, 60_000, { projectId: null }),
      makeActive(60_000, 60_001, { projectId: "proj-keep" }),
      makeActive(60_001, 120_000, { projectId: null }),
    ];
    const plan = planRangeSelection({ spans });
    const onlyUnassigned = buildBatchAssignPlan({
      plan,
      project: { mode: "only-unassigned", value: "proj-new" },
      category: { mode: "keep" },
    });
    expect(onlyUnassigned.ranges).toHaveLength(2);
    expect(onlyUnassigned.ranges[0]).toMatchObject({ start: iso(0), end: iso(60_000) });
    expect(onlyUnassigned.ranges[1]).toMatchObject({ start: iso(60_001), end: iso(120_000) });
  });

  it("clips disjoint clipRanges (DST repeated 30m slot) without leaking across the intervening half hour", () => {
    // Two 30m occurrences separated by an hour (e.g. 01:00–01:30 EDT and 01:00–01:30 EST)
    const firstStart = BASE_MS;
    const firstEnd = BASE_MS + 30 * 60_000;
    const secondStart = BASE_MS + 60 * 60_000;
    const secondEnd = BASE_MS + 90 * 60_000;
    const spans: EditedTimelineSpan[] = [
      makeActive(0, 90 * 60_000), // continuous capture across both occurrences + the gap between
    ];
    const plan = planRangeSelection({
      spans,
      clipRanges: [
        { startMs: firstStart, endMs: firstEnd },
        { startMs: secondStart, endMs: secondEnd },
      ],
    });
    expect(plan.activeRuns).toHaveLength(2);
    expect(plan.activeMs).toBe(60 * 60_000);
    expect(plan.activeRuns[0]).toMatchObject({ start: iso(0), end: iso(30 * 60_000) });
    expect(plan.activeRuns[1]).toMatchObject({ start: iso(60 * 60_000), end: iso(90 * 60_000) });
  });

  it("handles midnight-crossing entries, spring-forward DST skipped slots, and caps total batch anchors at 1024", () => {
    // Midnight-crossing saved entry (continuesBefore = true -> extendsBeyondBounds = true)
    const midnightEntry: EditedTimelineSpan = {
      kind: "manual-entry",
      entryId: "entry-overnight",
      entryKind: "manual",
      label: "Late release",
      note: "",
      start: "2026-03-09T00:00:00.000Z",
      end: "2026-03-09T00:45:00.000Z",
      durationMs: 45 * 60_000,
      originalStart: "2026-03-08T23:30:00.000Z",
      originalEnd: "2026-03-09T00:45:00.000Z",
      continuesBefore: true,
      continuesAfter: false,
      projectId: null,
      categoryId: null,
      hiddenSpanId: null,
      sourceAnchors: [],
      sourceStatus: "none",
    };
    const midnightPlan = planRangeSelection({ spans: [midnightEntry] });
    expect(midnightPlan.entries).toHaveLength(1);
    expect(midnightPlan.entries[0]?.extendsBeyondBounds).toBe(true);
    expect(midnightPlan.entries[0]?.start).toBe("2026-03-08T23:30:00.000Z");

    // Spring-forward DST (2026-03-08 America/New_York skips 02:00–03:00 -> empty clipRanges yields 0 runs;
    // adjacent 01:30–02:00 EST [06:30–07:00Z] clips cleanly right up to the 07:00Z jump to 03:00 EDT)
    const dstSpan: EditedTimelineSpan = {
      kind: "active",
      start: "2026-03-08T06:00:00.000Z",
      end: "2026-03-08T08:00:00.000Z",
      durationMs: 120 * 60_000,
      app: "Studio",
      continuesBefore: false,
      continuesAfter: false,
      sources: [],
      projectId: null,
      categoryId: null,
      projectSource: "unassigned",
      categorySource: "unassigned",
    };
    const skippedSlot = planRangeSelection({ spans: [dstSpan], clipRanges: [] });
    expect(skippedSlot.activeRuns).toEqual([]);
    expect(skippedSlot.activeMs).toBe(0);

    const preJumpSlot = planRangeSelection({
      spans: [dstSpan],
      clipRanges: [
        {
          startMs: Date.parse("2026-03-08T06:30:00.000Z"),
          endMs: Date.parse("2026-03-08T07:00:00.000Z"),
        },
      ],
    });
    expect(preJumpSlot.activeRuns).toHaveLength(1);
    expect(preJumpSlot.activeMs).toBe(30 * 60_000);

    // Total sourceAnchors across 20 dense runs stays strictly <= 1024
    const denseRuns: EditedTimelineSpan[] = [];
    for (let runIdx = 0; runIdx < 20; runIdx += 1) {
      const runBase = runIdx * 120_000; // 2m apart -> 20 distinct runs
      for (let ev = 0; ev < 64; ev += 1) {
        denseRuns.push(
          makeActive(runBase + ev * 500, runBase + (ev + 1) * 500, {
            eventId: `run-${String(runIdx)}-ev-${String(ev)}`,
          }),
        );
      }
    }
    const densePlan = planRangeSelection({ spans: denseRuns });
    expect(densePlan.activeRuns).toHaveLength(20);
    const batch = buildBatchAssignPlan({
      plan: densePlan,
      project: { mode: "set-all", value: "proj-atlas" },
      category: { mode: "keep" },
    });
    const totalAnchors = batch.ranges.reduce((sum, r) => sum + r.sourceAnchors.length, 0);
    expect(totalAnchors).toBeLessThanOrEqual(1024);
    expect(totalAnchors).toBeGreaterThan(0);
  });
});
