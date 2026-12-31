import type { EditedTimelineTotals } from "./editedTimeline.ts";
import type { ObservedTimelineSpan, ObservedTimelineTotals } from "./reconstruct.ts";
import {
  assertValidReportingTimeZone,
  getLocalDayStartMs,
  getZonedDateTimeParts,
  listLocalDateTimeInstants,
} from "./timeZone.ts";

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MAX_DATE_FORMATTER_CACHE = 32;

const longDateFormatters = new Map<string, Intl.DateTimeFormat>();
const shortDateFormatters = new Map<string, Intl.DateTimeFormat>();

export interface ObservedAppSummary {
  /** Attributed website host when web evidence replaced browser app attribution, otherwise app name. */
  readonly app: string;
  readonly kind: "app" | "site";
  readonly durationMs: number;
  readonly percent: number;
  readonly spanCount: number;
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

function compareLexicographically(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

function getCachedDateFormatter(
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
  if (cache.size >= MAX_DATE_FORMATTER_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(timeZone, formatter);
  return formatter;
}

/**
 * Formats an already-summed elapsed duration in milliseconds for display.
 * Callers must always sum exact milliseconds before rounding for display.
 */
export function formatDurationMs(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new RangeError(`Expected a non-negative finite durationMs. Received: ${String(durationMs)}.`);
  }

  if (durationMs === 0) {
    return "0m";
  }

  if (durationMs < MS_PER_SECOND) return "<1s";
  if (durationMs < MS_PER_MINUTE) {
    const seconds = Math.round(durationMs / MS_PER_SECOND);
    return seconds === 60 ? "1m" : `${String(seconds)}s`;
  }

  const totalMinutes = Math.round(durationMs / MS_PER_MINUTE);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) {
    return `${String(minutes)}m`;
  }
  if (minutes === 0) {
    return `${String(hours)}h`;
  }
  return `${String(hours)}h ${String(minutes)}m`;
}

/**
 * Formats an exact elapsed duration in milliseconds without rounding away non-zero seconds.
 * Whole-minute durations render identically to `formatDurationMs` (e.g. `"15m"`, `"1h 30m"`),
 * while sub-minute or mixed durations preserve exact seconds (e.g. `"45s"`, `"1m 30s"`, `"1h 1m 30s"`).
 */
export function formatExactDurationMs(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new RangeError(`Expected a non-negative finite durationMs. Received: ${String(durationMs)}.`);
  }

  if (durationMs === 0) {
    return "0m";
  }

  if (durationMs < MS_PER_SECOND) {
    return "<1s";
  }

  const totalSeconds = Math.round(durationMs / MS_PER_SECOND);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (hours > 0) {
    parts.push(`${String(hours)}h`);
  }
  if (minutes > 0) {
    parts.push(`${String(minutes)}m`);
  }
  if (seconds > 0) {
    parts.push(`${String(seconds)}s`);
  }
  return parts.join(" ");
}

function formatZonedTime(
  instantIso: string,
  timeZone: string,
  includeNonZeroSeconds: boolean,
  options?: {
    readonly milliseconds?: boolean;
    readonly isRangeEnd?: boolean;
    readonly rangeEndIso?: string;
  },
): string {
  const instantMs = Date.parse(instantIso);
  if (!Number.isFinite(instantMs)) {
    throw new RangeError(`Invalid ISO instant: "${instantIso}".`);
  }

  const parts = getZonedDateTimeParts(instantMs, timeZone);
  if (
    options?.isRangeEnd === true &&
    options.rangeEndIso !== undefined &&
    instantMs === Date.parse(options.rangeEndIso) &&
    parts.hour === 0 &&
    parts.minute === 0 &&
    parts.second === 0
  ) {
    return "24:00";
  }

  const hhmm = `${padTwo(parts.hour)}:${padTwo(parts.minute)}`;
  if (options?.milliseconds || (includeNonZeroSeconds && instantMs % 1000 !== 0)) {
    const fraction = new Date(instantMs).getUTCMilliseconds();
    return `${hhmm}:${padTwo(parts.second)}.${String(fraction).padStart(3, "0")}`;
  }
  return includeNonZeroSeconds && parts.second !== 0 ? `${hhmm}:${padTwo(parts.second)}` : hhmm;
}

/**
 * Formats an ISO-8601 instant as 24-hour HH:MM in an explicit IANA timezone.
 * When formatting the right endpoint of a local day that lands on next-day 00:00,
 * pass `isRangeEnd: true` and `rangeEndIso` to render `"24:00"`.
 */
export function formatLocalTimeInTimeZone(
  instantIso: string,
  timeZone: string,
  options?: {
    readonly milliseconds?: boolean;
    readonly isRangeEnd?: boolean;
    readonly rangeEndIso?: string;
  },
): string {
  return formatZonedTime(instantIso, timeZone, false, options);
}

/**
 * Formats an ISO-8601 instant as 24-hour HH:MM when seconds are zero, or HH:MM:SS
 * when seconds are non-zero (preserving `"24:00"` for exact local-day end boundaries).
 */
export function formatExactLocalTimeInTimeZone(
  instantIso: string,
  timeZone: string,
  options?: {
    readonly milliseconds?: boolean;
    readonly isRangeEnd?: boolean;
    readonly rangeEndIso?: string;
  },
): string {
  return formatZonedTime(instantIso, timeZone, true, options);
}

/**
 * Formats an instant for live gesture previews, adding a compact short local date prefix
 * (e.g. `"Tue, Mar 10 00:10"`) whenever the instant falls on a different local calendar day
 * than `baseLocalDate` (unless rendered as `"24:00"` at the exact end of `baseLocalDate`),
 * and disambiguating repeated fall-back DST local wall times with `"(earlier)"` / `"(later)"`.
 */
export function formatLocalDateTimePreview(
  instantIso: string,
  timeZone: string,
  baseLocalDate: string,
  options?: {
    readonly milliseconds?: boolean;
    readonly isRangeEnd?: boolean;
    readonly rangeEndIso?: string;
  },
): string {
  const timeText = formatExactLocalTimeInTimeZone(instantIso, timeZone, options);
  if (timeText === "24:00") {
    return timeText;
  }
  const instantMs = Date.parse(instantIso);
  const parts = getZonedDateTimeParts(instantMs, timeZone);
  const localDate = `${String(parts.year)}-${padTwo(parts.month)}-${padTwo(parts.day)}`;
  const hhmmss = `${padTwo(parts.hour)}:${padTwo(parts.minute)}:${padTwo(parts.second)}`;
  const candidates = listLocalDateTimeInstants(localDate, hhmmss, timeZone);
  let dstSuffix = "";
  if (candidates.length > 1) {
    const truncatedMs = Math.floor(instantMs / MS_PER_SECOND) * MS_PER_SECOND;
    const matchIndex = candidates.findIndex(
      (candidateIso) =>
        Math.floor(Date.parse(candidateIso) / MS_PER_SECOND) * MS_PER_SECOND === truncatedMs,
    );
    dstSuffix = matchIndex === 1 ? " (later)" : " (earlier)";
  }
  const displayTime = `${timeText}${dstSuffix}`;
  if (localDate === baseLocalDate) {
    return displayTime;
  }
  return `${formatShortLocalDateLabel(localDate, timeZone)} ${displayTime}`;
}

export function formatLocalDateLabel(localDate: string, timeZone: string): string {
  const dayStartMs = getLocalDayStartMs(localDate, timeZone);
  const formatter = getCachedDateFormatter(longDateFormatters, timeZone, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  return formatter.format(new Date(dayStartMs));
}

export function formatShortLocalDateLabel(localDate: string, timeZone: string): string {
  const dayStartMs = getLocalDayStartMs(localDate, timeZone);
  const formatter = getCachedDateFormatter(shortDateFormatters, timeZone, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return formatter.format(new Date(dayStartMs));
}

/**
 * Formats an inclusive seven-day local week range (e.g. `"Mar 9 – Mar 15, 2026"`
 * or `"Dec 28, 2026 – Jan 3, 2027"`).
 */
export function formatLocalWeekRangeLabel(
  weekStartDate: string,
  weekEndDate: string,
  timeZone: string,
): string {
  assertValidReportingTimeZone(timeZone);
  const startMs = getLocalDayStartMs(weekStartDate, timeZone);
  const endMs = getLocalDayStartMs(weekEndDate, timeZone);
  const startParts = getZonedDateTimeParts(startMs, timeZone);
  const endParts = getZonedDateTimeParts(endMs, timeZone);

  const monthDayFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
  });
  const startLabel = monthDayFormatter.format(new Date(startMs));
  const endLabel = monthDayFormatter.format(new Date(endMs));

  if (startParts.year === endParts.year) {
    return `${startLabel} – ${endLabel}, ${String(endParts.year)}`;
  }
  return `${startLabel}, ${String(startParts.year)} – ${endLabel}, ${String(endParts.year)}`;
}

/**
 * Returns the total observed coverage duration across confirmed active, idle,
 * and unknown spans without merging Observed with Edited.
 */
export function getObservedCoverageTotalMs(totals: ObservedTimelineTotals): number {
  return totals.activeMs + totals.idleMs + totals.unknownMs;
}

/**
 * Returns the total Edited timeline coverage across observed active, manual entries,
 * hidden spans, idle gaps, and unknown spans (never summing Observed and Edited together).
 */
export function getEditedCoverageTotalMs(totals: EditedTimelineTotals): number {
  return (
    totals.observedActiveMs +
    totals.manualEntryMs +
    totals.hiddenMs +
    totals.idleMs +
    totals.unknownMs
  );
}

/**
 * Aggregates confirmed active durations by attributed site or application using exact
 * milliseconds before computing display share percentages. An attributed website replaces
 * the corresponding browser app duration for that interval without double counting.
 */
export function summarizeObservedApps(
  spans: readonly ObservedTimelineSpan[],
): ObservedAppSummary[] {
  const totalsByKey = new Map<
    string,
    { readonly label: string; readonly kind: "app" | "site"; durationMs: number; spanCount: number }
  >();
  let totalActiveMs = 0;

  for (const span of spans) {
    if (span.kind !== "active") {
      continue;
    }
    totalActiveMs += span.durationMs;
    const isSite = span.site !== undefined && span.site.length > 0;
    const label = isSite ? span.site : span.app;
    const kind: "app" | "site" = isSite ? "site" : "app";
    const key = `${kind}\0${label}`;
    const existing = totalsByKey.get(key);
    if (existing !== undefined) {
      existing.durationMs += span.durationMs;
      existing.spanCount += 1;
    } else {
      totalsByKey.set(key, { label, kind, durationMs: span.durationMs, spanCount: 1 });
    }
  }

  if (totalActiveMs === 0) {
    return [];
  }

  return [...totalsByKey.values()]
    .sort(
      (left, right) =>
        right.durationMs - left.durationMs ||
        compareLexicographically(left.label, right.label) ||
        compareLexicographically(left.kind, right.kind),
    )
    .map((stats) => ({
      app: stats.label,
      kind: stats.kind,
      durationMs: stats.durationMs,
      percent: Math.round((stats.durationMs / totalActiveMs) * 100),
      spanCount: stats.spanCount,
    }));
}
