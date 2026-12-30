import { describe, expect, it } from "vitest";
import {
  computeGestureDestinationSlotIndex,
  computeTimelineGesturePreview,
  DEFAULT_GESTURE_SNAP_MS,
  FINE_GESTURE_SNAP_MS,
  formatExactDurationMs,
  formatExactLocalTimeInTimeZone,
  formatLocalDateTimePreview,
  GESTURE_PX_PER_5_MIN,
  pointerDeltaPxToRawMs,
  snapDeltaMs,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";

const DAY_START = "2026-03-09T04:00:00.000Z"; // 2026-03-09 00:00 EDT
const DAY_END = "2026-03-10T04:00:00.000Z"; // 2026-03-10 00:00 EDT

const OTHER_ENTRY: SavedTimelineEntry = {
  id: "entry-existing",
  deviceId: "workstation-alpha",
  kind: "manual",
  label: "Existing standup",
  note: "",
  start: "2026-03-09T14:00:00.000Z", // 10:00 EDT
  end: "2026-03-09T14:30:00.000Z", // 10:30 EDT
  hiddenSpanId: null,
  sourceAnchors: [],
  createdAt: "2026-03-09T15:00:00.000Z",
  updatedAt: "2026-03-09T15:00:00.000Z",
};

describe("pure daily timeline move and resize gesture calculations (#10)", () => {
  it("converts pointer displacement + scroll delta to snapped 5-minute move and resize previews", () => {
    expect(pointerDeltaPxToRawMs(GESTURE_PX_PER_5_MIN * 3)).toBe(15 * 60_000);
    expect(snapDeltaMs(-0)).toBe(0);
    expect(snapDeltaMs(7 * 60_000, DEFAULT_GESTURE_SNAP_MS)).toBe(5 * 60_000);
    expect(snapDeltaMs(8 * 60_000, DEFAULT_GESTURE_SNAP_MS)).toBe(10 * 60_000);

    // Move body forward by +15m (36px)
    const moved = computeTimelineGesturePreview({
      kind: "move",
      originalStartIso: "2026-03-09T13:00:00.000Z",
      originalEndIso: "2026-03-09T13:30:00.000Z",
      rawDeltaMs: pointerDeltaPxToRawMs(GESTURE_PX_PER_5_MIN * 3),
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [OTHER_ENTRY],
    });
    expect(moved.nextStart).toBe("2026-03-09T13:15:00.000Z");
    expect(moved.nextEnd).toBe("2026-03-09T13:45:00.000Z");
    expect(moved.durationMs).toBe(30 * 60_000);
    expect(moved.changed).toBe(true);
    expect(moved.correctionReason).toBe("moved");
    expect(moved.conflicts).toEqual([]);

    // Resize start edge earlier by -10m -> duration increases from 30m to 40m
    const resizedStart = computeTimelineGesturePreview({
      kind: "resize-start",
      originalStartIso: "2026-03-09T13:00:00.000Z",
      originalEndIso: "2026-03-09T13:30:00.000Z",
      rawDeltaMs: -10 * 60_000,
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(resizedStart.nextStart).toBe("2026-03-09T12:50:00.000Z");
    expect(resizedStart.nextEnd).toBe("2026-03-09T13:30:00.000Z");
    expect(resizedStart.durationMs).toBe(40 * 60_000);
    expect(resizedStart.correctionReason).toBe("resized");

    // Resize end edge past start clamps cleanly to minimum duration (never end <= start)
    const clampedEnd = computeTimelineGesturePreview({
      kind: "resize-end",
      originalStartIso: "2026-03-09T13:00:00.000Z",
      originalEndIso: "2026-03-09T13:30:00.000Z",
      rawDeltaMs: -60 * 60_000,
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(clampedEnd.nextStart).toBe("2026-03-09T13:00:00.000Z");
    expect(clampedEnd.nextEnd).toBe("2026-03-09T13:05:00.000Z");
    expect(clampedEnd.durationMs).toBe(5 * 60_000);
  });

  it("handles very short blocks, crossing midnight in both directions, and overlapping edit conflict previews", () => {
    // Very short 90-second block moved by +5m preserves exact 90s duration
    const shortMoved = computeTimelineGesturePreview({
      kind: "move",
      originalStartIso: "2026-03-09T13:00:00.000Z",
      originalEndIso: "2026-03-09T13:01:30.000Z",
      rawDeltaMs: 5 * 60_000,
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(shortMoved.durationMs).toBe(90_000);
    expect(shortMoved.nextStart).toBe("2026-03-09T13:05:00.000Z");
    expect(shortMoved.nextEnd).toBe("2026-03-09T13:06:30.000Z");

    // Sub-second 500ms block: grabbing a resize grip (0 delta) NEVER inflates or mutates it
    const subSecondZero = computeTimelineGesturePreview({
      kind: "resize-start",
      originalStartIso: "2026-03-09T13:00:00.000Z",
      originalEndIso: "2026-03-09T13:00:00.500Z",
      rawDeltaMs: 0,
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(subSecondZero.changed).toBe(false);
    expect(subSecondZero.durationMs).toBe(500);
    expect(formatExactDurationMs(500)).toBe("<1s");

    // Sub-minute 45s block resized with fine 1m snap by +2m (which 5m snap would round to 0!)
    expect(snapDeltaMs(2 * 60_000, DEFAULT_GESTURE_SNAP_MS)).toBe(0);
    expect(snapDeltaMs(2 * 60_000, FINE_GESTURE_SNAP_MS)).toBe(2 * 60_000);
    const fineResized = computeTimelineGesturePreview({
      kind: "resize-end",
      originalStartIso: "2026-03-09T13:00:00.000Z",
      originalEndIso: "2026-03-09T13:00:45.000Z",
      rawDeltaMs: 2 * 60_000,
      snapMs: FINE_GESTURE_SNAP_MS,
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(fineResized.durationMs).toBe(165_000);
    expect(formatExactDurationMs(fineResized.durationMs)).toBe("2m 45s");

    // Very short 2-minute block resized inward with fine 1m snap clamps cleanly to 1m
    const shortResized = computeTimelineGesturePreview({
      kind: "resize-start",
      originalStartIso: "2026-03-09T13:00:00.000Z",
      originalEndIso: "2026-03-09T13:02:00.000Z",
      rawDeltaMs: 10 * 60_000,
      snapMs: FINE_GESTURE_SNAP_MS,
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(shortResized.durationMs).toBe(60_000);
    expect(shortResized.nextStart).toBe("2026-03-09T13:01:00.000Z");

    // Spring-forward DST transition (2026-03-08 America/New_York: 02:00 jumps to 03:00)
    const springForward = computeTimelineGesturePreview({
      kind: "move",
      originalStartIso: "2026-03-08T06:45:00.000Z", // 01:45 EST
      originalEndIso: "2026-03-08T07:00:00.000Z", // 03:00 EDT (exact 15m)
      rawDeltaMs: 15 * 60_000,
      dayRangeStartIso: "2026-03-08T05:00:00.000Z",
      dayRangeEndIso: "2026-03-09T04:00:00.000Z",
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(springForward.durationMs).toBe(15 * 60_000);
    expect(
      formatLocalDateTimePreview(springForward.nextStart, "America/New_York", "2026-03-08"),
    ).toBe("03:00");
    expect(
      formatLocalDateTimePreview(springForward.nextEnd, "America/New_York", "2026-03-08"),
    ).toBe("03:15");

    // Fall-back DST transition (2026-11-01 America/New_York: 01:00–02:00 repeats)
    const fallBack = computeTimelineGesturePreview({
      kind: "move",
      originalStartIso: "2026-11-01T05:30:00.000Z", // 01:30 EDT (earlier)
      originalEndIso: "2026-11-01T05:45:00.000Z", // 01:45 EDT (earlier)
      rawDeltaMs: 60 * 60_000,
      dayRangeStartIso: "2026-11-01T04:00:00.000Z",
      dayRangeEndIso: "2026-11-02T05:00:00.000Z",
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(fallBack.durationMs).toBe(15 * 60_000);
    expect(
      formatLocalDateTimePreview(fallBack.originalStart, "America/New_York", "2026-11-01"),
    ).toBe("01:30 (earlier)");
    expect(
      formatLocalDateTimePreview(fallBack.nextStart, "America/New_York", "2026-11-01"),
    ).toBe("01:30 (later)");

    // Crossing midnight into next day (23:45 EDT -> +30m => 00:15 next day)
    const crossAfter = computeTimelineGesturePreview({
      kind: "move",
      originalStartIso: "2026-03-10T03:30:00.000Z", // 23:30 EDT
      originalEndIso: "2026-03-10T03:55:00.000Z", // 23:55 EDT
      rawDeltaMs: 30 * 60_000,
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(crossAfter.crossesMidnightAfter).toBe(true);
    expect(crossAfter.crossesMidnightBefore).toBe(false);
    expect(crossAfter.nextEnd).toBe("2026-03-10T04:25:00.000Z");

    // Crossing midnight into previous day (00:10 EDT -> -20m => 23:50 previous day)
    const crossBefore = computeTimelineGesturePreview({
      kind: "resize-start",
      originalStartIso: "2026-03-09T04:10:00.000Z",
      originalEndIso: "2026-03-09T04:30:00.000Z",
      rawDeltaMs: -20 * 60_000,
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [],
    });
    expect(crossBefore.crossesMidnightBefore).toBe(true);
    expect(crossBefore.crossesMidnightAfter).toBe(false);
    expect(crossBefore.nextStart).toBe("2026-03-09T03:50:00.000Z");

    // Overlapping saved entry conflict preview (excluding self when editing existing entry)
    const overlapping = computeTimelineGesturePreview({
      kind: "move",
      originalStartIso: "2026-03-09T13:45:00.000Z",
      originalEndIso: "2026-03-09T14:00:00.000Z",
      rawDeltaMs: 15 * 60_000,
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [OTHER_ENTRY],
    });
    expect(overlapping.conflicts).toHaveLength(1);
    expect(overlapping.conflicts[0]?.entryId).toBe("entry-existing");

    const selfExcluded = computeTimelineGesturePreview({
      kind: "move",
      originalStartIso: OTHER_ENTRY.start,
      originalEndIso: OTHER_ENTRY.end,
      rawDeltaMs: 15 * 60_000,
      dayRangeStartIso: DAY_START,
      dayRangeEndIso: DAY_END,
      deviceId: "workstation-alpha",
      savedEntries: [OTHER_ENTRY],
      excludeEntryId: OTHER_ENTRY.id,
    });
    expect(selfExcluded.conflicts).toEqual([]);
  });

  it("formats exact non-rounded durations, exact local times with midnight date labels, and chronological destination slots", () => {
    expect(formatExactDurationMs(0)).toBe("0m");
    expect(formatExactDurationMs(45_000)).toBe("45s");
    expect(formatExactDurationMs(90_000)).toBe("1m 30s");
    expect(formatExactDurationMs(300_000)).toBe("5m");
    expect(formatExactDurationMs(3_600_000)).toBe("1h");
    expect(formatExactDurationMs(3_690_000)).toBe("1h 1m 30s");

    expect(
      formatExactLocalTimeInTimeZone("2026-03-09T15:46:30.000Z", "America/New_York"),
    ).toBe("11:46:30");
    expect(
      formatExactLocalTimeInTimeZone("2026-03-09T15:46:00.000Z", "America/New_York"),
    ).toBe("11:46");
    expect(
      formatExactLocalTimeInTimeZone(DAY_END, "America/New_York", {
        isRangeEnd: true,
        rangeEndIso: DAY_END,
      }),
    ).toBe("24:00");

    expect(
      formatLocalDateTimePreview("2026-03-09T15:46:30.000Z", "America/New_York", "2026-03-09"),
    ).toBe("11:46:30");
    expect(
      formatLocalDateTimePreview("2026-03-10T04:10:00.000Z", "America/New_York", "2026-03-09"),
    ).toBe("Tue, Mar 10 00:10");
    expect(
      formatLocalDateTimePreview("2026-03-09T03:50:00.000Z", "America/New_York", "2026-03-09"),
    ).toBe("Sun, Mar 8 23:50");

    const spans = [
      { start: "2026-03-09T13:00:00.000Z" },
      { start: "2026-03-09T14:00:00.000Z" },
      { start: "2026-03-09T15:00:00.000Z" },
    ];
    expect(
      computeGestureDestinationSlotIndex(
        spans,
        1,
        "move",
        "2026-03-09T12:30:00.000Z",
        "2026-03-09T13:00:00.000Z",
      ),
    ).toBe(0);
    expect(
      computeGestureDestinationSlotIndex(
        spans,
        1,
        "move",
        "2026-03-09T13:45:00.000Z",
        "2026-03-09T14:15:00.000Z",
      ),
    ).toBe(1);
    expect(
      computeGestureDestinationSlotIndex(
        spans,
        0,
        "move",
        "2026-03-09T14:30:00.000Z",
        "2026-03-09T15:00:00.000Z",
      ),
    ).toBe(2);
    expect(
      computeGestureDestinationSlotIndex(
        spans,
        1,
        "resize-start",
        "2026-03-09T13:45:00.000Z",
        "2026-03-09T14:30:00.000Z",
      ),
    ).toBe(1);
    expect(
      computeGestureDestinationSlotIndex(
        spans,
        1,
        "resize-end",
        "2026-03-09T14:00:00.000Z",
        "2026-03-09T15:15:00.000Z",
      ),
    ).toBe(3);
  });
});
