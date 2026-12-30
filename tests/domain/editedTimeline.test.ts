import { describe, expect, it } from "vitest";
import {
  canSplitSavedEntry,
  checkMergeCompatibility,
  computeMidpointInstantIso,
  getLocalDateTimeInputParts,
  planEntryConflictResolution,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  resolveLocalDateTimeToInstantIso,
  validateEntryDraftRange,
  validateSplitEntry,
  type HiddenTimelineSpan,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";

function buildMondayEditorObserved(endIso = "2026-03-09T14:00:00.000Z") {
  // 09:00 EDT to 10:00 EDT on 2026-03-09 in America/New_York (13:00Z .. 14:00Z)
  return reconstructObservedTimeline({
    query: {
      kind: "local-day",
      deviceId: "workstation-alpha",
      reportingTimeZone: "America/New_York",
      localDate: "2026-03-09",
    },
    windowEvents: [
      {
        eventId: "win-mon-editor",
        bucketId: "aw-watcher-window_workstation-alpha",
        deviceId: "workstation-alpha",
        app: "Code Studio",
        title: "Atlas - editor.ts (synthetic)",
        start: "2026-03-09T13:00:00.000Z",
        end: endIso,
      },
    ],
    idleEvents: [
      {
        eventId: "afk-mon-editor",
        bucketId: "aw-watcher-afk_workstation-alpha",
        deviceId: "workstation-alpha",
        status: "not-afk",
        start: "2026-03-09T13:00:00.000Z",
        end: endIso,
      },
    ],
  });
}

describe("pure Edited timeline reconstruction (#8)", () => {
  it("reproduces the roadmap meeting example in Observed and Edited across Monday and Tuesday", () => {
    const mondayObserved = buildMondayEditorObserved();
    const tuesdayObserved = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "America/New_York",
        localDate: "2026-03-10",
      },
      windowEvents: [],
      idleEvents: [],
    });

    const meetingOnMonday: SavedTimelineEntry = {
      id: "entry-meeting-1",
      deviceId: "workstation-alpha",
      kind: "manual",
      label: "Design sync",
      note: "Offline discussion",
      start: "2026-03-09T13:15:00.000Z", // 09:15 EDT
      end: "2026-03-09T13:30:00.000Z", // 09:30 EDT
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T15:00:00.000Z",
      updatedAt: "2026-03-09T15:00:00.000Z",
    };

    // 1. Add meeting 09:15-09:30 on Monday -> Observed stays 60m; Edited shows 45m editor + 15m meeting
    const mondayWithMeeting = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: mondayObserved,
      entries: [meetingOnMonday],
      hiddenSpans: [],
    });

    expect(mondayWithMeeting.observed.totals.activeMs).toBe(60 * 60_000);
    expect(mondayWithMeeting.totals).toEqual({
      activeMs: 60 * 60_000,
      observedActiveMs: 45 * 60_000,
      manualEntryMs: 15 * 60_000,
      hiddenMs: 0,
      idleMs: 0,
      unknownMs: 0,
    });
    expect(mondayWithMeeting.spans.map((s) => [s.kind, s.durationMs])).toEqual([
      ["active", 15 * 60_000],
      ["manual-entry", 15 * 60_000],
      ["active", 30 * 60_000],
    ]);

    // 2. Move meeting to Tuesday -> Monday Edited shows the full unbroken 60m editor again
    const meetingOnTuesday: SavedTimelineEntry = {
      ...meetingOnMonday,
      start: "2026-03-10T13:15:00.000Z",
      end: "2026-03-10T13:30:00.000Z",
      updatedAt: "2026-03-09T15:05:00.000Z",
    };

    const mondayAfterMove = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: mondayObserved,
      entries: [meetingOnTuesday],
      hiddenSpans: [],
    });
    expect(mondayAfterMove.observed.totals.activeMs).toBe(60 * 60_000);
    expect(mondayAfterMove.totals).toEqual({
      activeMs: 60 * 60_000,
      observedActiveMs: 60 * 60_000,
      manualEntryMs: 0,
      hiddenMs: 0,
      idleMs: 0,
      unknownMs: 0,
    });
    expect(mondayAfterMove.spans).toHaveLength(1);
    expect(mondayAfterMove.spans[0]?.kind).toBe("active");

    const tuesdayAfterMove = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: tuesdayObserved,
      entries: [meetingOnTuesday],
      hiddenSpans: [],
    });
    expect(tuesdayAfterMove.observed.totals.activeMs).toBe(0);
    expect(tuesdayAfterMove.totals.manualEntryMs).toBe(15 * 60_000);
    expect(tuesdayAfterMove.totals.activeMs).toBe(15 * 60_000);
  });

  it("anchors corrections to fixed original instants across matched, grown, missing, and cross-day sources", () => {
    const anchor = {
      bucketId: "aw-watcher-window_workstation-alpha",
      eventId: "win-mon-editor",
      originalStart: "2026-03-09T13:00:00.000Z",
      originalEnd: "2026-03-09T13:30:00.000Z",
    };
    const hidden: HiddenTimelineSpan = {
      id: "hidden-1",
      deviceId: "workstation-alpha",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
      reason: "moved",
      linkedEntryId: "corr-1",
      sourceAnchors: [anchor],
      createdAt: "2026-03-09T13:35:00.000Z",
    };
    const correction: SavedTimelineEntry = {
      id: "corr-1",
      deviceId: "workstation-alpha",
      kind: "correction",
      label: "Code Studio (moved)",
      note: "",
      start: "2026-03-09T14:00:00.000Z",
      end: "2026-03-09T14:30:00.000Z",
      hiddenSpanId: "hidden-1",
      sourceAnchors: [anchor],
      createdAt: "2026-03-09T13:35:00.000Z",
      updatedAt: "2026-03-09T13:35:00.000Z",
    };

    // 1. Exact source match -> sourceStatus "matched"
    const exactObserved = buildMondayEditorObserved("2026-03-09T13:30:00.000Z");
    const editedMatched = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: exactObserved,
      entries: [correction],
      hiddenSpans: [hidden],
    });
    expect(editedMatched.spans.map((s) => [s.kind, s.start, s.end])).toEqual([
      ["hidden", "2026-03-09T13:00:00.000Z", "2026-03-09T13:30:00.000Z"],
      ["manual-entry", "2026-03-09T14:00:00.000Z", "2026-03-09T14:30:00.000Z"],
    ]);
    if (editedMatched.spans[0]?.kind === "hidden") {
      expect(editedMatched.spans[0].sourceStatus).toBe("matched");
    }
    if (editedMatched.spans[1]?.kind === "manual-entry") {
      expect(editedMatched.spans[1].sourceStatus).toBe("matched");
    }

    // 2. Source grows from 09:30 to 09:45 (13:45Z) -> hidden stays [13:00Z, 13:30Z), correction stays [14:00Z, 14:30Z),
    // new observed slice [13:30Z, 13:45Z) appears cleanly and sourceStatus reports "changed"
    const grownObserved = buildMondayEditorObserved("2026-03-09T13:45:00.000Z");
    const editedGrown = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: grownObserved,
      entries: [correction],
      hiddenSpans: [hidden],
    });

    expect(editedGrown.spans.map((s) => [s.kind, s.start, s.end])).toEqual([
      ["hidden", "2026-03-09T13:00:00.000Z", "2026-03-09T13:30:00.000Z"],
      ["active", "2026-03-09T13:30:00.000Z", "2026-03-09T13:45:00.000Z"],
      ["manual-entry", "2026-03-09T14:00:00.000Z", "2026-03-09T14:30:00.000Z"],
    ]);
    if (editedGrown.spans[0]?.kind === "hidden") {
      expect(editedGrown.spans[0].sourceStatus).toBe("changed");
    }
    if (editedGrown.spans[2]?.kind === "manual-entry") {
      expect(editedGrown.spans[2].sourceStatus).toBe("changed");
    }

    // 3. Source disappears -> correction and hidden span remain valid with sourceStatus "missing"
    const missingObserved = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "America/New_York",
        localDate: "2026-03-09",
      },
      windowEvents: [],
      idleEvents: [],
    });
    const editedMissing = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: missingObserved,
      entries: [correction],
      hiddenSpans: [hidden],
    });
    expect(editedMissing.spans.map((s) => s.kind)).toEqual(["hidden", "manual-entry"]);
    if (editedMissing.spans[1]?.kind === "manual-entry") {
      expect(editedMissing.spans[1].sourceStatus).toBe("missing");
    }

    // 4. Correction moved onto Tuesday -> Monday anchor is outside Tuesday's range ("outside-range")
    const tuesdayObserved = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "America/New_York",
        localDate: "2026-03-10",
      },
      windowEvents: [],
      idleEvents: [],
    });
    const tuesdayCorrection: SavedTimelineEntry = {
      ...correction,
      start: "2026-03-10T14:00:00.000Z",
      end: "2026-03-10T14:30:00.000Z",
    };
    const editedTuesday = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: tuesdayObserved,
      entries: [tuesdayCorrection],
      hiddenSpans: [hidden],
    });
    expect(editedTuesday.spans).toHaveLength(1);
    expect(editedTuesday.spans[0]?.kind).toBe("manual-entry");
    if (editedTuesday.spans[0]?.kind === "manual-entry") {
      expect(editedTuesday.spans[0].sourceStatus).toBe("outside-range");
    }
  });

  it("enforces Saved Entry > Hidden Span > Observed precedence, idle replacement, adjacent boundaries, and device isolation", () => {
    const observedWithIdle = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "America/New_York",
        localDate: "2026-03-09",
      },
      windowEvents: [
        {
          eventId: "win-1",
          bucketId: "aw-watcher-window_workstation-alpha",
          deviceId: "workstation-alpha",
          app: "Code Studio",
          title: "Atlas (synthetic)",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T14:00:00.000Z",
        },
      ],
      idleEvents: [
        {
          eventId: "afk-1",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T14:00:00.000Z",
        },
        {
          eventId: "afk-2",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "afk",
          start: "2026-03-09T14:00:00.000Z",
          end: "2026-03-09T15:00:00.000Z",
        },
      ],
    });

    const hidden: HiddenTimelineSpan = {
      id: "hidden-full",
      deviceId: "workstation-alpha",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T14:00:00.000Z",
      reason: "deleted",
      linkedEntryId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T15:00:00.000Z",
    };
    const manualInsideHidden: SavedTimelineEntry = {
      id: "manual-win",
      deviceId: "workstation-alpha",
      kind: "manual",
      label: "Client call",
      note: "",
      start: "2026-03-09T13:20:00.000Z",
      end: "2026-03-09T13:40:00.000Z",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T15:05:00.000Z",
      updatedAt: "2026-03-09T15:05:00.000Z",
    };
    // Adjacent entry immediately following 13:40 -> 14:30 replaces both hidden tail and idle gap
    const adjacentManual: SavedTimelineEntry = {
      ...manualInsideHidden,
      id: "manual-adjacent",
      label: "Whiteboard review",
      start: "2026-03-09T13:40:00.000Z",
      end: "2026-03-09T14:30:00.000Z",
    };
    const otherDeviceEntry: SavedTimelineEntry = {
      ...manualInsideHidden,
      id: "other-device-entry",
      deviceId: "laptop-bravo",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T15:00:00.000Z",
    };

    const edited = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: observedWithIdle,
      entries: [manualInsideHidden, adjacentManual, otherDeviceEntry],
      hiddenSpans: [hidden],
    });
    expect(edited.observed.totals).toEqual({
      activeMs: 60 * 60_000,
      idleMs: 60 * 60_000,
      unknownMs: 0,
    });
    expect(edited.spans.map((s) => [s.kind, s.durationMs])).toEqual([
      ["hidden", 20 * 60_000],
      ["manual-entry", 20 * 60_000],
      ["manual-entry", 50 * 60_000],
      ["idle", 30 * 60_000],
    ]);
    expect(edited.totals).toEqual({
      activeMs: 70 * 60_000,
      observedActiveMs: 0,
      manualEntryMs: 70 * 60_000,
      hiddenMs: 20 * 60_000,
      idleMs: 30 * 60_000,
      unknownMs: 0,
    });
  });

  it("handles midnight crossings and both spring-forward (23h) and fall-back (25h) DST transitions", () => {
    // Midnight crossing from 2026-03-09 23:30 EDT (03:30Z) to 2026-03-10 00:30 EDT (04:30Z)
    const midnightEntry: SavedTimelineEntry = {
      id: "entry-midnight",
      deviceId: "workstation-alpha",
      kind: "manual",
      label: "Release deployment",
      note: "",
      start: "2026-03-10T03:30:00.000Z",
      end: "2026-03-10T04:30:00.000Z",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-10T05:00:00.000Z",
      updatedAt: "2026-03-10T05:00:00.000Z",
    };

    const day1Observed = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "America/New_York",
        localDate: "2026-03-09",
      },
      windowEvents: [],
      idleEvents: [],
    });
    const day2Observed = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "America/New_York",
        localDate: "2026-03-10",
      },
      windowEvents: [],
      idleEvents: [],
    });

    const editedDay1 = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: day1Observed,
      entries: [midnightEntry],
      hiddenSpans: [],
    });
    const editedDay2 = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: day2Observed,
      entries: [midnightEntry],
      hiddenSpans: [],
    });
    expect(editedDay1.totals.manualEntryMs).toBe(30 * 60_000);
    expect(editedDay2.totals.manualEntryMs).toBe(30 * 60_000);
    expect(editedDay1.spans[0]?.continuesBefore).toBe(false);
    expect(editedDay1.spans[0]?.continuesAfter).toBe(true);
    expect(editedDay2.spans[0]?.continuesBefore).toBe(true);
    expect(editedDay2.spans[0]?.continuesAfter).toBe(false);

    // Spring-forward 23-hour day (2026-03-08 in America/New_York: 05:00Z .. 2026-03-09T04:00Z)
    const springObserved = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "America/New_York",
        localDate: "2026-03-08",
      },
      windowEvents: [],
      idleEvents: [],
    });
    expect(springObserved.rangeDurationMs).toBe(23 * 60 * 60_000);
    const springEntry: SavedTimelineEntry = {
      ...midnightEntry,
      id: "entry-spring",
      start: "2026-03-08T06:30:00.000Z", // 01:30 EST -> 03:30 EDT = 1 elapsed hour
      end: "2026-03-08T07:30:00.000Z",
    };
    const springEdited = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: springObserved,
      entries: [springEntry],
      hiddenSpans: [],
    });
    expect(springEdited.rangeDurationMs).toBe(23 * 60 * 60_000);
    expect(springEdited.totals.manualEntryMs).toBe(60 * 60_000);

    // Fall-back 25-hour day (2026-11-01 in America/New_York: 04:00Z .. 2026-11-02T05:00Z)
    const fallObserved = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "America/New_York",
        localDate: "2026-11-01",
      },
      windowEvents: [],
      idleEvents: [],
    });
    expect(fallObserved.rangeDurationMs).toBe(25 * 60 * 60_000);
    const fallEntry: SavedTimelineEntry = {
      ...midnightEntry,
      id: "entry-fall",
      start: "2026-11-01T05:00:00.000Z", // 01:00 EDT .. 01:00 EST .. 02:00 EST = 2 elapsed hours
      end: "2026-11-01T07:00:00.000Z",
    };
    const fallEdited = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: fallObserved,
      entries: [fallEntry],
      hiddenSpans: [],
    });
    expect(fallEdited.rangeDurationMs).toBe(25 * 60 * 60_000);
    expect(fallEdited.totals.manualEntryMs).toBe(120 * 60_000);
  });

  it("plans conflict resolution across reject, trim-existing (start/end/split/swallow), and replace-existing, and rejects overlapping saved inputs", () => {
    const existingHour: SavedTimelineEntry = {
      id: "existing-hour",
      deviceId: "workstation-alpha",
      kind: "manual",
      label: "Client call",
      note: "",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T14:00:00.000Z",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T15:00:00.000Z",
      updatedAt: "2026-03-09T15:00:00.000Z",
    };

    const rejected = planEntryConflictResolution(
      [existingHour],
      "workstation-alpha",
      "2026-03-09T13:15:00.000Z",
      "2026-03-09T13:30:00.000Z",
      "reject",
    );
    expect(rejected.ok).toBe(false);
    expect(rejected.conflicts).toHaveLength(1);

    // Split in the middle
    const splitPlan = planEntryConflictResolution(
      [existingHour],
      "workstation-alpha",
      "2026-03-09T13:15:00.000Z",
      "2026-03-09T13:30:00.000Z",
      "trim-existing",
    );
    expect(splitPlan.ok).toBe(true);
    if (splitPlan.ok) {
      expect(splitPlan.updates).toEqual([
        {
          entryId: "existing-hour",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T13:15:00.000Z",
        },
      ]);
      expect(splitPlan.splits).toHaveLength(1);
      expect(splitPlan.splits[0]?.start).toBe("2026-03-09T13:30:00.000Z");
      expect(splitPlan.splits[0]?.end).toBe("2026-03-09T14:00:00.000Z");
    }

    // Trim end
    const trimEndPlan = planEntryConflictResolution(
      [existingHour],
      "workstation-alpha",
      "2026-03-09T13:45:00.000Z",
      "2026-03-09T14:15:00.000Z",
      "trim-existing",
    );
    expect(trimEndPlan.ok).toBe(true);
    if (trimEndPlan.ok) {
      expect(trimEndPlan.updates).toEqual([
        {
          entryId: "existing-hour",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T13:45:00.000Z",
        },
      ]);
    }

    // Trim start
    const trimStartPlan = planEntryConflictResolution(
      [existingHour],
      "workstation-alpha",
      "2026-03-09T12:45:00.000Z",
      "2026-03-09T13:15:00.000Z",
      "trim-existing",
    );
    expect(trimStartPlan.ok).toBe(true);
    if (trimStartPlan.ok) {
      expect(trimStartPlan.updates).toEqual([
        {
          entryId: "existing-hour",
          start: "2026-03-09T13:15:00.000Z",
          end: "2026-03-09T14:00:00.000Z",
        },
      ]);
    }

    // Full swallow deletes the existing entry
    const swallowPlan = planEntryConflictResolution(
      [existingHour],
      "workstation-alpha",
      "2026-03-09T12:30:00.000Z",
      "2026-03-09T14:30:00.000Z",
      "trim-existing",
    );
    expect(swallowPlan.ok).toBe(true);
    if (swallowPlan.ok) {
      expect(swallowPlan.deleteIds).toEqual(["existing-hour"]);
    }

    // Replace existing
    const replaced = planEntryConflictResolution(
      [existingHour],
      "workstation-alpha",
      "2026-03-09T13:15:00.000Z",
      "2026-03-09T13:30:00.000Z",
      "replace-existing",
    );
    expect(replaced.ok).toBe(true);
    if (replaced.ok) {
      expect(replaced.deleteIds).toEqual(["existing-hour"]);
    }

    // Direct overlapping saved entries on the same device must throw
    const overlappingEntry: SavedTimelineEntry = {
      ...existingHour,
      id: "overlapping-entry",
      start: "2026-03-09T13:30:00.000Z",
      end: "2026-03-09T14:30:00.000Z",
    };
    expect(() =>
      reconstructEditedTimeline({
        deviceId: "workstation-alpha",
        observed: buildMondayEditorObserved(),
        entries: [existingHour, overlappingEntry],
        hiddenSpans: [],
      }),
    ).toThrow(/overlap/i);

    // Timezone-less naive timestamps must be rejected so calculations never depend on host TZ
    expect(() =>
      reconstructEditedTimeline({
        deviceId: "workstation-alpha",
        observed: buildMondayEditorObserved(),
        entries: [
          {
            ...existingHour,
            start: "2026-03-09T09:00:00",
            end: "2026-03-09T10:00:00",
          },
        ],
        hiddenSpans: [],
      }),
    ).toThrow(/offset/i);

    // Overlapping hidden spans compare parsed createdAt instants rather than lexicographic strings
    const olderUtcHidden: HiddenTimelineSpan = {
      id: "hidden-older-utc",
      deviceId: "workstation-alpha",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
      reason: "deleted",
      linkedEntryId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T13:00:00.000Z", // 13:00Z
    };
    const newerOffsetHidden: HiddenTimelineSpan = {
      id: "hidden-newer-offset",
      deviceId: "workstation-alpha",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
      reason: "moved",
      linkedEntryId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T10:00:00-04:00", // 14:00Z (later instant even though "10" < "13")
    };
    const offsetOverlapEdited = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: buildMondayEditorObserved(),
      entries: [],
      hiddenSpans: [olderUtcHidden, newerOffsetHidden],
    });
    expect(offsetOverlapEdited.spans[0]?.kind).toBe("hidden");
    if (offsetOverlapEdited.spans[0]?.kind === "hidden") {
      expect(offsetOverlapEdited.spans[0].hiddenSpanId).toBe("hidden-newer-offset");
    }
  });

  it("resolves exact local date/time fields across DST transitions and validates split and merge compatibility (#9)", () => {
    // Normal time in America/New_York EDT (UTC-4)
    expect(resolveLocalDateTimeToInstantIso("2026-03-09", "09:15", "America/New_York")).toBe(
      "2026-03-09T13:15:00.000Z",
    );
    expect(getLocalDateTimeInputParts("2026-03-09T13:15:00.000Z", "America/New_York")).toEqual({
      localDate: "2026-03-09",
      localTime: "09:15",
      dstOccurrence: "earlier",
      isAmbiguousDst: false,
    });

    // Spring-forward nonexistent wall time (02:30 on 2026-03-08 in America/New_York) is rejected clearly
    expect(() =>
      resolveLocalDateTimeToInstantIso("2026-03-08", "02:30", "America/New_York"),
    ).toThrow(/spring-forward/i);

    // Fall-back repeated wall time (01:30 on 2026-11-01 in America/New_York): earlier EDT (05:30Z) and later EST (06:30Z)
    expect(resolveLocalDateTimeToInstantIso("2026-11-01", "01:30", "America/New_York")).toBe(
      "2026-11-01T05:30:00.000Z",
    );
    expect(
      resolveLocalDateTimeToInstantIso("2026-11-01", "01:30", "America/New_York", "later"),
    ).toBe("2026-11-01T06:30:00.000Z");
    expect(getLocalDateTimeInputParts("2026-11-01T06:30:15.123Z", "America/New_York")).toEqual({
      localDate: "2026-11-01",
      localTime: "01:30:15",
      dstOccurrence: "later",
      isAmbiguousDst: true,
    });

    // Midnight-DST transition (America/Havana springs forward at 00:00 on 2026-03-08: 00:30 does not exist)
    expect(() =>
      resolveLocalDateTimeToInstantIso("2026-03-08", "00:30", "America/Havana"),
    ).toThrow(/spring-forward/i);
    expect(resolveLocalDateTimeToInstantIso("2026-03-08", "01:30", "America/Havana")).toBe(
      "2026-03-08T05:30:00.000Z",
    );

    // Entry draft range validation
    const badRange = validateEntryDraftRange({
      startDate: "2026-03-09",
      startTime: "10:00",
      endDate: "2026-03-09",
      endTime: "09:30",
      reportingTimeZone: "America/New_York",
    });
    expect(badRange.ok).toBe(false);

    const midnightCrossingDraft = validateEntryDraftRange({
      startDate: "2026-03-09",
      startTime: "23:30",
      endDate: "2026-03-10",
      endTime: "00:30",
      reportingTimeZone: "America/New_York",
    });
    expect(midnightCrossingDraft).toEqual({
      ok: true,
      startIso: "2026-03-10T03:30:00.000Z",
      endIso: "2026-03-10T04:30:00.000Z",
      durationMs: 60 * 60_000,
    });

    // Split midpoint & validation (including sub-minute tiny entries and rejection of linked corrections)
    expect(
      computeMidpointInstantIso("2026-03-09T13:00:00.000Z", "2026-03-09T14:00:00.000Z"),
    ).toBe("2026-03-09T13:30:00.000Z");
    const tinyMid = computeMidpointInstantIso(
      "2026-03-09T13:00:00.000Z",
      "2026-03-09T13:00:45.000Z",
    );
    expect(
      canSplitSavedEntry({
        kind: "manual",
        hiddenSpanId: null,
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T13:00:00.001Z",
      }),
    ).toBe(false);
    expect(() =>
      computeMidpointInstantIso("2026-03-09T13:00:00.000Z", "2026-03-09T13:00:00.001Z"),
    ).toThrow(/too short/i);
    expect(
      validateSplitEntry(
        {
          kind: "manual",
          hiddenSpanId: null,
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T13:00:45.000Z",
        },
        tinyMid,
      ).ok,
    ).toBe(true);
    expect(
      validateSplitEntry(
        {
          kind: "correction",
          hiddenSpanId: "hidden-1",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T14:00:00.000Z",
        },
        "2026-03-09T13:30:00.000Z",
      ).ok,
    ).toBe(false);
    expect(
      validateSplitEntry(
        {
          kind: "manual",
          hiddenSpanId: null,
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T14:00:00.000Z",
        },
        "2026-03-09T13:00:00.000Z",
      ).ok,
    ).toBe(false);
    expect(
      validateSplitEntry(
        {
          kind: "manual",
          hiddenSpanId: null,
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T14:00:00.000Z",
        },
        "2026-03-09T13:20:00.000Z",
      ),
    ).toEqual({
      ok: true,
      splitAtIso: "2026-03-09T13:20:00.000Z",
      firstDurationMs: 20 * 60_000,
      secondDurationMs: 40 * 60_000,
    });

    // Merge compatibility: compatible adjacent, incompatible labels/notes, intervening entry, linked correction
    const entryA: SavedTimelineEntry = {
      id: "e-a",
      deviceId: "workstation-alpha",
      kind: "manual",
      label: "Design sync",
      note: "Whiteboard decisions",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T15:00:00.000Z",
      updatedAt: "2026-03-09T15:00:00.000Z",
    };
    const entryB: SavedTimelineEntry = {
      ...entryA,
      id: "e-b",
      note: "",
      start: "2026-03-09T13:30:00.000Z",
      end: "2026-03-09T14:00:00.000Z",
    };
    const compatible = checkMergeCompatibility(entryA, entryB, [entryA, entryB]);
    expect(compatible.ok).toBe(true);
    if (compatible.ok) {
      expect(compatible.mergedDurationMs).toBe(60 * 60_000);
      expect(compatible.note).toBe("Whiteboard decisions");
      expect(compatible.gapMs).toBe(0);
    }

    const diffMetadata = checkMergeCompatibility(
      entryA,
      { ...entryB, label: "Client call", note: "Different notes" },
      [entryA, entryB],
    );
    expect(diffMetadata.ok).toBe(false);
    if (!diffMetadata.ok) {
      expect(diffMetadata.reasons.some((r) => /Labels do not match/i.test(r))).toBe(true);
      expect(diffMetadata.reasons.some((r) => /different notes/i.test(r))).toBe(true);
    }

    const entryMiddle: SavedTimelineEntry = {
      ...entryA,
      id: "e-mid",
      label: "Interruption",
      start: "2026-03-09T13:30:00.000Z",
      end: "2026-03-09T13:45:00.000Z",
    };
    const entryLate: SavedTimelineEntry = {
      ...entryA,
      id: "e-late",
      start: "2026-03-09T13:45:00.000Z",
      end: "2026-03-09T14:00:00.000Z",
    };
    const blockedByMiddle = checkMergeCompatibility(entryA, entryLate, [
      entryA,
      entryMiddle,
      entryLate,
    ]);
    expect(blockedByMiddle.ok).toBe(false);
    if (!blockedByMiddle.ok) {
      expect(blockedByMiddle.reasons.some((r) => /between these entries/i.test(r))).toBe(true);
    }

    const linkedCorrection: SavedTimelineEntry = {
      ...entryB,
      kind: "correction",
      hiddenSpanId: "hidden-1",
    };
    const blockedCorrection = checkMergeCompatibility(entryA, linkedCorrection, [
      entryA,
      linkedCorrection,
    ]);
    expect(blockedCorrection.ok).toBe(false);
  });
});
