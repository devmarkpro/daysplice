import type { EditedTimelineSpan } from "./editedTimeline.ts";

/**
 * An Unknown interval with no window data that is shorter than the person's fold limit is timing between
 * captures, most often the one-millisecond seam the window watcher leaves between back-to-back captures.
 * **Intervals** folds it. Unknown time with captures but no idle status keeps its card, and so does a piece that
 * continues across midnight, which belongs to a gap longer than the part inside this day. A limit of 0 folds nothing.
 */
export function isFoldedGap(span: EditedTimelineSpan, foldBelowMs: number): boolean {
  return span.kind === "unknown" && span.reason === "missing-window-data" && span.durationMs < foldBelowMs
    && !span.continuesBefore && !span.continuesAfter;
}

export interface FoldedGaps {
  readonly count: number;
  readonly durationMs: number;
}

export function foldedGaps<T extends EditedTimelineSpan>(
  spans: readonly T[],
  foldBelowMs: number,
  exclude?: (span: T) => boolean,
): FoldedGaps {
  let count = 0;
  let durationMs = 0;
  for (const span of spans) {
    if (!isFoldedGap(span, foldBelowMs)) continue;
    if (exclude?.(span)) continue;
    count += 1;
    durationMs += span.durationMs;
  }
  return { count, durationMs };
}
