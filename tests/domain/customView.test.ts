import { describe, expect, it } from "vitest";
import {
  buildCustomViewModel,
  classifyCustomRangeTier,
  computeCustomRangePresets,
  getLocalCustomRange,
  serializeRollupCsv,
} from "../../src/domain/index.ts";
import {
  ROLLUP_FIXTURE_CATEGORIES as CATEGORIES,
  ROLLUP_FIXTURE_PROJECTS as PROJECTS,
  buildRollupTestFixture,
  type RollupFixtureItem,
} from "./rollupFixtureHelper.ts";

function buildCustomRollupFixture(
  startDate: string,
  endDate: string,
  reportingTimeZone: string,
  activeByDate: Readonly<Record<string, readonly RollupFixtureItem[]>>,
  unknownByDate: Readonly<Record<string, number>> = {},
) {
  return buildRollupTestFixture(
    getLocalCustomRange(startDate, endDate, reportingTimeZone),
    reportingTimeZone,
    activeByDate,
    unknownByDate,
  );
}

describe("pure Custom range adaptive model, presets, and privacy-safe CSV (#68)", () => {
  it("classifies Short (1..35d), Medium (36..120d), and Long (121..366d) granularity thresholds accurately", () => {
    expect(classifyCustomRangeTier(1)).toBe("short");
    expect(classifyCustomRangeTier(35)).toBe("short");
    expect(classifyCustomRangeTier(36)).toBe("medium");
    expect(classifyCustomRangeTier(120)).toBe("medium");
    expect(classifyCustomRangeTier(121)).toBe("long");
    expect(classifyCustomRangeTier(366)).toBe("long");
    expect(() => classifyCustomRangeTier(0)).toThrow(RangeError);
  });

  it("computes presets anchored in reporting timezone and clamps safely near year 0002", () => {
    const presets = computeCustomRangePresets("2026-03-09");
    expect(presets.map((p) => p.id)).toEqual([
      "last-7d",
      "last-14d",
      "last-30d",
      "last-90d",
      "prev-month",
      "ytd",
    ]);
    expect(presets.find((p) => p.id === "last-7d")).toMatchObject({
      startDate: "2026-03-03",
      endDate: "2026-03-09",
      dayCount: 7,
      tier: "short",
      recommendedGranularity: "day",
    });
    expect(presets.find((p) => p.id === "last-90d")).toMatchObject({
      startDate: "2025-12-10",
      endDate: "2026-03-09",
      dayCount: 90,
      tier: "medium",
      recommendedGranularity: "week",
    });
    expect(presets.find((p) => p.id === "prev-month")).toMatchObject({
      startDate: "2026-02-01",
      endDate: "2026-02-28",
      dayCount: 28,
      tier: "short",
    });
    expect(presets.find((p) => p.id === "ytd")).toMatchObject({
      startDate: "2026-01-01",
      endDate: "2026-03-09",
      dayCount: 68,
      tier: "medium",
      recommendedGranularity: "week",
    });

    // Safe lower-bound clamp at year 0002-01-05 (prev-month falls in year 0001 -> omitted)
    const boundaryPresets = computeCustomRangePresets("0002-01-05");
    expect(boundaryPresets.some((p) => p.id === "prev-month")).toBe(false);
    for (const preset of boundaryPresets) {
      expect(preset.startDate >= "0002-01-01").toBe(true);
      expect(preset.dayCount).toBeGreaterThanOrEqual(1);
      expect(preset.dayCount).toBeLessThanOrEqual(366);
    }

    // Safe upper-bound clamp at year 9999-06-15 -> clamped cleanly to <= 9998-12-31 and <= 366 days
    const upperPresets = computeCustomRangePresets("9999-06-15");
    expect(upperPresets.length).toBeGreaterThan(0);
    for (const preset of upperPresets) {
      expect(preset.startDate >= "0002-01-01").toBe(true);
      expect(preset.endDate <= "9998-12-31").toBe(true);
      expect(preset.dayCount).toBeGreaterThanOrEqual(1);
      expect(preset.dayCount).toBeLessThanOrEqual(366);
    }
  });

  it("handles single-day, Medium DST sprint, Long cross-year leap-day span, and exact conservation in both color modes", () => {
    // 1. Single-day custom span (1d -> Short / Daily, eligible for Reports)
    const oneDay = buildCustomRollupFixture("2026-03-09", "2026-03-09", "America/New_York", {
      "2026-03-09": [{ proj: "proj-atlas", cat: "cat-development", ms: 5_400_000 }],
    });
    const oneDayModel = buildCustomViewModel({
      startDate: "2026-03-09",
      endDate: "2026-03-09",
      colorBy: "category",
      byDay: oneDay.byDay,
      byWeek: oneDay.byWeek,
      byMonth: oneDay.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(oneDayModel.isSingleDay).toBe(true);
    expect(oneDayModel.canOpenInReports).toBe(true);
    expect(oneDayModel.tier).toBe("short");
    expect(oneDayModel.recommendedGranularity).toBe("day");
    expect(oneDayModel.seriesByGranularity.day.buckets).toHaveLength(1);
    expect(oneDayModel.seriesByGranularity.day.peakBucket).toEqual({
      key: "2026-03-09",
      filteredActiveMs: 5_400_000,
    });

    // 2. Medium 60-day range spanning America/New_York spring DST (2026-03-08, 23h)
    const medium = buildCustomRollupFixture(
      "2026-02-01",
      "2026-04-01",
      "America/New_York",
      {
        "2026-02-10": [{ proj: "proj-atlas", cat: "cat-development", ms: 7_200_000 }],
        "2026-02-11": [{ proj: "proj-orbit", cat: "cat-research", ms: 3_600_000 }],
        "2026-03-15": [{ proj: "proj-atlas", cat: "cat-review", ms: 10_800_000 }],
      },
      { "2026-03-15": 1_800_000 },
    );
    for (const colorBy of ["category", "project"] as const) {
      const mModel = buildCustomViewModel({
        startDate: "2026-02-01",
        endDate: "2026-04-01",
        colorBy,
        byDay: medium.byDay,
        byWeek: medium.byWeek,
        byMonth: medium.byMonth,
        categories: CATEGORIES,
        projects: PROJECTS,
      });
      expect(mModel.dayCount).toBe(60);
      expect(mModel.tier).toBe("medium");
      expect(mModel.recommendedGranularity).toBe("week");
      expect(mModel.canOpenInReports).toBe(false);
      expect(mModel.longestActiveStreakDays).toBe(2);
      expect(mModel.dstTransitionDays).toEqual([
        { localDate: "2026-03-08", hours: 23, kind: "spring-forward" },
      ]);
      // Exact conservation across all three granularities
      for (const grain of ["day", "week", "month"] as const) {
        const series = mModel.seriesByGranularity[grain];
        expect(series.buckets.reduce((s, b) => s + b.filteredActiveMs, 0)).toBe(
          medium.totals.filteredActiveMs,
        );
        for (const bucket of series.buckets) {
          expect(bucket.segments.reduce((s, seg) => s + seg.durationMs, 0)).toBe(
            bucket.filteredActiveMs,
          );
        }
      }
      expect(mModel.legend.reduce((s, item) => s + item.durationMs, 0)).toBe(
        medium.totals.filteredActiveMs,
      );
    }

    // 3. Long cross-year leap-day span (2023-11-01 to 2024-04-30 -> 182 days, includes 2024-02-29)
    const crossYear = buildCustomRollupFixture("2023-11-01", "2024-04-30", "UTC", {
      "2023-12-20": [{ proj: "proj-atlas", cat: "cat-development", ms: 1_800_000 }], // 30m -> verifies 2h whole-hour monthly floor
      "2024-02-29": [{ proj: "proj-orbit", cat: "cat-study", ms: 1_800_000 }],
    });
    const longModel = buildCustomViewModel({
      startDate: "2023-11-01",
      endDate: "2024-04-30",
      colorBy: "project",
      byDay: crossYear.byDay,
      byWeek: crossYear.byWeek,
      byMonth: crossYear.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(longModel.dayCount).toBe(182);
    expect(longModel.tier).toBe("long");
    expect(longModel.recommendedGranularity).toBe("month");
    expect(longModel.crossesCalendarYear).toBe(true);
    expect(longModel.containsLeapDay).toBe(true);
    expect(longModel.seriesByGranularity.month.axis).toEqual({
      axisMaxMs: 2 * 60 * 60_000,
      ticksMs: [0, 60 * 60_000, 2 * 60 * 60_000],
    });

    // 4. 14-day fall-back DST span (2026-10-26..2026-11-08 in America/New_York = 337 elapsed hours > 336h Reports bound)
    const fallBack14d = buildCustomRollupFixture("2026-10-26", "2026-11-08", "America/New_York", {
      "2026-11-01": [{ proj: "proj-atlas", cat: "cat-development", ms: 3_600_000 }],
    });
    const fallBackModel = buildCustomViewModel({
      startDate: "2026-10-26",
      endDate: "2026-11-08",
      colorBy: "category",
      byDay: fallBack14d.byDay,
      byWeek: fallBack14d.byWeek,
      byMonth: fallBack14d.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(fallBackModel.dayCount).toBe(14);
    expect(fallBackModel.totalRangeMs).toBe(337 * 3_600_000);
    expect(fallBackModel.canOpenInReports).toBe(false);
    expect(fallBackModel.reportsUnavailableReason).toContain("337h");
    expect(fallBackModel.reportsUnavailableReason).toContain("336-hour limit");

    // 14-day spring-forward DST span (2026-03-02..2026-03-15 = 335 elapsed hours <= 336h) stays eligible
    const spring14d = buildCustomRollupFixture("2026-03-02", "2026-03-15", "America/New_York", {});
    const springModel = buildCustomViewModel({
      startDate: "2026-03-02",
      endDate: "2026-03-15",
      colorBy: "category",
      byDay: spring14d.byDay,
      byWeek: spring14d.byWeek,
      byMonth: spring14d.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(springModel.totalRangeMs).toBe(335 * 3_600_000);
    expect(springModel.canOpenInReports).toBe(true);
    expect(springModel.reportsUnavailableReason).toBeNull();
  });

  it("handles empty custom ranges and serializes formula-safe privacy-preserving rollup CSV", () => {
    const empty = buildCustomRollupFixture("2026-06-01", "2026-06-10", "UTC", {});
    const emptyModel = buildCustomViewModel({
      startDate: "2026-06-01",
      endDate: "2026-06-10",
      colorBy: "category",
      byDay: empty.byDay,
      byWeek: empty.byWeek,
      byMonth: empty.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(emptyModel.averageActiveDayMs).toBeNull();
    expect(emptyModel.longestActiveStreakDays).toBe(0);
    expect(emptyModel.seriesByGranularity.day.peakBucket).toBeNull();
    expect(emptyModel.seriesByGranularity.day.averageActiveBucketMs).toBeNull();

    const formulaProjects = [
      ...PROJECTS,
      { id: "proj-evil", name: "=HYPERLINK(\"http://bad\")", color: "rose" as const, archivedAt: null },
    ];
    const sprint = buildCustomRollupFixture("2026-03-01", "2026-03-03", "UTC", {
      "2026-03-01": [{ proj: "proj-atlas", cat: "cat-development", ms: 3_600_000 }],
      "2026-03-03": [{ proj: "proj-atlas", cat: "cat-development", ms: 1_800_000 }],
    });
    const sprintModel = buildCustomViewModel({
      startDate: "2026-03-01",
      endDate: "2026-03-03",
      colorBy: "category",
      byDay: sprint.byDay,
      byWeek: sprint.byWeek,
      byMonth: sprint.byMonth,
      categories: CATEGORIES,
      projects: formulaProjects,
    });
    const csv = serializeRollupCsv({
      granularity: "day",
      basis: "observed",
      reportingTimeZone: "UTC",
      deviceId: "=cmd|' /C calc'!A0",
      startDate: "2026-03-01",
      endDate: "2026-03-03",
      coverageSummary: "2 complete, 1 empty",
      filter: { projectId: "proj-evil", categoryId: null },
      categories: CATEGORIES,
      projects: formulaProjects,
      buckets: sprintModel.seriesByGranularity.day.buckets,
    });
    expect(csv.filename).toBe("daysplice-rollup-observed-day-2026-03-01-to-2026-03-03.csv");
    expect(csv.rowCount).toBe(3);
    expect(csv.totalActiveMs).toBe(5_400_000);
    expect(csv.isEmpty).toBe(false);
    // Formula triggers must be prefixed with leading apostrophe and quoted
    expect(csv.content).toContain(`"'=cmd|' /C calc'!A0"`);
    expect(csv.content).toContain(`"'=HYPERLINK(""http://bad"")"`);
    expect(csv.content).toContain("3600000,60.00,1h");

    // Parse and reconcile CSV output across all three granularities (day, week, month)
    const multiMonth = buildCustomRollupFixture("2026-01-25", "2026-03-05", "UTC", {
      "2026-01-28": [{ proj: "proj-atlas", cat: "cat-development", ms: 7_200_000 }],
      "2026-02-14": [{ proj: "proj-orbit", cat: "cat-research", ms: 3_600_000 }],
      "2026-03-02": [{ proj: "proj-atlas", cat: "cat-study", ms: 1_800_000 }],
    });
    const mmModel = buildCustomViewModel({
      startDate: "2026-01-25",
      endDate: "2026-03-05",
      colorBy: "category",
      byDay: multiMonth.byDay,
      byWeek: multiMonth.byWeek,
      byMonth: multiMonth.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    for (const grain of ["day", "week", "month"] as const) {
      const exported = serializeRollupCsv({
        granularity: grain,
        basis: "edited",
        reportingTimeZone: "UTC",
        deviceId: "workstation-alpha",
        startDate: "2026-01-25",
        endDate: "2026-03-05",
        coverageSummary: "3 complete; 37 empty; 1 web-incomplete days (1 web ranges)",
        filter: { projectId: null, categoryId: null },
        categories: CATEGORIES,
        projects: PROJECTS,
        buckets: mmModel.seriesByGranularity[grain].buckets,
        includeUtf8Bom: false,
      });
      const rows = exported.content.trim().split("\r\n");
      expect(rows[0]).toContain("active_duration_ms");
      expect(rows).toHaveLength(1 + mmModel.seriesByGranularity[grain].buckets.length);
      const parsedMs = rows.slice(1).reduce((sum, line) => {
        const cols = line.split(",");
        return sum + Number(cols[15]);
      }, 0);
      expect(parsedMs).toBe(12_600_000);
      expect(exported.content).toContain("web-incomplete");
      expect(exported.content).not.toContain("https://");
    }
  });
});
