import { parseIsoMonthKey } from "./horizons.ts";
import type {
  DailyCoverageState,
  RollupBucketCategorySlice,
  RollupBucketProjectSlice,
  RollupDayBucket,
  RollupWeekBucket,
} from "./longRangeRollup.ts";
import {
  UNASSIGNED_FILTER_VALUE,
  type OrganizationColor,
} from "./organization.ts";
import { parseIsoDateParts } from "./timeZone.ts";

export type RollupColorBy = "category" | "project";

export const MONTH_WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export const MONTH_WEEKDAY_SHORT_LABELS = ["M", "T", "W", "T", "F", "S", "S"] as const;

const STANDARD_LOCAL_DAY_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

export interface MonthCatalogItemLike {
  readonly id: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archivedAt: string | null;
}

export interface StackedRollupSegment {
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly isUnassigned: boolean;
}

export interface MonthCalendarEmptySlot {
  readonly inMonth: false;
  readonly slotKey: string;
  readonly weekdayIndex: number; // 0 = Mon .. 6 = Sun
}

export interface MonthCalendarDayCell {
  readonly inMonth: true;
  readonly slotKey: string;
  readonly weekdayIndex: number; // 0 = Mon .. 6 = Sun
  readonly isWeekend: boolean;
  readonly localDate: string;
  readonly dayOfMonth: number;
  readonly weekKey: string;
  readonly rangeDurationMs: number;
  readonly dstHours: number | null;
  readonly isDstShortDay: boolean;
  readonly isDstLongDay: boolean;
  readonly filteredActiveMs: number;
  readonly totalActiveMs: number;
  readonly observedActiveMs: number;
  readonly manualEntryMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly hiddenMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly intensityRatio: number; // filteredActiveMs / maxDayActiveMs (0 when max === 0)
  readonly isPeakDay: boolean;
  readonly coverageState: DailyCoverageState;
  readonly incomplete: boolean;
  readonly webIncomplete: boolean;
  readonly segments: readonly StackedRollupSegment[];
  readonly categorySegments: readonly StackedRollupSegment[];
  readonly projectSegments: readonly StackedRollupSegment[];
  readonly dominantSegment: StackedRollupSegment | null;
}

export type MonthCalendarSlot = MonthCalendarEmptySlot | MonthCalendarDayCell;

export interface MonthCalendarWeekRow {
  readonly weekKey: string;
  readonly weekStartDate: string;
  readonly weekEndDate: string;
  readonly clippedStartDate: string;
  readonly clippedEndDate: string;
  readonly dayCount: number;
  readonly activeDays: number;
  readonly partialDays: number;
  readonly missingWatcherDays: number;
  readonly filteredActiveMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly intensityRatio: number; // week filteredActiveMs / maxWeekActiveMs
  readonly segments: readonly StackedRollupSegment[];
  readonly cells: readonly MonthCalendarSlot[]; // Always length 7 (Mon..Sun)
}

export interface MonthLegendItem {
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly isUnassigned: boolean;
}

export interface MonthDstTransitionDay {
  readonly localDate: string;
  readonly hours: number;
  readonly kind: "spring-forward" | "fall-back";
}

export interface DurationAxisScale {
  readonly axisMaxMs: number;
  readonly ticksMs: readonly number[];
}

export interface MonthCalendarModel {
  readonly monthKey: string;
  readonly year: number;
  readonly month: number;
  readonly colorBy: RollupColorBy;
  readonly totalDays: number;
  readonly totalFilteredActiveMs: number;
  readonly activeDayCount: number;
  readonly averageActiveDayMs: number | null;
  readonly maxDayActiveMs: number;
  readonly maxWeekActiveMs: number;
  readonly peakDay: { readonly localDate: string; readonly filteredActiveMs: number } | null;
  readonly busiestWeek: {
    readonly weekKey: string;
    readonly clippedStartDate: string;
    readonly clippedEndDate: string;
    readonly filteredActiveMs: number;
  } | null;
  readonly dstTransitionDays: readonly MonthDstTransitionDay[];
  readonly dailyAxis: DurationAxisScale;
  readonly legend: readonly MonthLegendItem[];
  readonly weeks: readonly MonthCalendarWeekRow[];
  readonly days: readonly MonthCalendarDayCell[];
}

export interface BuildMonthCalendarModelInput {
  readonly monthKey: string;
  readonly colorBy: RollupColorBy;
  readonly byDay: readonly RollupDayBucket[];
  readonly byWeek: readonly RollupWeekBucket[];
  readonly categories: readonly MonthCatalogItemLike[];
  readonly projects: readonly MonthCatalogItemLike[];
}

export function getMondayFirstWeekdayIndex(isoDate: string): number {
  const { year, month, day } = parseIsoDateParts(isoDate);
  const utc = new Date(0);
  utc.setUTCFullYear(year, month - 1, day);
  utc.setUTCHours(0, 0, 0, 0);
  return (utc.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
}

/**
 * Computes a clean, human-readable duration axis ceiling and 3 evenly spaced ticks (`0`, mid, max)
 * in round minutes/hours so chart gridlines never show awkward fractional durations.
 */
export function computeNiceDurationAxis(maxDurationMs: number): DurationAxisScale {
  if (!Number.isFinite(maxDurationMs) || maxDurationMs <= 0) {
    return {
      axisMaxMs: 2 * HOUR_MS,
      ticksMs: [0, HOUR_MS, 2 * HOUR_MS],
    };
  }
  const niceCeilingsMs = [
    30 * 60_000,
    HOUR_MS,
    2 * HOUR_MS,
    4 * HOUR_MS,
    6 * HOUR_MS,
    8 * HOUR_MS,
    10 * HOUR_MS,
    12 * HOUR_MS,
    16 * HOUR_MS,
    20 * HOUR_MS,
    24 * HOUR_MS,
    26 * HOUR_MS,
  ];
  for (const ceiling of niceCeilingsMs) {
    if (maxDurationMs <= ceiling) {
      return {
        axisMaxMs: ceiling,
        ticksMs: [0, Math.round(ceiling / 2), ceiling],
      };
    }
  }
  // For multi-day / weekly / monthly totals beyond 26h, round up to a clean 2h / 10h / 20h / 50h multiple
  const hours = maxDurationMs / HOUR_MS;
  const stepHours =
    hours <= 40 ? 4 : hours <= 100 ? 10 : hours <= 240 ? 20 : hours <= 600 ? 50 : 100;
  const axisMaxHours = Math.ceil(hours / stepHours) * stepHours;
  const axisMaxMs = axisMaxHours * HOUR_MS;
  return {
    axisMaxMs,
    ticksMs: [0, Math.round(axisMaxMs / 2), axisMaxMs],
  };
}

function mapSlicesToSegments<
  TSlice extends { readonly filterValue: string; readonly durationMs: number },
>(
  slices: readonly TSlice[],
  filteredActiveMs: number,
  getId: (slice: TSlice) => string | null,
  lookup: ReadonlyMap<string, MonthCatalogItemLike>,
): readonly StackedRollupSegment[] {
  return slices.map((slice) => {
    const id = getId(slice);
    const catalog = id !== null ? lookup.get(id) : undefined;
    const isUnassigned = id === null || slice.filterValue === UNASSIGNED_FILTER_VALUE;
    const shareRatio = filteredActiveMs > 0 ? slice.durationMs / filteredActiveMs : 0;
    return {
      key: slice.filterValue,
      id,
      name: isUnassigned ? "Unassigned" : (catalog?.name ?? slice.filterValue),
      color: isUnassigned ? "slate" : (catalog?.color ?? "slate"),
      durationMs: slice.durationMs,
      shareRatio,
      percent: Math.round(shareRatio * 100),
      isUnassigned,
    };
  });
}

/**
 * Resolves exact proportional stacked segments for a bucket's category or project slices,
 * preserving exact millisecond conservation (`sum(segments.durationMs) === filteredActiveMs`).
 */
export function buildStackedRollupSegments(params: {
  readonly colorBy: RollupColorBy;
  readonly filteredActiveMs: number;
  readonly byCategory: readonly RollupBucketCategorySlice[];
  readonly byProject: readonly RollupBucketProjectSlice[];
  readonly categoryLookup: ReadonlyMap<string, MonthCatalogItemLike>;
  readonly projectLookup: ReadonlyMap<string, MonthCatalogItemLike>;
}): readonly StackedRollupSegment[] {
  const { colorBy, filteredActiveMs, byCategory, byProject, categoryLookup, projectLookup } =
    params;

  if (colorBy === "category") {
    return mapSlicesToSegments(byCategory, filteredActiveMs, (s) => s.categoryId, categoryLookup);
  }
  return mapSlicesToSegments(byProject, filteredActiveMs, (s) => s.projectId, projectLookup);
}

/**
 * Detects local calendar days whose elapsed duration differs from 24 hours (e.g. 23h, 23.5h,
 * 24.5h, 25h DST transitions) and returns them in chronological order.
 */
export function detectDstTransitionDays(
  days: readonly { readonly localDate: string; readonly rangeDurationMs: number }[],
): readonly MonthDstTransitionDay[] {
  const result: MonthDstTransitionDay[] = [];
  for (const day of days) {
    if (day.rangeDurationMs !== STANDARD_LOCAL_DAY_MS) {
      result.push({
        localDate: day.localDate,
        hours: Math.round((day.rangeDurationMs / HOUR_MS) * 10) / 10,
        kind: day.rangeDurationMs < STANDARD_LOCAL_DAY_MS ? "spring-forward" : "fall-back",
      });
    }
  }
  return result;
}

/**
 * Aggregates stacked segments across buckets into a sorted legend (descending duration,
 * Unassigned placed last) conserving exact `totalFilteredActiveMs`.
 */
export function buildSortedRollupLegend(
  segmentLists: readonly (readonly StackedRollupSegment[])[],
  totalFilteredActiveMs: number,
): readonly MonthLegendItem[] {
  const totals = new Map<
    string,
    {
      readonly key: string;
      readonly id: string | null;
      readonly name: string;
      readonly color: OrganizationColor;
      readonly isUnassigned: boolean;
      durationMs: number;
    }
  >();

  for (const segments of segmentLists) {
    for (const seg of segments) {
      const existing = totals.get(seg.key);
      if (existing !== undefined) {
        existing.durationMs += seg.durationMs;
      } else {
        totals.set(seg.key, {
          key: seg.key,
          id: seg.id,
          name: seg.name,
          color: seg.color,
          isUnassigned: seg.isUnassigned,
          durationMs: seg.durationMs,
        });
      }
    }
  }

  return [...totals.values()]
    .sort((a, b) => {
      if (a.isUnassigned !== b.isUnassigned) {
        return a.isUnassigned ? 1 : -1;
      }
      if (b.durationMs !== a.durationMs) {
        return b.durationMs - a.durationMs;
      }
      return a.name.localeCompare(b.name);
    })
    .map((entry) => {
      const shareRatio = totalFilteredActiveMs > 0 ? entry.durationMs / totalFilteredActiveMs : 0;
      return {
        key: entry.key,
        id: entry.id,
        name: entry.name,
        color: entry.color,
        durationMs: entry.durationMs,
        shareRatio,
        percent: Math.round(shareRatio * 100),
        isUnassigned: entry.isUnassigned,
      };
    });
}

/**
 * Pure Monthly calendar grid and stacked breakdown model.
 * Aligns any 28-31 day calendar month onto Monday-Sunday rows paired with clipped weekly subtotals,
 * preserving exact millisecond conservation across days, weeks, and stacked segments.
 */
export function buildMonthCalendarModel(input: BuildMonthCalendarModelInput): MonthCalendarModel {
  const { year, month } = parseIsoMonthKey(input.monthKey);
  const categoryLookup = new Map(input.categories.map((item) => [item.id, item]));
  const projectLookup = new Map(input.projects.map((item) => [item.id, item]));

  let totalFilteredActiveMs = 0;
  let activeDayCount = 0;
  let maxDayActiveMs = 0;
  let peakDay: { readonly localDate: string; readonly filteredActiveMs: number } | null = null;

  for (const day of input.byDay) {
    totalFilteredActiveMs += day.filteredActiveMs;
    if (day.filteredActiveMs > 0) {
      activeDayCount += 1;
      if (day.filteredActiveMs > maxDayActiveMs) {
        maxDayActiveMs = day.filteredActiveMs;
        peakDay = { localDate: day.localDate, filteredActiveMs: day.filteredActiveMs };
      }
    }
  }
  const dstTransitionDays = detectDstTransitionDays(input.byDay);

  let maxWeekActiveMs = 0;
  let busiestWeek: MonthCalendarModel["busiestWeek"] = null;
  for (const week of input.byWeek) {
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

  const orderedDays: MonthCalendarDayCell[] = [];

  for (const day of input.byDay) {
    const weekdayIndex = getMondayFirstWeekdayIndex(day.localDate);
    const { day: dayOfMonth } = parseIsoDateParts(day.localDate);
    const categorySegments = buildStackedRollupSegments({
      colorBy: "category",
      filteredActiveMs: day.filteredActiveMs,
      byCategory: day.byCategory,
      byProject: day.byProject,
      categoryLookup,
      projectLookup,
    });
    const projectSegments = buildStackedRollupSegments({
      colorBy: "project",
      filteredActiveMs: day.filteredActiveMs,
      byCategory: day.byCategory,
      byProject: day.byProject,
      categoryLookup,
      projectLookup,
    });
    const activeSegments = input.colorBy === "category" ? categorySegments : projectSegments;

    const cell: MonthCalendarDayCell = {
      inMonth: true,
      slotKey: day.localDate,
      weekdayIndex,
      isWeekend: weekdayIndex >= 5,
      localDate: day.localDate,
      dayOfMonth,
      weekKey: day.weekKey,
      rangeDurationMs: day.rangeDurationMs,
      dstHours:
        day.rangeDurationMs !== STANDARD_LOCAL_DAY_MS
          ? Math.round((day.rangeDurationMs / HOUR_MS) * 10) / 10
          : null,
      isDstShortDay: day.rangeDurationMs < STANDARD_LOCAL_DAY_MS,
      isDstLongDay: day.rangeDurationMs > STANDARD_LOCAL_DAY_MS,
      filteredActiveMs: day.filteredActiveMs,
      totalActiveMs: day.totalActiveMs,
      observedActiveMs: day.observedActiveMs,
      manualEntryMs: day.manualEntryMs,
      idleMs: day.idleMs,
      unknownMs: day.unknownMs,
      hiddenMs: day.hiddenMs,
      shareRatio: day.shareRatio,
      percent: day.percent,
      intensityRatio: maxDayActiveMs > 0 ? day.filteredActiveMs / maxDayActiveMs : 0,
      isPeakDay: maxDayActiveMs > 0 && day.filteredActiveMs === maxDayActiveMs,
      coverageState: day.coverageState,
      incomplete: day.incomplete,
      webIncomplete: day.webIncomplete,
      segments: activeSegments,
      categorySegments,
      projectSegments,
      dominantSegment: activeSegments[0] ?? null,
    };

    orderedDays.push(cell);
  }

  // Group in-month days into Monday-Sunday rows aligned with rollup.byWeek
  const daysByWeekKey = new Map<string, MonthCalendarDayCell[]>();
  for (const dayCell of orderedDays) {
    const existing = daysByWeekKey.get(dayCell.weekKey);
    if (existing !== undefined) {
      existing.push(dayCell);
    } else {
      daysByWeekKey.set(dayCell.weekKey, [dayCell]);
    }
  }

  const weeks: MonthCalendarWeekRow[] = input.byWeek.map((week) => {
    const weekDayCells = daysByWeekKey.get(week.weekKey) ?? [];
    const byWeekday = new Map<number, MonthCalendarDayCell>();
    for (const dayCell of weekDayCells) {
      byWeekday.set(dayCell.weekdayIndex, dayCell);
    }

    const cells: MonthCalendarSlot[] = Array.from({ length: 7 }, (_, weekdayIndex) => {
      const matched = byWeekday.get(weekdayIndex);
      if (matched !== undefined) {
        return matched;
      }
      return {
        inMonth: false,
        slotKey: `${week.weekKey}:pad:${String(weekdayIndex)}`,
        weekdayIndex,
      };
    });

    const weekSegments = buildStackedRollupSegments({
      colorBy: input.colorBy,
      filteredActiveMs: week.filteredActiveMs,
      byCategory: week.byCategory,
      byProject: week.byProject,
      categoryLookup,
      projectLookup,
    });

    return {
      weekKey: week.weekKey,
      weekStartDate: week.weekStartDate,
      weekEndDate: week.weekEndDate,
      clippedStartDate: week.clippedStartDate,
      clippedEndDate: week.clippedEndDate,
      dayCount: week.dayCount,
      activeDays: week.activeDays,
      partialDays: week.partialDays,
      missingWatcherDays: week.missingWatcherDays,
      filteredActiveMs: week.filteredActiveMs,
      shareRatio: week.shareRatio,
      percent: week.percent,
      intensityRatio: maxWeekActiveMs > 0 ? week.filteredActiveMs / maxWeekActiveMs : 0,
      segments: weekSegments,
      cells,
    };
  });

  const legend = buildSortedRollupLegend(
    orderedDays.map((day) => day.segments),
    totalFilteredActiveMs,
  );

  return {
    monthKey: input.monthKey,
    year,
    month,
    colorBy: input.colorBy,
    totalDays: orderedDays.length,
    totalFilteredActiveMs,
    activeDayCount,
    averageActiveDayMs: activeDayCount > 0 ? Math.round(totalFilteredActiveMs / activeDayCount) : null,
    maxDayActiveMs,
    maxWeekActiveMs,
    peakDay,
    busiestWeek,
    dstTransitionDays,
    dailyAxis: computeNiceDurationAxis(maxDayActiveMs),
    legend,
    weeks,
    days: orderedDays,
  };
}
