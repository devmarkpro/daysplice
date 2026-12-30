import type { EditedTimelineTotals } from "./editedTimeline.ts";
import type { ObservedTimelineSpan, ObservedTimelineTotals } from "./reconstruct.ts";
import {
  assertValidReportingTimeZone,
  getLocalDayStartMs,
  getZonedDateTimeParts,
} from "./timeZone.ts";

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MAX_DATE_FORMATTER_CACHE = 32;

const longDateFormatters = new Map<string, Intl.DateTimeFormat>();
const shortDateFormatters = new Map<string, Intl.DateTimeFormat>();

export interface ObservedAppSummary {
  readonly app: string;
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

  if (durationMs < MS_PER_MINUTE) {
    const seconds = Math.max(1, Math.round(durationMs / MS_PER_SECOND));
    return `${String(seconds)}s`;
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
 * Formats an ISO-8601 instant as 24-hour HH:MM in an explicit IANA timezone.
 * When formatting the right endpoint of a local day that lands on next-day 00:00,
 * pass `isRangeEnd: true` and `rangeEndIso` to render `"24:00"`.
 */
export function formatLocalTimeInTimeZone(
  instantIso: string,
  timeZone: string,
  options?: {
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

  return `${padTwo(parts.hour)}:${padTwo(parts.minute)}`;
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
 * Aggregates confirmed active durations by application using exact milliseconds
 * before computing display share percentages.
 */
export function summarizeObservedApps(
  spans: readonly ObservedTimelineSpan[],
): ObservedAppSummary[] {
  const totalsByApp = new Map<string, { durationMs: number; spanCount: number }>();
  let totalActiveMs = 0;

  for (const span of spans) {
    if (span.kind !== "active") {
      continue;
    }
    totalActiveMs += span.durationMs;
    const existing = totalsByApp.get(span.app);
    if (existing !== undefined) {
      existing.durationMs += span.durationMs;
      existing.spanCount += 1;
    } else {
      totalsByApp.set(span.app, { durationMs: span.durationMs, spanCount: 1 });
    }
  }

  if (totalActiveMs === 0) {
    return [];
  }

  return [...totalsByApp.entries()]
    .sort(
      ([leftApp, leftStats], [rightApp, rightStats]) =>
        rightStats.durationMs - leftStats.durationMs ||
        compareLexicographically(leftApp, rightApp),
    )
    .map(([app, stats]) => ({
      app,
      durationMs: stats.durationMs,
      percent: Math.round((stats.durationMs / totalActiveMs) * 100),
      spanCount: stats.spanCount,
    }));
}
