import { describe, expect, it } from "vitest";
import denseWeekRaw from "../../fixtures/synthetic/dense-week.v1.json";
import { parseSyntheticActivityDatasetV1 } from "../../src/contracts/index.ts";
import {
  buildWeeklyTimeGrid,
  formatDurationMs,
  formatLocalTimeInTimeZone,
  formatLocalWeekRangeLabel,
  getDefaultNewEntryInterval,
  getLocalWeekDates,
  getLocalWeekRange,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  sliceWeeklyEditedTimeline,
  type HiddenTimelineSpan,
  type ObservedIdleEventInput,
  type ObservedWindowEventInput,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";

function makeManualEntry(
  id: string,
  label: string,
  start: string,
  end: string,
  note = "",
): SavedTimelineEntry {
  return {
    id,
    deviceId: "workstation-alpha",
    kind: "manual",
    label,
    note,
    start,
    end,
    hiddenSpanId: null,
    sourceAnchors: [],
    createdAt: "2026-03-10T05:00:00.000Z",
    updatedAt: "2026-03-10T05:00:00.000Z",
  };
}

function buildSlicedWeek(params: {
  readonly anchorDate: string;
  readonly timeZone: string;
  readonly entries?: readonly SavedTimelineEntry[];
  readonly hiddenSpans?: readonly HiddenTimelineSpan[];
  readonly windowEvents?: readonly ObservedWindowEventInput[];
  readonly idleEvents?: readonly ObservedIdleEventInput[];
}) {
  const weekRange = getLocalWeekRange(params.anchorDate, params.timeZone);
  const observed = reconstructObservedTimeline({
    query: {
      kind: "half-open-range",
      deviceId: "workstation-alpha",
      reportingTimeZone: params.timeZone,
      start: weekRange.start,
      end: weekRange.end,
    },
    windowEvents: params.windowEvents ?? [],
    idleEvents: params.idleEvents ?? [],
  });
  const edited = reconstructEditedTimeline({
    deviceId: "workstation-alpha",
    observed,
    entries: params.entries ?? [],
    hiddenSpans: params.hiddenSpans ?? [],
  });
  const sliced = sliceWeeklyEditedTimeline({
    anchorDate: params.anchorDate,
    reportingTimeZone: params.timeZone,
    observedSpans: observed.spans,
    editedSpans: edited.spans,
  });
  return { weekRange, observed, edited, sliced };
}

describe("pure weekly timeline calculations (#11)", () => {
  it("resolves ISO Monday-Sunday local weeks and formats same-year and cross-year week ranges", () => {
    expect(getLocalWeekDates("2026-03-09")).toEqual([
      "2026-03-09",
      "2026-03-10",
      "2026-03-11",
      "2026-03-12",
      "2026-03-13",
      "2026-03-14",
      "2026-03-15",
    ]);
    expect(getLocalWeekDates("2026-03-11")).toEqual(getLocalWeekDates("2026-03-09"));
    expect(getLocalWeekDates("2026-03-15")).toEqual(getLocalWeekDates("2026-03-09"));

    expect(getLocalWeekDates("2026-12-30")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(formatLocalWeekRangeLabel("2026-03-09", "2026-03-15", "America/New_York")).toBe(
      "Mar 9 – Mar 15, 2026",
    );
    expect(formatLocalWeekRangeLabel("2026-12-28", "2027-01-03", "America/New_York")).toBe(
      "Dec 28, 2026 – Jan 3, 2027",
    );
  });

  it("matches single-day Observed and Edited calculations to the exact millisecond across the synthetic dense week", () => {
    const dataset = parseSyntheticActivityDatasetV1(denseWeekRaw);
    const device = dataset.devices.find((item) => item.deviceId === "workstation-alpha");
    expect(device).toBeDefined();
    if (device === undefined) {
      return;
    }

    const windowEvents: ObservedWindowEventInput[] = (
      dataset.windowEventsByBucket[device.windowBucketId ?? ""] ?? []
    ).map((raw) => {
      const startMs = Date.parse(raw.timestamp);
      return {
        eventId: `${device.windowBucketId ?? ""}:${String(raw.id)}`,
        bucketId: device.windowBucketId ?? "",
        deviceId: device.deviceId,
        app: raw.data.app,
        title: raw.data.title,
        start: new Date(startMs).toISOString(),
        end: new Date(Math.round(startMs + raw.durationSeconds * 1000)).toISOString(),
      };
    });

    const idleEvents: ObservedIdleEventInput[] = (
      dataset.afkEventsByBucket[device.afkBucketId ?? ""] ?? []
    ).map((raw) => {
      const startMs = Date.parse(raw.timestamp);
      return {
        eventId: `${device.afkBucketId ?? ""}:${String(raw.id)}`,
        bucketId: device.afkBucketId ?? "",
        deviceId: device.deviceId,
        status: raw.data.status,
        start: new Date(startMs).toISOString(),
        end: new Date(Math.round(startMs + raw.durationSeconds * 1000)).toISOString(),
      };
    });

    const entries = [
      makeManualEntry(
        "entry-overnight",
        "Overnight migration",
        "2026-03-10T03:30:00.000Z", // Mon 23:30 EDT
        "2026-03-10T04:30:00.000Z", // Tue 00:30 EDT
        "Watched rollout",
      ),
    ];

    const { observed: weekObserved, edited: weekEdited, sliced } = buildSlicedWeek({
      anchorDate: "2026-03-09",
      timeZone: dataset.reportingTimeZone,
      entries,
      windowEvents,
      idleEvents,
    });

    for (const daySlice of sliced.days) {
      const singleObserved = reconstructObservedTimeline({
        query: {
          kind: "local-day",
          deviceId: device.deviceId,
          reportingTimeZone: dataset.reportingTimeZone,
          localDate: daySlice.localDate,
        },
        windowEvents,
        idleEvents,
      });
      const singleEdited = reconstructEditedTimeline({
        deviceId: device.deviceId,
        observed: singleObserved,
        entries,
        hiddenSpans: [],
      });

      expect(daySlice.observedTotals).toEqual(singleObserved.totals);
      expect(daySlice.editedTotals).toEqual(singleEdited.totals);
    }

    expect(sliced.weeklyObservedTotals).toEqual(weekObserved.totals);
    expect(sliced.weeklyEditedTotals).toEqual(weekEdited.totals);
    expect(sliced.weeklyEditedTotals.manualEntryMs).toBe(60 * 60_000);
  });

  it("distinguishes linked overnight continuations from separate midnight entries and partial hidden fragments", () => {
    const timeZone = "America/New_York";

    const { sliced } = buildSlicedWeek({
      anchorDate: "2026-03-09",
      timeZone,
      entries: [
        makeManualEntry(
          "entry-continuous",
          "Nightly deploy",
          "2026-03-10T03:30:00.000Z",
          "2026-03-10T04:30:00.000Z",
        ),
        makeManualEntry(
          "entry-wed-end",
          "Wednesday wrap",
          "2026-03-12T03:30:00.000Z",
          "2026-03-12T04:00:00.000Z",
        ),
        makeManualEntry(
          "entry-thu-start",
          "Thursday early check",
          "2026-03-12T04:00:00.000Z",
          "2026-03-12T04:30:00.000Z",
        ),
      ],
    });

    const mondayCont = sliced.days[0]?.editedSpans[0];
    const tuesdayCont = sliced.days[1]?.editedSpans[0];
    expect(mondayCont?.span.continuesBefore).toBe(false);
    expect(mondayCont?.span.continuesAfter).toBe(true);
    expect(mondayCont?.isOvernightContinuation).toBe(true);
    expect(tuesdayCont?.span.continuesBefore).toBe(true);
    expect(tuesdayCont?.span.continuesAfter).toBe(false);
    expect(tuesdayCont?.isOvernightContinuation).toBe(true);
    expect(mondayCont?.continuationGroupId).toBe("entry:entry-continuous");
    expect(tuesdayCont?.continuationGroupId).toBe("entry:entry-continuous");

    const wedEnd = sliced.days[2]?.editedSpans[0];
    const thuStart = sliced.days[3]?.editedSpans[0];
    expect(wedEnd?.span.continuesAfter).toBe(false);
    expect(thuStart?.span.continuesBefore).toBe(false);
    expect(wedEnd?.continuationGroupId).not.toBe(thuStart?.continuationGroupId);

    // Captured overnight activity links both halves, while a hidden span split by a manual entry before midnight does NOT
    const { sliced: slicedCaptured } = buildSlicedWeek({
      anchorDate: "2026-03-09",
      timeZone,
      windowEvents: [
        {
          eventId: "win-overnight",
          bucketId: "aw-watcher-window_alpha",
          deviceId: "workstation-alpha",
          app: "Code Studio",
          title: "Release work",
          start: "2026-03-14T03:40:00.000Z", // Fri 23:40 EDT
          end: "2026-03-14T04:20:00.000Z", // Sat 00:20 EDT
        },
      ],
      idleEvents: [
        {
          eventId: "afk-overnight",
          bucketId: "aw-watcher-afk_alpha",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: "2026-03-14T03:40:00.000Z",
          end: "2026-03-14T04:20:00.000Z",
        },
      ],
      hiddenSpans: [
        {
          id: "hidden-split",
          deviceId: "workstation-alpha",
          start: "2026-03-10T02:00:00.000Z", // Mon 22:00 EDT
          end: "2026-03-10T06:00:00.000Z", // Tue 02:00 EDT
          reason: "deleted",
          linkedEntryId: null,
          sourceAnchors: [],
          createdAt: "2026-03-10T07:00:00.000Z",
        },
      ],
      entries: [
        makeManualEntry(
          "cover-midnight",
          "Midnight deploy",
          "2026-03-10T03:00:00.000Z", // Mon 23:00 EDT
          "2026-03-10T05:00:00.000Z", // Tue 01:00 EDT
        ),
      ],
    });

    const friActive = slicedCaptured.days[4]?.editedSpans[0];
    const satActive = slicedCaptured.days[5]?.editedSpans[0];
    expect(friActive?.span.continuesAfter).toBe(true);
    expect(satActive?.span.continuesBefore).toBe(true);
    expect(friActive?.continuationGroupId).toBe(satActive?.continuationGroupId);

    const monHiddenPiece = slicedCaptured.days[0]?.editedSpans.find(
      (item) => item.span.kind === "hidden",
    );
    const tueHiddenPiece = slicedCaptured.days[1]?.editedSpans.find(
      (item) => item.span.kind === "hidden",
    );
    expect(monHiddenPiece?.span.continuesAfter).toBe(false);
    expect(tueHiddenPiece?.span.continuesBefore).toBe(false);
  });

  it("computes exact totals and collision-free chronological grid slots across spring-forward, 30m Lord Howe, 1h fall-back, and 2h Antarctica/Troll DST weeks", () => {
    const nyTz = "America/New_York";

    // 1. Spring-forward (23h Sunday -> 167h week) + DST-safe 09:00-09:30 default
    const spring = buildSlicedWeek({
      anchorDate: "2026-03-08",
      timeZone: nyTz,
      entries: [
        makeManualEntry(
          "spring-entry",
          "DST cutover",
          "2026-03-08T06:30:00.000Z", // 01:30 EST
          "2026-03-08T07:30:00.000Z", // 03:30 EDT (1h elapsed)
        ),
      ],
    });
    expect(spring.weekRange.durationMs).toBe(167 * 60 * 60_000);
    expect(spring.weekRange.days[6]?.durationMs).toBe(23 * 60 * 60_000);
    expect(spring.sliced.days[6]?.editedTotals.manualEntryMs).toBe(60 * 60_000);
    expect(spring.sliced.weeklyEditedTotals.manualEntryMs).toBe(60 * 60_000);
    expect(buildWeeklyTimeGrid(spring.sliced.days, "edited", nyTz).slots.map((s) => s.label)).toEqual([
      "01:30",
      "03:30",
    ]);
    const springDefault = getDefaultNewEntryInterval("2026-03-08", nyTz);
    expect(formatLocalTimeInTimeZone(springDefault.startIso, nyTz)).toBe("09:00");
    expect(formatLocalTimeInTimeZone(springDefault.endIso, nyTz)).toBe("09:30");

    // 2. 30-minute DST zone (Australia/Lord_Howe -> 23h 30m Sunday)
    expect(
      formatDurationMs(getLocalWeekRange("2026-10-04", "Australia/Lord_Howe").days[6]?.durationMs ?? 0),
    ).toBe("23h 30m");

    // 3. 1-hour fall-back (America/New_York -> 25h Sunday, 169h week) + sub-second fragment
    const fall = buildSlicedWeek({
      anchorDate: "2026-11-01",
      timeZone: nyTz,
      entries: [
        makeManualEntry("fall-earlier", "First 1am pass", "2026-11-01T05:00:00.000Z", "2026-11-01T05:30:00.000Z"),
        makeManualEntry("fall-later", "Second 1am pass", "2026-11-01T06:00:00.000Z", "2026-11-01T06:30:00.000Z"),
        makeManualEntry("fall-tiny", "Sub-second pulse", "2026-11-01T07:00:00.000Z", "2026-11-01T07:00:00.500Z"),
      ],
    });
    expect(fall.weekRange.durationMs).toBe(169 * 60 * 60_000);
    expect(fall.sliced.weeklyEditedTotals.manualEntryMs).toBe(60 * 60_000 + 500);
    const fallGrid = buildWeeklyTimeGrid(fall.sliced.days, "edited", nyTz);
    expect(fallGrid.hasRepeatedDstHour).toBe(true);
    expect(fallGrid.slots.map((s) => s.label)).toEqual([
      "01:00 (earlier)",
      "01:30 (earlier)",
      "01:00 (later)",
      "01:30 (later)",
      "02:00",
      "02:00",
    ]);
    const sunPlacements = fallGrid.placementsByDate["2026-11-01"] ?? [];
    expect(sunPlacements.map((p) => [p.startRow, p.endRow])).toEqual([
      [2, 3],
      [4, 5],
      [6, 7],
    ]);

    // 4. 2-hour fall-back (Antarctica/Troll 2026-10-25: UTC+2 -> UTC+0, 26h Sunday)
    const trollTz = "Antarctica/Troll";
    const troll = buildSlicedWeek({
      anchorDate: "2026-10-25",
      timeZone: trollTz,
      entries: [
        // 02:30 (earlier) -> 01:30 (later)
        makeManualEntry("troll-a", "Earlier to later", "2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"),
        // 01:30 (later) -> 02:30 (later)
        makeManualEntry("troll-b", "Later pass", "2026-10-25T01:30:00.000Z", "2026-10-25T02:30:00.000Z"),
      ],
    });
    expect(troll.weekRange.days[6]?.durationMs).toBe(26 * 60 * 60_000);
    const trollGrid = buildWeeklyTimeGrid(troll.sliced.days, "edited", trollTz);
    expect(trollGrid.slots.map((s) => s.label)).toEqual([
      "02:30 (earlier)",
      "01:30 (later)",
      "02:30 (later)",
    ]);
    const trollPlacements = trollGrid.placementsByDate["2026-10-25"] ?? [];
    expect(trollPlacements.map((p) => [p.startRow, p.endRow])).toEqual([
      [2, 3],
      [3, 4],
    ]);
  });
});
