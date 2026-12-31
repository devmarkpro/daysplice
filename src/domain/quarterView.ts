import { parseIsoQuarterKey } from "./horizons.ts";
import type {
  RollupDayBucket,
  RollupMonthBucket,
  RollupWeekBucket,
} from "./longRangeRollup.ts";
import {
  buildSortedRollupLegend,
  buildStackedRollupSegments,
  computeNiceDurationAxis,
  detectDstTransitionDays,
  type DurationAxisScale,
  type MonthCatalogItemLike,
  type MonthDstTransitionDay,
  type MonthLegendItem,
  type RollupColorBy,
  type StackedRollupSegment,
} from "./monthView.ts";
import type { OrganizationColor } from "./organization.ts";

export interface QuarterMonthCardModel {
  readonly monthKey: string;
  readonly clippedStartDate: string;
  readonly clippedEndDate: string;
  readonly dayCount: number;
  readonly activeDays: number;
  readonly partialDays: number;
  readonly missingWatcherDays: number;
  readonly filteredActiveMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly manualEntryMs: number;
  readonly hiddenMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly intensityRatio: number;
  readonly averageActiveDayMs: number | null;
  readonly deltaFromPrevMonthMs: number | null;
  readonly deltaFromPrevMonthPercent: number | null;
  readonly hasCoverageGap: boolean;
  readonly isBusiestMonth: boolean;
  readonly segments: readonly StackedRollupSegment[];
  readonly categorySegments: readonly StackedRollupSegment[];
  readonly projectSegments: readonly StackedRollupSegment[];
}

export interface QuarterWeekColumnModel {
  readonly weekKey: string;
  readonly weekStartDate: string;
  readonly weekEndDate: string;
  readonly clippedStartDate: string;
  readonly clippedEndDate: string;
  readonly anchorMonthKey: string;
  readonly dayCount: number;
  readonly activeDays: number;
  readonly partialDays: number;
  readonly missingWatcherDays: number;
  readonly filteredActiveMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly manualEntryMs: number;
  readonly hiddenMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly intensityRatio: number;
  readonly averageActiveDayMs: number | null;
  readonly hasCoverageGap: boolean;
  readonly isPeakWeek: boolean;
  readonly segments: readonly StackedRollupSegment[];
  readonly categorySegments: readonly StackedRollupSegment[];
  readonly projectSegments: readonly StackedRollupSegment[];
  readonly dominantSegment: StackedRollupSegment | null;
}

export interface QuarterAllocationMonthCell {
  readonly monthKey: string;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
}

export interface QuarterAllocationShiftRow {
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly isUnassigned: boolean;
  readonly totalDurationMs: number;
  readonly totalShareRatio: number;
  readonly totalPercent: number;
  readonly byMonth: readonly QuarterAllocationMonthCell[];
  /** Percentage-point change from Month 1 share to Month 3 share (null when M1 or M3 has 0 active time). */
  readonly shiftPoints: number | null;
}

export interface QuarterViewModel {
  readonly quarterKey: string;
  readonly year: number;
  readonly quarter: 1 | 2 | 3 | 4;
  readonly colorBy: RollupColorBy;
  readonly totalDays: number;
  readonly totalFilteredActiveMs: number;
  readonly activeDayCount: number;
  readonly activeWeekCount: number;
  readonly averageActiveDayMs: number | null;
  readonly averageActiveWeekMs: number | null;
  readonly maxMonthActiveMs: number;
  readonly maxWeekActiveMs: number;
  readonly busiestMonth: { readonly monthKey: string; readonly filteredActiveMs: number } | null;
  readonly busiestWeek: {
    readonly weekKey: string;
    readonly clippedStartDate: string;
    readonly clippedEndDate: string;
    readonly filteredActiveMs: number;
  } | null;
  readonly dstTransitionDays: readonly MonthDstTransitionDay[];
  readonly weeklyAxis: DurationAxisScale;
  readonly legend: readonly MonthLegendItem[];
  readonly months: readonly QuarterMonthCardModel[];
  readonly weeks: readonly QuarterWeekColumnModel[];
  readonly allocationShift: readonly QuarterAllocationShiftRow[];
}

export interface BuildQuarterViewModelInput {
  readonly quarterKey: string;
  readonly colorBy: RollupColorBy;
  readonly byDay: readonly RollupDayBucket[];
  readonly byWeek: readonly RollupWeekBucket[];
  readonly byMonth: readonly RollupMonthBucket[];
  readonly categories: readonly MonthCatalogItemLike[];
  readonly projects: readonly MonthCatalogItemLike[];
}

/**
 * Pure Quarterly analytics model: 3-month comparison cards, ~13-week stacked momentum columns,
 * and 3-month category/project allocation shift matrix with exact millisecond conservation.
 */
export function buildQuarterViewModel(input: BuildQuarterViewModelInput): QuarterViewModel {
  const { year, quarter } = parseIsoQuarterKey(input.quarterKey);
  const categoryLookup = new Map(input.categories.map((item) => [item.id, item]));
  const projectLookup = new Map(input.projects.map((item) => [item.id, item]));

  const dstTransitionDays = detectDstTransitionDays(input.byDay);
  let totalFilteredActiveMs = 0;
  let activeDayCount = 0;
  for (const day of input.byDay) {
    totalFilteredActiveMs += day.filteredActiveMs;
    if (day.filteredActiveMs > 0) {
      activeDayCount += 1;
    }
  }

  let maxMonthActiveMs = 0;
  let busiestMonth: QuarterViewModel["busiestMonth"] = null;
  for (const month of input.byMonth) {
    if (month.filteredActiveMs > maxMonthActiveMs) {
      maxMonthActiveMs = month.filteredActiveMs;
      busiestMonth = { monthKey: month.monthKey, filteredActiveMs: month.filteredActiveMs };
    }
  }

  let maxWeekActiveMs = 0;
  let activeWeekCount = 0;
  let busiestWeek: QuarterViewModel["busiestWeek"] = null;
  for (const week of input.byWeek) {
    if (week.filteredActiveMs > 0) {
      activeWeekCount += 1;
      if (week.filteredActiveMs > maxWeekActiveMs) {
        maxWeekActiveMs = week.filteredActiveMs;
        busiestWeek = {
          weekKey: week.weekKey,
          clippedStartDate: week.clippedStartDate,
          clippedEndDate: week.clippedEndDate,
          filteredActiveMs: week.filteredActiveMs,
        };
      }
    }
  }

  const months: QuarterMonthCardModel[] = input.byMonth.map((month, idx) => {
    const categorySegments = buildStackedRollupSegments({
      colorBy: "category",
      filteredActiveMs: month.filteredActiveMs,
      byCategory: month.byCategory,
      byProject: month.byProject,
      categoryLookup,
      projectLookup,
    });
    const projectSegments = buildStackedRollupSegments({
      colorBy: "project",
      filteredActiveMs: month.filteredActiveMs,
      byCategory: month.byCategory,
      byProject: month.byProject,
      categoryLookup,
      projectLookup,
    });
    const segments = input.colorBy === "category" ? categorySegments : projectSegments;
    const prevMonth = idx > 0 ? input.byMonth[idx - 1] : undefined;
    const deltaFromPrevMonthMs =
      prevMonth !== undefined ? month.filteredActiveMs - prevMonth.filteredActiveMs : null;
    const deltaFromPrevMonthPercent =
      prevMonth !== undefined && prevMonth.filteredActiveMs > 0 && deltaFromPrevMonthMs !== null
        ? Math.round((deltaFromPrevMonthMs / prevMonth.filteredActiveMs) * 100)
        : null;

    return {
      monthKey: month.monthKey,
      clippedStartDate: month.clippedStartDate,
      clippedEndDate: month.clippedEndDate,
      dayCount: month.dayCount,
      activeDays: month.activeDays,
      partialDays: month.partialDays,
      missingWatcherDays: month.missingWatcherDays,
      filteredActiveMs: month.filteredActiveMs,
      idleMs: month.idleMs,
      unknownMs: month.unknownMs,
      manualEntryMs: month.manualEntryMs,
      hiddenMs: month.hiddenMs,
      shareRatio: month.shareRatio,
      percent: month.percent,
      intensityRatio: maxMonthActiveMs > 0 ? month.filteredActiveMs / maxMonthActiveMs : 0,
      averageActiveDayMs:
        month.activeDays > 0 ? Math.round(month.filteredActiveMs / month.activeDays) : null,
      deltaFromPrevMonthMs,
      deltaFromPrevMonthPercent,
      hasCoverageGap:
        month.unknownMs > 0 || month.partialDays > 0 || month.missingWatcherDays > 0,
      isBusiestMonth: maxMonthActiveMs > 0 && month.filteredActiveMs === maxMonthActiveMs,
      segments,
      categorySegments,
      projectSegments,
    };
  });

  const weeks: QuarterWeekColumnModel[] = input.byWeek.map((week) => {
    const categorySegments = buildStackedRollupSegments({
      colorBy: "category",
      filteredActiveMs: week.filteredActiveMs,
      byCategory: week.byCategory,
      byProject: week.byProject,
      categoryLookup,
      projectLookup,
    });
    const projectSegments = buildStackedRollupSegments({
      colorBy: "project",
      filteredActiveMs: week.filteredActiveMs,
      byCategory: week.byCategory,
      byProject: week.byProject,
      categoryLookup,
      projectLookup,
    });
    const segments = input.colorBy === "category" ? categorySegments : projectSegments;

    return {
      weekKey: week.weekKey,
      weekStartDate: week.weekStartDate,
      weekEndDate: week.weekEndDate,
      clippedStartDate: week.clippedStartDate,
      clippedEndDate: week.clippedEndDate,
      anchorMonthKey: week.clippedStartDate.slice(0, 7),
      dayCount: week.dayCount,
      activeDays: week.activeDays,
      partialDays: week.partialDays,
      missingWatcherDays: week.missingWatcherDays,
      filteredActiveMs: week.filteredActiveMs,
      idleMs: week.idleMs,
      unknownMs: week.unknownMs,
      manualEntryMs: week.manualEntryMs,
      hiddenMs: week.hiddenMs,
      shareRatio: week.shareRatio,
      percent: week.percent,
      intensityRatio: maxWeekActiveMs > 0 ? week.filteredActiveMs / maxWeekActiveMs : 0,
      averageActiveDayMs:
        week.activeDays > 0 ? Math.round(week.filteredActiveMs / week.activeDays) : null,
      hasCoverageGap: week.unknownMs > 0 || week.partialDays > 0 || week.missingWatcherDays > 0,
      isPeakWeek: maxWeekActiveMs > 0 && week.filteredActiveMs === maxWeekActiveMs,
      segments,
      categorySegments,
      projectSegments,
      dominantSegment: segments[0] ?? null,
    };
  });

  const legend = buildSortedRollupLegend(
    months.map((m) => m.segments),
    totalFilteredActiveMs,
  );

  // Build 3-month allocation shift matrix ordered identically to the quarter legend
  const monthSegmentMaps = months.map((m) => new Map(m.segments.map((seg) => [seg.key, seg])));
  const firstMonth = months[0];
  const lastMonth = months[months.length - 1];
  const canComputeShift =
    months.length >= 2 &&
    firstMonth !== undefined &&
    lastMonth !== undefined &&
    firstMonth.filteredActiveMs > 0 &&
    lastMonth.filteredActiveMs > 0;

  const allocationShift: QuarterAllocationShiftRow[] = legend.map((item) => {
    const byMonth: QuarterAllocationMonthCell[] = months.map((m, idx) => {
      const seg = monthSegmentMaps[idx]?.get(item.key);
      const durationMs = seg?.durationMs ?? 0;
      const shareRatio = m.filteredActiveMs > 0 ? durationMs / m.filteredActiveMs : 0;
      return {
        monthKey: m.monthKey,
        durationMs,
        shareRatio,
        percent: Math.round(shareRatio * 100),
      };
    });
    const firstCell = byMonth[0];
    const lastCell = byMonth[byMonth.length - 1];
    const shiftPoints =
      canComputeShift && firstCell !== undefined && lastCell !== undefined
        ? lastCell.percent - firstCell.percent
        : null;

    return {
      key: item.key,
      id: item.id,
      name: item.name,
      color: item.color,
      isUnassigned: item.isUnassigned,
      totalDurationMs: item.durationMs,
      totalShareRatio: item.shareRatio,
      totalPercent: item.percent,
      byMonth,
      shiftPoints,
    };
  });

  return {
    quarterKey: input.quarterKey,
    year,
    quarter,
    colorBy: input.colorBy,
    totalDays: input.byDay.length,
    totalFilteredActiveMs,
    activeDayCount,
    activeWeekCount,
    averageActiveDayMs:
      activeDayCount > 0 ? Math.round(totalFilteredActiveMs / activeDayCount) : null,
    averageActiveWeekMs:
      activeWeekCount > 0 ? Math.round(totalFilteredActiveMs / activeWeekCount) : null,
    maxMonthActiveMs,
    maxWeekActiveMs,
    busiestMonth,
    busiestWeek,
    dstTransitionDays,
    weeklyAxis: computeNiceDurationAxis(maxWeekActiveMs),
    legend,
    months,
    weeks,
    allocationShift,
  };
}
