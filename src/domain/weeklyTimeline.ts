import {
  computeEditedTimelineTotals,
  type EditedTimelineSpan,
  type EditedTimelineTotals,
} from "./editedTimeline.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";
import {
  computeObservedTimelineTotals,
  resolveUniformSourceUrl,
  type ObservedSourceReference,
  type ObservedTimelineSpan,
  type ObservedTimelineTotals,
} from "./reconstruct.ts";
import {
  addCalendarDays,
  assertValidReportingTimeZone,
  getLocalDayRange,
  getZonedDateTimeParts,
  listLocalDateTimeInstants,
  parseIsoDateParts,
  type LocalDayRange,
} from "./timeZone.ts";

const MS_PER_SECOND = 1000;

export type LocalWeekDates = readonly [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

export interface LocalWeekRange {
  readonly weekStartDate: string;
  readonly weekEndDate: string;
  readonly reportingTimeZone: string;
  readonly dates: LocalWeekDates;
  readonly days: readonly LocalDayRange[];
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly start: string;
  readonly end: string;
}

export interface WeeklySlicedSpan<
  TSpan extends ObservedTimelineSpan | EditedTimelineSpan = EditedTimelineSpan,
> {
  readonly localDate: string;
  readonly span: TSpan;
  readonly continuationGroupId: string;
  readonly selectionKey: string;
  readonly isOvernightContinuation: boolean;
}

export interface WeeklyDaySlice {
  readonly localDate: string;
  readonly range: LocalDayRange;
  readonly observedSpans: readonly WeeklySlicedSpan<ObservedTimelineSpan>[];
  readonly editedSpans: readonly WeeklySlicedSpan<EditedTimelineSpan>[];
  readonly observedTotals: ObservedTimelineTotals;
  readonly editedTotals: EditedTimelineTotals;
}

export interface WeeklyTimelineSliceResult {
  readonly week: LocalWeekRange;
  readonly days: readonly WeeklyDaySlice[];
  readonly weeklyObservedTotals: ObservedTimelineTotals;
  readonly weeklyEditedTotals: EditedTimelineTotals;
}

export interface WeeklyGridSlot {
  readonly key: string;
  readonly label: string;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly dstPass: 0 | 1;
  readonly showTickLabel: boolean;
}

export interface WeeklyGridPlacement {
  readonly localDate: string;
  readonly columnIndex: number;
  readonly startRow: number;
  readonly endRow: number;
  readonly sliced: WeeklySlicedSpan<EditedTimelineSpan>;
}

export interface WeeklyTimeGrid {
  readonly slots: readonly WeeklyGridSlot[];
  readonly hasRepeatedDstHour: boolean;
  readonly placementsByDate: Readonly<Record<string, readonly WeeklyGridPlacement[]>>;
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

function padThree(value: number): string {
  return String(value).padStart(3, "0");
}

function compareSlotKeys(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/**
 * Returns the seven consecutive ISO Monday–Sunday local calendar dates containing `anchorIsoDate`.
 */
export function getLocalWeekDates(anchorIsoDate: string): LocalWeekDates {
  const { year, month, day } = parseIsoDateParts(anchorIsoDate);
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const offsetFromMonday = (utcDay + 6) % 7;
  const monday = addCalendarDays(anchorIsoDate, -offsetFromMonday);
  return [
    monday,
    addCalendarDays(monday, 1),
    addCalendarDays(monday, 2),
    addCalendarDays(monday, 3),
    addCalendarDays(monday, 4),
    addCalendarDays(monday, 5),
    addCalendarDays(monday, 6),
  ];
}

/**
 * Resolves the exact half-open UTC instant bounds `[Monday 00:00, next Monday 00:00)`
 * and all seven `LocalDayRange` slices for the ISO week containing `anchorIsoDate`
 * in `reportingTimeZone` (handling 23h spring-forward and 25h fall-back DST days).
 */
export function getLocalWeekRange(
  anchorIsoDate: string,
  reportingTimeZone: string,
): LocalWeekRange {
  assertValidReportingTimeZone(reportingTimeZone);
  const dates = getLocalWeekDates(anchorIsoDate);
  const days = dates.map((date) => getLocalDayRange(date, reportingTimeZone));
  const firstDay = days[0];
  const lastDay = days[6];
  if (firstDay === undefined || lastDay === undefined) {
    throw new RangeError(`Unable to compute 7-day local week for "${anchorIsoDate}".`);
  }

  return {
    weekStartDate: dates[0],
    weekEndDate: dates[6],
    reportingTimeZone,
    dates,
    days,
    startMs: firstDay.startMs,
    endMs: lastDay.endMs,
    durationMs: lastDay.endMs - firstDay.startMs,
    start: firstDay.start,
    end: lastDay.end,
  };
}

/**
 * Resolves the default 09:00–09:30 local wall-clock interval for creating a new entry
 * on `localDate` in `reportingTimeZone` without shifting across early-morning DST changes.
 */
export function getDefaultNewEntryInterval(
  localDate: string,
  reportingTimeZone: string,
): { readonly startIso: string; readonly endIso: string } {
  const startCandidate = listLocalDateTimeInstants(localDate, "09:00", reportingTimeZone)[0];
  const endCandidate = listLocalDateTimeInstants(localDate, "09:30", reportingTimeZone)[0];
  if (
    startCandidate !== undefined &&
    endCandidate !== undefined &&
    Date.parse(endCandidate) > Date.parse(startCandidate)
  ) {
    return {
      startIso: startCandidate,
      endIso: endCandidate,
    };
  }
  const day = getLocalDayRange(localDate, reportingTimeZone);
  const fallbackStartMs = Math.min(day.startMs + 9 * 3_600_000, day.endMs - 30 * 60_000);
  return {
    startIso: new Date(fallbackStartMs).toISOString(),
    endIso: new Date(Math.min(fallbackStartMs + 30 * 60_000, day.endMs)).toISOString(),
  };
}

function clipSourceReferencesToDay(
  sources: readonly ObservedSourceReference[],
  dayStartMs: number,
  dayEndMs: number,
): ObservedSourceReference[] {
  const clipped: ObservedSourceReference[] = [];
  for (const source of sources) {
    const startMs = parseIsoInstantMs(source.start);
    const endMs = parseIsoInstantMs(source.end);
    if (endMs <= dayStartMs || startMs >= dayEndMs) {
      continue;
    }
    const nextStartMs = Math.max(startMs, dayStartMs);
    const nextEndMs = Math.min(endMs, dayEndMs);
    if (nextEndMs <= nextStartMs) {
      continue;
    }
    const origStartMs = parseIsoInstantMs(source.originalStart);
    const origEndMs = parseIsoInstantMs(source.originalEnd);
    clipped.push({
      ...source,
      start: new Date(nextStartMs).toISOString(),
      end: new Date(nextEndMs).toISOString(),
      durationMs: nextEndMs - nextStartMs,
      continuesBefore: origStartMs < dayStartMs,
      continuesAfter: origEndMs > dayEndMs,
    });
  }
  return clipped;
}

/**
 * Returns the canonical continuation group ID for an observed or edited span.
 * Shared across Day and Week views so overnight spans link consistently.
 */
export function getTimelineSpanContinuationGroupId(span: EditedTimelineSpan): string {
  if (span.kind === "manual-entry") {
    return `entry:${span.entryId}`;
  }
  if (span.kind === "hidden") {
    return `hidden:${span.hiddenSpanId}`;
  }
  if (span.kind === "active") {
    return span.site !== undefined
      ? `active:${span.start}:${span.end}:${span.app}:${span.site}`
      : `active:${span.start}:${span.end}:${span.app}`;
  }
  if (span.kind === "unknown") {
    return `unknown:${span.reason}:${span.start}:${span.end}`;
  }
  return `idle:${span.start}:${span.end}`;
}

/**
 * Returns a stable cross-view selection key shared between Day and Week views.
 * Saved entries identify by `entryId`; hidden spans by `hiddenSpanId`; observed spans by kind/instants/app.
 */
export function getTimelineSpanSelectionKey(span: EditedTimelineSpan): string {
  if (span.kind === "manual-entry") {
    return `entry:${span.entryId}`;
  }
  if (span.kind === "hidden") {
    return `hidden:${span.hiddenSpanId}`;
  }
  if (span.kind === "active") {
    return span.site !== undefined
      ? `active:${span.start}:${span.end}:${span.app}:${span.site}`
      : `active:${span.start}:${span.end}:${span.app}`;
  }
  if (span.kind === "unknown") {
    return `unknown:${span.reason}:${span.start}:${span.end}`;
  }
  return `idle:${span.start}:${span.end}`;
}

function clipObservedSpanToDay(
  span: ObservedTimelineSpan,
  day: LocalDayRange,
): WeeklySlicedSpan<ObservedTimelineSpan> | null {
  const spanStartMs = parseIsoInstantMs(span.start);
  const spanEndMs = parseIsoInstantMs(span.end);
  if (spanEndMs <= day.startMs || spanStartMs >= day.endMs) {
    return null;
  }

  const nextStartMs = Math.max(spanStartMs, day.startMs);
  const nextEndMs = Math.min(spanEndMs, day.endMs);
  if (nextEndMs <= nextStartMs) {
    return null;
  }

  const nextStart = new Date(nextStartMs).toISOString();
  const nextEnd = new Date(nextEndMs).toISOString();
  const durationMs = nextEndMs - nextStartMs;
  const continuesBefore =
    (span.continuesBefore && spanStartMs <= day.startMs) || spanStartMs < day.startMs;
  const continuesAfter = (span.continuesAfter && spanEndMs >= day.endMs) || spanEndMs > day.endMs;
  const continuationGroupId = getTimelineSpanContinuationGroupId(span);

  let clipped: ObservedTimelineSpan;
  if (span.kind === "active") {
    const clippedSources = clipSourceReferencesToDay(span.sources, day.startMs, day.endMs);
    const uniformUrl =
      span.site !== undefined ? resolveUniformSourceUrl(clippedSources) : undefined;
    const { url: _ignoredUrl, ...spanRest } = span;
    clipped = {
      ...spanRest,
      start: nextStart,
      end: nextEnd,
      durationMs,
      continuesBefore,
      continuesAfter,
      ...(uniformUrl !== undefined ? { url: uniformUrl } : {}),
      sources: clippedSources,
    };
  } else if (span.kind === "unknown") {
    clipped = {
      ...span,
      start: nextStart,
      end: nextEnd,
      durationMs,
      continuesBefore,
      continuesAfter,
      sources: clipSourceReferencesToDay(span.sources, day.startMs, day.endMs),
    };
  } else {
    clipped = {
      ...span,
      start: nextStart,
      end: nextEnd,
      durationMs,
      continuesBefore,
      continuesAfter,
    };
  }

  return {
    localDate: day.localDate,
    span: clipped,
    continuationGroupId,
    selectionKey: getTimelineSpanSelectionKey(clipped),
    isOvernightContinuation: continuesBefore || continuesAfter,
  };
}

function clipEditedSpanToDay(
  span: EditedTimelineSpan,
  day: LocalDayRange,
): WeeklySlicedSpan<EditedTimelineSpan> | null {
  if (span.kind === "active" || span.kind === "idle" || span.kind === "unknown") {
    return clipObservedSpanToDay(span, day);
  }

  const spanStartMs = parseIsoInstantMs(span.start);
  const spanEndMs = parseIsoInstantMs(span.end);
  if (spanEndMs <= day.startMs || spanStartMs >= day.endMs) {
    return null;
  }

  const nextStartMs = Math.max(spanStartMs, day.startMs);
  const nextEndMs = Math.min(spanEndMs, day.endMs);
  if (nextEndMs <= nextStartMs) {
    return null;
  }

  // Only flag continuation when this visible piece actually reaches or crosses the local midnight boundary
  // (preventing a partial hidden fragment split by a manual entry before midnight from falsely showing "Continues ->").
  const continuesBefore =
    (span.continuesBefore && spanStartMs <= day.startMs) || spanStartMs < day.startMs;
  const continuesAfter = (span.continuesAfter && spanEndMs >= day.endMs) || spanEndMs > day.endMs;
  const clipped: EditedTimelineSpan = {
    ...span,
    start: new Date(nextStartMs).toISOString(),
    end: new Date(nextEndMs).toISOString(),
    durationMs: nextEndMs - nextStartMs,
    continuesBefore,
    continuesAfter,
  };

  return {
    localDate: day.localDate,
    span: clipped,
    continuationGroupId: getTimelineSpanContinuationGroupId(span),
    selectionKey: getTimelineSpanSelectionKey(clipped),
    isOvernightContinuation: continuesBefore || continuesAfter,
  };
}

/**
 * Slices a seven-day Observed + Edited timeline into seven exact local calendar day columns
 * in `reportingTimeZone`, reusing the single canonical Observed and Edited totals calculators
 * and preserving overnight continuation linkage across midnight.
 */
export function sliceWeeklyEditedTimeline(input: {
  readonly anchorDate: string;
  readonly reportingTimeZone: string;
  readonly observedSpans: readonly ObservedTimelineSpan[];
  readonly editedSpans: readonly EditedTimelineSpan[];
}): WeeklyTimelineSliceResult {
  const week = getLocalWeekRange(input.anchorDate, input.reportingTimeZone);

  const days: WeeklyDaySlice[] = week.days.map((day) => {
    const observedSpans: WeeklySlicedSpan<ObservedTimelineSpan>[] = [];
    for (const span of input.observedSpans) {
      const clipped = clipObservedSpanToDay(span, day);
      if (clipped !== null) {
        observedSpans.push(clipped);
      }
    }

    const editedSpans: WeeklySlicedSpan<EditedTimelineSpan>[] = [];
    for (const span of input.editedSpans) {
      const clipped = clipEditedSpanToDay(span, day);
      if (clipped !== null) {
        editedSpans.push(clipped);
      }
    }

    return {
      localDate: day.localDate,
      range: day,
      observedSpans,
      editedSpans,
      observedTotals: computeObservedTimelineTotals(observedSpans.map((item) => item.span)),
      editedTotals: computeEditedTimelineTotals(editedSpans.map((item) => item.span)),
    };
  });

  const weeklyObservedTotals = computeObservedTimelineTotals(
    days.flatMap((day) => day.observedSpans.map((item) => item.span)),
  );
  const weeklyEditedTotals = computeEditedTimelineTotals(
    days.flatMap((day) => day.editedSpans.map((item) => item.span)),
  );

  return {
    week,
    days,
    weeklyObservedTotals,
    weeklyEditedTotals,
  };
}

interface RawSlotDescriptor {
  readonly id: string;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly ms: number;
  readonly dstPass: 0 | 1;
}

function buildSlotDescriptor(
  instantIso: string,
  day: LocalDayRange,
  reportingTimeZone: string,
  isEndEndpoint: boolean,
): RawSlotDescriptor {
  const instantMs = parseIsoInstantMs(instantIso);
  if (isEndEndpoint && instantMs === day.endMs) {
    return {
      id: "24:00:00.000|0",
      hour: 24,
      minute: 0,
      second: 0,
      ms: 0,
      dstPass: 0,
    };
  }

  const parts = getZonedDateTimeParts(instantMs, reportingTimeZone);
  const subSecondMs = ((instantMs % MS_PER_SECOND) + MS_PER_SECOND) % MS_PER_SECOND;
  const hhmmss = `${padTwo(parts.hour)}:${padTwo(parts.minute)}:${padTwo(parts.second)}`;
  const candidates = listLocalDateTimeInstants(parts.isoDate, hhmmss, reportingTimeZone);
  let dstPass: 0 | 1 = 0;
  if (candidates.length > 1) {
    const truncatedMs = Math.floor(instantMs / MS_PER_SECOND) * MS_PER_SECOND;
    const matchIndex = candidates.findIndex(
      (candidateIso) =>
        Math.floor(Date.parse(candidateIso) / MS_PER_SECOND) * MS_PER_SECOND === truncatedMs,
    );
    if (matchIndex === 1) {
      dstPass = 1;
    }
  }

  return {
    id: `${padTwo(parts.hour)}:${padTwo(parts.minute)}:${padTwo(parts.second)}.${padThree(subSecondMs)}|${String(dstPass)}`,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
    ms: subSecondMs,
    dstPass,
  };
}

/**
 * Builds a chronological sort key so all earlier-pass slots across a repeated DST period
 * (including 30m, 1h, and multi-hour rollbacks such as `Antarctica/Troll`'s 2h shift)
 * strictly precede all later-pass slots in that period.
 */
function buildChronologicalSlotSortKey(
  slot: RawSlotDescriptor,
  repeatedHourRange: { readonly minHour: number; readonly maxHour: number } | null,
): string {
  const wallTime = `${padTwo(slot.hour)}:${padTwo(slot.minute)}:${padTwo(slot.second)}.${padThree(slot.ms)}`;
  if (
    repeatedHourRange !== null &&
    slot.hour >= repeatedHourRange.minHour &&
    slot.hour <= repeatedHourRange.maxHour
  ) {
    return `${padTwo(repeatedHourRange.minHour)}|${String(slot.dstPass)}|${wallTime}`;
  }
  return `${padTwo(slot.hour)}|0|${wallTime}`;
}

/**
 * Builds a shared aligned CSS-grid slot table across all seven local days of a week:
 * - Aligns identical local wall times (`HH:MM`) across dates on shared horizontal grid lines.
 * - Compresses empty overnight periods (only emitting boundaries present in visible spans).
 * - Orders full repeated fall-back DST periods (including 2-hour rollbacks like Antarctica/Troll)
 *   chronologically so all earlier-pass slots precede all later-pass slots without overlaps.
 * - Guarantees `endRow > startRow` for every valid span including sub-second fragments.
 */
export function buildWeeklyTimeGrid(
  days: readonly WeeklyDaySlice[],
  basis: "edited" | "observed",
  reportingTimeZone: string,
): WeeklyTimeGrid {
  const slotMap = new Map<string, RawSlotDescriptor>();
  const rawPlacements: {
    readonly localDate: string;
    readonly columnIndex: number;
    readonly startId: string;
    readonly endId: string;
    readonly sliced: WeeklySlicedSpan<EditedTimelineSpan>;
  }[] = [];

  for (let columnIndex = 0; columnIndex < days.length; columnIndex += 1) {
    const day = days[columnIndex];
    if (day === undefined) {
      continue;
    }
    const items = basis === "edited" ? day.editedSpans : day.observedSpans;
    for (const sliced of items) {
      const startSlot = buildSlotDescriptor(sliced.span.start, day.range, reportingTimeZone, false);
      const endSlot = buildSlotDescriptor(sliced.span.end, day.range, reportingTimeZone, true);
      slotMap.set(startSlot.id, startSlot);
      slotMap.set(endSlot.id, endSlot);
      rawPlacements.push({
        localDate: day.localDate,
        columnIndex,
        startId: startSlot.id,
        endId: endSlot.id,
        sliced,
      });
    }
  }

  const allSlots = [...slotMap.values()];
  const laterPassHours = allSlots
    .filter((slot) => slot.dstPass === 1)
    .map((slot) => slot.hour);
  const repeatedHourRange =
    laterPassHours.length > 0
      ? {
          minHour: Math.min(...laterPassHours),
          maxHour: Math.max(...laterPassHours),
        }
      : null;
  const hasRepeatedDstHour = repeatedHourRange !== null;

  const sortedRaw = allSlots
    .map((slot) => ({
      slot,
      sortKey: buildChronologicalSlotSortKey(slot, repeatedHourRange),
    }))
    .sort((left, right) => compareSlotKeys(left.sortKey, right.sortKey));

  const idToRow = new Map<string, number>();
  let lastShownHourKey = "";
  let lastShownLabel = "";

  const slots: WeeklyGridSlot[] = sortedRaw.map(({ slot, sortKey }, index) => {
    // Row 1 is the sticky date header row; time slots start on CSS grid row 2.
    idToRow.set(slot.id, index + 2);
    const baseTime =
      slot.hour === 24
        ? "24:00"
        : slot.second === 0
          ? `${padTwo(slot.hour)}:${padTwo(slot.minute)}`
          : `${padTwo(slot.hour)}:${padTwo(slot.minute)}:${padTwo(slot.second)}`;

    let label = baseTime;
    if (
      repeatedHourRange !== null &&
      slot.hour >= repeatedHourRange.minHour &&
      slot.hour <= repeatedHourRange.maxHour
    ) {
      label = `${baseTime} (${slot.dstPass === 1 ? "later" : "earlier"})`;
    }

    const hourKey = `${padTwo(slot.hour)}|${String(slot.dstPass)}`;
    const isBoundary = index === 0 || index === sortedRaw.length - 1;
    const isOnTheHour = slot.minute === 0 && slot.second === 0 && slot.ms === 0;
    const showTickLabel =
      label !== lastShownLabel && (isBoundary || isOnTheHour || hourKey !== lastShownHourKey);
    if (showTickLabel) {
      lastShownHourKey = hourKey;
      lastShownLabel = label;
    }

    return {
      key: sortKey,
      label,
      hour: slot.hour,
      minute: slot.minute,
      second: slot.second,
      dstPass: slot.dstPass,
      showTickLabel,
    };
  });

  const placementsByDate: Record<string, WeeklyGridPlacement[]> = {};
  for (const day of days) {
    placementsByDate[day.localDate] = [];
  }

  for (const raw of rawPlacements) {
    const startRow = idToRow.get(raw.startId) ?? 2;
    const endRow = Math.max(startRow + 1, idToRow.get(raw.endId) ?? startRow + 1);
    const bucket = placementsByDate[raw.localDate];
    if (bucket !== undefined) {
      bucket.push({
        localDate: raw.localDate,
        columnIndex: raw.columnIndex,
        startRow,
        endRow,
        sliced: raw.sliced,
      });
    }
  }

  return {
    slots,
    hasRepeatedDstHour,
    placementsByDate,
  };
}
