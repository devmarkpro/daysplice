import { describe, expect, it } from "vitest";
import { buildYearViewModel, getLocalYearRange } from "../../src/domain/index.ts";
import {
  ROLLUP_FIXTURE_CATEGORIES as CATEGORIES,
  ROLLUP_FIXTURE_PROJECTS as PROJECTS,
  buildRollupTestFixture,
  type RollupFixtureItem,
} from "./rollupFixtureHelper.ts";

function buildYearlyRollupFixture(
  yearKey: string,
  reportingTimeZone: string,
  activeByDate: Readonly<Record<string, readonly RollupFixtureItem[]>>,
  unknownByDate: Readonly<Record<string, number>> = {},
) {
  return buildRollupTestFixture(
    getLocalYearRange(yearKey, reportingTimeZone),
    reportingTimeZone,
    activeByDate,
    unknownByDate,
  );
}

describe("pure Yearly view 4-quarter, 12-month trend, and 52/53-week heatmap model (#67)", () => {
  it("computes standard 365-day year with DST, 4 quarters, 12 months, streak, and exact conservation in both color modes", () => {
    const y2026 = buildYearlyRollupFixture(
      "2026",
      "America/New_York",
      {
        "2026-01-10": [{ proj: "proj-atlas", cat: "cat-development", ms: 3_600_000 }],
        "2026-01-11": [{ proj: "proj-atlas", cat: "cat-development", ms: 7_200_000 }],
        "2026-01-12": [{ proj: "proj-orbit", cat: "cat-research", ms: 3_600_000 }],
        "2026-04-15": [{ proj: "proj-atlas", cat: "cat-development", ms: 28_800_000 }], // Q2 = +100% vs Q1
        "2026-10-05": [{ proj: "proj-orbit", cat: "cat-study", ms: 14_400_000 }], // Q4 after empty Q3 -> null %
      },
      { "2026-04-15": 1_800_000 },
    );

    for (const colorBy of ["category", "project"] as const) {
      const model = buildYearViewModel({
        yearKey: "2026",
        colorBy,
        byDay: y2026.byDay,
        byMonth: y2026.byMonth,
        categories: CATEGORIES,
        projects: PROJECTS,
      });
      expect(model.totalDays).toBe(365);
      expect(model.isLeapYear).toBe(false);
      expect(model.quarters).toHaveLength(4);
      expect(model.months).toHaveLength(12);
      expect(model.heatmapDays).toHaveLength(365);
      expect(model.monthMarkers).toHaveLength(12);
      expect(model.longestActiveStreakDays).toBe(3);
      expect(model.dstTransitionDays).toEqual([
        { localDate: "2026-03-08", hours: 23, kind: "spring-forward" },
        { localDate: "2026-11-01", hours: 25, kind: "fall-back" },
      ]);
      expect(model.quarters[1]?.deltaFromPrevQuarterPercent).toBe(100);
      expect(model.quarters[3]?.deltaFromPrevQuarterPercent).toBeNull(); // Q3 was 0!
      expect(model.busiestQuarter).toEqual({ quarterKey: "2026-Q2", filteredActiveMs: 28_800_000 });
      expect(model.busiestMonth).toEqual({ monthKey: "2026-04", filteredActiveMs: 28_800_000 });
      expect(model.peakDay).toEqual({ localDate: "2026-04-15", filteredActiveMs: 28_800_000 });
      expect(model.heatmapDays.find((d) => d.localDate === "2026-04-15")?.intensityLevel).toBe(4);
      expect(model.heatmapDays.find((d) => d.localDate === "2026-04-15")?.hasCoverageGap).toBe(true);
      expect(model.heatmapDays.find((d) => d.localDate === "2026-01-01")?.intensityLevel).toBe(0);

      // Exact millisecond conservation across every tier
      expect(model.quarters.reduce((s, q) => s + q.filteredActiveMs, 0)).toBe(y2026.totals.filteredActiveMs);
      expect(model.months.reduce((s, m) => s + m.filteredActiveMs, 0)).toBe(y2026.totals.filteredActiveMs);
      expect(model.heatmapDays.reduce((s, d) => s + d.filteredActiveMs, 0)).toBe(y2026.totals.filteredActiveMs);
      expect(model.legend.reduce((s, l) => s + l.durationMs, 0)).toBe(y2026.totals.filteredActiveMs);
      for (const q of model.quarters) {
        expect(q.segments.reduce((s, seg) => s + seg.durationMs, 0)).toBe(q.filteredActiveMs);
      }
      for (const m of model.months) {
        expect(m.segments.reduce((s, seg) => s + seg.durationMs, 0)).toBe(m.filteredActiveMs);
      }
    }
  });

  it("handles 366-day leap year and empty year cleanly", () => {
    const leap2024 = buildYearlyRollupFixture("2024", "UTC", {
      "2024-02-29": [{ proj: "proj-atlas", cat: "cat-development", ms: 3_600_000 }],
    });
    const leapModel = buildYearViewModel({
      yearKey: "2024",
      colorBy: "category",
      byDay: leap2024.byDay,
      byMonth: leap2024.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(leapModel.totalDays).toBe(366);
    expect(leapModel.isLeapYear).toBe(true);
    expect(leapModel.heatmapDays).toHaveLength(366);
    expect(leapModel.heatmapDays.some((d) => d.localDate === "2024-02-29")).toBe(true);
    expect(leapModel.heatmapColumns.every((c) => c.cells.length === 7)).toBe(true);

    const empty2025 = buildYearlyRollupFixture("2025", "UTC", {});
    const emptyModel = buildYearViewModel({
      yearKey: "2025",
      colorBy: "project",
      byDay: empty2025.byDay,
      byMonth: empty2025.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(emptyModel.averageActiveDayMs).toBeNull();
    expect(emptyModel.averageActiveMonthMs).toBeNull();
    expect(emptyModel.busiestQuarter).toBeNull();
    expect(emptyModel.busiestMonth).toBeNull();
    expect(emptyModel.peakDay).toBeNull();
    expect(emptyModel.longestActiveStreakDays).toBe(0);
  });

  it("aligns Monday-first heatmap columns, padding, month markers across Sunday-start, Monday-start, and 54-column leap years, and groups quarters by monthKey", () => {
    // 2023 starts on Sunday (weekdayIndex 6): 6 leading pads + 365 days = 371 slots -> 53 columns
    const y2023 = buildYearlyRollupFixture("2023", "UTC", {});
    const m2023 = buildYearViewModel({
      yearKey: "2023",
      colorBy: "category",
      byDay: y2023.byDay,
      byMonth: y2023.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(m2023.heatmapColumns).toHaveLength(53);
    expect(m2023.heatmapColumns[0]?.cells.slice(0, 6).every((c) => !c.inYear)).toBe(true);
    expect(m2023.heatmapColumns[0]?.cells[6]).toMatchObject({
      inYear: true,
      localDate: "2023-01-01",
      weekdayIndex: 6,
    });
    expect(m2023.monthMarkers[0]).toEqual({ monthKey: "2023-01", shortLabel: "Jan", columnIndex: 0 });
    expect(m2023.monthMarkers[1]).toEqual({ monthKey: "2023-02", shortLabel: "Feb", columnIndex: 5 });

    // 2024 starts on Monday (weekdayIndex 0), leap year: 0 leading pads + 366 days -> 53 columns
    const y2024 = buildYearlyRollupFixture("2024", "UTC", {});
    const m2024 = buildYearViewModel({
      yearKey: "2024",
      colorBy: "category",
      byDay: y2024.byDay,
      byMonth: y2024.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(m2024.heatmapColumns).toHaveLength(53);
    expect(m2024.heatmapColumns[0]?.cells[0]).toMatchObject({
      inYear: true,
      localDate: "2024-01-01",
      weekdayIndex: 0,
    });

    // 2012 is a leap year starting on Sunday (weekdayIndex 6): 6 leading pads + 366 days = 372 slots -> 54 columns
    const y2012 = buildYearlyRollupFixture("2012", "UTC", {});
    const m2012 = buildYearViewModel({
      yearKey: "2012",
      colorBy: "category",
      byDay: y2012.byDay,
      byMonth: y2012.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(m2012.heatmapColumns).toHaveLength(54);
    expect(m2012.heatmapColumns[53]?.cells[0]).toMatchObject({
      inYear: true,
      localDate: "2012-12-31",
      weekdayIndex: 0,
    });
    expect(m2012.heatmapColumns[53]?.cells.slice(1).every((c) => !c.inYear)).toBe(true);

    // Explicit monthKey-based quarter grouping even when given sparse byMonth input
    const sparse = buildYearlyRollupFixture("2026", "UTC", {
      "2026-10-15": [{ proj: "proj-atlas", cat: "cat-development", ms: 3_600_000 }],
    });
    const octOnly = sparse.byMonth.filter((m) => m.monthKey === "2026-10");
    const sparseModel = buildYearViewModel({
      yearKey: "2026",
      colorBy: "category",
      byDay: sparse.byDay,
      byMonth: octOnly,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(sparseModel.quarters[0]?.filteredActiveMs).toBe(0);
    expect(sparseModel.quarters[3]?.filteredActiveMs).toBe(3_600_000);

    // Whole-hour monthly axis ticks even when busiest month has only 30 minutes
    const lightYear = buildYearlyRollupFixture("2026", "UTC", {
      "2026-01-10": [{ proj: "proj-atlas", cat: "cat-development", ms: 30 * 60_000 }],
    });
    const lightModel = buildYearViewModel({
      yearKey: "2026",
      colorBy: "category",
      byDay: lightYear.byDay,
      byMonth: lightYear.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(lightModel.months[0]?.filteredActiveMs).toBe(30 * 60_000);
    expect(lightModel.monthlyAxis).toEqual({
      axisMaxMs: 2 * 60 * 60_000,
      ticksMs: [0, 60 * 60_000, 2 * 60 * 60_000],
    });
  });
});
