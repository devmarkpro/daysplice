import { assertValidHalfOpenInterval } from "./interval.ts";
import {
  addCalendarDays,
  assertValidReportingTimeZone,
  getLocalDayRange,
  getLocalDayStartMs,
  parseIsoDateParts,
} from "./timeZone.ts";

export const MAX_LONG_RANGE_DAYS = 366;

export type TimelineHorizon = "day" | "week" | "month" | "quarter" | "year" | "custom";
export type LongRangeHorizon = "month" | "quarter" | "year" | "custom";
export type RollupBucketGranularity = "day" | "week" | "month";

const ISO_MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const ISO_QUARTER_PATTERN = /^(\d{4})-Q([1-4])$/;
const ISO_YEAR_PATTERN = /^(\d{4})$/;
const MS_PER_UTC_DAY = 24 * 60 * 60_000;
const MAX_HORIZON_FORMATTER_CACHE = 32;

const monthYearFormatters = new Map<string, Intl.DateTimeFormat>();
const shortDateWithYearFormatters = new Map<string, Intl.DateTimeFormat>();
const shortDateNoYearFormatters = new Map<string, Intl.DateTimeFormat>();

const QUARTER_MONTH_LABELS: Readonly<Record<1 | 2 | 3 | 4, string>> = {
  1: "Jan – Mar",
  2: "Apr – Jun",
  3: "Jul – Sep",
  4: "Oct – Dec",
};

export interface IsoMonthParts {
  readonly year: number;
  readonly month: number;
}

export interface IsoQuarterParts {
  readonly year: number;
  readonly quarter: 1 | 2 | 3 | 4;
}

export interface IsoYearParts {
  readonly year: number;
}

export interface LocalMonthRange {
  readonly kind: "month";
  readonly year: number;
  readonly month: number;
  readonly monthKey: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly dayCount: number;
  readonly dates: readonly string[];
  readonly reportingTimeZone: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly start: string;
  readonly end: string;
}

export interface LocalQuarterRange {
  readonly kind: "quarter";
  readonly year: number;
  readonly quarter: 1 | 2 | 3 | 4;
  readonly quarterKey: string;
  readonly monthKeys: readonly [string, string, string];
  readonly startDate: string;
  readonly endDate: string;
  readonly dayCount: number;
  readonly dates: readonly string[];
  readonly reportingTimeZone: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly start: string;
  readonly end: string;
}

export interface LocalYearRange {
  readonly kind: "year";
  readonly year: number;
  readonly yearKey: string;
  readonly isLeapYear: boolean;
  readonly monthKeys: readonly string[];
  readonly quarterKeys: readonly [string, string, string, string];
  readonly startDate: string;
  readonly endDate: string;
  readonly dayCount: number;
  readonly dates: readonly string[];
  readonly reportingTimeZone: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly start: string;
  readonly end: string;
}

export interface LocalCustomRange {
  readonly kind: "custom";
  readonly startDate: string;
  readonly endDate: string;
  readonly dayCount: number;
  readonly dates: readonly string[];
  readonly reportingTimeZone: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly start: string;
  readonly end: string;
}

export type ResolvedLongRangeBounds =
  | LocalMonthRange
  | LocalQuarterRange
  | LocalYearRange
  | LocalCustomRange;

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

function padFour(value: number): string {
  return String(value).padStart(4, "0");
}

function makeUtcMs(year: number, monthIndex: number, day: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, monthIndex, day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

function getCachedHorizonFormatter(
  cache: Map<string, Intl.DateTimeFormat>,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  assertValidReportingTimeZone(timeZone);
  const existing = cache.get(timeZone);
  if (existing !== undefined) {
    return existing;
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    ...options,
  });
  if (cache.size >= MAX_HORIZON_FORMATTER_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(timeZone, formatter);
  return formatter;
}

export function isLeapYear(year: number): boolean {
  if (!Number.isInteger(year) || year < 0 || year > 9999) {
    throw new RangeError(`Expected an integer year in 0..9999. Received: ${String(year)}.`);
  }
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getDaysInMonth(year: number, month: number): number {
  if (!Number.isInteger(year) || year < 0 || year > 9999) {
    throw new RangeError(`Expected an integer year in 0..9999. Received: ${String(year)}.`);
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`Expected an integer month in 1..12. Received: ${String(month)}.`);
  }
  const endOfMonth = new Date(makeUtcMs(year, month, 0));
  return endOfMonth.getUTCDate();
}

export function formatIsoMonthKey(year: number, month: number): string {
  getDaysInMonth(year, month);
  return `${padFour(year)}-${padTwo(month)}`;
}

export function formatIsoQuarterKey(year: number, quarter: 1 | 2 | 3 | 4): string {
  isLeapYear(year);
  return `${padFour(year)}-Q${String(quarter)}`;
}

export function formatIsoYearKey(year: number): string {
  isLeapYear(year);
  return padFour(year);
}

export function parseIsoMonthKey(monthKey: string): IsoMonthParts {
  const match = ISO_MONTH_PATTERN.exec(monthKey);
  if (match === null) {
    throw new RangeError(`Invalid ISO month key "${monthKey}": expected YYYY-MM.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new RangeError(`Invalid ISO month key "${monthKey}": month must be 01..12.`);
  }
  return { year, month };
}

export function isValidIsoMonthKey(value: string): boolean {
  try {
    parseIsoMonthKey(value);
    return true;
  } catch {
    return false;
  }
}

export function parseIsoQuarterKey(quarterKey: string): IsoQuarterParts {
  const match = ISO_QUARTER_PATTERN.exec(quarterKey);
  if (match === null) {
    throw new RangeError(`Invalid ISO quarter key "${quarterKey}": expected YYYY-Q1..YYYY-Q4.`);
  }
  const year = Number(match[1]);
  const quarter = Number(match[2]) as 1 | 2 | 3 | 4;
  return { year, quarter };
}

export function isValidIsoQuarterKey(value: string): boolean {
  try {
    parseIsoQuarterKey(value);
    return true;
  } catch {
    return false;
  }
}

export function parseIsoYearKey(yearKey: string): IsoYearParts {
  const match = ISO_YEAR_PATTERN.exec(yearKey);
  if (match === null) {
    throw new RangeError(`Invalid ISO year key "${yearKey}": expected YYYY.`);
  }
  return { year: Number(match[1]) };
}

export function isValidIsoYearKey(value: string): boolean {
  try {
    parseIsoYearKey(value);
    return true;
  } catch {
    return false;
  }
}

export function getMonthKeyForDate(isoDate: string): string {
  const { year, month } = parseIsoDateParts(isoDate);
  return formatIsoMonthKey(year, month);
}

export function getQuarterForMonth(month: number): 1 | 2 | 3 | 4 {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`Expected an integer month in 1..12. Received: ${String(month)}.`);
  }
  return (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4;
}

export function getQuarterKeyForDate(isoDate: string): string {
  const { year, month } = parseIsoDateParts(isoDate);
  return formatIsoQuarterKey(year, getQuarterForMonth(month));
}

export function getYearKeyForDate(isoDate: string): string {
  const { year } = parseIsoDateParts(isoDate);
  return formatIsoYearKey(year);
}

/**
 * Returns the ISO-8601 week key (`YYYY-Www`) containing `isoDate` using pure Gregorian
 * UTC calendar arithmetic (ISO weeks run Monday–Sunday; week 1 contains January 4 / first Thursday).
 */
export function getIsoWeekKeyForDate(isoDate: string): string {
  const { year, month, day } = parseIsoDateParts(isoDate);
  const utcDate = new Date(makeUtcMs(year, month - 1, day));
  const isoDayOfWeek = utcDate.getUTCDay() === 0 ? 7 : utcDate.getUTCDay();
  const thursday = new Date(makeUtcMs(year, month - 1, day + (4 - isoDayOfWeek)));
  const isoYear = thursday.getUTCFullYear();
  if (isoYear < 0 || isoYear > 9999) {
    throw new RangeError(`ISO week year ${String(isoYear)} for "${isoDate}" is out of YYYY range.`);
  }
  const jan1Ms = makeUtcMs(isoYear, 0, 1);
  const dayOfYear = Math.round((thursday.getTime() - jan1Ms) / MS_PER_UTC_DAY) + 1;
  const isoWeek = Math.ceil(dayOfYear / 7);
  return `${padFour(isoYear)}-W${padTwo(isoWeek)}`;
}

/**
 * Returns the exact inclusive count of local calendar dates from `startDate` through `endDate`
 * using pure Gregorian calendar arithmetic (unaffected by 23h/25h DST elapsed durations).
 */
export function countInclusiveCalendarDays(startDate: string, endDate: string): number {
  const start = parseIsoDateParts(startDate);
  const end = parseIsoDateParts(endDate);
  const startUtcMs = makeUtcMs(start.year, start.month - 1, start.day);
  const endUtcMs = makeUtcMs(end.year, end.month - 1, end.day);
  if (endUtcMs < startUtcMs) {
    throw new RangeError(
      `End date "${endDate}" must be on or after start date "${startDate}".`,
    );
  }
  return Math.round((endUtcMs - startUtcMs) / MS_PER_UTC_DAY) + 1;
}

export function enumerateCalendarDates(startDate: string, endDate: string): string[] {
  const dayCount = countInclusiveCalendarDays(startDate, endDate);
  const dates: string[] = [];
  for (let offset = 0; offset < dayCount; offset += 1) {
    dates.push(addCalendarDays(startDate, offset));
  }
  return dates;
}

function resolveCalendarSpanInstants(
  startDate: string,
  endDate: string,
  dates: readonly string[],
  reportingTimeZone: string,
): {
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly start: string;
  readonly end: string;
} {
  assertValidReportingTimeZone(reportingTimeZone);
  const startMs = getLocalDayStartMs(startDate, reportingTimeZone);
  const exclusiveEndDate = addCalendarDays(endDate, 1);
  const endMs = getLocalDayStartMs(exclusiveEndDate, reportingTimeZone);
  assertValidHalfOpenInterval({ startMs, endMs });
  const durationMs = endMs - startMs;
  // Detect skipped dateline calendar dates (e.g., Pacific/Apia 2011-12-30 with zero elapsed time)
  // before daily fact extraction so unsupported ranges fail cleanly with RangeError.
  if (durationMs < dates.length * MS_PER_UTC_DAY - 4 * 60 * 60_000) {
    for (const localDate of dates) {
      getLocalDayRange(localDate, reportingTimeZone);
    }
  }
  return {
    startMs,
    endMs,
    durationMs,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
  };
}

/**
 * Resolves exact DST-aware half-open UTC bounds `[YYYY-MM-01 00:00, next month 00:00)`
 * for a calendar month specified as either `YYYY-MM` or any `YYYY-MM-DD` date inside that month.
 */
export function getLocalMonthRange(
  anchorOrMonthKey: string,
  reportingTimeZone: string,
): LocalMonthRange {
  const { year, month } = ISO_MONTH_PATTERN.test(anchorOrMonthKey)
    ? parseIsoMonthKey(anchorOrMonthKey)
    : parseIsoDateParts(anchorOrMonthKey);
  const dayCount = getDaysInMonth(year, month);
  const monthKey = formatIsoMonthKey(year, month);
  const startDate = `${monthKey}-01`;
  const endDate = `${monthKey}-${padTwo(dayCount)}`;
  const dates = enumerateCalendarDates(startDate, endDate);
  const instants = resolveCalendarSpanInstants(startDate, endDate, dates, reportingTimeZone);

  return {
    kind: "month",
    year,
    month,
    monthKey,
    startDate,
    endDate,
    dayCount,
    dates,
    reportingTimeZone,
    ...instants,
  };
}

/**
 * Resolves exact DST-aware half-open UTC bounds for a calendar quarter (`Q1`–`Q4`)
 * specified as either `YYYY-Qn` or any `YYYY-MM-DD` date inside that quarter.
 */
export function getLocalQuarterRange(
  anchorOrQuarterKey: string,
  reportingTimeZone: string,
): LocalQuarterRange {
  let year: number;
  let quarter: 1 | 2 | 3 | 4;
  if (ISO_QUARTER_PATTERN.test(anchorOrQuarterKey)) {
    ({ year, quarter } = parseIsoQuarterKey(anchorOrQuarterKey));
  } else {
    const parts = parseIsoDateParts(anchorOrQuarterKey);
    year = parts.year;
    quarter = getQuarterForMonth(parts.month);
  }

  const firstMonth = (quarter - 1) * 3 + 1;
  const secondMonth = firstMonth + 1;
  const lastMonth = firstMonth + 2;
  const monthKeys: readonly [string, string, string] = [
    formatIsoMonthKey(year, firstMonth),
    formatIsoMonthKey(year, secondMonth),
    formatIsoMonthKey(year, lastMonth),
  ];
  const startDate = `${monthKeys[0]}-01`;
  const endDate = `${monthKeys[2]}-${padTwo(getDaysInMonth(year, lastMonth))}`;
  const dates = enumerateCalendarDates(startDate, endDate);
  const instants = resolveCalendarSpanInstants(startDate, endDate, dates, reportingTimeZone);

  return {
    kind: "quarter",
    year,
    quarter,
    quarterKey: formatIsoQuarterKey(year, quarter),
    monthKeys,
    startDate,
    endDate,
    dayCount: dates.length,
    dates,
    reportingTimeZone,
    ...instants,
  };
}

/**
 * Resolves exact DST-aware half-open UTC bounds for an entire calendar year (365 or 366 leap days)
 * specified as either `YYYY` or any `YYYY-MM-DD` date inside that year.
 */
export function getLocalYearRange(
  anchorOrYearKey: string,
  reportingTimeZone: string,
): LocalYearRange {
  const { year } = ISO_YEAR_PATTERN.test(anchorOrYearKey)
    ? parseIsoYearKey(anchorOrYearKey)
    : parseIsoDateParts(anchorOrYearKey);
  const yearKey = formatIsoYearKey(year);
  const leap = isLeapYear(year);
  const monthKeys = Array.from({ length: 12 }, (_, idx) => formatIsoMonthKey(year, idx + 1));
  const quarterKeys: readonly [string, string, string, string] = [
    formatIsoQuarterKey(year, 1),
    formatIsoQuarterKey(year, 2),
    formatIsoQuarterKey(year, 3),
    formatIsoQuarterKey(year, 4),
  ];
  const startDate = `${yearKey}-01-01`;
  const endDate = `${yearKey}-12-31`;
  const dates = enumerateCalendarDates(startDate, endDate);
  const instants = resolveCalendarSpanInstants(startDate, endDate, dates, reportingTimeZone);

  return {
    kind: "year",
    year,
    yearKey,
    isLeapYear: leap,
    monthKeys,
    quarterKeys,
    startDate,
    endDate,
    dayCount: dates.length,
    dates,
    reportingTimeZone,
    ...instants,
  };
}

/**
 * Resolves exact DST-aware half-open UTC bounds for an inclusive custom calendar range `[startDate, endDate]`
 * capped at `maxDays` (default 366 local calendar days).
 */
export function getLocalCustomRange(
  startDate: string,
  endDate: string,
  reportingTimeZone: string,
  maxDays = MAX_LONG_RANGE_DAYS,
): LocalCustomRange {
  if (!Number.isInteger(maxDays) || maxDays < 1 || maxDays > MAX_LONG_RANGE_DAYS) {
    throw new RangeError(
      `Custom range maxDays must be an integer between 1 and ${String(MAX_LONG_RANGE_DAYS)}.`,
    );
  }
  const dayCount = countInclusiveCalendarDays(startDate, endDate);
  if (dayCount > maxDays) {
    throw new RangeError(
      `Custom range cannot exceed ${String(maxDays)} calendar days (requested ${String(dayCount)} days).`,
    );
  }
  const dates = enumerateCalendarDates(startDate, endDate);
  const instants = resolveCalendarSpanInstants(startDate, endDate, dates, reportingTimeZone);

  return {
    kind: "custom",
    startDate,
    endDate,
    dayCount,
    dates,
    reportingTimeZone,
    ...instants,
  };
}

/**
 * Shifts an ISO date by `deltaMonths`, clamping the day-of-month to the target month's last day
 * (e.g., `2026-01-31` + 1 month -> `2026-02-28`, `2024-01-31` + 1 month -> `2024-02-29`).
 */
export function addCalendarMonths(anchorIsoDate: string, deltaMonths: number): string {
  if (!Number.isInteger(deltaMonths)) {
    throw new RangeError(
      `Calendar month offset must be an integer. Received: ${String(deltaMonths)}.`,
    );
  }
  const { year, month, day } = parseIsoDateParts(anchorIsoDate);
  const zeroBasedMonth = year * 12 + (month - 1) + deltaMonths;
  const nextYear = Math.floor(zeroBasedMonth / 12);
  const nextMonth = ((zeroBasedMonth % 12) + 12) % 12 + 1;
  if (nextYear < 0 || nextYear > 9999) {
    throw new RangeError(`Shifted calendar year ${String(nextYear)} is out of YYYY range.`);
  }
  const clampedDay = Math.min(day, getDaysInMonth(nextYear, nextMonth));
  return `${padFour(nextYear)}-${padTwo(nextMonth)}-${padTwo(clampedDay)}`;
}

export function stepIsoMonthKey(monthKey: string, deltaMonths: number): string {
  const { year, month } = parseIsoMonthKey(monthKey);
  return getMonthKeyForDate(addCalendarMonths(`${formatIsoMonthKey(year, month)}-01`, deltaMonths));
}

export function stepIsoQuarterKey(quarterKey: string, deltaQuarters: number): string {
  if (!Number.isInteger(deltaQuarters)) {
    throw new RangeError(
      `Calendar quarter offset must be an integer. Received: ${String(deltaQuarters)}.`,
    );
  }
  const { year, quarter } = parseIsoQuarterKey(quarterKey);
  const totalQuarters = year * 4 + (quarter - 1) + deltaQuarters;
  const nextYear = Math.floor(totalQuarters / 4);
  const nextQuarter = ((((totalQuarters % 4) + 4) % 4) + 1) as 1 | 2 | 3 | 4;
  if (nextYear < 0 || nextYear > 9999) {
    throw new RangeError(`Shifted calendar year ${String(nextYear)} is out of YYYY range.`);
  }
  return formatIsoQuarterKey(nextYear, nextQuarter);
}

export function stepIsoYearKey(yearKey: string, deltaYears: number): string {
  if (!Number.isInteger(deltaYears)) {
    throw new RangeError(
      `Calendar year offset must be an integer. Received: ${String(deltaYears)}.`,
    );
  }
  const { year } = parseIsoYearKey(yearKey);
  const nextYear = year + deltaYears;
  if (nextYear < 0 || nextYear > 9999) {
    throw new RangeError(`Shifted calendar year ${String(nextYear)} is out of YYYY range.`);
  }
  return formatIsoYearKey(nextYear);
}

/**
 * Selects the recommended rollup bucket granularity for a span of `dayCount` local calendar days:
 * - `1..35` days -> `"day"` (monthly & short custom spans)
 * - `36..120` days -> `"week"` (multi-week sprints & quarters)
 * - `121..366` days -> `"month"` (half-year & full-year spans)
 */
export function selectAdaptiveRollupGranularity(dayCount: number): RollupBucketGranularity {
  if (!Number.isInteger(dayCount) || dayCount < 1) {
    throw new RangeError(`Expected a positive integer dayCount. Received: ${String(dayCount)}.`);
  }
  if (dayCount <= 35) {
    return "day";
  }
  if (dayCount <= 120) {
    return "week";
  }
  return "month";
}

export function formatLocalMonthLabel(anchorOrMonthKey: string, reportingTimeZone: string): string {
  const { year, month } = ISO_MONTH_PATTERN.test(anchorOrMonthKey)
    ? parseIsoMonthKey(anchorOrMonthKey)
    : parseIsoDateParts(anchorOrMonthKey);
  const anchorStartMs = getLocalDayStartMs(`${formatIsoMonthKey(year, month)}-01`, reportingTimeZone);
  const formatter = getCachedHorizonFormatter(monthYearFormatters, reportingTimeZone, {
    month: "long",
    year: "numeric",
  });
  return formatter.format(new Date(anchorStartMs));
}

export function formatLocalQuarterLabel(anchorOrQuarterKey: string): string {
  let year: number;
  let quarter: 1 | 2 | 3 | 4;
  if (ISO_QUARTER_PATTERN.test(anchorOrQuarterKey)) {
    ({ year, quarter } = parseIsoQuarterKey(anchorOrQuarterKey));
  } else {
    const parts = parseIsoDateParts(anchorOrQuarterKey);
    year = parts.year;
    quarter = getQuarterForMonth(parts.month);
  }
  return `Q${String(quarter)} ${padFour(year)} (${QUARTER_MONTH_LABELS[quarter]})`;
}

export function formatLocalYearLabel(anchorOrYearKey: string): string {
  const { year } = ISO_YEAR_PATTERN.test(anchorOrYearKey)
    ? parseIsoYearKey(anchorOrYearKey)
    : parseIsoDateParts(anchorOrYearKey);
  return padFour(year);
}

export function formatLocalCustomRangeLabel(
  startDate: string,
  endDate: string,
  reportingTimeZone: string,
): string {
  const startParts = parseIsoDateParts(startDate);
  const endParts = parseIsoDateParts(endDate);
  const startMs = getLocalDayStartMs(startDate, reportingTimeZone);
  const endMs = getLocalDayStartMs(endDate, reportingTimeZone);
  const withYear = getCachedHorizonFormatter(shortDateWithYearFormatters, reportingTimeZone, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  if (startDate === endDate) {
    return withYear.format(new Date(startMs));
  }
  if (startParts.year === endParts.year) {
    const noYear = getCachedHorizonFormatter(shortDateNoYearFormatters, reportingTimeZone, {
      month: "short",
      day: "numeric",
    });
    return `${noYear.format(new Date(startMs))} – ${withYear.format(new Date(endMs))}`;
  }
  return `${withYear.format(new Date(startMs))} – ${withYear.format(new Date(endMs))}`;
}
