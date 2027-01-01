import type { ReportCoverageSpan, ReportSourceInterval } from "./reports.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";

// The adapter parses to millisecond instants and rounds the end separately.
// Limit tolerance to one unit of that precision, never a polling interval.
export const WATCHER_SEAM_MS = 1;
// Captures shorter than this are window flicker: Day groups them and Focus keeps them inside a run.
export const SUB_SECOND_FLICKER_MS = 1000;
// A bare browser capture of up to and including the flicker limit is a fallback, not a task.
const BROWSER_FALLBACK_MAX_MS = SUB_SECOND_FLICKER_MS;

interface ContinuityInput {
  intervals: readonly ReportSourceInterval[];
  coverageSpans?: readonly ReportCoverageSpan[] | undefined;
  incompleteRanges?: readonly { start: string; end: string }[] | undefined;
}

export function watcherSeams(
  unknown: readonly Pick<ReportCoverageSpan, "start" | "end" | "durationMs">[],
  incompleteRanges?: ContinuityInput["incompleteRanges"],
) {
  const seams = new Map<string, string>();
  // Midnight can cut a longer gap into two single-millisecond pieces.
  const starts = new Set(unknown.map((span) => span.start));
  const ends = new Set(unknown.map((span) => span.end));
  for (const span of unknown) {
    if (span.durationMs !== WATCHER_SEAM_MS || starts.has(span.end) || ends.has(span.start)) continue;
    const incomplete = incompleteRanges?.some(
      (range) =>
        parseIsoInstantMs(range.start) < parseIsoInstantMs(span.end) &&
        parseIsoInstantMs(range.end) > parseIsoInstantMs(span.start),
    );
    if (!incomplete) seams.set(span.start, span.end);
  }
  return seams;
}

function isBareAppCapture(item: ReportSourceInterval) {
  return item.kind === "active" && item.attributionKind === "app";
}

// Test the whole bare-app stretch, not the individual slices of an overnight capture.
// Ignore project/category assignments so bulk-assigning a session never turns 1ms browser
// flickers next to their own site into artificial Focus context switches.
function browserFallbacks(
  sorted: readonly ReportSourceInterval[],
  linked: (a: ReportSourceInterval, b: ReportSourceInterval) => boolean,
) {
  const fallback = new Set<string>();
  for (let i = 0; i < sorted.length; i++) {
    const head = sorted[i];
    if (!head || !isBareAppCapture(head)) continue;
    const first = i;
    const prior = sorted[first - 1];
    let tail = head;
    let durationMs = head.durationMs;
    let next = sorted[i + 1];
    while (
      next &&
      linked(tail, next) &&
      next.attributionKey === head.attributionKey &&
      isBareAppCapture(next)
    ) {
      durationMs += next.durationMs;
      tail = next;
      i++;
      next = sorted[i + 1];
    }
    if (durationMs > BROWSER_FALLBACK_MAX_MS) continue;
    const followsSite = prior?.viaApp === head.label && linked(prior, head);
    const precedesSite = next?.viaApp === tail.label && linked(tail, next);
    if (followsSite || precedesSite) {
      for (const slice of sorted.slice(first, i + 1)) fallback.add(slice.id);
    }
  }
  return fallback;
}

// These links are analytical only. Never change time, website credit or source evidence.
export function reviewContinuity(input: ContinuityInput) {
  const unknown = input.coverageSpans?.filter((span) => span.kind === "unknown") ?? [];
  const seams = watcherSeams(unknown, input.incompleteRanges);
  const sorted = input.intervals.toSorted(
    (a, b) => parseIsoInstantMs(a.start) - parseIsoInstantMs(b.start),
  );
  const linked = (a: ReportSourceInterval, b: ReportSourceInterval) =>
    a.end === b.start || (a.kind === "active" && b.kind === "active" && seams.get(a.end) === b.start);
  const fallback = browserFallbacks(sorted, linked);
  const previous = new Map<string, ReportSourceInterval>();
  let last: ReportSourceInterval | undefined;
  for (const [i, item] of sorted.entries()) {
    const prior = sorted[i - 1];
    if (!prior || !linked(prior, item)) last = undefined;
    if (fallback.has(item.id)) continue;
    if (last) previous.set(item.id, last);
    last = item;
  }
  return { previous, fallback, seams };
}
