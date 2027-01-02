import { formatLocalDateInTimeZone, getLocalDayStartMs, getZonedDateTimeParts } from "./timeZone.ts";
import type { EditedTimelineTotals } from "./editedTimeline.ts";
import {
  formatLocalDateTimePreview,
  getEditedCoverageTotalMs,
  getObservedCoverageTotalMs,
} from "./format.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";
import type { ObservedTimelineTotals } from "./reconstruct.ts";

interface Interval {
  readonly start: string;
  readonly end: string;
}

const MINUTE_MS = 60_000;
const MAX_STRIP_TICKS = 8;
// Each step divides a day evenly, so labels land on the same clock times every day.
const STRIP_STEP_MINUTES = [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 720] as const;

function positiveRemainder(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

/** How far an instant sits past the last whole `stepMs` on the local wall clock. */
function localStepRemainder(instantMs: number, stepMs: number, zone: string): number {
  const parts = getZonedDateTimeParts(instantMs, zone);
  const wallMs = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return positiveRemainder(wallMs + positiveRemainder(instantMs, 1000), stepMs);
}

/**
 * Rounds an instant down to a whole local step. The second pass corrects for an offset change
 * between the instant and the first guess, such as a 30-minute daylight-saving shift.
 */
function floorToLocalStep(instantMs: number, stepMs: number, zone: string): number {
  const guessMs = instantMs - localStepRemainder(instantMs, stepMs, zone);
  return guessMs - localStepRemainder(guessMs, stepMs, zone);
}

/**
 * Finds the first whole local step after `previousMs`. Across an offset change the next step is
 * closer or further than `stepMs`, and a repeated fall-back hour keeps both of its boundaries.
 */
function nextLocalStep(previousMs: number, stepMs: number, zone: string): number {
  const candidateMs = previousMs + stepMs;
  const remainder = localStepRemainder(candidateMs, stepMs, zone);
  if (remainder === 0) return candidateMs;
  const flooredMs = candidateMs - remainder;
  return flooredMs > previousMs && localStepRemainder(flooredMs, stepMs, zone) === 0
    ? flooredMs
    : flooredMs + stepMs;
}

/**
 * Picks the smallest clean step that labels the strip with at most eight ticks, and widens the strip
 * to whole local steps so every label sits exactly at its clock time, even across a daylight-saving
 * change. Returns every boundary, including the strip's end.
 */
function chooseStripBoundaries(startMs: number, endMs: number, zone: string): readonly number[] {
  // Where the clocks skip midnight, rounding down can land on the previous day, so start at the day's first instant.
  const dayStartMs = getLocalDayStartMs(formatLocalDateInTimeZone(startMs, zone), zone);
  for (const minutes of STRIP_STEP_MINUTES) {
    const stepMs = minutes * MINUTE_MS;
    const originMs = Math.max(dayStartMs, floorToLocalStep(startMs, stepMs, zone));
    const boundaries = [originMs];
    let lastMs = originMs;
    while (lastMs < endMs && boundaries.length <= MAX_STRIP_TICKS) {
      lastMs = nextLocalStep(lastMs, stepMs, zone);
      boundaries.push(lastMs);
    }
    if (lastMs >= endMs) return boundaries;
  }
  const stepMs = Math.ceil((endMs - startMs) / MAX_STRIP_TICKS);
  return Array.from({ length: MAX_STRIP_TICKS + 1 }, (_, index) => startMs + stepMs * index);
}

// Input is the selected, already resolved timeline. Keep gaps unfilled and
// project positions from instants so repeated local times stay distinct.
export function dayOverview<T extends Interval>(spans: readonly T[], zone: string) {
  const first = spans[0];
  const last = spans.at(-1);
  if (!first || !last) return null;
  const firstStart = parseIsoInstantMs(first.start);
  const lastEnd = parseIsoInstantMs(last.end);
  if (lastEnd <= firstStart) return null;
  const date = formatLocalDateInTimeZone(firstStart, zone);
  const boundaries = chooseStripBoundaries(firstStart, lastEnd, zone);
  const start = boundaries[0] ?? firstStart;
  const extent = (boundaries.at(-1) ?? lastEnd) - start;
  const position = (instantMs: number) => (instantMs - start) / extent;
  const segments = spans.map((span) => ({
    span,
    from: position(parseIsoInstantMs(span.start)),
    to: position(parseIsoInstantMs(span.end)),
  }));
  const ticks = boundaries.slice(0, -1).map((tickMs, index) => ({
    label: formatLocalDateTimePreview(new Date(tickMs).toISOString(), zone, date),
    from: position(tickMs),
    to: position(boundaries[index + 1] ?? lastEnd),
  }));
  return {
    segments,
    ticks,
    /** The strip's own bounds, widened to whole clock steps around the first and last interval. */
    startMs: start,
    endMs: start + extent,
    indexAt(fraction: number) {
      const index = segments.findIndex((segment) => segment.to > fraction);
      return index < 0 ? segments.length - 1 : index;
    },
    instantAt(fraction: number) {
      const clamped = Math.min(1, Math.max(0, fraction));
      return Math.min(lastEnd - 1, Math.max(firstStart, start + Math.floor(extent * clamped)));
    },
  };
}

export function coverageStops(totals: EditedTimelineTotals | ObservedTimelineTotals) {
  const edited = "manualEntryMs" in totals;
  const total = edited ? getEditedCoverageTotalMs(totals) : getObservedCoverageTotalMs(totals);
  if (!total) return null;
  const kept = edited ? totals.observedActiveMs : totals.activeMs;
  const manual = kept + (edited ? totals.manualEntryMs : 0);
  const hidden = manual + (edited ? totals.hiddenMs : 0);
  return {
    keptEnd: 100 * kept / total,
    manualEnd: 100 * manual / total,
    hiddenEnd: 100 * hidden / total,
    idleEnd: 100 * (hidden + totals.idleMs) / total,
  };
}
