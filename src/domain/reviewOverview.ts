import { formatLocalDateInTimeZone } from "./timeZone.ts";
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

// Input is the selected, already resolved timeline. Keep gaps unfilled and
// project positions from instants so repeated local times stay distinct.
export function dayOverview<T extends Interval>(spans: readonly T[], zone: string) {
  const first = spans[0];
  const last = spans.at(-1);
  if (!first || !last) return null;
  const start = parseIsoInstantMs(first.start);
  const extent = parseIsoInstantMs(last.end) - start;
  if (extent <= 0) return null;
  const date = formatLocalDateInTimeZone(start, zone);
  const segments = spans.map((span) => ({
    span,
    from: (parseIsoInstantMs(span.start) - start) / extent,
    to: (parseIsoInstantMs(span.end) - start) / extent,
  }));
  const steps = Math.min(8, Math.ceil(extent / 60_000));
  const ticks = Array.from({ length: steps }, (_, index) => {
    const position = start + Math.floor(extent * index / steps);
    return formatLocalDateTimePreview(new Date(position).toISOString(), zone, date);
  });
  return {
    segments,
    ticks,
    indexAt(fraction: number) {
      const index = segments.findIndex((segment) => segment.to > fraction);
      return index < 0 ? segments.length - 1 : index;
    },
    instantAt(fraction: number) {
      const clamped = Math.min(1, Math.max(0, fraction));
      return Math.min(start + extent - 1, start + Math.floor(extent * clamped));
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
