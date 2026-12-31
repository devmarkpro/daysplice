import type { ReportCoverageSpan, ReportSourceInterval } from "./reports.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";

// The adapter parses to millisecond instants and rounds the end separately.
// Limit tolerance to one unit of that precision, never a polling interval.
export const WATCHER_SEAM_MS = 1;

interface ContinuityInput {
  intervals: readonly ReportSourceInterval[];
  coverageSpans?: readonly ReportCoverageSpan[] | undefined;
  incompleteRanges?: readonly { start: string; end: string }[] | undefined;
}

// These links are analytical only. Never change time, website credit or source evidence.
export function reviewContinuity(input: ContinuityInput) {
  const seams = new Map<string, string>();
  for (const span of input.coverageSpans ?? []) {
    if (span.kind !== "unknown" || span.durationMs !== WATCHER_SEAM_MS) continue;
    const incomplete = input.incompleteRanges?.some(
      (range) =>
        parseIsoInstantMs(range.start) < parseIsoInstantMs(span.end) &&
        parseIsoInstantMs(range.end) > parseIsoInstantMs(span.start),
    );
    if (!incomplete) seams.set(span.start, span.end);
  }
  const sorted = input.intervals.toSorted(
    (a, b) => parseIsoInstantMs(a.start) - parseIsoInstantMs(b.start),
  );
  const linked = (a: ReportSourceInterval, b: ReportSourceInterval) =>
    a.end === b.start || (a.kind === "active" && b.kind === "active" && seams.get(a.end) === b.start);
  const fallback = new Set<string>();
  const previous = new Map<string, ReportSourceInterval>();
  let last: ReportSourceInterval | undefined;
  for (const [i, item] of sorted.entries()) {
    const prior = sorted[i - 1];
    const next = sorted[i + 1];
    if (!prior || !linked(prior, item)) last = undefined;
    // A short loss of site attribution in the same browser is not evidence of a new task.
    if (
      item.kind === "active" &&
      item.attributionKind === "app" &&
      item.durationMs <= 1000 &&
      item.categoryId === null &&
      item.projectId === null &&
      ((prior?.viaApp === item.label && linked(prior, item)) ||
        (next?.viaApp === item.label && linked(item, next)))
    ) {
      fallback.add(item.id);
      continue;
    }
    if (last) previous.set(item.id, last);
    last = item;
  }
  return { previous, fallback, seams };
}
