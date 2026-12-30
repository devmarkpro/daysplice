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
    // Wednesday and Sunday inside the same week resolve to the exact same Monday-Sunday span
    expect(getLocalWeekDates("2026-03-11")).toEqual(getLocalWeekDates("2026-03-09"));
    expect(getLocalWeekDates("2026-03-15")).toEqual(getLocalWeekDates("2026-03-09"));

    // Cross-year ISO week (2026-12-30 is Wednesday -> Mon Dec 28, 2026 .. Sun Jan 3, 2027)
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
      const endMs = Math.round(startMs + raw.durationSeconds * 1000);
      return {
        eventId: `${device.windowBucketId ?? ""}:${String(raw.id)}`,
        bucketId: device.windowBucketId ?? "",
        deviceId: device.deviceId,
        app: raw.data.app,
        title: raw.data.title,
        start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(),
      };
    });

    const idleEvents: ObservedIdleEventInput[] = (
      dataset.afkEventsByBucket[device.afkBucketId ?? ""] ?? []
    ).map((raw) => {
      const startMs = Date.parse(raw.timestamp);
      const endMs = Math.round(startMs + raw.durationSeconds * 1000);
      return {
        eventId: `${device.afkBucketId ?? ""}:${String(raw.id)}`,
        bucketId: device.afkBucketId ?? "",
        deviceId: device.deviceId,
        status: raw.data.status,
        start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(),
      };
    });

    // Seed an overnight manual entry spanning Mon 23:30 -> Tue 00:30 EDT
    const entries: SavedTimelineEntry[] = [
      {
        id: "entry-overnight",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Overnight migration",
        note: "Watched rollout",
        start: "2026-03-10T03:30:00.000Z", // Mon 23:30 EDT
        end: "2026-03-10T04:30:00.000Z", // Tue 00:30 EDT
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-03-10T05:00:00.000Z",
        updatedAt: "2026-03-10T05:00:00.000Z",
      },
    ];

    const weekRange = getLocalWeekRange("2026-03-09", dataset.reportingTimeZone);
    const weekObserved = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: device.deviceId,
        reportingTimeZone: dataset.reportingTimeZone,
        start: weekRange.start,
        end: weekRange.end,
      },
      windowEvents,
      idleEvents,
    });
    const weekEdited = reconstructEditedTimeline({
      deviceId: device.deviceId,
      observed: weekObserved,
      entries,
      hiddenSpans: [],
    });

    const sliced = sliceWeeklyEditedTimeline({
      anchorDate: "2026-03-09",
      reportingTimeZone: dataset.reportingTimeZone,
      observedSpans: weekObserved.spans,
      editedSpans: weekEdited.spans,
    });

    // Every local day slice must match an independent single-day calculation to the exact millisecond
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

    // Weekly totals must equal the exact millisecond sum of all seven days AND match the 7-day range totals
    expect(sliced.weeklyObservedTotals).toEqual(weekObserved.totals);
    expect(sliced.weeklyEditedTotals).toEqual(weekEdited.totals);
    expect(sliced.weeklyEditedTotals.manualEntryMs).toBe(60 * 60_000);
  });

  it("distinguishes linked overnight continuations from separate back-to-back entries touching midnight", () => {
    const reportingTimeZone = "America/New_York";
    const weekRange = getLocalWeekRange("2026-03-09", reportingTimeZone);

    const entries: SavedTimelineEntry[] = [
      // One continuous overnight entry: Mon 23:30 -> Tue 00:30 EDT
      {
        id: "entry-continuous",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Nightly deploy",
        note: "",
        start: "2026-03-10T03:30:00.000Z",
        end: "2026-03-10T04:30:00.000Z",
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-03-10T05:00:00.000Z",
        updatedAt: "2026-03-10T05:00:00.000Z",
      },
      // Two separate entries touching Wed/Thu midnight: Wed 23:30-24:00 & Thu 00:00-00:30 EDT
      {
        id: "entry-wed-end",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Wednesday wrap",
        note: "",
        start: "2026-03-12T03:30:00.000Z",
        end: "2026-03-12T04:00:00.000Z",
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-03-12T05:00:00.000Z",
        updatedAt: "2026-03-12T05:00:00.000Z",
      },
      {
        id: "entry-thu-start",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Thursday early check",
        note: "",
        start: "2026-03-12T04:00:00.000Z",
        end: "2026-03-12T04:30:00.000Z",
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-03-12T05:00:00.000Z",
        updatedAt: "2026-03-12T05:00:00.000Z",
      },
    ];

    const observed = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: "workstation-alpha",
        reportingTimeZone,
        start: weekRange.start,
        end: weekRange.end,
      },
      windowEvents: [],
      idleEvents: [],
    });
    const edited = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed,
      entries,
      hiddenSpans: [],
    });

    const sliced = sliceWeeklyEditedTimeline({
      anchorDate: "2026-03-09",
      reportingTimeZone,
      observedSpans: observed.spans,
      editedSpans: edited.spans,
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
    expect(wedEnd?.span.continuesBefore).toBe(false);
    expect(wedEnd?.span.continuesAfter).toBe(false);
    expect(wedEnd?.isOvernightContinuation).toBe(false);
    expect(thuStart?.span.continuesBefore).toBe(false);
    expect(thuStart?.span.continuesAfter).toBe(false);
    expect(thuStart?.isOvernightContinuation).toBe(false);
    expect(wedEnd?.continuationGroupId).not.toBe(thuStart?.continuationGroupId);

    // Captured overnight activity (Fri 23:40 -> Sat 00:20) links both halves cleanly,
    // while a hidden span split by a manual entry before midnight does NOT falsely claim continuation!
    const capturedObserved = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: "workstation-alpha",
        reportingTimeZone,
        start: weekRange.start,
        end: weekRange.end,
      },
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
    });
    const hiddenPartial: HiddenTimelineSpan[] = [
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
    ];
    const coveringMidnight: SavedTimelineEntry[] = [
      {
        id: "cover-midnight",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Midnight deploy",
        note: "",
        start: "2026-03-10T03:00:00.000Z", // Mon 23:00 EDT
        end: "2026-03-10T05:00:00.000Z", // Tue 01:00 EDT
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-03-10T07:00:00.000Z",
        updatedAt: "2026-03-10T07:00:00.000Z",
      },
    ];
    const editedWithHidden = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: capturedObserved,
      entries: coveringMidnight,
      hiddenSpans: hiddenPartial,
    });
    const slicedCaptured = sliceWeeklyEditedTimeline({
      anchorDate: "2026-03-09",
      reportingTimeZone,
      observedSpans: capturedObserved.spans,
      editedSpans: editedWithHidden.spans,
    });
    const friActive = slicedCaptured.days[4]?.editedSpans[0];
    const satActive = slicedCaptured.days[5]?.editedSpans[0];
    expect(friActive?.span.continuesAfter).toBe(true);
    expect(satActive?.span.continuesBefore).toBe(true);
    expect(friActive?.continuationGroupId).toBe(satActive?.continuationGroupId);

    // Hidden fragment Mon 22:00-23:00 ends BEFORE midnight -> continuesAfter MUST be false!
    const monHiddenPiece = slicedCaptured.days[0]?.editedSpans.find(
      (item) => item.span.kind === "hidden",
    );
    const tueHiddenPiece = slicedCaptured.days[1]?.editedSpans.find(
      (item) => item.span.kind === "hidden",
    );
    expect(monHiddenPiece?.span.continuesAfter).toBe(false);
    expect(tueHiddenPiece?.span.continuesBefore).toBe(false);
  });

  it("computes exact daily/weekly totals and collision-free chronological grid slots across spring-forward (23h) and fall-back (25h) DST weeks", () => {
    const tz = "America/New_York";

    // 1. Spring-forward week: Mon 2026-03-02 .. Sun 2026-03-08 (Sunday is 23h -> 167h week)
    const springWeek = getLocalWeekRange("2026-03-08", tz);
    expect(springWeek.durationMs).toBe(167 * 60 * 60_000);
    expect(springWeek.days[6]?.durationMs).toBe(23 * 60 * 60_000);

    const springEntries: SavedTimelineEntry[] = [
      {
        id: "spring-entry",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "DST cutover",
        note: "",
        // 01:30 EST (06:30Z) -> 03:30 EDT (07:30Z) is exactly 1h elapsed!
        start: "2026-03-08T06:30:00.000Z",
        end: "2026-03-08T07:30:00.000Z",
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-03-08T08:00:00.000Z",
        updatedAt: "2026-03-08T08:00:00.000Z",
      },
    ];
    const springObserved = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: "workstation-alpha",
        reportingTimeZone: tz,
        start: springWeek.start,
        end: springWeek.end,
      },
      windowEvents: [],
      idleEvents: [],
    });
    const springEdited = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: springObserved,
      entries: springEntries,
      hiddenSpans: [],
    });
    const springSliced = sliceWeeklyEditedTimeline({
      anchorDate: "2026-03-08",
      reportingTimeZone: tz,
      observedSpans: springObserved.spans,
      editedSpans: springEdited.spans,
    });
    expect(springSliced.days[6]?.editedTotals.manualEntryMs).toBe(60 * 60_000);
    expect(springSliced.weeklyEditedTotals.manualEntryMs).toBe(60 * 60_000);
    const springGrid = buildWeeklyTimeGrid(springSliced.days, "edited", tz);
    expect(springGrid.slots.map((slot) => slot.label)).toEqual(["01:30", "03:30"]);
    // Default new-entry interval on a spring-forward DST day resolves local 09:00-09:30 (not 10:00!)
    const springDefault = getDefaultNewEntryInterval("2026-03-08", tz);
    expect(formatLocalTimeInTimeZone(springDefault.startIso, tz)).toBe("09:00");
    expect(formatLocalTimeInTimeZone(springDefault.endIso, tz)).toBe("09:30");

    // 1b. 30-minute DST zone (Australia/Lord_Howe spring-forward 2026-10-04 -> 23h 30m day)
    const lordHoweWeek = getLocalWeekRange("2026-10-04", "Australia/Lord_Howe");
    expect(formatDurationMs(lordHoweWeek.days[6]?.durationMs ?? 0)).toBe("23h 30m");

    // 2. Fall-back week: Mon 2026-10-26 .. Sun 2026-11-01 (Sunday is 25h -> 169h week)
    const fallWeek = getLocalWeekRange("2026-11-01", tz);
    expect(fallWeek.durationMs).toBe(169 * 60 * 60_000);
    expect(fallWeek.days[6]?.durationMs).toBe(25 * 60 * 60_000);

    const fallEntries: SavedTimelineEntry[] = [
      {
        id: "fall-earlier",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "First 1am pass",
        note: "",
        start: "2026-11-01T05:00:00.000Z", // 01:00 EDT (earlier)
        end: "2026-11-01T05:30:00.000Z", // 01:30 EDT (earlier)
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-11-01T08:00:00.000Z",
        updatedAt: "2026-11-01T08:00:00.000Z",
      },
      {
        id: "fall-later",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Second 1am pass",
        note: "",
        start: "2026-11-01T06:00:00.000Z", // 01:00 EST (later)
        end: "2026-11-01T06:30:00.000Z", // 01:30 EST (later)
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-11-01T08:00:00.000Z",
        updatedAt: "2026-11-01T08:00:00.000Z",
      },
      {
        id: "fall-tiny",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Sub-second pulse",
        note: "",
        start: "2026-11-01T07:00:00.000Z", // 02:00 EST
        end: "2026-11-01T07:00:00.500Z", // 500ms later
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-11-01T08:00:00.000Z",
        updatedAt: "2026-11-01T08:00:00.000Z",
      },
    ];
    const fallObserved = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: "workstation-alpha",
        reportingTimeZone: tz,
        start: fallWeek.start,
        end: fallWeek.end,
      },
      windowEvents: [],
      idleEvents: [],
    });
    const fallEdited = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: fallObserved,
      entries: fallEntries,
      hiddenSpans: [],
    });
    const fallSliced = sliceWeeklyEditedTimeline({
      anchorDate: "2026-11-01",
      reportingTimeZone: tz,
      observedSpans: fallObserved.spans,
      editedSpans: fallEdited.spans,
    });
    expect(fallSliced.days[6]?.editedTotals.manualEntryMs).toBe(60 * 60_000 + 500);
    expect(fallSliced.weeklyEditedTotals.manualEntryMs).toBe(60 * 60_000 + 500);

    const grid = buildWeeklyTimeGrid(fallSliced.days, "edited", tz);
    expect(grid.hasRepeatedDstHour).toBe(true);
    expect(grid.slots.map((slot) => slot.label)).toEqual([
      "01:00 (earlier)",
      "01:30 (earlier)",
      "01:00 (later)",
      "01:30 (later)",
      "02:00",
      "02:00",
    ]);

    const sunPlacements = grid.placementsByDate["2026-11-01"] ?? [];
    expect(sunPlacements).toHaveLength(3);
    // Strict non-overlapping chronological row placement!
    expect(sunPlacements[0]?.startRow).toBe(2);
    expect(sunPlacements[0]?.endRow).toBe(3);
    expect(sunPlacements[1]?.startRow).toBe(4);
    expect(sunPlacements[1]?.endRow).toBe(5);
    expect(sunPlacements[2]?.startRow).toBe(6);
    expect(sunPlacements[2]?.endRow).toBe(7);

    // 3. Two-hour DST rollback (Antarctica/Troll 2026-10-25: UTC+02 -> UTC+00 repeats 00:00-02:00 / 01:00-03:00)
    const trollTz = "Antarctica/Troll";
    const trollWeek = getLocalWeekRange("2026-10-25", trollTz);
    expect(trollWeek.days[6]?.durationMs).toBe(26 * 60 * 60_000);
    const trollEntries: SavedTimelineEntry[] = [
      {
        id: "troll-a",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Earlier pass to later pass",
        note: "",
        // 00:30Z (02:30 earlier UTC+2) -> 01:30Z (01:30 later UTC+0)
        start: "2026-10-25T00:30:00.000Z",
        end: "2026-10-25T01:30:00.000Z",
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-10-25T08:00:00.000Z",
        updatedAt: "2026-10-25T08:00:00.000Z",
      },
      {
        id: "troll-b",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Later pass block",
        note: "",
        // 01:30Z (01:30 later UTC+0) -> 02:30Z (02:30 later UTC+0)
        start: "2026-10-25T01:30:00.000Z",
        end: "2026-10-25T02:30:00.000Z",
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-10-25T08:00:00.000Z",
        updatedAt: "2026-10-25T08:00:00.000Z",
      },
    ];
    const trollObserved = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: "workstation-alpha",
        reportingTimeZone: trollTz,
        start: trollWeek.start,
        end: trollWeek.end,
      },
      windowEvents: [],
      idleEvents: [],
    });
    const trollEdited = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: trollObserved,
      entries: trollEntries,
      hiddenSpans: [],
    });
    const trollSliced = sliceWeeklyEditedTimeline({
      anchorDate: "2026-10-25",
      reportingTimeZone: trollTz,
      observedSpans: trollObserved.spans,
      editedSpans: trollEdited.spans,
    });
    const trollGrid = buildWeeklyTimeGrid(trollSliced.days, "edited", trollTz);
    expect(trollGrid.hasRepeatedDstHour).toBe(true);
    expect(trollGrid.slots.map((slot) => slot.label)).toEqual([
      "02:30 (earlier)",
      "01:30 (later)",
      "02:30 (later)",
    ]);
    const trollPlacements = trollGrid.placementsByDate["2026-10-25"] ?? [];
    expect(trollPlacements).toHaveLength(2);
    // Adjacent chronological entries occupy strictly adjacent non-overlapping rows!
    expect(trollPlacements[0]?.startRow).toBe(2);
    expect(trollPlacements[0]?.endRow).toBe(3);
    expect(trollPlacements[1]?.startRow).toBe(3);
    expect(trollPlacements[1]?.endRow).toBe(4);
  });
});
