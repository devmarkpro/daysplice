import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSyntheticActivityDatasetV1 } from "../../src/contracts/index.ts";
import {
  buildReportRangeQuery,
  computeActivityReport,
  createDefaultGlobalCategories,
  filterReportIntervals,
  getLocalWeekRange,
  groupDenseReportItems,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  UNASSIGNED_FILTER_VALUE,
  type HiddenTimelineSpan,
  type ObservedIdleEventInput,
  type ObservedWindowEventInput,
  type Project,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";

describe("domain report calculation, attribution without double counting, conservation, and max range (#17)", () => {
  const projects: Project[] = [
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
  const categories = createDefaultGlobalCategories();

  it("attributes foreground browser sites without double counting browser apps and keeps Unknown, Unassigned, and Unattributed strictly distinct", () => {
    const query = {
      kind: "local-day" as const,
      deviceId: "work-mac",
      localDate: "2026-03-09",
      reportingTimeZone: "UTC",
    };

    // 09:00-09:30 Code Studio (Atlas / Development)
    // 09:30-10:00 Google Chrome with docs.example.test (site attributed, Unassigned project/category)
    // 10:00-10:15 Google Chrome incognito (no web attribution -> falls back to app Google Chrome)
    // 10:15-10:30 idle
    // Rest of day unknown
    const observed = reconstructObservedTimeline({
      query,
      windowEvents: [
        {
          bucketId: "w",
          eventId: "1",
          deviceId: "work-mac",
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:30:00.000Z",
          app: "Code Studio",
          title: "Atlas - parser.ts (private)",
        },
        {
          bucketId: "w",
          eventId: "2",
          deviceId: "work-mac",
          start: "2026-03-09T09:30:00.000Z",
          end: "2026-03-09T10:15:00.000Z",
          app: "Google Chrome",
          title: "Docs (private)",
        },
        // 10:30-10:50 window activity without idle watcher confirmation -> 20m Unknown coverage!
        {
          bucketId: "w",
          eventId: "3",
          deviceId: "work-mac",
          start: "2026-03-09T10:30:00.000Z",
          end: "2026-03-09T10:50:00.000Z",
          app: "Terminal",
          title: "shell (private)",
        },
      ],
      idleEvents: [
        {
          bucketId: "a",
          eventId: "10",
          deviceId: "work-mac",
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T10:15:00.000Z",
          status: "not-afk",
        },
        {
          bucketId: "a",
          eventId: "11",
          deviceId: "work-mac",
          start: "2026-03-09T10:15:00.000Z",
          end: "2026-03-09T10:30:00.000Z",
          status: "afk",
        },
      ],
      webEvents: [
        {
          bucketId: "web",
          eventId: "20",
          deviceId: "work-mac",
          browserFamily: "chrome",
          start: "2026-03-09T09:30:00.000Z",
          end: "2026-03-09T10:00:00.000Z",
          url: "https://docs.example.test/api?token=secret#frag",
          incognito: false,
        },
        {
          bucketId: "web",
          eventId: "21",
          deviceId: "work-mac",
          browserFamily: "chrome",
          start: "2026-03-09T10:00:00.000Z",
          end: "2026-03-09T10:15:00.000Z",
          url: "https://private.example.test",
          incognito: true,
        },
      ],
      rules: [
        {
          id: "r1",
          name: "Atlas dev",
          enabled: true,
          priority: 0,
          matchMode: "all",
          conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
          projectId: "proj-atlas",
          categoryId: "cat-development",
        },
      ],
    });

    // Manual entry 09:15-09:30 (15m) replaces 15m of Code Studio in Edited, has no app -> Unattributed!
    const manualMeeting: SavedTimelineEntry = {
      id: "entry-1",
      deviceId: "work-mac",
      kind: "manual",
      label: "Standup call",
      note: "Private note must never leak into report",
      start: "2026-03-09T09:15:00.000Z",
      end: "2026-03-09T09:30:00.000Z",
      projectId: "proj-atlas",
      categoryId: "cat-meeting",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T12:00:00.000Z",
      updatedAt: "2026-03-09T12:00:00.000Z",
    };

    const edited = reconstructEditedTimeline({
      deviceId: "work-mac",
      observed,
      entries: [manualMeeting],
      hiddenSpans: [],
      fieldOverrides: [],
    });

    const editedReport = computeActivityReport({
      basis: "edited",
      reportingTimeZone: "UTC",
      rangeStart: observed.rangeStart,
      rangeEnd: observed.rangeEnd,
      rangeDurationMs: observed.rangeDurationMs,
      observed,
      edited,
      projects,
      categories,
      filter: { projectId: null, categoryId: null },
    });

    // Total active stays 75m (4_500_000 ms): 15m Code Studio + 15m manual Standup + 30m docs.example.test + 15m Chrome fallback
    expect(editedReport.totals.totalActiveMs).toBe(75 * 60_000);
    expect(editedReport.totals.filteredActiveMs).toBe(75 * 60_000);
    expect(editedReport.totals.observedActiveMs).toBe(60 * 60_000);
    expect(editedReport.totals.manualEntryMs).toBe(15 * 60_000);
    // Distinct uncertainty metrics:
    expect(editedReport.totals.unassignedProjectMs).toBe(45 * 60_000); // docs.example.test + Chrome incognito
    expect(editedReport.totals.unassignedCategoryMs).toBe(45 * 60_000);
    expect(editedReport.totals.unattributedMs).toBe(15 * 60_000); // manual Standup only!
    expect(editedReport.totals.idleMs).toBe(15 * 60_000);
    expect(editedReport.totals.unknownMs).toBe(20 * 60_000);

    // Browser NOT double counted: docs.example.test = 30m (via Google Chrome), Google Chrome fallback = 15m, Code Studio = 15m, Unattributed = 15m -> sum = 75m!
    expect(
      editedReport.byAttribution.map((row) => [row.kind, row.label, row.durationMs, row.viaApps]),
    ).toEqual([
      ["site", "docs.example.test", 30 * 60_000, ["Google Chrome"]],
      ["app", "Code Studio", 15 * 60_000, []],
      ["app", "Google Chrome", 15 * 60_000, []],
      ["unattributed", "Unattributed", 15 * 60_000, []],
    ]);

    // Conservation across EVERY breakdown
    expect(editedReport.byCategory.reduce((s, r) => s + r.durationMs, 0)).toBe(75 * 60_000);
    expect(editedReport.byProject.reduce((s, r) => s + r.durationMs, 0)).toBe(75 * 60_000);
    expect(editedReport.byAttribution.reduce((s, r) => s + r.durationMs, 0)).toBe(75 * 60_000);
    expect(editedReport.byDay.reduce((s, r) => s + r.filteredActiveMs, 0)).toBe(75 * 60_000);
    expect(editedReport.intervals.reduce((s, r) => s + r.durationMs, 0)).toBe(75 * 60_000);

    // Privacy: zero raw window titles, query params, or notes present in serialized report
    const serialized = JSON.stringify(editedReport);
    expect(serialized).not.toContain("parser.ts");
    expect(serialized).not.toContain("token=secret");
    expect(serialized).not.toContain("Private note");

    // Observed report excludes manual entry: 30m Code Studio + 30m docs.example.test + 15m Chrome fallback, 0 unattributed!
    const observedReport = computeActivityReport({
      basis: "observed",
      reportingTimeZone: "UTC",
      rangeStart: observed.rangeStart,
      rangeEnd: observed.rangeEnd,
      rangeDurationMs: observed.rangeDurationMs,
      observed,
      edited,
      projects,
      categories,
      filter: { projectId: null, categoryId: null },
    });
    expect(observedReport.totals.manualEntryMs).toBe(0);
    expect(observedReport.totals.unattributedMs).toBe(0);
    expect(observedReport.totals.filteredActiveMs).toBe(75 * 60_000);
    expect(observedReport.byAttribution.find((r) => r.label === "Code Studio")?.durationMs).toBe(
      30 * 60_000,
    );

    // Shared filter (project = Unassigned) conserves filteredActiveMs = 45m while keeping totalActiveMs = 75m and unknownMs intact
    const filtered = computeActivityReport({
      basis: "edited",
      reportingTimeZone: "UTC",
      rangeStart: observed.rangeStart,
      rangeEnd: observed.rangeEnd,
      rangeDurationMs: observed.rangeDurationMs,
      observed,
      edited,
      projects,
      categories,
      filter: { projectId: UNASSIGNED_FILTER_VALUE, categoryId: null },
    });
    expect(filtered.totals.totalActiveMs).toBe(75 * 60_000);
    expect(filtered.totals.filteredActiveMs).toBe(45 * 60_000);
    expect(filtered.totals.unknownMs).toBe(editedReport.totals.unknownMs);
    expect(filtered.byAttribution.reduce((s, r) => s + r.durationMs, 0)).toBe(45 * 60_000);

    // Drill-down filter selects exact supporting intervals
    const siteIntervals = filterReportIntervals(editedReport.intervals, {
      attributionKey: "site:docs.example.test",
    });
    expect(siteIntervals).toHaveLength(1);
    expect(siteIntervals[0]?.durationMs).toBe(30 * 60_000);
    expect(siteIntervals[0]?.viaApp).toBe("Google Chrome");
  });

  it("reconciles exact totals against the synthetic dense-week fixture with edited entries and overnight midnight crossings", () => {
    const datasetPath = path.resolve(process.cwd(), "fixtures/synthetic/dense-week.v1.json");
    const dataset = parseSyntheticActivityDatasetV1(JSON.parse(fs.readFileSync(datasetPath, "utf8")));
    const device = dataset.devices[0];
    if (device === undefined) {
      throw new Error("Expected workstation-alpha in dense-week.v1.json");
    }
    const windowEvents: ObservedWindowEventInput[] = (
      dataset.windowEventsByBucket[device.windowBucketId] ?? []
    ).map((raw) => ({
      eventId: `${device.windowBucketId}:${String(raw.id)}`,
      bucketId: device.windowBucketId,
      deviceId: device.deviceId,
      app: raw.data.app,
      title: raw.data.title,
      start: new Date(Date.parse(raw.timestamp)).toISOString(),
      end: new Date(
        Math.round(Date.parse(raw.timestamp) + raw.durationSeconds * 1000),
      ).toISOString(),
    }));
    const idleEvents: ObservedIdleEventInput[] = (
      dataset.afkEventsByBucket[device.afkBucketId ?? ""] ?? []
    ).map((raw) => ({
      eventId: `${device.afkBucketId ?? ""}:${String(raw.id)}`,
      bucketId: device.afkBucketId ?? "",
      deviceId: device.deviceId,
      status: raw.data.status,
      start: new Date(Date.parse(raw.timestamp)).toISOString(),
      end: new Date(
        Math.round(Date.parse(raw.timestamp) + raw.durationSeconds * 1000),
      ).toISOString(),
    }));

    const week = getLocalWeekRange("2026-03-09", dataset.reportingTimeZone);

    const observed = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: device.deviceId,
        start: week.start,
        end: week.end,
        reportingTimeZone: dataset.reportingTimeZone,
      },
      windowEvents,
      idleEvents,
      rules: [
        {
          id: "r-code",
          name: "Code Studio",
          enabled: true,
          priority: 0,
          matchMode: "all",
          conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
          projectId: "proj-atlas",
          categoryId: "cat-development",
        },
      ],
    });

    // Add an overnight manual entry spanning Mon 23:30 -> Tue 00:30 America/New_York
    const overnightEntry: SavedTimelineEntry = {
      id: "entry-overnight",
      deviceId: device.deviceId,
      kind: "manual",
      label: "Release deploy",
      note: "",
      start: "2026-03-10T03:30:00.000Z", // Mon 23:30 EDT
      end: "2026-03-10T04:30:00.000Z", // Tue 00:30 EDT
      projectId: "proj-orbit",
      categoryId: "cat-development",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-10T05:00:00.000Z",
      updatedAt: "2026-03-10T05:00:00.000Z",
    };

    const edited = reconstructEditedTimeline({
      deviceId: device.deviceId,
      observed,
      entries: [overnightEntry],
      hiddenSpans: [],
      fieldOverrides: [],
    });

    const report = computeActivityReport({
      basis: "edited",
      reportingTimeZone: dataset.reportingTimeZone,
      rangeStart: observed.rangeStart,
      rangeEnd: observed.rangeEnd,
      rangeDurationMs: observed.rangeDurationMs,
      observed,
      edited,
      projects,
      categories,
      filter: { projectId: null, categoryId: null },
    });

    expect(report.totals.filteredActiveMs).toBe(edited.totals.activeMs);
    expect(report.totals.observedActiveMs).toBe(edited.totals.observedActiveMs);
    expect(report.totals.manualEntryMs).toBe(edited.totals.manualEntryMs);
    expect(report.totals.idleMs).toBe(edited.totals.idleMs);
    expect(report.totals.unknownMs).toBe(edited.totals.unknownMs);
    expect(report.byDay).toHaveLength(7);
    expect(report.byCategory.reduce((s, r) => s + r.durationMs, 0)).toBe(edited.totals.activeMs);
    expect(report.byProject.reduce((s, r) => s + r.durationMs, 0)).toBe(edited.totals.activeMs);
    expect(report.byAttribution.reduce((s, r) => s + r.durationMs, 0)).toBe(edited.totals.activeMs);
    expect(report.byDay.reduce((s, r) => s + r.filteredActiveMs, 0)).toBe(edited.totals.activeMs);
    expect(report.intervals.reduce((s, r) => s + r.durationMs, 0)).toBe(edited.totals.activeMs);

    // Overnight manual entry is split cleanly into Mon 30m + Tue 30m drill-down intervals with matching selectionKey
    const overnightSegments = report.intervals.filter((i) => i.entryId === "entry-overnight");
    expect(overnightSegments.map((s) => [s.localDate, s.durationMs, s.selectionKey])).toEqual([
      ["2026-03-09", 30 * 60_000, "entry:entry-overnight"],
      ["2026-03-10", 30 * 60_000, "entry:entry-overnight"],
    ]);
  });

  it("enforces the tested 14-day (336-hour) maximum range across normal and DST transitions", () => {
    expect(
      buildReportRangeQuery({
        preset: "custom",
        deviceId: "work-mac",
        selectedDate: "2026-03-09",
        reportingTimeZone: "UTC",
        customStartDate: "2026-03-01",
        customEndDate: "2026-03-14",
      }).ok,
    ).toBe(true);

    expect(
      buildReportRangeQuery({
        preset: "custom",
        deviceId: "work-mac",
        selectedDate: "2026-03-09",
        reportingTimeZone: "UTC",
        customStartDate: "2026-03-01",
        customEndDate: "2026-03-15",
      }),
    ).toEqual({
      ok: false,
      message: "Report range cannot exceed 14 days (336 hours).",
    });

    // Fall-back DST 14-day range (337h > 336h) rejected cleanly
    expect(
      buildReportRangeQuery({
        preset: "custom",
        deviceId: "work-mac",
        selectedDate: "2026-11-01",
        reportingTimeZone: "America/New_York",
        customStartDate: "2026-10-25",
        customEndDate: "2026-11-07",
      }),
    ).toEqual({
      ok: false,
      message: "Report range cannot exceed 14 days (336 hours).",
    });

    // Spring-forward DST 14-day range (335h <= 336h) and fall-back 13-day range (313h <= 336h) allowed
    expect(
      buildReportRangeQuery({
        preset: "custom",
        deviceId: "work-mac",
        selectedDate: "2026-03-08",
        reportingTimeZone: "America/New_York",
        customStartDate: "2026-03-01",
        customEndDate: "2026-03-14",
      }).ok,
    ).toBe(true);
    expect(
      buildReportRangeQuery({
        preset: "custom",
        deviceId: "work-mac",
        selectedDate: "2026-11-01",
        reportingTimeZone: "America/New_York",
        customStartDate: "2026-10-25",
        customEndDate: "2026-11-06",
      }).ok,
    ).toBe(true);
  });

  it("handles 23h spring-forward and 25h fall-back DST transition days, unassignedAnyMs without double counting, hidden spans, archived labels, combined filters, and Other grouping conservation", () => {
    // 1) Spring-forward day (2026-03-08 America/New_York: 23 hours)
    const springObserved = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "work-mac",
        localDate: "2026-03-08",
        reportingTimeZone: "America/New_York",
      },
      windowEvents: [
        {
          bucketId: "w",
          eventId: "s1",
          deviceId: "work-mac",
          // 01:30 EST -> 03:30 EDT = 1 hour elapsed across skipped 02:00 hour!
          start: "2026-03-08T06:30:00.000Z",
          end: "2026-03-08T07:30:00.000Z",
          app: "Code Studio",
          title: "DST work",
        },
      ],
      idleEvents: [
        {
          bucketId: "a",
          eventId: "sa1",
          deviceId: "work-mac",
          start: "2026-03-08T06:30:00.000Z",
          end: "2026-03-08T07:30:00.000Z",
          status: "not-afk",
        },
      ],
    });
    const springEdited = reconstructEditedTimeline({
      deviceId: "work-mac",
      observed: springObserved,
      entries: [],
      hiddenSpans: [],
      fieldOverrides: [],
    });
    const springReport = computeActivityReport({
      basis: "edited",
      reportingTimeZone: "America/New_York",
      rangeStart: springObserved.rangeStart,
      rangeEnd: springObserved.rangeEnd,
      rangeDurationMs: springObserved.rangeDurationMs,
      observed: springObserved,
      edited: springEdited,
      projects,
      categories,
      filter: { projectId: null, categoryId: null },
    });
    expect(springReport.totals.rangeDurationMs).toBe(23 * 60 * 60_000);
    expect(springReport.totals.filteredActiveMs).toBe(60 * 60_000);
    expect(springReport.byDay).toHaveLength(1);
    expect(springReport.byDay[0]?.percent).toBe(100);

    // 2) Fall-back day (2026-11-01 America/New_York: 25 hours) with hidden span, archived project, and project-only unassigned manual entry
    const archivedProject: Project = {
      id: "proj-legacy",
      name: "Legacy",
      color: "gold",
      archivedAt: "2026-10-01T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
    };
    const fallObserved = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "work-mac",
        localDate: "2026-11-01",
        reportingTimeZone: "America/New_York",
      },
      windowEvents: [
        {
          bucketId: "w",
          eventId: "f1",
          deviceId: "work-mac",
          // 01:00 EDT -> 01:30 EST = 90m elapsed across repeated 01:00 hour!
          start: "2026-11-01T05:00:00.000Z",
          end: "2026-11-01T06:30:00.000Z",
          app: "Code Studio",
          title: "Fall-back deploy",
        },
      ],
      idleEvents: [
        {
          bucketId: "a",
          eventId: "fa1",
          deviceId: "work-mac",
          start: "2026-11-01T05:00:00.000Z",
          end: "2026-11-01T06:30:00.000Z",
          status: "not-afk",
        },
      ],
      rules: [
        {
          id: "r-legacy",
          name: "Legacy app",
          enabled: true,
          priority: 0,
          matchMode: "all",
          conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
          projectId: "proj-legacy",
          categoryId: null, // assigned project, missing category!
        },
      ],
    });
    const hiddenSpan: HiddenTimelineSpan = {
      id: "hid-1",
      deviceId: "work-mac",
      start: "2026-11-01T06:00:00.000Z",
      end: "2026-11-01T06:30:00.000Z",
      reason: "deleted",
      linkedEntryId: null,
      sourceAnchors: [],
      createdAt: "2026-11-01T12:00:00.000Z",
    };
    const catOnlyManual: SavedTimelineEntry = {
      id: "entry-cat-only",
      deviceId: "work-mac",
      kind: "manual",
      label: "Ops sync",
      note: "",
      start: "2026-11-01T07:00:00.000Z",
      end: "2026-11-01T07:15:00.000Z",
      projectId: null, // missing project, has category!
      categoryId: "cat-meeting",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-11-01T12:00:00.000Z",
      updatedAt: "2026-11-01T12:00:00.000Z",
    };
    const fallEdited = reconstructEditedTimeline({
      deviceId: "work-mac",
      observed: fallObserved,
      entries: [catOnlyManual],
      hiddenSpans: [hiddenSpan],
      fieldOverrides: [],
    });

    const fallReport = computeActivityReport({
      basis: "edited",
      reportingTimeZone: "America/New_York",
      rangeStart: fallObserved.rangeStart,
      rangeEnd: fallObserved.rangeEnd,
      rangeDurationMs: fallObserved.rangeDurationMs,
      observed: fallObserved,
      edited: fallEdited,
      projects: [...projects, archivedProject],
      categories,
      filter: { projectId: null, categoryId: null },
    });
    expect(fallReport.totals.rangeDurationMs).toBe(25 * 60 * 60_000);
    // 60m kept Code Studio (proj-legacy, no category) + 15m Ops sync (no project, cat-meeting) = 75m active; 30m hidden!
    expect(fallReport.totals.filteredActiveMs).toBe(75 * 60_000);
    expect(fallReport.totals.hiddenMs).toBe(30 * 60_000);
    expect(fallReport.totals.unassignedCategoryMs).toBe(60 * 60_000);
    expect(fallReport.totals.unassignedProjectMs).toBe(15 * 60_000);
    expect(fallReport.totals.unassignedAnyMs).toBe(75 * 60_000); // Both spans missing one field, zero double counting!
    expect(fallReport.byProject.find((p) => p.projectId === "proj-legacy")?.archived).toBe(true);
    expect(fallReport.byDay[0]?.hiddenMs).toBe(30 * 60_000);

    // Combined project + category filter
    const combinedFiltered = computeActivityReport({
      basis: "edited",
      reportingTimeZone: "America/New_York",
      rangeStart: fallObserved.rangeStart,
      rangeEnd: fallObserved.rangeEnd,
      rangeDurationMs: fallObserved.rangeDurationMs,
      observed: fallObserved,
      edited: fallEdited,
      projects: [...projects, archivedProject],
      categories,
      filter: { projectId: UNASSIGNED_FILTER_VALUE, categoryId: "cat-meeting" },
    });
    expect(combinedFiltered.totals.filteredActiveMs).toBe(15 * 60_000);

    // 3) groupDenseReportItems conservation: 7 items stay ungrouped, 8 items collapse to 6 + Other
    const seven = Array.from({ length: 7 }, (_, i) => ({
      key: `k${String(i)}`,
      label: `Tool ${String(i)}`,
      durationMs: 10 * 60_000,
    }));
    expect(groupDenseReportItems(seven, 70 * 60_000)).toHaveLength(7);

    const eight = [...seven, { key: "k7", label: "Tool 7", durationMs: 10 * 60_000 }];
    const groupedEight = groupDenseReportItems(eight, 80 * 60_000);
    expect(groupedEight).toHaveLength(7);
    expect(groupedEight[6]?.isOther).toBe(true);
    expect(groupedEight[6]?.durationMs).toBe(20 * 60_000);
    expect(groupedEight.reduce((acc, row) => acc + row.durationMs, 0)).toBe(80 * 60_000);
  });
});
