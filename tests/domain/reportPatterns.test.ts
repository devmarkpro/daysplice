import { describe, expect, it } from "vitest";
import {
  buildCategoryDistribution,
  computeCategoryHeatmap,
  createDefaultGlobalCategories,
  getLocalWeekRange,
  type Category,
} from "../../src/domain/index.ts";
import {
  buildEditedReportAndHeatmap,
  loadDenseWeekWorkstationAlpha,
} from "../helpers/reportFixtures.ts";

describe("domain category distribution ring and weekly category heatmap (#18)", () => {
  const categories = createDefaultGlobalCategories();

  it("conserves exact reference-week totals across 60m and 30m bins, detects mixed-category cells, and tracks Unknown coverage", () => {
    const { dataset, device, windowEvents, idleEvents } = loadDenseWeekWorkstationAlpha();
    const week = getLocalWeekRange("2026-03-09", dataset.reportingTimeZone);

    const { report, heatmap: heatmap60 } = buildEditedReportAndHeatmap({
      query: {
        kind: "half-open-range",
        deviceId: device.deviceId,
        start: week.start,
        end: week.end,
        reportingTimeZone: dataset.reportingTimeZone,
      },
      windowEvents,
      idleEvents,
      categories,
      binMinutes: 60,
      rules: [
        {
          id: "r-dev",
          name: "Dev",
          enabled: true,
          priority: 0,
          matchMode: "all",
          conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
          projectId: null,
          categoryId: "cat-development",
        },
        {
          id: "r-meet",
          name: "Meetings",
          enabled: true,
          priority: 1,
          matchMode: "any",
          conditions: [
            { field: "app", operator: "equals", value: "Calendar" },
            { field: "app", operator: "equals", value: "Team Chat" },
            { field: "app", operator: "equals", value: "Video Call" },
          ],
          projectId: null,
          categoryId: "cat-meeting",
        },
      ],
    });

    expect(heatmap60.days).toHaveLength(7);
    expect(heatmap60.slots).toHaveLength(24);
    expect(heatmap60.cells).toHaveLength(7 * 24);
    expect(heatmap60.totalActiveMs).toBe(report.totals.filteredActiveMs);
    expect(heatmap60.totalIdleMs).toBe(report.totals.idleMs);
    expect(heatmap60.totalUnknownMs).toBe(report.totals.unknownMs);
    expect(heatmap60.mixedCellCount).toBeGreaterThan(0);

    for (const cell of heatmap60.cells) {
      expect(cell.categories.reduce((acc, c) => acc + c.durationMs, 0)).toBe(cell.activeMs);
    }

    const heatmap30 = computeCategoryHeatmap({
      reportingTimeZone: report.reportingTimeZone,
      rangeStart: report.range.start,
      rangeEnd: report.range.end,
      byDay: report.byDay,
      intervals: report.intervals,
      coverageSpans: report.coverageSpans,
      categories,
      binMinutes: 30,
    });
    expect(heatmap30.slots).toHaveLength(48);
    expect(heatmap30.totalActiveMs).toBe(report.totals.filteredActiveMs);
    expect(heatmap30.totalIdleMs).toBe(report.totals.idleMs);
    expect(heatmap30.totalUnknownMs).toBe(report.totals.unknownMs);
  });

  it("handles 23h spring-forward and 25h fall-back DST transitions without dropping or double-counting time", () => {
    // Spring-forward 2026-03-08 America/New_York (02:00 skipped)
    const { heatmap: springHeat } = buildEditedReportAndHeatmap({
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
          start: "2026-03-08T06:30:00.000Z", // 01:30 EST
          end: "2026-03-08T07:30:00.000Z", // 03:30 EDT (60m elapsed across skipped 02:00)
          app: "Code Studio",
          title: "spring",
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
      categories,
    });
    expect(springHeat.totalActiveMs).toBe(60 * 60_000);
    expect(springHeat.cells.find((c) => c.slotIndex === 2)?.dstSkipped).toBe(true);
    expect(springHeat.cells.find((c) => c.slotIndex === 1)?.activeMs).toBe(30 * 60_000);
    expect(springHeat.cells.find((c) => c.slotIndex === 3)?.activeMs).toBe(30 * 60_000);

    // Fall-back 2026-11-01 America/New_York (01:00 occurs twice -> 120m bin capacity)
    const { heatmap: fallHeat } = buildEditedReportAndHeatmap({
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
          start: "2026-11-01T05:00:00.000Z", // 01:00 EDT
          end: "2026-11-01T06:30:00.000Z", // 01:30 EST (90m inside repeated 01:00 hour)
          app: "Code Studio",
          title: "fall-back",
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
      categories,
    });
    expect(fallHeat.totalActiveMs).toBe(90 * 60_000);
    const repeatedHourCell = fallHeat.cells.find((c) => c.slotIndex === 1);
    expect(repeatedHourCell?.dstRepeated).toBe(true);
    expect(repeatedHourCell?.binDurationMs).toBe(120 * 60_000);
    expect(repeatedHourCell?.activeMs).toBe(90 * 60_000);
  });

  it("collapses dense category distributions into expandable Other while conserving exact totals", () => {
    const customCategories: Category[] = Array.from({ length: 8 }, (_, idx) => ({
      id: `cat-${String(idx)}`,
      name: `Category ${String(idx)}`,
      color: "teal",
      scope: "global",
      projectId: null,
      archivedAt: null,
      createdAt: "2026-03-09T00:00:00.000Z",
      updatedAt: "2026-03-09T00:00:00.000Z",
    }));
    const rows = customCategories.map((cat, idx) => ({
      categoryId: cat.id,
      filterValue: cat.id,
      name: cat.name,
      color: cat.color,
      archived: false,
      durationMs: (10 - idx) * 60_000,
      shareRatio: ((10 - idx) * 60_000) / (52 * 60_000),
      percent: Math.round((((10 - idx) * 60_000) / (52 * 60_000)) * 100),
      spanCount: 1,
    }));
    const totalMs = rows.reduce((acc, r) => acc + r.durationMs, 0);

    const collapsed = buildCategoryDistribution(rows, totalMs, { maxVisible: 6, expanded: false });
    expect(collapsed).toHaveLength(7);
    expect(collapsed[6]?.isOther).toBe(true);
    expect(collapsed[6]?.groupedCount).toBe(2);
    expect(collapsed.reduce((acc, s) => acc + s.durationMs, 0)).toBe(totalMs);

    const expanded = buildCategoryDistribution(rows, totalMs, { maxVisible: 6, expanded: true });
    expect(expanded).toHaveLength(8);
    expect(expanded.every((s) => !s.isOther)).toBe(true);
    expect(expanded.reduce((acc, s) => acc + s.durationMs, 0)).toBe(totalMs);

    expect(buildCategoryDistribution(rows.slice(0, 7), totalMs)).toHaveLength(7);
    expect(buildCategoryDistribution([], 0)).toEqual([]);
    const firstRow = rows[0];
    expect(firstRow).toBeDefined();
    if (firstRow !== undefined) {
      const archivedSlice = buildCategoryDistribution(
        [{ ...firstRow, archived: true }],
        firstRow.durationMs,
      );
      expect(archivedSlice[0]?.name).toBe("Category 0 (Archived)");
    }
  });

  it("handles midnight crossings, adjacent bin boundaries, overlapping windows, idle gaps, mixed active+unknown cells, empty days, partial spring-forward ranges, and 30m-DST Australia/Lord_Howe", () => {
    const { report: rep, heatmap: heat } = buildEditedReportAndHeatmap({
      query: {
        kind: "half-open-range",
        deviceId: "work-mac",
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-12T00:00:00.000Z", // day 3 (2026-03-11) is completely empty
        reportingTimeZone: "UTC",
      },
      windowEvents: [
        { bucketId: "w", eventId: "adj1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T10:00:00.000Z", app: "Code Studio", title: "a" },
        { bucketId: "w", eventId: "adj2", deviceId: "work-mac", start: "2026-03-09T10:00:00.000Z", end: "2026-03-09T11:00:00.000Z", app: "Video Call", title: "b" },
        { bucketId: "w", eventId: "ov1", deviceId: "work-mac", start: "2026-03-09T11:00:00.000Z", end: "2026-03-09T11:40:00.000Z", app: "Code Studio", title: "c" },
        { bucketId: "w", eventId: "ov2", deviceId: "work-mac", start: "2026-03-09T11:20:00.000Z", end: "2026-03-09T11:40:00.000Z", app: "Video Call", title: "d" },
        { bucketId: "w", eventId: "mu1", deviceId: "work-mac", start: "2026-03-09T12:00:00.000Z", end: "2026-03-09T12:45:00.000Z", app: "Code Studio", title: "e" },
        { bucketId: "w", eventId: "mid1", deviceId: "work-mac", start: "2026-03-09T23:30:00.000Z", end: "2026-03-10T00:30:00.000Z", app: "Code Studio", title: "f" },
      ],
      idleEvents: [
        { bucketId: "a", eventId: "i1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T11:40:00.000Z", status: "not-afk" },
        { bucketId: "a", eventId: "i2", deviceId: "work-mac", start: "2026-03-09T11:40:00.000Z", end: "2026-03-09T12:00:00.000Z", status: "afk" },
        { bucketId: "a", eventId: "i3", deviceId: "work-mac", start: "2026-03-09T12:00:00.000Z", end: "2026-03-09T12:15:00.000Z", status: "not-afk" },
        { bucketId: "a", eventId: "i4", deviceId: "work-mac", start: "2026-03-09T23:30:00.000Z", end: "2026-03-10T00:30:00.000Z", status: "not-afk" },
      ],
      rules: [
        { id: "r1", name: "Dev", enabled: true, priority: 0, matchMode: "all", conditions: [{ field: "app", operator: "equals", value: "Code Studio" }], projectId: null, categoryId: "cat-development" },
        { id: "r2", name: "Meet", enabled: true, priority: 1, matchMode: "all", conditions: [{ field: "app", operator: "equals", value: "Video Call" }], projectId: null, categoryId: "cat-meeting" },
      ],
      categories,
    });

    const bin9 = heat.cells.find((c) => c.cellKey === "2026-03-09:9");
    const bin10 = heat.cells.find((c) => c.cellKey === "2026-03-09:10");
    expect(bin9?.activeMs).toBe(60 * 60_000);
    expect(bin9?.isMixed).toBe(false);
    expect(bin10?.activeMs).toBe(60 * 60_000);
    expect(bin10?.isMixed).toBe(false);

    const bin11 = heat.cells.find((c) => c.cellKey === "2026-03-09:11");
    expect(bin11?.isMixed).toBe(true);
    expect(bin11?.activeMs).toBe(40 * 60_000);
    expect(bin11?.idleMs).toBe(20 * 60_000);
    expect(bin11?.dominantCategory?.name).toBe("Development");

    const bin12 = heat.cells.find((c) => c.cellKey === "2026-03-09:12");
    expect(bin12?.activeMs).toBe(15 * 60_000);
    expect(bin12?.unknownMs).toBe(30 * 60_000);

    expect(heat.cells.find((c) => c.cellKey === "2026-03-09:23")?.activeMs).toBe(30 * 60_000);
    expect(heat.cells.find((c) => c.cellKey === "2026-03-10:0")?.activeMs).toBe(30 * 60_000);
    expect(heat.cells.filter((c) => c.localDate === "2026-03-11").every((c) => c.status === "empty")).toBe(true);
    expect(heat.totalActiveMs).toBe(rep.totals.filteredActiveMs);
    expect(heat.totalIdleMs).toBe(rep.totals.idleMs);
    expect(heat.totalUnknownMs).toBe(rep.totals.unknownMs);

    // Partial mid-day spring-forward range (00:00-12:00) still flags 02:00 as dstSkipped
    const partialSpring = computeCategoryHeatmap({
      reportingTimeZone: "America/New_York",
      rangeStart: "2026-03-08T05:00:00.000Z",
      rangeEnd: "2026-03-08T16:00:00.000Z",
      byDay: [{ localDate: "2026-03-08", filteredActiveMs: 0, shareRatio: 0, percent: 0, totalActiveMs: 0, idleMs: 0, unknownMs: 0, hiddenMs: 0 }],
      intervals: [],
      categories,
      binMinutes: 60,
    });
    expect(partialSpring.cells.find((c) => c.slotIndex === 2)?.dstSkipped).toBe(true);

    // 30-minute DST shift (Australia/Lord_Howe spring-forward 2026-10-04: 02:00->02:30)
    const { heatmap: lhHeat } = buildEditedReportAndHeatmap({
      query: {
        kind: "local-day",
        deviceId: "work-mac",
        localDate: "2026-10-04",
        reportingTimeZone: "Australia/Lord_Howe",
      },
      windowEvents: [
        { bucketId: "w", eventId: "lh1", deviceId: "work-mac", start: "2026-10-03T22:30:00.000Z", end: "2026-10-03T23:00:00.000Z", app: "Code Studio", title: "lh" },
      ],
      idleEvents: [
        { bucketId: "a", eventId: "lha1", deviceId: "work-mac", start: "2026-10-03T22:30:00.000Z", end: "2026-10-03T23:00:00.000Z", status: "not-afk" },
      ],
      categories,
    });
    expect(lhHeat.totalActiveMs).toBe(30 * 60_000);
    expect(lhHeat.cells.find((c) => c.slotIndex === 2)?.binDurationMs).toBe(30 * 60_000);
    expect(lhHeat.cells.find((c) => c.slotIndex === 9)?.activeMs).toBe(30 * 60_000);
    expect(lhHeat.cells.find((c) => c.slotIndex === 8)?.activeMs).toBe(0);
  });
});
