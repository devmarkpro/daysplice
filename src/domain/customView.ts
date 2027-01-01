import { formatDurationMs } from "./format.ts";
import {
  MAX_LONG_RANGE_DAYS,
  countInclusiveCalendarDays,
  formatIsoMonthKey,
  getDaysInMonth,
  getQuarterKeyForDate,
  selectAdaptiveRollupGranularity,
  stepIsoMonthKey,
  type RollupBucketGranularity,
} from "./horizons.ts";
import type {
  RollupBucketCategorySlice,
  RollupBucketProjectSlice,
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
import { UNASSIGNED_FILTER_VALUE, type TimelineOrganizationFilter } from "./organization.ts";
import {
  REPORT_CSV_MIME_TYPE,
  REPORT_CSV_UTF8_BOM,
  escapeCsvTextCell,
} from "./reportCsv.ts";
import { MAX_REPORT_RANGE_MS, type ReportBasis } from "./reports.ts";
import { addCalendarDays, parseIsoDateParts } from "./timeZone.ts";

export type CustomRangeTier = "short" | "medium" | "long";
export type CustomRangePresetId =
  | "last-7d"
  | "last-14d"
  | "last-30d"
  | "last-90d"
  | "prev-month"
  | "ytd";

export const CUSTOM_SHORT_MAX_DAYS = 35;
export const CUSTOM_MEDIUM_MAX_DAYS = 120;
export const CUSTOM_REPORTS_MAX_DAYS = 14;

const MIN_SAFE_ROLLUP_DATE = "0002-01-01";
const MAX_SAFE_ROLLUP_DATE = "9998-12-31";
const MIN_MONTHLY_AXIS_MS = 2 * 60 * 60_000;

export interface CustomRangePreset {
  readonly id: CustomRangePresetId;
  readonly label: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly dayCount: number;
  readonly tier: CustomRangeTier;
  readonly recommendedGranularity: RollupBucketGranularity;
}

export interface CustomBucketColumnModel {
  readonly key: string;
  readonly granularity: RollupBucketGranularity;
  readonly startDate: string;
  readonly endDate: string;
  readonly anchorDayDate: string;
  readonly anchorMonthKey: string;
  readonly anchorQuarterKey: string;
  readonly dayCount: number;
  readonly activeDays: number;
  readonly partialDays: number;
  readonly missingWatcherDays: number;
  readonly webIncompleteDays: number;
  readonly coverageState: RollupDayBucket["coverageState"] | null;
  readonly filteredActiveMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly manualEntryMs: number;
  readonly hiddenMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly intensityRatio: number;
  readonly hasCoverageGap: boolean;
  readonly isPeakBucket: boolean;
  readonly segments: readonly StackedRollupSegment[];
  readonly categorySegments: readonly StackedRollupSegment[];
  readonly projectSegments: readonly StackedRollupSegment[];
  readonly dominantSegment: StackedRollupSegment | null;
}

export interface CustomGranularitySeries {
  readonly granularity: RollupBucketGranularity;
  readonly buckets: readonly CustomBucketColumnModel[];
  readonly axis: DurationAxisScale;
  readonly maxBucketActiveMs: number;
  readonly activeBucketCount: number;
  readonly averageActiveBucketMs: number | null;
  readonly peakBucket: { readonly key: string; readonly filteredActiveMs: number } | null;
  readonly hasCoverageGap: boolean;
}

export interface BuildCustomViewModelInput {
  readonly startDate: string;
  readonly endDate: string;
  readonly colorBy: RollupColorBy;
  readonly byDay: readonly RollupDayBucket[];
  readonly byWeek: readonly RollupWeekBucket[];
  readonly byMonth: readonly RollupMonthBucket[];
  readonly categories: readonly MonthCatalogItemLike[];
  readonly projects: readonly MonthCatalogItemLike[];
}

export interface CustomViewModel {
  readonly startDate: string;
  readonly endDate: string;
  readonly dayCount: number;
  readonly tier: CustomRangeTier;
  readonly recommendedGranularity: RollupBucketGranularity;
  readonly totalRangeMs: number;
  readonly canOpenInReports: boolean;
  readonly reportsUnavailableReason: string | null;
  readonly isSingleDay: boolean;
  readonly crossesCalendarYear: boolean;
  readonly containsLeapDay: boolean;
  readonly colorBy: RollupColorBy;
  readonly totalFilteredActiveMs: number;
  readonly activeDayCount: number;
  readonly averageActiveDayMs: number | null;
  readonly longestActiveStreakDays: number;
  readonly dstTransitionDays: readonly MonthDstTransitionDay[];
  readonly legend: readonly MonthLegendItem[];
  readonly seriesByGranularity: Readonly<Record<RollupBucketGranularity, CustomGranularitySeries>>;
}

export const ROLLUP_CSV_COLUMNS = [
  "record_type",
  "granularity",
  "basis",
  "reporting_time_zone",
  "range_start",
  "range_end",
  "coverage_state",
  "device_id",
  "filter_project",
  "filter_category",
  "bucket_key",
  "bucket_start",
  "bucket_end",
  "day_count",
  "active_days",
  "active_duration_ms",
  "active_duration_minutes",
  "active_duration_formatted",
  "share_percent",
  "idle_duration_ms",
  "unknown_duration_ms",
  "bucket_coverage",
] as const;

export interface SerializeRollupCsvInput {
  readonly granularity: RollupBucketGranularity;
  readonly basis: ReportBasis;
  readonly reportingTimeZone: string;
  readonly deviceId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly coverageSummary: string;
  readonly filter: TimelineOrganizationFilter;
  readonly categories: readonly MonthCatalogItemLike[];
  readonly projects: readonly MonthCatalogItemLike[];
  readonly buckets: readonly CustomBucketColumnModel[];
  readonly includeUtf8Bom?: boolean;
}

export interface SerializedRollupCsv {
  readonly filename: string;
  readonly mimeType: typeof REPORT_CSV_MIME_TYPE;
  readonly content: string;
  readonly rowCount: number;
  readonly totalActiveMs: number;
  readonly isEmpty: boolean;
}

export function classifyCustomRangeTier(dayCount: number): CustomRangeTier {
  if (!Number.isInteger(dayCount) || dayCount < 1) {
    throw new RangeError(`Expected a positive integer dayCount. Received: ${String(dayCount)}.`);
  }
  if (dayCount <= CUSTOM_SHORT_MAX_DAYS) {
    return "short";
  }
  if (dayCount <= CUSTOM_MEDIUM_MAX_DAYS) {
    return "medium";
  }
  return "long";
}

function clampSafeDate(isoDate: string): string {
  if (isoDate < MIN_SAFE_ROLLUP_DATE) return MIN_SAFE_ROLLUP_DATE;
  if (isoDate > MAX_SAFE_ROLLUP_DATE) return MAX_SAFE_ROLLUP_DATE;
  return isoDate;
}

function makePreset(
  id: CustomRangePresetId,
  label: string,
  rawStartDate: string,
  rawEndDate: string,
): CustomRangePreset {
  const endDate = clampSafeDate(rawEndDate);
  let startDate = clampSafeDate(rawStartDate);
  if (startDate > endDate) {
    startDate = endDate;
  }
  let dayCount = countInclusiveCalendarDays(startDate, endDate);
  if (dayCount > MAX_LONG_RANGE_DAYS) {
    startDate = clampSafeDate(addCalendarDays(endDate, -(MAX_LONG_RANGE_DAYS - 1)));
    dayCount = countInclusiveCalendarDays(startDate, endDate);
  }
  return {
    id,
    label,
    startDate,
    endDate,
    dayCount,
    tier: classifyCustomRangeTier(dayCount),
    recommendedGranularity: selectAdaptiveRollupGranularity(dayCount),
  };
}

/**
 * Computes keyboard-accessible custom range presets anchored to a local date in the reporting
 * timezone, clamped to safe rollup years (`0002..9998`) and `<= 366` calendar days.
 */
export function computeCustomRangePresets(anchorIsoDate: string): CustomRangePreset[] {
  const anchor = clampSafeDate(anchorIsoDate);
  const { year, month } = parseIsoDateParts(anchor);
  const presets: CustomRangePreset[] = [
    makePreset("last-7d", "Last 7 days", addCalendarDays(anchor, -6), anchor),
    makePreset("last-14d", "Last 14 days", addCalendarDays(anchor, -13), anchor),
    makePreset("last-30d", "Last 30 days", addCalendarDays(anchor, -29), anchor),
    makePreset("last-90d", "Last 90 days", addCalendarDays(anchor, -89), anchor),
  ];

  const prevMonthKey = stepIsoMonthKey(formatIsoMonthKey(year, month), -1);
  const prevYear = Number(prevMonthKey.slice(0, 4));
  const prevMonth = Number(prevMonthKey.slice(5, 7));
  if (prevYear >= 2) {
    const lastDay = String(getDaysInMonth(prevYear, prevMonth)).padStart(2, "0");
    presets.push(
      makePreset("prev-month", "Previous month", `${prevMonthKey}-01`, `${prevMonthKey}-${lastDay}`),
    );
  }

  const ytdStart = `${String(year).padStart(4, "0")}-01-01`;
  presets.push(makePreset("ytd", "Year to date", ytdStart, anchor));

  return presets;
}

interface RawBucketSpec {
  readonly key: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly anchorDayDate: string;
  readonly anchorMonthKey: string;
  readonly anchorQuarterKey: string;
  readonly dayCount: number;
  readonly activeDays: number;
  readonly partialDays: number;
  readonly missingWatcherDays: number;
  readonly webIncompleteDays: number;
  readonly coverageState: RollupDayBucket["coverageState"] | null;
  readonly filteredActiveMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly manualEntryMs: number;
  readonly hiddenMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly byCategory: readonly RollupBucketCategorySlice[];
  readonly byProject: readonly RollupBucketProjectSlice[];
}

function buildGranularitySeries(
  granularity: RollupBucketGranularity,
  rawBuckets: readonly RawBucketSpec[],
  colorBy: RollupColorBy,
  categoryMap: ReadonlyMap<string, MonthCatalogItemLike>,
  projectMap: ReadonlyMap<string, MonthCatalogItemLike>,
): CustomGranularitySeries {
  let maxBucketActiveMs = 0;
  let activeBucketCount = 0;
  let sumActiveMs = 0;
  let peakBucket: { readonly key: string; readonly filteredActiveMs: number } | null = null;

  for (const item of rawBuckets) {
    sumActiveMs += item.filteredActiveMs;
    if (item.filteredActiveMs > 0) {
      activeBucketCount += 1;
    }
    if (item.filteredActiveMs > maxBucketActiveMs) {
      maxBucketActiveMs = item.filteredActiveMs;
      peakBucket = { key: item.key, filteredActiveMs: item.filteredActiveMs };
    }
  }

  const buckets: CustomBucketColumnModel[] = rawBuckets.map((item) => {
    const categorySegments = buildStackedRollupSegments({
      colorBy: "category",
      byCategory: item.byCategory,
      byProject: item.byProject,
      categoryLookup: categoryMap,
      projectLookup: projectMap,
      filteredActiveMs: item.filteredActiveMs,
    });
    const projectSegments = buildStackedRollupSegments({
      colorBy: "project",
      byCategory: item.byCategory,
      byProject: item.byProject,
      categoryLookup: categoryMap,
      projectLookup: projectMap,
      filteredActiveMs: item.filteredActiveMs,
    });
    const segments = colorBy === "category" ? categorySegments : projectSegments;
    const hasCoverageGap =
      item.unknownMs > 0 ||
      item.partialDays > 0 ||
      item.missingWatcherDays > 0 ||
      item.coverageState === "partial" ||
      item.coverageState === "missing-watcher";

    return {
      key: item.key,
      granularity,
      startDate: item.startDate,
      endDate: item.endDate,
      anchorDayDate: item.anchorDayDate,
      anchorMonthKey: item.anchorMonthKey,
      anchorQuarterKey: item.anchorQuarterKey,
      dayCount: item.dayCount,
      activeDays: item.activeDays,
      partialDays: item.partialDays,
      missingWatcherDays: item.missingWatcherDays,
      webIncompleteDays: item.webIncompleteDays,
      coverageState: item.coverageState,
      filteredActiveMs: item.filteredActiveMs,
      idleMs: item.idleMs,
      unknownMs: item.unknownMs,
      manualEntryMs: item.manualEntryMs,
      hiddenMs: item.hiddenMs,
      shareRatio: item.shareRatio,
      percent: item.percent,
      intensityRatio: maxBucketActiveMs > 0 ? item.filteredActiveMs / maxBucketActiveMs : 0,
      hasCoverageGap,
      isPeakBucket: maxBucketActiveMs > 0 && item.filteredActiveMs === maxBucketActiveMs,
      segments,
      categorySegments,
      projectSegments,
      dominantSegment: segments[0] ?? null,
    };
  });

  const axisTarget =
    granularity === "month"
      ? Math.max(maxBucketActiveMs, MIN_MONTHLY_AXIS_MS)
      : maxBucketActiveMs;

  return {
    granularity,
    buckets,
    axis: computeNiceDurationAxis(axisTarget),
    maxBucketActiveMs,
    activeBucketCount,
    averageActiveBucketMs:
      activeBucketCount > 0 ? Math.round(sumActiveMs / activeBucketCount) : null,
    peakBucket,
    hasCoverageGap: buckets.some((b) => b.hasCoverageGap),
  };
}

export function buildCustomViewModel(input: BuildCustomViewModelInput): CustomViewModel {
  const categoryMap = new Map(input.categories.map((c) => [c.id, c]));
  const projectMap = new Map(input.projects.map((p) => [p.id, p]));

  const dayCount = Math.max(1, input.byDay.length);
  const tier = classifyCustomRangeTier(dayCount);
  const recommendedGranularity = selectAdaptiveRollupGranularity(dayCount);

  let totalFilteredActiveMs = 0;
  let totalRangeMs = 0;
  let activeDayCount = 0;
  let longestActiveStreakDays = 0;
  let currentStreak = 0;
  let containsLeapDay = false;
  const webIncompleteByWeek = new Map<string, number>();
  const webIncompleteByMonth = new Map<string, number>();

  const daySpecs: RawBucketSpec[] = input.byDay.map((day) => {
    totalFilteredActiveMs += day.filteredActiveMs;
    totalRangeMs += day.rangeDurationMs;
    if (day.webIncomplete) {
      webIncompleteByWeek.set(day.weekKey, (webIncompleteByWeek.get(day.weekKey) ?? 0) + 1);
      webIncompleteByMonth.set(day.monthKey, (webIncompleteByMonth.get(day.monthKey) ?? 0) + 1);
    }
    if (day.filteredActiveMs > 0) {
      activeDayCount += 1;
      currentStreak += 1;
      if (currentStreak > longestActiveStreakDays) {
        longestActiveStreakDays = currentStreak;
      }
    } else {
      currentStreak = 0;
    }
    if (day.localDate.endsWith("-02-29")) {
      containsLeapDay = true;
    }
    return {
      key: day.localDate,
      startDate: day.localDate,
      endDate: day.localDate,
      anchorDayDate: day.localDate,
      anchorMonthKey: day.localDate.slice(0, 7),
      anchorQuarterKey: getQuarterKeyForDate(day.localDate),
      dayCount: 1,
      activeDays: day.filteredActiveMs > 0 ? 1 : 0,
      partialDays: day.coverageState === "partial" ? 1 : 0,
      missingWatcherDays: day.coverageState === "missing-watcher" ? 1 : 0,
      webIncompleteDays: day.webIncomplete ? 1 : 0,
      coverageState: day.coverageState,
      filteredActiveMs: day.filteredActiveMs,
      idleMs: day.idleMs,
      unknownMs: day.unknownMs,
      manualEntryMs: day.manualEntryMs,
      hiddenMs: day.hiddenMs,
      shareRatio: day.shareRatio,
      percent: day.percent,
      byCategory: day.byCategory,
      byProject: day.byProject,
    };
  });

  const weekSpecs: RawBucketSpec[] = input.byWeek.map((week) => ({
    key: week.weekKey,
    startDate: week.clippedStartDate,
    endDate: week.clippedEndDate,
    anchorDayDate: week.clippedStartDate,
    anchorMonthKey: week.clippedStartDate.slice(0, 7),
    anchorQuarterKey: getQuarterKeyForDate(week.clippedStartDate),
    dayCount: week.dayCount,
    activeDays: week.activeDays,
    partialDays: week.partialDays,
    missingWatcherDays: week.missingWatcherDays,
    webIncompleteDays: webIncompleteByWeek.get(week.weekKey) ?? 0,
    coverageState: null,
    filteredActiveMs: week.filteredActiveMs,
    idleMs: week.idleMs,
    unknownMs: week.unknownMs,
    manualEntryMs: week.manualEntryMs,
    hiddenMs: week.hiddenMs,
    shareRatio: week.shareRatio,
    percent: week.percent,
    byCategory: week.byCategory,
    byProject: week.byProject,
  }));

  const monthSpecs: RawBucketSpec[] = input.byMonth.map((month) => ({
    key: month.monthKey,
    startDate: month.clippedStartDate,
    endDate: month.clippedEndDate,
    anchorDayDate: month.clippedStartDate,
    anchorMonthKey: month.monthKey,
    anchorQuarterKey: getQuarterKeyForDate(month.clippedStartDate),
    dayCount: month.dayCount,
    activeDays: month.activeDays,
    partialDays: month.partialDays,
    missingWatcherDays: month.missingWatcherDays,
    webIncompleteDays: webIncompleteByMonth.get(month.monthKey) ?? 0,
    coverageState: null,
    filteredActiveMs: month.filteredActiveMs,
    idleMs: month.idleMs,
    unknownMs: month.unknownMs,
    manualEntryMs: month.manualEntryMs,
    hiddenMs: month.hiddenMs,
    shareRatio: month.shareRatio,
    percent: month.percent,
    byCategory: month.byCategory,
    byProject: month.byProject,
  }));

  const daySeries = buildGranularitySeries("day", daySpecs, input.colorBy, categoryMap, projectMap);
  const weekSeries = buildGranularitySeries("week", weekSpecs, input.colorBy, categoryMap, projectMap);
  const monthSeries = buildGranularitySeries("month", monthSpecs, input.colorBy, categoryMap, projectMap);

  const legend = buildSortedRollupLegend(
    daySeries.buckets.map((b) => b.segments),
    totalFilteredActiveMs,
  );

  // Match Reports' exact 336-hour (14 * 24h) elapsed bound so 14-day fall-back DST spans (337h)
  // never navigate into a Reports validation error.
  const canOpenInReports = totalRangeMs > 0 && totalRangeMs <= MAX_REPORT_RANGE_MS;
  const elapsedHours = Math.round((totalRangeMs / 3_600_000) * 10) / 10;
  const reportsUnavailableReason = canOpenInReports
    ? null
    : dayCount <= CUSTOM_REPORTS_MAX_DAYS
      ? `This ${String(dayCount)}-day span crosses a fall-back DST transition (${String(elapsedHours)}h), exceeding Reports' 336-hour limit.`
      : `Reports supports spans up to ${String(CUSTOM_REPORTS_MAX_DAYS)} days (336 hours).`;

  return {
    startDate: input.startDate,
    endDate: input.endDate,
    dayCount,
    tier,
    recommendedGranularity,
    totalRangeMs,
    canOpenInReports,
    reportsUnavailableReason,
    isSingleDay: dayCount === 1,
    crossesCalendarYear: input.startDate.slice(0, 4) !== input.endDate.slice(0, 4),
    containsLeapDay,
    colorBy: input.colorBy,
    totalFilteredActiveMs,
    activeDayCount,
    averageActiveDayMs:
      activeDayCount > 0 ? Math.round(totalFilteredActiveMs / activeDayCount) : null,
    longestActiveStreakDays,
    dstTransitionDays: detectDstTransitionDays(input.byDay),
    legend,
    seriesByGranularity: {
      day: daySeries,
      week: weekSeries,
      month: monthSeries,
    },
  };
}

function resolveRollupFilterLabel(
  value: string | null,
  items: readonly MonthCatalogItemLike[],
): string {
  if (value === null) return "All";
  if (value === UNASSIGNED_FILTER_VALUE) return "Unassigned";
  return items.find((item) => item.id === value)?.name ?? value;
}

function formatBucketCoverageForCsv(bucket: CustomBucketColumnModel): string {
  const flags: string[] = [];
  if (bucket.coverageState !== null) {
    flags.push(bucket.coverageState);
  } else {
    if (bucket.partialDays > 0) flags.push(`${String(bucket.partialDays)} partial`);
    if (bucket.missingWatcherDays > 0) {
      flags.push(`${String(bucket.missingWatcherDays)} missing-watcher`);
    }
  }
  if (bucket.webIncompleteDays > 0) {
    flags.push(`${String(bucket.webIncompleteDays)} web-incomplete`);
  }
  if (bucket.unknownMs > 0) {
    flags.push(`${formatDurationMs(bucket.unknownMs)} unknown`);
  }
  return flags.length > 0 ? flags.join("; ") : "complete";
}

/**
 * Serializes active custom-range rollup buckets into a privacy-safe, RFC 4180 + formula-guarded
 * CSV export containing zero raw window titles, full URLs, notes, or rule patterns.
 */
export function serializeRollupCsv(input: SerializeRollupCsvInput): SerializedRollupCsv {
  const projectLabel = resolveRollupFilterLabel(input.filter.projectId, input.projects);
  const categoryLabel = resolveRollupFilterLabel(input.filter.categoryId, input.categories);
  const lines: string[] = [ROLLUP_CSV_COLUMNS.join(",")];

  let totalActiveMs = 0;
  for (const bucket of input.buckets) {
    totalActiveMs += bucket.filteredActiveMs;
    const minutes = (bucket.filteredActiveMs / 60_000).toFixed(2);
    const row = [
      "rollup_bucket",
      input.granularity,
      input.basis,
      escapeCsvTextCell(input.reportingTimeZone),
      input.startDate,
      input.endDate,
      escapeCsvTextCell(input.coverageSummary),
      escapeCsvTextCell(input.deviceId),
      escapeCsvTextCell(projectLabel),
      escapeCsvTextCell(categoryLabel),
      escapeCsvTextCell(bucket.key),
      bucket.startDate,
      bucket.endDate,
      String(bucket.dayCount),
      String(bucket.activeDays),
      String(Math.round(bucket.filteredActiveMs)),
      minutes,
      escapeCsvTextCell(formatDurationMs(bucket.filteredActiveMs)),
      String(bucket.percent),
      String(Math.round(bucket.idleMs)),
      String(Math.round(bucket.unknownMs)),
      escapeCsvTextCell(formatBucketCoverageForCsv(bucket)),
    ];
    lines.push(row.join(","));
  }

  const safeBasis = input.basis === "observed" ? "observed" : "edited";
  const filename = `daysplice-rollup-${safeBasis}-${input.granularity}-${input.startDate}-to-${input.endDate}.csv`;
  const body = `${lines.join("\r\n")}\r\n`;
  const content = (input.includeUtf8Bom ?? true) ? `${REPORT_CSV_UTF8_BOM}${body}` : body;

  return {
    filename,
    mimeType: REPORT_CSV_MIME_TYPE,
    content,
    rowCount: input.buckets.length,
    totalActiveMs,
    isEmpty: totalActiveMs === 0,
  };
}
