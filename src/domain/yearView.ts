import {
  formatIsoQuarterKey,
  getQuarterForMonth,
  isLeapYear,
  parseIsoYearKey,
} from "./horizons.ts";
import type {
  DailyCoverageState,
  RollupBucketCategorySlice,
  RollupBucketProjectSlice,
  RollupDayBucket,
  RollupMonthBucket,
} from "./longRangeRollup.ts";
import {
  buildSortedRollupLegend,
  buildStackedRollupSegments,
  computeNiceDurationAxis,
  detectDstTransitionDays,
  getMondayFirstWeekdayIndex,
  type DurationAxisScale,
  type MonthCatalogItemLike,
  type MonthDstTransitionDay,
  type MonthLegendItem,
  type RollupColorBy,
  type StackedRollupSegment,
} from "./monthView.ts";

export const YEAR_MONTH_SHORT_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export type AnnualHeatmapIntensityLevel = 0 | 1 | 2 | 3 | 4;

export interface YearQuarterCardModel {
  readonly quarterKey: string;
  readonly quarter: 1 | 2 | 3 | 4;
  readonly label: string;
  readonly startDate: string;
  readonly endDate: string;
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
  readonly deltaFromPrevQuarterMs: number | null;
  readonly deltaFromPrevQuarterPercent: number | null;
  readonly hasCoverageGap: boolean;
  readonly isBusiestQuarter: boolean;
  readonly segments: readonly StackedRollupSegment[];
  readonly categorySegments: readonly StackedRollupSegment[];
  readonly projectSegments: readonly StackedRollupSegment[];
}

export interface YearMonthColumnModel {
  readonly monthKey: string;
  readonly monthIndex: number; // 0..11
  readonly shortLabel: string;
  readonly quarterKey: string;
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
  readonly hasCoverageGap: boolean;
  readonly isBusiestMonth: boolean;
  readonly segments: readonly StackedRollupSegment[];
  readonly categorySegments: readonly StackedRollupSegment[];
  readonly projectSegments: readonly StackedRollupSegment[];
  readonly dominantSegment: StackedRollupSegment | null;
}

export interface YearHeatmapEmptySlot {
  readonly inYear: false;
  readonly slotKey: string;
  readonly weekdayIndex: number; // 0=Mon .. 6=Sun
}

export interface YearHeatmapDayCell {
  readonly inYear: true;
  readonly slotKey: string;
  readonly columnIndex: number;
  readonly weekdayIndex: number; // 0=Mon .. 6=Sun
  readonly localDate: string;
  readonly monthKey: string;
  readonly quarterKey: string;
  readonly weekKey: string;
  readonly filteredActiveMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly manualEntryMs: number;
  readonly hiddenMs: number;
  readonly coverageState: DailyCoverageState;
  readonly incomplete: boolean;
  readonly hasCoverageGap: boolean;
  readonly intensityLevel: AnnualHeatmapIntensityLevel;
}

export type YearHeatmapSlot = YearHeatmapEmptySlot | YearHeatmapDayCell;

export interface YearHeatmapColumn {
  readonly columnIndex: number;
  readonly cells: readonly YearHeatmapSlot[]; // Always length 7 (Mon..Sun)
}

export interface YearHeatmapMonthMarker {
  readonly monthKey: string;
  readonly shortLabel: string;
  readonly columnIndex: number;
}

export interface YearViewModel {
  readonly yearKey: string;
  readonly year: number;
  readonly isLeapYear: boolean;
  readonly colorBy: RollupColorBy;
  readonly totalDays: number;
  readonly totalFilteredActiveMs: number;
  readonly activeDayCount: number;
  readonly activeMonthCount: number;
  readonly averageActiveDayMs: number | null;
  readonly averageActiveMonthMs: number | null;
  readonly longestActiveStreakDays: number;
  readonly maxDayActiveMs: number;
  readonly maxMonthActiveMs: number;
  readonly maxQuarterActiveMs: number;
  readonly busiestQuarter: { readonly quarterKey: string; readonly filteredActiveMs: number } | null;
  readonly busiestMonth: { readonly monthKey: string; readonly filteredActiveMs: number } | null;
  readonly peakDay: { readonly localDate: string; readonly filteredActiveMs: number } | null;
  readonly dstTransitionDays: readonly MonthDstTransitionDay[];
  readonly monthlyAxis: DurationAxisScale;
  readonly legend: readonly MonthLegendItem[];
  readonly quarters: readonly YearQuarterCardModel[];
  readonly months: readonly YearMonthColumnModel[];
  readonly heatmapColumns: readonly YearHeatmapColumn[];
  readonly heatmapDays: readonly YearHeatmapDayCell[];
  readonly monthMarkers: readonly YearHeatmapMonthMarker[];
}

export interface BuildYearViewModelInput {
  readonly yearKey: string;
  readonly colorBy: RollupColorBy;
  readonly byDay: readonly RollupDayBucket[];
  readonly byMonth: readonly RollupMonthBucket[];
  readonly categories: readonly MonthCatalogItemLike[];
  readonly projects: readonly MonthCatalogItemLike[];
}

function computeIntensityLevel(
  filteredActiveMs: number,
  maxDayActiveMs: number,
): AnnualHeatmapIntensityLevel {
  if (filteredActiveMs <= 0 || maxDayActiveMs <= 0) {
    return 0;
  }
  const ratio = filteredActiveMs / maxDayActiveMs;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function mergeKeyedSlices<
  TSlice extends { readonly filterValue: string; readonly durationMs: number },
>(
  months: readonly RollupMonthBucket[],
  selectSlices: (month: RollupMonthBucket) => readonly TSlice[],
  rebuild: (template: TSlice, durationMs: number) => TSlice,
): TSlice[] {
  const map = new Map<string, { readonly template: TSlice; durationMs: number }>();
  for (const m of months) {
    for (const s of selectSlices(m)) {
      const existing = map.get(s.filterValue);
      if (existing !== undefined) {
        existing.durationMs += s.durationMs;
      } else {
        map.set(s.filterValue, { template: s, durationMs: s.durationMs });
      }
    }
  }
  return [...map.entries()]
    .sort((a, b) => b[1].durationMs - a[1].durationMs || a[0].localeCompare(b[0]))
    .map(([, entry]) => rebuild(entry.template, entry.durationMs));
}

/**
 * Pure Yearly analytics model: 4 quarterly cards, 12 monthly stacked columns,
 * and a 52/53/54-column Monday-Sunday annual activity heatmap conserving exact milliseconds.
 */
export function buildYearViewModel(input: BuildYearViewModelInput): YearViewModel {
  const { year } = parseIsoYearKey(input.yearKey);
  const categoryLookup = new Map(input.categories.map((item) => [item.id, item]));
  const projectLookup = new Map(input.projects.map((item) => [item.id, item]));
  const dstTransitionDays = detectDstTransitionDays(input.byDay);

  let totalFilteredActiveMs = 0;
  let activeDayCount = 0;
  let maxDayActiveMs = 0;
  let peakDay: YearViewModel["peakDay"] = null;
  let currentStreak = 0;
  let longestActiveStreakDays = 0;

  for (const day of input.byDay) {
    totalFilteredActiveMs += day.filteredActiveMs;
    if (day.filteredActiveMs > 0) {
      activeDayCount += 1;
      currentStreak += 1;
      if (currentStreak > longestActiveStreakDays) {
        longestActiveStreakDays = currentStreak;
      }
      if (day.filteredActiveMs > maxDayActiveMs) {
        maxDayActiveMs = day.filteredActiveMs;
        peakDay = { localDate: day.localDate, filteredActiveMs: day.filteredActiveMs };
      }
    } else {
      currentStreak = 0;
    }
  }

  // 12-month stacked trend models
  let maxMonthActiveMs = 0;
  let activeMonthCount = 0;
  let busiestMonth: YearViewModel["busiestMonth"] = null;
  for (const month of input.byMonth) {
    if (month.filteredActiveMs > 0) {
      activeMonthCount += 1;
      if (month.filteredActiveMs > maxMonthActiveMs) {
        maxMonthActiveMs = month.filteredActiveMs;
        busiestMonth = { monthKey: month.monthKey, filteredActiveMs: month.filteredActiveMs };
      }
    }
  }

  const months: YearMonthColumnModel[] = input.byMonth.map((month, idx) => {
    const monthNum = Number(month.monthKey.slice(5, 7));
    const monthIndex = Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12 ? monthNum - 1 : idx;
    const quarter = getQuarterForMonth(monthIndex + 1);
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

    return {
      monthKey: month.monthKey,
      monthIndex,
      shortLabel: YEAR_MONTH_SHORT_LABELS[monthIndex] ?? month.monthKey.slice(5),
      quarterKey: formatIsoQuarterKey(year, quarter),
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
      hasCoverageGap:
        month.unknownMs > 0 || month.partialDays > 0 || month.missingWatcherDays > 0,
      isBusiestMonth: maxMonthActiveMs > 0 && month.filteredActiveMs === maxMonthActiveMs,
      segments,
      categorySegments,
      projectSegments,
      dominantSegment: segments[0] ?? null,
    };
  });

  // 4-quarter overview cards grouped explicitly by each month's calendar quarter
  const monthsByQuarter = new Map<1 | 2 | 3 | 4, RollupMonthBucket[]>([
    [1, []],
    [2, []],
    [3, []],
    [4, []],
  ]);
  for (const m of input.byMonth) {
    const monthNum = Number(m.monthKey.slice(5, 7));
    if (Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12) {
      monthsByQuarter.get(getQuarterForMonth(monthNum))?.push(m);
    }
  }

  const rawQuarters = ([1, 2, 3, 4] as const).map((q) => {
    const qMonths = monthsByQuarter.get(q) ?? [];
    const filteredActiveMs = qMonths.reduce((s, m) => s + m.filteredActiveMs, 0);
    const idleMs = qMonths.reduce((s, m) => s + m.idleMs, 0);
    const unknownMs = qMonths.reduce((s, m) => s + m.unknownMs, 0);
    const manualEntryMs = qMonths.reduce((s, m) => s + m.manualEntryMs, 0);
    const hiddenMs = qMonths.reduce((s, m) => s + m.hiddenMs, 0);
    const dayCount = qMonths.reduce((s, m) => s + m.dayCount, 0);
    const activeDays = qMonths.reduce((s, m) => s + m.activeDays, 0);
    const partialDays = qMonths.reduce((s, m) => s + m.partialDays, 0);
    const missingWatcherDays = qMonths.reduce((s, m) => s + m.missingWatcherDays, 0);
    const byCategory: RollupBucketCategorySlice[] = mergeKeyedSlices(
      qMonths,
      (m) => m.byCategory,
      (tpl, durationMs) => ({ ...tpl, durationMs }),
    );
    const byProject: RollupBucketProjectSlice[] = mergeKeyedSlices(
      qMonths,
      (m) => m.byProject,
      (tpl, durationMs) => ({ ...tpl, durationMs }),
    );
    return {
      quarter: q,
      quarterKey: formatIsoQuarterKey(year, q),
      label: `Q${String(q)}`,
      startDate: qMonths[0]?.clippedStartDate ?? "",
      endDate: qMonths[qMonths.length - 1]?.clippedEndDate ?? "",
      dayCount,
      activeDays,
      partialDays,
      missingWatcherDays,
      filteredActiveMs,
      idleMs,
      unknownMs,
      manualEntryMs,
      hiddenMs,
      byCategory,
      byProject,
    };
  });

  let maxQuarterActiveMs = 0;
  let busiestQuarter: YearViewModel["busiestQuarter"] = null;
  for (const rq of rawQuarters) {
    if (rq.filteredActiveMs > maxQuarterActiveMs) {
      maxQuarterActiveMs = rq.filteredActiveMs;
      busiestQuarter = { quarterKey: rq.quarterKey, filteredActiveMs: rq.filteredActiveMs };
    }
  }

  const quarters: YearQuarterCardModel[] = rawQuarters.map((rq, idx) => {
    const categorySegments = buildStackedRollupSegments({
      colorBy: "category",
      filteredActiveMs: rq.filteredActiveMs,
      byCategory: rq.byCategory,
      byProject: rq.byProject,
      categoryLookup,
      projectLookup,
    });
    const projectSegments = buildStackedRollupSegments({
      colorBy: "project",
      filteredActiveMs: rq.filteredActiveMs,
      byCategory: rq.byCategory,
      byProject: rq.byProject,
      categoryLookup,
      projectLookup,
    });
    const segments = input.colorBy === "category" ? categorySegments : projectSegments;
    const shareRatio = totalFilteredActiveMs > 0 ? rq.filteredActiveMs / totalFilteredActiveMs : 0;
    const prev = idx > 0 ? rawQuarters[idx - 1] : undefined;
    const deltaFromPrevQuarterMs =
      prev !== undefined ? rq.filteredActiveMs - prev.filteredActiveMs : null;
    const deltaFromPrevQuarterPercent =
      prev !== undefined && prev.filteredActiveMs > 0 && deltaFromPrevQuarterMs !== null
        ? Math.round((deltaFromPrevQuarterMs / prev.filteredActiveMs) * 100)
        : null;

    return {
      quarterKey: rq.quarterKey,
      quarter: rq.quarter,
      label: rq.label,
      startDate: rq.startDate,
      endDate: rq.endDate,
      dayCount: rq.dayCount,
      activeDays: rq.activeDays,
      partialDays: rq.partialDays,
      missingWatcherDays: rq.missingWatcherDays,
      filteredActiveMs: rq.filteredActiveMs,
      idleMs: rq.idleMs,
      unknownMs: rq.unknownMs,
      manualEntryMs: rq.manualEntryMs,
      hiddenMs: rq.hiddenMs,
      shareRatio,
      percent: Math.round(shareRatio * 100),
      intensityRatio: maxQuarterActiveMs > 0 ? rq.filteredActiveMs / maxQuarterActiveMs : 0,
      deltaFromPrevQuarterMs,
      deltaFromPrevQuarterPercent,
      hasCoverageGap: rq.unknownMs > 0 || rq.partialDays > 0 || rq.missingWatcherDays > 0,
      isBusiestQuarter: maxQuarterActiveMs > 0 && rq.filteredActiveMs === maxQuarterActiveMs,
      segments,
      categorySegments,
      projectSegments,
    };
  });

  // 52/53/54-column Monday-Sunday annual activity heatmap
  const heatmapColumns: YearHeatmapColumn[] = [];
  const heatmapDays: YearHeatmapDayCell[] = [];
  const monthMarkers: YearHeatmapMonthMarker[] = [];
  const seenMonths = new Set<string>();

  let currentColCells: (YearHeatmapDayCell | null)[] = Array.from({ length: 7 }, () => null);
  let colIndex = 0;

  const flushColumn = () => {
    const idx = colIndex;
    heatmapColumns.push({
      columnIndex: idx,
      cells: currentColCells.map((cell, weekdayIndex) =>
        cell !== null
          ? cell
          : {
              inYear: false,
              slotKey: `pad:${String(idx)}:${String(weekdayIndex)}`,
              weekdayIndex,
            },
      ),
    });
    colIndex += 1;
    currentColCells = Array.from({ length: 7 }, () => null);
  };

  for (let i = 0; i < input.byDay.length; i += 1) {
    const day = input.byDay[i];
    if (day === undefined) continue;
    const weekdayIndex = getMondayFirstWeekdayIndex(day.localDate);
    if (i > 0 && weekdayIndex === 0) {
      flushColumn();
    }
    const monthNum = Number(day.monthKey.slice(5, 7));
    const quarter = getQuarterForMonth(
      Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12 ? monthNum : 1,
    );
    if (!seenMonths.has(day.monthKey)) {
      seenMonths.add(day.monthKey);
      monthMarkers.push({
        monthKey: day.monthKey,
        shortLabel: YEAR_MONTH_SHORT_LABELS[monthNum - 1] ?? day.monthKey.slice(5),
        columnIndex: colIndex,
      });
    }

    const cell: YearHeatmapDayCell = {
      inYear: true,
      slotKey: day.localDate,
      columnIndex: colIndex,
      weekdayIndex,
      localDate: day.localDate,
      monthKey: day.monthKey,
      quarterKey: formatIsoQuarterKey(year, quarter),
      weekKey: day.weekKey,
      filteredActiveMs: day.filteredActiveMs,
      idleMs: day.idleMs,
      unknownMs: day.unknownMs,
      manualEntryMs: day.manualEntryMs,
      hiddenMs: day.hiddenMs,
      coverageState: day.coverageState,
      incomplete: day.incomplete,
      hasCoverageGap:
        day.unknownMs > 0 ||
        day.incomplete ||
        day.coverageState === "partial" ||
        day.coverageState === "missing-watcher",
      intensityLevel: computeIntensityLevel(day.filteredActiveMs, maxDayActiveMs),
    };
    currentColCells[weekdayIndex] = cell;
    heatmapDays.push(cell);
  }
  if (input.byDay.length > 0) {
    flushColumn();
  }

  const legend = buildSortedRollupLegend(
    months.map((m) => m.segments),
    totalFilteredActiveMs,
  );

  return {
    yearKey: input.yearKey,
    year,
    isLeapYear: isLeapYear(year),
    colorBy: input.colorBy,
    totalDays: input.byDay.length,
    totalFilteredActiveMs,
    activeDayCount,
    activeMonthCount,
    averageActiveDayMs:
      activeDayCount > 0 ? Math.round(totalFilteredActiveMs / activeDayCount) : null,
    averageActiveMonthMs:
      activeMonthCount > 0 ? Math.round(totalFilteredActiveMs / activeMonthCount) : null,
    longestActiveStreakDays,
    maxDayActiveMs,
    maxMonthActiveMs,
    maxQuarterActiveMs,
    busiestQuarter,
    busiestMonth,
    peakDay,
    dstTransitionDays,
    monthlyAxis: computeNiceDurationAxis(maxMonthActiveMs),
    legend,
    quarters,
    months,
    heatmapColumns,
    heatmapDays,
    monthMarkers,
  };
}
