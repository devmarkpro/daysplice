import { stripClock, type DayStripTarget } from "./dayStrip.ts";
import type { EditedTimelineSpan } from "./editedTimeline.ts";
import { isFoldedGap } from "./foldedGaps.ts";
import { formatDurationMs } from "./format.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";
import { isWatcherSeam } from "./reviewSessions.ts";

/** Where a span sits in time, parsed once so a drag can re-select on every pointer move. */
export interface StripSpanBounds {
  readonly startMs: number;
  readonly endMs: number;
  /** A watcher seam or folded gap is never selected and never splits a band. */
  readonly seam: boolean;
  /** An app, site or manual entry, as opposed to idle, unknown or hidden time. */
  readonly activity: boolean;
}

export function stripSpanBounds(
  spans: readonly EditedTimelineSpan[],
  foldBelowMs = 0,
): StripSpanBounds[] {
  return spans.map((span) => ({
    startMs: parseIsoInstantMs(span.start),
    endMs: parseIsoInstantMs(span.end),
    seam: isWatcherSeam(span) || isFoldedGap(span, foldBelowMs),
    activity: span.kind === "active" || span.kind === "manual-entry",
  }));
}

/** A stretch of the Day strip from one target to another, and the intervals inside it. */
export interface DayStripStretch {
  readonly startMs: number;
  readonly endMs: number;
  /** Indexes into the day's spans, in time order, without watcher seams. */
  readonly spanIndexes: readonly number[];
}

/**
 * The stretch from the earlier of two targets to the later one. It takes each interval whose midpoint lies
 * inside, so a target that folds a flicker or pads a hole in the day never takes half of its neighbour.
 */
export function stripStretch(
  targets: readonly DayStripTarget[],
  bounds: readonly StripSpanBounds[],
  fromTarget: number,
  toTarget: number,
): DayStripStretch | null {
  const from = targets[fromTarget];
  const to = targets[toTarget];
  if (!from || !to) return null;
  const startMs = Math.min(from.startMs, to.startMs);
  const endMs = Math.max(from.endMs, to.endMs);
  const spanIndexes: number[] = [];
  bounds.forEach((span, index) => {
    const middleMs = (span.startMs + span.endMs) / 2;
    if (!span.seam && span.endMs > span.startMs && middleMs >= startMs && middleMs < endMs) spanIndexes.push(index);
  });
  return { startMs, endMs, spanIndexes };
}

export interface StripBand {
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * Joins selected spans into the bands the strip paints. Spans that follow each other with only unrecorded
 * time or a watcher seam between them share a band, and any other span in between ends it.
 */
export function selectionBands(
  bounds: readonly StripSpanBounds[],
  isSelected: (index: number) => boolean,
): StripBand[] {
  const bands: { startMs: number; endMs: number }[] = [];
  let open: { startMs: number; endMs: number } | null = null;
  bounds.forEach((span, index) => {
    if (span.seam) return;
    if (!isSelected(index)) {
      open = null;
      return;
    }
    if (open) {
      open.endMs = Math.max(open.endMs, span.endMs);
    } else {
      open = { startMs: span.startMs, endMs: span.endMs };
      bands.push(open);
    }
  });
  return bands;
}

export interface StripSelectionSummary {
  /** The clock range, such as "08:30 – 09:55". */
  readonly time: string;
  readonly intervals: number;
  /** App, site and manual entry time inside the selection. */
  readonly activityMs: number;
  /** One line for the readout's detail, such as "3 intervals · 1h 25m active". */
  readonly detail: string;
  /** What a status message says after a selection, such as "3 intervals selected, 08:30 to 09:55". */
  readonly status: string;
}

/**
 * Describes a selection from its span indexes and the stretch it covers, in the strip's minutes. A stretch
 * takes dimmed intervals too, so the status says how many of them the filter hides.
 */
export function describeStripSelection(
  stretch: StripBand,
  spanIndexes: readonly number[],
  bounds: readonly StripSpanBounds[],
  options: { readonly zone: string; readonly localDate: string; readonly outsideFilter?: number },
): StripSelectionSummary {
  const from = stripClock(stretch.startMs, options.zone, options.localDate);
  const to = stripClock(stretch.endMs, options.zone, options.localDate, "end");
  const activityMs = spanIndexes.reduce((total, index) => {
    const span = bounds[index];
    return span?.activity ? total + span.endMs - span.startMs : total;
  }, 0);
  const intervals = spanIndexes.length;
  const count = `${String(intervals)} ${intervals === 1 ? "interval" : "intervals"}`;
  const detail = intervals === 0
    ? "Nothing recorded"
    : activityMs > 0 ? `${count} · ${formatDurationMs(activityMs)} active` : count;
  const outside = options.outsideFilter ?? 0;
  const status = intervals === 0
    ? `Nothing recorded from ${from} to ${to}`
    : [
        `${count} selected, ${from} to ${to}`,
        activityMs > 0 ? `${formatDurationMs(activityMs)} active` : "",
        outside > 0 ? `${String(outside)} outside the filter` : "",
      ].filter(Boolean).join(", ");
  return { time: `${from} – ${to}`, intervals, activityMs, detail, status };
}
