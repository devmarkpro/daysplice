import { describe, expect, it } from "vitest";
import {
  computeWeeklyGesturePreview,
  FINE_GESTURE_SNAP_MS,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";

const TZ = "America/New_York";

const TUESDAY_ENTRY: SavedTimelineEntry = {
  id: "tue-standup",
  deviceId: "workstation-alpha",
  kind: "manual",
  label: "Tuesday standup",
  note: "",
  start: "2026-03-10T13:00:00.000Z", // Tue 09:00 EDT
  end: "2026-03-10T13:30:00.000Z", // Tue 09:30 EDT
  hiddenSpanId: null,
  sourceAnchors: [],
  createdAt: "2026-03-10T14:00:00.000Z",
  updatedAt: "2026-03-10T14:00:00.000Z",
};

describe("pure cross-date weekly move and midnight resize calculations (#12)", () => {
  it("moves entries between columns preserving exact elapsed duration, previews both affected dates, and detects destination conflicts", () => {
    // Move Mon 09:15-09:30 (15m) -> Tue (+1 day) => collides with Tuesday standup (09:00-09:30)!
    const colliding = computeWeeklyGesturePreview({
      kind: "move",
      originalStartIso: "2026-03-09T13:15:00.000Z",
      originalEndIso: "2026-03-09T13:30:00.000Z",
      originLocalDate: "2026-03-09",
      dayOffset: 1,
      rawTimeDeltaMs: 0,
      reportingTimeZone: TZ,
      deviceId: "workstation-alpha",
      savedEntries: [TUESDAY_ENTRY],
    });

    expect(colliding.durationMs).toBe(15 * 60_000);
    expect(colliding.nextStart).toBe("2026-03-10T13:15:00.000Z");
    expect(colliding.nextEnd).toBe("2026-03-10T13:30:00.000Z");
    expect(colliding.targetLocalDate).toBe("2026-03-10");
    expect(colliding.dstStatus).toEqual({ kind: "valid" });
    expect(colliding.conflicts).toHaveLength(1);
    expect(colliding.conflicts[0]?.entryId).toBe("tue-standup");
    expect(colliding.requiresEditorHandoff).toBe(true);
    expect(colliding.affectedDates).toEqual([
      {
        localDate: "2026-03-09",
        role: "origin-cleared",
        startLabel: null,
        endLabel: null,
        durationMs: 0,
      },
      {
        localDate: "2026-03-10",
        role: "destination",
        startLabel: "09:15",
        endLabel: "09:30",
        durationMs: 15 * 60_000,
      },
    ]);

    // Move Mon 10:00:00-10:01:30 (90s exact) -> Wed (+2 days) +15m => Wed 10:15:00-10:16:30 (exact 90s!)
    const cleanMove = computeWeeklyGesturePreview({
      kind: "move",
      originalStartIso: "2026-03-09T14:00:00.000Z",
      originalEndIso: "2026-03-09T14:01:30.000Z",
      originLocalDate: "2026-03-09",
      dayOffset: 2,
      rawTimeDeltaMs: 15 * 60_000,
      reportingTimeZone: TZ,
      deviceId: "workstation-alpha",
      savedEntries: [TUESDAY_ENTRY],
    });
    expect(cleanMove.durationMs).toBe(90_000);
    expect(cleanMove.nextStart).toBe("2026-03-11T14:15:00.000Z");
    expect(cleanMove.nextEnd).toBe("2026-03-11T14:16:30.000Z");
    expect(cleanMove.conflicts).toEqual([]);
    expect(cleanMove.requiresEditorHandoff).toBe(false);

    // Preserves sub-second snap precision (500ms snap advances instant by exact 500ms, not 1000ms!)
    const subSecondSnap = computeWeeklyGesturePreview({
      kind: "move",
      originalStartIso: "2026-03-09T14:00:00.000Z",
      originalEndIso: "2026-03-09T14:10:00.000Z",
      originLocalDate: "2026-03-09",
      dayOffset: 1,
      rawTimeDeltaMs: 500,
      snapMs: 500,
      reportingTimeZone: TZ,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(subSecondSnap.timeDeltaMs).toBe(500);
    expect(subSecondSnap.nextStart).toBe("2026-03-10T14:00:00.500Z");
    expect(subSecondSnap.nextEnd).toBe("2026-03-10T14:10:00.500Z");

    // 20-day interval moved +1 day enumerates EVERY affected date without silent truncation
    const longMove = computeWeeklyGesturePreview({
      kind: "move",
      originalStartIso: "2026-04-01T04:00:00.000Z", // Apr 1 00:00 EDT
      originalEndIso: "2026-04-21T04:00:00.000Z", // Apr 21 00:00 EDT (20 full days)
      originLocalDate: "2026-04-01",
      dayOffset: 1,
      rawTimeDeltaMs: 0,
      reportingTimeZone: TZ,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    const destSummaries = longMove.affectedDates.filter((d) => d.role === "destination");
    expect(destSummaries).toHaveLength(20);
    expect(destSummaries.reduce((sum, d) => sum + d.durationMs, 0)).toBe(longMove.durationMs);
  });

  it("resizes across midnight and previews both affected dates with exact per-day clipped durations", () => {
    // Mon 23:30-23:55 EDT -> resize end +35m => Mon 23:30-24:00 (30m) + Tue 00:00-00:30 (30m)
    const resized = computeWeeklyGesturePreview({
      kind: "resize-end",
      originalStartIso: "2026-03-10T03:30:00.000Z",
      originalEndIso: "2026-03-10T03:55:00.000Z",
      originLocalDate: "2026-03-09",
      dayOffset: 0,
      rawTimeDeltaMs: 35 * 60_000,
      reportingTimeZone: TZ,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });

    expect(resized.durationMs).toBe(60 * 60_000);
    expect(resized.nextStart).toBe("2026-03-10T03:30:00.000Z");
    expect(resized.nextEnd).toBe("2026-03-10T04:30:00.000Z");
    expect(resized.correctionReason).toBe("resized");
    expect(resized.affectedDates).toEqual([
      {
        localDate: "2026-03-09",
        role: "destination",
        startLabel: "23:30",
        endLabel: "24:00",
        durationMs: 30 * 60_000,
      },
      {
        localDate: "2026-03-10",
        role: "destination",
        startLabel: "00:00",
        endLabel: "00:30",
        durationMs: 30 * 60_000,
      },
    ]);

    // Resize start backward across midnight (Tue 00:10-00:30 -> -20m => Mon 23:50-24:00 + Tue 00:00-00:30)
    const resizeBefore = computeWeeklyGesturePreview({
      kind: "resize-start",
      originalStartIso: "2026-03-10T04:10:00.000Z",
      originalEndIso: "2026-03-10T04:30:00.000Z",
      originLocalDate: "2026-03-10",
      dayOffset: 0,
      rawTimeDeltaMs: -20 * 60_000,
      snapMs: FINE_GESTURE_SNAP_MS,
      reportingTimeZone: TZ,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(resizeBefore.affectedDates).toEqual([
      {
        localDate: "2026-03-09",
        role: "destination",
        startLabel: "23:50",
        endLabel: "24:00",
        durationMs: 10 * 60_000,
      },
      {
        localDate: "2026-03-10",
        role: "destination",
        startLabel: "00:00",
        endLabel: "00:30",
        durationMs: 30 * 60_000,
      },
    ]);
  });

  it("explains nonexistent spring-forward DST times and ambiguous fall-back DST times while preserving exact elapsed duration across transitions", () => {
    // 1. Nonexistent spring-forward time: Sat 2026-03-07 02:15-02:45 EST moved +1 day onto Sun 2026-03-08 (02:00-03:00 skipped!)
    const nonexistent = computeWeeklyGesturePreview({
      kind: "move",
      originalStartIso: "2026-03-07T07:15:00.000Z", // Sat 02:15 EST
      originalEndIso: "2026-03-07T07:45:00.000Z", // Sat 02:45 EST (30m)
      originLocalDate: "2026-03-07",
      dayOffset: 1,
      rawTimeDeltaMs: 0,
      reportingTimeZone: TZ,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(nonexistent.dstStatus.kind).toBe("nonexistent");
    if (nonexistent.dstStatus.kind === "nonexistent") {
      expect(nonexistent.dstStatus.localDate).toBe("2026-03-08");
      expect(nonexistent.dstStatus.localTime).toBe("02:15");
      expect(nonexistent.dstStatus.endLocalTime).toBe("02:45");
      expect(nonexistent.dstStatus.message).toContain("does not exist");
    }
    expect(nonexistent.requiresEditorHandoff).toBe(true);
    expect(nonexistent.durationMs).toBe(30 * 60_000);

    // 2. Ambiguous fall-back time: Sat 2026-10-31 01:15-01:45 EDT moved +1 day onto Sun 2026-11-01 (01:00-02:00 repeats!)
    const ambiguous = computeWeeklyGesturePreview({
      kind: "move",
      originalStartIso: "2026-10-31T05:15:00.000Z", // Sat 01:15 EDT
      originalEndIso: "2026-10-31T05:45:00.000Z", // Sat 01:45 EDT (30m)
      originLocalDate: "2026-10-31",
      dayOffset: 1,
      rawTimeDeltaMs: 0,
      reportingTimeZone: TZ,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(ambiguous.dstStatus.kind).toBe("ambiguous");
    if (ambiguous.dstStatus.kind === "ambiguous") {
      expect(ambiguous.dstStatus.localDate).toBe("2026-11-01");
      expect(ambiguous.dstStatus.localTime).toBe("01:15");
      expect(ambiguous.dstStatus.earlierStartIso).toBe("2026-11-01T05:15:00.000Z");
      expect(ambiguous.dstStatus.laterStartIso).toBe("2026-11-01T06:15:00.000Z");
      expect(ambiguous.dstStatus.message).toContain("occurs twice");
    }
    expect(ambiguous.durationMs).toBe(30 * 60_000);
    expect(ambiguous.requiresEditorHandoff).toBe(true);

    // 3. Moving Sat 01:30-02:30 EST (60m elapsed) onto spring-forward Sun 01:30 EST -> ends at 03:30 EDT (exact 60m elapsed!)
    const crossesSpring = computeWeeklyGesturePreview({
      kind: "move",
      originalStartIso: "2026-03-07T06:30:00.000Z", // Sat 01:30 EST
      originalEndIso: "2026-03-07T07:30:00.000Z", // Sat 02:30 EST (60m)
      originLocalDate: "2026-03-07",
      dayOffset: 1,
      rawTimeDeltaMs: 0,
      reportingTimeZone: TZ,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(crossesSpring.dstStatus).toEqual({ kind: "valid" });
    expect(crossesSpring.durationMs).toBe(60 * 60_000);
    expect(crossesSpring.nextStart).toBe("2026-03-08T06:30:00.000Z"); // Sun 01:30 EST
    expect(crossesSpring.nextEnd).toBe("2026-03-08T07:30:00.000Z"); // Sun 03:30 EDT!

    // 4. Ambiguous fall-back END time (Sat 00:30-01:30 EDT moved onto Sun 2026-11-01 -> end 01:30 occurs twice!)
    const ambiguousEnd = computeWeeklyGesturePreview({
      kind: "move",
      originalStartIso: "2026-10-31T04:30:00.000Z", // Sat 00:30 EDT
      originalEndIso: "2026-10-31T05:30:00.000Z", // Sat 01:30 EDT (60m)
      originLocalDate: "2026-10-31",
      dayOffset: 1,
      rawTimeDeltaMs: 0,
      reportingTimeZone: TZ,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(ambiguousEnd.dstStatus.kind).toBe("ambiguous");
    expect(ambiguousEnd.requiresEditorHandoff).toBe(true);
    expect(ambiguousEnd.durationMs).toBe(60 * 60_000);

    // 5. Multi-hour rollback (Antarctica/Troll 2026-10-25: 2h shift) flags repeated 01:30 cleanly
    const trollAmbiguous = computeWeeklyGesturePreview({
      kind: "move",
      originalStartIso: "2026-10-23T23:30:00.000Z", // Sat 2026-10-24 01:30 UTC+2
      originalEndIso: "2026-10-24T00:00:00.000Z", // Sat 2026-10-24 02:00 UTC+2 (30m)
      originLocalDate: "2026-10-24",
      dayOffset: 1,
      rawTimeDeltaMs: 0,
      reportingTimeZone: "Antarctica/Troll",
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(trollAmbiguous.dstStatus.kind).toBe("ambiguous");
    expect(trollAmbiguous.durationMs).toBe(30 * 60_000);
  });
});
