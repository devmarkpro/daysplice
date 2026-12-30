import {
  classifyCorrectionReason,
  findConflictingEntries,
  type EntryConflictSummary,
  type SavedTimelineEntry,
} from "./editedTimeline.ts";
import { formatLocalDateTimePreview } from "./format.ts";
import { assertValidHalfOpenInterval } from "./interval.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";
import {
  computeTimelineGesturePreview,
  DEFAULT_GESTURE_SNAP_MS,
  snapDeltaMs,
  type TimelineGestureKind,
} from "./timelineGesture.ts";
import {
  addCalendarDays,
  assertValidReportingTimeZone,
  getLocalDayRange,
  getZonedDateTimeParts,
  listLocalDateTimeInstants,
} from "./timeZone.ts";

const MS_PER_SECOND = 1000;
const MS_PER_DAY = 24 * 60 * 60 * MS_PER_SECOND;

export type WeeklyGestureDstStatus =
  | { readonly kind: "valid" }
  | {
      readonly kind: "ambiguous";
      readonly localDate: string;
      readonly localTime: string;
      readonly earlierStartIso: string;
      readonly laterStartIso: string;
      readonly message: string;
    }
  | {
      readonly kind: "nonexistent";
      readonly localDate: string;
      readonly localTime: string;
      readonly endLocalDate: string;
      readonly endLocalTime: string;
      readonly message: string;
    };

export interface WeeklyAffectedDateSummary {
  readonly localDate: string;
  readonly role: "origin-cleared" | "destination";
  readonly startLabel: string | null;
  readonly endLabel: string | null;
  readonly durationMs: number;
}

export interface WeeklyGesturePreview {
  readonly kind: TimelineGestureKind;
  readonly originalStart: string;
  readonly originalEnd: string;
  readonly nextStart: string;
  readonly nextEnd: string;
  readonly durationMs: number;
  readonly targetLocalDate: string;
  readonly dayOffset: number;
  readonly timeDeltaMs: number;
  readonly snapMs: number;
  readonly dstStatus: WeeklyGestureDstStatus;
  readonly affectedDates: readonly WeeklyAffectedDateSummary[];
  readonly conflicts: readonly EntryConflictSummary[];
  readonly changed: boolean;
  readonly requiresEditorHandoff: boolean;
  readonly correctionReason: "moved" | "resized";
}

export interface ComputeWeeklyGestureInput {
  readonly kind: TimelineGestureKind;
  readonly originalStartIso: string;
  readonly originalEndIso: string;
  readonly originLocalDate: string;
  readonly dayOffset: number;
  readonly rawTimeDeltaMs: number;
  readonly snapMs?: number;
  readonly minDurationMs?: number;
  readonly reportingTimeZone: string;
  readonly deviceId: string;
  readonly savedEntries: readonly SavedTimelineEntry[];
  readonly excludeEntryId?: string;
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

function formatWallTime(hour: number, minute: number, second: number): string {
  const hhmm = `${padTwo(hour)}:${padTwo(minute)}`;
  return second === 0 ? hhmm : `${hhmm}:${padTwo(second)}`;
}

function collectLocalDatesTouchedByInterval(
  startMs: number,
  endMs: number,
  reportingTimeZone: string,
): string[] {
  const firstDate = getZonedDateTimeParts(startMs, reportingTimeZone).isoDate;
  const lastInclusiveDate = getZonedDateTimeParts(
    Math.max(startMs, endMs - 1),
    reportingTimeZone,
  ).isoDate;
  const dates: string[] = [firstDate];
  let cursor = firstDate;
  while (cursor < lastInclusiveDate) {
    cursor = addCalendarDays(cursor, 1);
    dates.push(cursor);
  }
  return dates;
}

function buildAffectedDateSummaries(params: {
  readonly originalStartMs: number;
  readonly originalEndMs: number;
  readonly nextStartMs: number;
  readonly nextEndMs: number;
  readonly reportingTimeZone: string;
  readonly nonexistentTargetDate?: string;
}): WeeklyAffectedDateSummary[] {
  const originDates = collectLocalDatesTouchedByInterval(
    params.originalStartMs,
    params.originalEndMs,
    params.reportingTimeZone,
  );
  const destDates =
    params.nonexistentTargetDate !== undefined
      ? [params.nonexistentTargetDate]
      : collectLocalDatesTouchedByInterval(
          params.nextStartMs,
          params.nextEndMs,
          params.reportingTimeZone,
        );

  const uniqueDates = [...new Set([...originDates, ...destDates])].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );

  const summaries: WeeklyAffectedDateSummary[] = [];
  for (const localDate of uniqueDates) {
    if (params.nonexistentTargetDate !== undefined && localDate === params.nonexistentTargetDate) {
      summaries.push({
        localDate,
        role: "destination",
        startLabel: null,
        endLabel: null,
        durationMs: params.originalEndMs - params.originalStartMs,
      });
      continue;
    }

    const dayRange = getLocalDayRange(localDate, params.reportingTimeZone);
    const clipStartMs = Math.max(params.nextStartMs, dayRange.startMs);
    const clipEndMs = Math.min(params.nextEndMs, dayRange.endMs);
    if (clipEndMs > clipStartMs && params.nonexistentTargetDate === undefined) {
      summaries.push({
        localDate,
        role: "destination",
        startLabel: formatLocalDateTimePreview(
          new Date(clipStartMs).toISOString(),
          params.reportingTimeZone,
          localDate,
        ),
        endLabel: formatLocalDateTimePreview(
          new Date(clipEndMs).toISOString(),
          params.reportingTimeZone,
          localDate,
          { isRangeEnd: true, rangeEndIso: dayRange.end },
        ),
        durationMs: clipEndMs - clipStartMs,
      });
    } else {
      summaries.push({
        localDate,
        role: "origin-cleared",
        startLabel: null,
        endLabel: null,
        durationMs: 0,
      });
    }
  }
  return summaries;
}

/**
 * Computes a deterministic cross-date move or midnight-capable edge-resize preview
 * for the weekly shared time grid:
 * - Cross-date moves preserve exact elapsed duration (`originalEnd - originalStart`)
 *   and full millisecond snap precision.
 * - Detects and explains nonexistent (spring-forward) and ambiguous (fall-back, on
 *   either start or end) DST local times, requiring explicit editor confirmation.
 * - Edge resizes delegate directly to `computeTimelineGesturePreview` so clamping semantics
 *   stay identical between Day and Week and can cross midnight cleanly.
 * - Summarizes every affected calendar date without silent truncation and detects conflicts.
 */
export function computeWeeklyGesturePreview(
  input: ComputeWeeklyGestureInput,
): WeeklyGesturePreview {
  assertValidReportingTimeZone(input.reportingTimeZone);
  const originalStartMs = parseIsoInstantMs(input.originalStartIso);
  const originalEndMs = parseIsoInstantMs(input.originalEndIso);
  assertValidHalfOpenInterval({ startMs: originalStartMs, endMs: originalEndMs });

  const originalDurationMs = originalEndMs - originalStartMs;
  const snapMs =
    input.snapMs !== undefined && Number.isFinite(input.snapMs) && input.snapMs > 0
      ? input.snapMs
      : DEFAULT_GESTURE_SNAP_MS;

  const normalizedDayOffset =
    input.kind === "move" && Number.isFinite(input.dayOffset) ? Math.trunc(input.dayOffset) : 0;

  // Same-day move or any edge resize: reuse the single daily gesture calculation directly
  if (input.kind !== "move" || normalizedDayOffset === 0) {
    const originDay = getLocalDayRange(input.originLocalDate, input.reportingTimeZone);
    const daily = computeTimelineGesturePreview({
      kind: input.kind,
      originalStartIso: input.originalStartIso,
      originalEndIso: input.originalEndIso,
      rawDeltaMs: input.rawTimeDeltaMs,
      snapMs,
      ...(input.minDurationMs !== undefined ? { minDurationMs: input.minDurationMs } : {}),
      dayRangeStartIso: originDay.start,
      dayRangeEndIso: originDay.end,
      deviceId: input.deviceId,
      savedEntries: input.savedEntries,
      ...(input.excludeEntryId !== undefined ? { excludeEntryId: input.excludeEntryId } : {}),
    });

    const nextStartMs = parseIsoInstantMs(daily.nextStart);
    const nextEndMs = parseIsoInstantMs(daily.nextEnd);
    const targetLocalDate = getZonedDateTimeParts(nextStartMs, input.reportingTimeZone).isoDate;
    const affectedDates = buildAffectedDateSummaries({
      originalStartMs,
      originalEndMs,
      nextStartMs,
      nextEndMs,
      reportingTimeZone: input.reportingTimeZone,
    });

    return {
      kind: input.kind,
      originalStart: daily.originalStart,
      originalEnd: daily.originalEnd,
      nextStart: daily.nextStart,
      nextEnd: daily.nextEnd,
      durationMs: daily.durationMs,
      targetLocalDate,
      dayOffset: 0,
      timeDeltaMs: daily.deltaMs,
      snapMs: daily.snapMs,
      dstStatus: { kind: "valid" },
      affectedDates,
      conflicts: daily.conflicts,
      changed: daily.changed,
      requiresEditorHandoff: daily.conflicts.length > 0,
      correctionReason: daily.correctionReason,
    };
  }

  // Cross-date column move: calculate exact wall-clock offset in milliseconds (preserving
  // sub-second snap precision) and resolve on the destination date.
  const snappedTimeDeltaMs = snapDeltaMs(input.rawTimeDeltaMs, snapMs);
  const origStartParts = getZonedDateTimeParts(originalStartMs, input.reportingTimeZone);
  const origSubSecondMs = ((originalStartMs % MS_PER_SECOND) + MS_PER_SECOND) % MS_PER_SECOND;
  const baseMsOfDay =
    (origStartParts.hour * 3600 + origStartParts.minute * 60 + origStartParts.second) *
      MS_PER_SECOND +
    origSubSecondMs;
  const totalMs = baseMsOfDay + snappedTimeDeltaMs;
  const extraDays = Math.floor(totalMs / MS_PER_DAY);
  const wrappedMs = ((totalMs % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY;

  const targetSubSecondMs = wrappedMs % MS_PER_SECOND;
  const wrappedSeconds = Math.floor(wrappedMs / MS_PER_SECOND);
  const targetHour = Math.floor(wrappedSeconds / 3600);
  const targetMinute = Math.floor((wrappedSeconds % 3600) / 60);
  const targetSecond = wrappedSeconds % 60;
  const targetLocalTime = formatWallTime(targetHour, targetMinute, targetSecond);
  const resolvedTargetDate = addCalendarDays(
    origStartParts.isoDate,
    normalizedDayOffset + extraDays,
  );

  const startCandidates = listLocalDateTimeInstants(
    resolvedTargetDate,
    targetLocalTime,
    input.reportingTimeZone,
  );

  const originalStart = new Date(originalStartMs).toISOString();
  const originalEnd = new Date(originalEndMs).toISOString();

  if (startCandidates.length === 0) {
    // Nonexistent spring-forward DST wall time: keep exact attempted local date/time for editor handoff
    const endTotalMs = wrappedMs + originalDurationMs;
    const endExtraDays = Math.floor(endTotalMs / MS_PER_DAY);
    const endWrappedSeconds = Math.floor((((endTotalMs % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY) / MS_PER_SECOND);
    const endLocalDate = addCalendarDays(resolvedTargetDate, endExtraDays);
    const endLocalTime = formatWallTime(
      Math.floor(endWrappedSeconds / 3600),
      Math.floor((endWrappedSeconds % 3600) / 60),
      endWrappedSeconds % 60,
    );

    return {
      kind: "move",
      originalStart,
      originalEnd,
      nextStart: originalStart,
      nextEnd: originalEnd,
      durationMs: originalDurationMs,
      targetLocalDate: resolvedTargetDate,
      dayOffset: normalizedDayOffset,
      timeDeltaMs: snappedTimeDeltaMs,
      snapMs,
      dstStatus: {
        kind: "nonexistent",
        localDate: resolvedTargetDate,
        localTime: targetLocalTime,
        endLocalDate,
        endLocalTime,
        message: `${resolvedTargetDate} ${targetLocalTime} does not exist in ${input.reportingTimeZone} because clocks spring forward. Open the editor to pick a valid time.`,
      },
      affectedDates: buildAffectedDateSummaries({
        originalStartMs,
        originalEndMs,
        nextStartMs: originalStartMs,
        nextEndMs: originalEndMs,
        reportingTimeZone: input.reportingTimeZone,
        nonexistentTargetDate: resolvedTargetDate,
      }),
      conflicts: [],
      changed: true,
      requiresEditorHandoff: true,
      correctionReason: "moved",
    };
  }

  const firstCandidateIso = startCandidates[0] as string;
  const nextStartMs = parseIsoInstantMs(firstCandidateIso) + targetSubSecondMs;
  const nextEndMs = nextStartMs + originalDurationMs;
  assertValidHalfOpenInterval({ startMs: nextStartMs, endMs: nextEndMs });

  const nextStart = new Date(nextStartMs).toISOString();
  const nextEnd = new Date(nextEndMs).toISOString();

  // Check fall-back DST ambiguity on BOTH start AND end endpoints so repeated hours are always explained!
  const endParts = getZonedDateTimeParts(nextEndMs, input.reportingTimeZone);
  const endWallTime = formatWallTime(endParts.hour, endParts.minute, endParts.second);
  const endCandidates = listLocalDateTimeInstants(
    endParts.isoDate,
    endWallTime,
    input.reportingTimeZone,
  );

  let dstStatus: WeeklyGestureDstStatus = { kind: "valid" };
  if (startCandidates.length > 1) {
    dstStatus = {
      kind: "ambiguous",
      localDate: resolvedTargetDate,
      localTime: targetLocalTime,
      earlierStartIso: new Date(
        parseIsoInstantMs(startCandidates[0] as string) + targetSubSecondMs,
      ).toISOString(),
      laterStartIso: new Date(
        parseIsoInstantMs(startCandidates[1] as string) + targetSubSecondMs,
      ).toISOString(),
      message: `${resolvedTargetDate} ${targetLocalTime} occurs twice in ${input.reportingTimeZone} due to a fall-back daylight-saving transition. Confirm the earlier or later occurrence before saving.`,
    };
  } else if (endCandidates.length > 1) {
    dstStatus = {
      kind: "ambiguous",
      localDate: endParts.isoDate,
      localTime: endWallTime,
      earlierStartIso: nextStart,
      laterStartIso: nextStart,
      message: `End time ${endParts.isoDate} ${endWallTime} occurs twice in ${input.reportingTimeZone} due to a fall-back daylight-saving transition. Preserving elapsed duration selects the earlier occurrence; confirm in the editor before saving.`,
    };
  }

  const colliding = findConflictingEntries(
    input.savedEntries,
    input.deviceId,
    nextStart,
    nextEnd,
    input.excludeEntryId,
  );
  const conflicts: EntryConflictSummary[] = colliding.map((entry) => ({
    entryId: entry.id,
    label: entry.label,
    start: entry.start,
    end: entry.end,
  }));

  const affectedDates = buildAffectedDateSummaries({
    originalStartMs,
    originalEndMs,
    nextStartMs,
    nextEndMs,
    reportingTimeZone: input.reportingTimeZone,
  });

  return {
    kind: "move",
    originalStart,
    originalEnd,
    nextStart,
    nextEnd,
    durationMs: originalDurationMs,
    targetLocalDate: resolvedTargetDate,
    dayOffset: normalizedDayOffset,
    timeDeltaMs: snappedTimeDeltaMs,
    snapMs,
    dstStatus,
    affectedDates,
    conflicts,
    changed: nextStartMs !== originalStartMs || nextEndMs !== originalEndMs,
    requiresEditorHandoff: conflicts.length > 0 || dstStatus.kind !== "valid",
    correctionReason: classifyCorrectionReason(originalStart, originalEnd, nextStart, nextEnd),
  };
}
