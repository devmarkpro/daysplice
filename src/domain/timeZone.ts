import { assertValidHalfOpenInterval } from "./interval.ts";

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_TIME_PATTERN = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;
const MAX_OFFSET_SEARCH_SECONDS = 18 * 60 * 60;
const MAX_CACHED_FORMATTERS = 32;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

export interface IsoDateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export interface ZonedDateTimeParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly isoDate: string;
}

export interface LocalDayRange {
  readonly localDate: string;
  readonly reportingTimeZone: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly start: string;
  readonly end: string;
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

function padFour(value: number): string {
  return String(value).padStart(4, "0");
}

function makeUtcMs(
  year: number,
  monthIndex: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  const date = new Date(0);
  date.setUTCFullYear(year, monthIndex, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

function getZonedFormatter(timeZone: string): Intl.DateTimeFormat {
  if (timeZone.length === 0 || timeZone.trim() !== timeZone) {
    throw new RangeError(`Invalid IANA reporting timezone: "${timeZone}".`);
  }

  const cached = formatterCache.get(timeZone);
  if (cached !== undefined) {
    return cached;
  }

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    throw new RangeError(`Invalid IANA reporting timezone: "${timeZone}".`);
  }

  if (formatterCache.size >= MAX_CACHED_FORMATTERS) {
    const oldestKey = formatterCache.keys().next().value;
    if (oldestKey !== undefined) {
      formatterCache.delete(oldestKey);
    }
  }
  formatterCache.set(timeZone, formatter);
  return formatter;
}

export function assertValidReportingTimeZone(timeZone: string): string {
  getZonedFormatter(timeZone);
  return timeZone;
}

export function parseIsoDateParts(localDate: string): IsoDateParts {
  const match = ISO_DATE_PATTERN.exec(localDate);
  if (match === null) {
    throw new RangeError(`Invalid ISO calendar date "${localDate}": expected YYYY-MM-DD.`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new RangeError(`Invalid ISO calendar date "${localDate}".`);
  }

  const check = new Date(makeUtcMs(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid ISO calendar date "${localDate}".`);
  }

  return { year, month, day };
}

export function isValidIsoDate(localDate: string): boolean {
  try {
    parseIsoDateParts(localDate);
    return true;
  } catch {
    return false;
  }
}

export function addCalendarDays(localDate: string, deltaDays: number): string {
  if (!Number.isInteger(deltaDays)) {
    throw new RangeError(`Calendar day offset must be an integer. Received: ${String(deltaDays)}.`);
  }

  const { year, month, day } = parseIsoDateParts(localDate);
  const shifted = new Date(makeUtcMs(year, month - 1, day + deltaDays));
  const nextYear = shifted.getUTCFullYear();
  if (nextYear < 0 || nextYear > 9999) {
    throw new RangeError(`Shifted calendar date year ${String(nextYear)} is out of YYYY range.`);
  }

  return `${padFour(nextYear)}-${padTwo(shifted.getUTCMonth() + 1)}-${padTwo(shifted.getUTCDate())}`;
}

export function getZonedDateTimeParts(instantMs: number, timeZone: string): ZonedDateTimeParts {
  if (!Number.isFinite(instantMs)) {
    throw new RangeError(`Expected a finite epoch millisecond instant. Received: ${String(instantMs)}.`);
  }

  const formatter = getZonedFormatter(timeZone);
  const parts = formatter.formatToParts(new Date(instantMs));

  let yearStr = "";
  let monthStr = "";
  let dayStr = "";
  let hourStr = "";
  let minuteStr = "";
  let secondStr = "";

  for (const part of parts) {
    switch (part.type) {
      case "year":
        yearStr = part.value;
        break;
      case "month":
        monthStr = part.value;
        break;
      case "day":
        dayStr = part.value;
        break;
      case "hour":
        hourStr = part.value;
        break;
      case "minute":
        minuteStr = part.value;
        break;
      case "second":
        secondStr = part.value;
        break;
      default:
        break;
    }
  }

  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const rawHour = Number(hourStr);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(minuteStr);
  const second = Number(secondStr);

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    isoDate: `${padFour(year)}-${padTwo(month)}-${padTwo(day)}`,
  };
}

export function formatLocalDateInTimeZone(instantMs: number, timeZone: string): string {
  return getZonedDateTimeParts(instantMs, timeZone).isoDate;
}

/**
 * Returns the earliest UTC epoch millisecond instant whose local calendar date
 * in the given IANA timezone is on or after `localDate`.
 * Matches `Temporal.PlainDate.from(localDate).toZonedDateTime(timeZone).epochMilliseconds`,
 * including spring-forward and fall-back transitions at or away from midnight.
 */
export function getLocalDayStartMs(localDate: string, timeZone: string): number {
  const { year, month, day } = parseIsoDateParts(localDate);
  assertValidReportingTimeZone(timeZone);

  const utcMidnightMs = makeUtcMs(year, month - 1, day);
  const zonedAtUtcMidnight = getZonedDateTimeParts(utcMidnightMs, timeZone);
  const wallAsUtcMs = makeUtcMs(
    zonedAtUtcMidnight.year,
    zonedAtUtcMidnight.month - 1,
    zonedAtUtcMidnight.day,
    zonedAtUtcMidnight.hour,
    zonedAtUtcMidnight.minute,
    zonedAtUtcMidnight.second,
  );
  const estimatedStartMs = utcMidnightMs - (wallAsUtcMs - utcMidnightMs);

  if (
    formatLocalDateInTimeZone(estimatedStartMs, timeZone) === localDate &&
    formatLocalDateInTimeZone(estimatedStartMs - 1000, timeZone) < localDate
  ) {
    return estimatedStartMs;
  }

  const utcMidnightSeconds = Math.floor(utcMidnightMs / 1000);
  let low = utcMidnightSeconds - MAX_OFFSET_SEARCH_SECONDS;
  let high = utcMidnightSeconds + MAX_OFFSET_SEARCH_SECONDS;

  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (formatLocalDateInTimeZone(mid * 1000, timeZone) >= localDate) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }

  return low * 1000;
}

export type DstDisambiguation = "earlier" | "later";

export interface LocalDateTimeInputParts {
  readonly localDate: string;
  readonly localTime: string;
  readonly dstOccurrence: DstDisambiguation;
  readonly isAmbiguousDst: boolean;
}

function getZoneOffsetMsAt(instantMs: number, timeZone: string): number {
  const parts = getZonedDateTimeParts(instantMs, timeZone);
  const wallAsUtcMs = makeUtcMs(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return instantMs - wallAsUtcMs;
}

/**
 * Lists all UTC ISO-8601 instants matching `localDate` + `localTime` in `timeZone`
 * in chronological order:
 * - `[]` when the wall time falls inside a spring-forward DST gap
 * - `[instant]` on ordinary dates
 * - `[earlier, later]` during a fall-back DST repeated hour
 */
export function listLocalDateTimeInstants(
  localDate: string,
  localTime: string,
  timeZone: string,
): readonly string[] {
  const { year, month, day } = parseIsoDateParts(localDate);
  assertValidReportingTimeZone(timeZone);

  const timeMatch = LOCAL_TIME_PATTERN.exec(localTime.trim());
  if (timeMatch === null) {
    throw new RangeError(`Invalid local time "${localTime}": expected HH:MM or HH:MM:SS.`);
  }
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = timeMatch[3] !== undefined ? Number(timeMatch[3]) : 0;
  if (hour > 23 || minute > 59 || second > 59) {
    throw new RangeError(
      `Invalid local time "${localTime}": hours must be 00–23 and minutes/seconds 00–59.`,
    );
  }

  const dayRange = getLocalDayRange(localDate, timeZone);
  const wallAsUtcMs = makeUtcMs(year, month - 1, day, hour, minute, second);

  const offsetCandidates = new Set<number>([
    getZoneOffsetMsAt(dayRange.startMs, timeZone),
    getZoneOffsetMsAt(dayRange.endMs - 1000, timeZone),
  ]);
  const sortedCandidateMs = [...offsetCandidates]
    .map((offset) => wallAsUtcMs + offset)
    .sort((left, right) => left - right);

  const matches: string[] = [];
  for (const candidateMs of sortedCandidateMs) {
    const parts = getZonedDateTimeParts(candidateMs, timeZone);
    if (
      parts.isoDate === localDate &&
      parts.hour === hour &&
      parts.minute === minute &&
      parts.second === second
    ) {
      matches.push(new Date(candidateMs).toISOString());
    }
  }
  return matches;
}

export function getLocalDateTimeInputParts(
  instantIso: string,
  timeZone: string,
): LocalDateTimeInputParts {
  const instantMs = Date.parse(instantIso);
  if (!Number.isFinite(instantMs)) {
    throw new RangeError(`Invalid ISO instant: "${instantIso}".`);
  }
  const parts = getZonedDateTimeParts(instantMs, timeZone);
  const localTime =
    parts.second !== 0
      ? `${padTwo(parts.hour)}:${padTwo(parts.minute)}:${padTwo(parts.second)}`
      : `${padTwo(parts.hour)}:${padTwo(parts.minute)}`;

  const matchingInstants = listLocalDateTimeInstants(parts.isoDate, localTime, timeZone);
  const isAmbiguousDst = matchingInstants.length > 1;
  const secondMatch = matchingInstants[1];
  const instantWholeSeconds = Math.floor(instantMs / 1000);
  const dstOccurrence: DstDisambiguation =
    isAmbiguousDst &&
    secondMatch !== undefined &&
    Math.floor(Date.parse(secondMatch) / 1000) === instantWholeSeconds
      ? "later"
      : "earlier";

  return {
    localDate: parts.isoDate,
    localTime,
    dstOccurrence,
    isAmbiguousDst,
  };
}

/**
 * Resolves a local calendar date (`YYYY-MM-DD`) and 24-hour wall time (`HH:MM` or `HH:MM:SS`)
 * in an explicit IANA timezone into a UTC ISO-8601 instant.
 * - On fall-back DST repeated times, selects `disambiguation` (`"earlier"` by default or `"later"`).
 * - On spring-forward DST nonexistent times, throws a RangeError explaining the gap.
 */
export function resolveLocalDateTimeToInstantIso(
  localDate: string,
  localTime: string,
  timeZone: string,
  disambiguation: DstDisambiguation = "earlier",
): string {
  const matches = listLocalDateTimeInstants(localDate, localTime, timeZone);
  if (matches.length === 0) {
    throw new RangeError(
      `Local time ${localTime.trim()} on ${localDate} does not exist in ${timeZone} (daylight-saving spring-forward gap).`,
    );
  }
  if (disambiguation === "later" && matches.length > 1) {
    return matches[matches.length - 1] ?? matches[0] ?? "";
  }
  return matches[0] ?? "";
}

/**
 * Derives the canonical half-open local calendar day [startMs, endMs) between
 * consecutive midnights in `timeZone`. Produces 23-hour spring-forward and
 * 25-hour fall-back ranges on DST transition dates.
 */
export function getLocalDayRange(localDate: string, timeZone: string): LocalDayRange {
  const startMs = getLocalDayStartMs(localDate, timeZone);
  const nextDate = addCalendarDays(localDate, 1);
  const endMs = getLocalDayStartMs(nextDate, timeZone);

  assertValidHalfOpenInterval({ startMs, endMs });

  return {
    localDate,
    reportingTimeZone: timeZone,
    startMs,
    endMs,
    durationMs: endMs - startMs,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
  };
}
