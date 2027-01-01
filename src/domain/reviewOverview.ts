import { formatLocalDateInTimeZone, getZonedDateTimeParts } from "./timeZone.ts";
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

/** Rounds an instant down to a multiple of `stepMs` in local wall-clock time. */
function floorToLocalStep(instantMs: number, stepMs: number, zone: string): number {
  const parts = getZonedDateTimeParts(instantMs, zone);
  const wallMs = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const offsetMs = wallMs - Math.floor(instantMs / 1000) * 1000;
  return Math.floor(wallMs / stepMs) * stepMs - offsetMs;
}

/**
 * Picks the smallest clean step that labels the strip with at most eight ticks, and widens the strip
 * to whole steps so every label sits exactly at its clock time.
 */
function chooseStripScale(startMs: number, endMs: number, zone: string) {
  for (const minutes of STRIP_STEP_MINUTES) {
    const stepMs = minutes * MINUTE_MS;
    const originMs = Math.min(startMs, floorToLocalStep(startMs, stepMs, zone));
    const steps = Math.ceil((endMs - originMs) / stepMs);
    if (steps <= MAX_STRIP_TICKS) {
      return { originMs, stepMs, steps };
    }
  }
  const stepMs = Math.ceil((endMs - startMs) / MAX_STRIP_TICKS);
  return { originMs: startMs, stepMs, steps: MAX_STRIP_TICKS };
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
  const { originMs: start, stepMs, steps } = chooseStripScale(firstStart, lastEnd, zone);
  const extent = stepMs * steps;
  const segments = spans.map((span) => ({
    span,
    from: (parseIsoInstantMs(span.start) - start) / extent,
    to: (parseIsoInstantMs(span.end) - start) / extent,
  }));
  const ticks = Array.from({ length: steps }, (_, index) =>
    formatLocalDateTimePreview(new Date(start + stepMs * index).toISOString(), zone, date),
  );
  return {
    segments,
    ticks,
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
