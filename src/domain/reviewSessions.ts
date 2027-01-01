import { WATCHER_SEAM_MS } from "./reviewContinuity.ts";
import type { EditedTimelineSpan } from "./editedTimeline.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";
import {
  getSpanOrganization,
  matchesOrganizationFilter,
  type TimelineOrganizationFilter,
} from "./organization.ts";
import { partitionReportRangeIntoTimeBins } from "./reportPatterns.ts";
import { getTimelineSpanSelectionKey, type WeeklyTimelineSliceResult } from "./weeklyTimeline.ts";

// Presentation only: a watcher boundary is never counted as work or removed from the evidence.
export function isWatcherSeam(span: EditedTimelineSpan) {
  return span.kind === "unknown" && span.durationMs === WATCHER_SEAM_MS;
}

export function preferOverview(spans: readonly EditedTimelineSpan[], week: boolean) {
  return spans.length > (week ? 240 : 80) || spans.filter(isWatcherSeam).length >= 3;
}

export interface ReviewMember {
  readonly span: EditedTimelineSpan;
  readonly selectionKey: string;
  readonly continuationGroupId: string;
  readonly localDate: string;
  readonly durationMs: number;
}

export function reviewLabel(span: EditedTimelineSpan) {
  switch (span.kind) {
    case "active":
      return span.site ?? span.app;
    case "manual-entry":
      return span.label;
    case "hidden":
      return "Hidden";
    case "unknown":
      return "Unknown";
    case "idle":
      return "Idle";
  }
}

export function summarizeMembers(members: readonly ReviewMember[], filter: TimelineOrganizationFilter) {
  const tools = new Map<string, { span: EditedTimelineSpan; ms: number }>();
  const categories = new Map<string | null, { span: EditedTimelineSpan; ms: number }>();
  const totals = { active: 0, idle: 0, unknown: 0, hidden: 0, matching: 0 };
  let captures = 0;
  for (const { span, durationMs } of members) {
    if (span.kind !== "active" && span.kind !== "manual-entry") {
      totals[span.kind] += durationMs;
      continue;
    }
    if (span.kind === "active") captures++;
    totals.active += durationMs;
    if (matchesOrganizationFilter(span, filter)) totals.matching += durationMs;
    const category = span.categoryId ?? null;
    const previousCategory = categories.get(category);
    if (previousCategory) previousCategory.ms += durationMs;
    else categories.set(category, { span, ms: durationMs });
    const key = reviewLabel(span);
    const prior = tools.get(key);
    if (prior) prior.ms += durationMs;
    else tools.set(key, { span, ms: durationMs });
  }
  return {
    members,
    totals,
    captures,
    categories: [...categories.values()].sort((a, b) => b.ms - a.ms),
    tools: [...tools.values()].sort((a, b) => b.ms - a.ms),
  };
}

function context(span: EditedTimelineSpan) {
  const { categoryId, projectId } = getSpanOrganization(span);
  return JSON.stringify([projectId, categoryId, categoryId ? null : reviewLabel(span)]);
}

const SUSTAINED_MS = 3 * 60_000;

// A watcher can split a single task into many short captures. Mark the
// beginning of each sustained stretch, excluding the gaps from its duration.
function sustainedStarts(spans: readonly EditedTimelineSpan[]) {
  const starts = new Set<number>();
  let first = 0;
  let duration = 0;
  let key: string | null = null;
  for (const [index, span] of spans.entries()) {
    if (spans[index - 1]?.end !== span.start) key = null;
    if (isWatcherSeam(span)) continue;
    if (span.kind !== "active") {
      key = null;
      continue;
    }
    const next = context(span);
    if (key !== next) {
      key = next;
      first = index;
      duration = 0;
    }
    duration += span.durationMs;
    if (duration >= SUSTAINED_MS) starts.add(first);
  }
  return starts;
}

// Always called for a single local date. Start a new chapter at an established
// change of work, a real break or an edit, without splitting long captures.
export function reviewSessions(
  spans: readonly EditedTimelineSpan[],
  localDate: string,
  filter: TimelineOrganizationFilter,
) {
  const groups: { first: number; members: ReviewMember[] }[] = [];
  const sustained = sustainedStarts(spans);
  let current: ReviewMember[] = [];
  let started = 0;
  let anchor = "";
  let activeMs = 0;
  for (const [index, span] of spans.entries()) {
    const before = spans[index - 1];
    const seam = isWatcherSeam(span) && before?.end === span.start;
    const startMs = parseIsoInstantMs(span.start);
    const canContinue =
      before?.end === span.start &&
      (before.kind === "active" || isWatcherSeam(before)) &&
      current[0]?.span.kind === "active";
    const sustainedChange = sustained.has(index) && activeMs >= SUSTAINED_MS && context(span) !== anchor;
    if (
      !seam &&
      (!canContinue || span.kind !== "active" || sustainedChange || startMs - started >= 45 * 60_000)
    ) {
      current = [];
      groups.push({ first: index, members: current });
      activeMs = 0;
      started = startMs;
      anchor = context(span);
    }
    if (span.kind === "active") {
      if (sustained.has(index) && activeMs < SUSTAINED_MS) anchor = context(span);
      activeMs += span.durationMs;
    }
    const selectionKey = getTimelineSpanSelectionKey(span);
    current.push({
      span,
      localDate,
      durationMs: span.durationMs,
      selectionKey,
      continuationGroupId: selectionKey,
    });
  }
  return groups.map(({ first, members }) => ({ first, ...summarizeMembers(members, filter) }));
}

export function reviewWeek(
  week: WeeklyTimelineSliceResult,
  basis: "observed" | "edited",
  filter: TimelineOrganizationFilter,
) {
  const intervals = week.days.flatMap((day) => {
    const slices = basis === "edited" ? day.editedSpans : day.observedSpans;
    return slices.map((item, index) => ({
      ...item,
      id: `${day.localDate}:${index}`,
      startMs: parseIsoInstantMs(item.span.start),
      endMs: parseIsoInstantMs(item.span.end),
    }));
  });
  // Use only the partitioner's overlap lengths, since this grid also indexes idle and hidden members.
  const grid = partitionReportRangeIntoTimeBins({
    intervals,
    days: week.week.dates,
    binMinutes: 30,
    reportingTimeZone: week.week.reportingTimeZone,
    rangeStartMs: week.week.startMs,
    rangeEndMs: week.week.endMs,
  });
  const cells = grid.bins.map((bin) => ({
    key: bin.cellKey,
    date: bin.localDate,
    slot: bin.slotIndex,
    range: bin.rangeLabel,
    ranges: bin.ranges,
    capacity: bin.binDurationMs,
    repeated: bin.dstRepeated,
    skipped: bin.dstSkipped,
    ...summarizeMembers(
      bin.intervalOverlaps.map(({ item, overlapMs }) => ({ ...item, durationMs: overlapMs })),
      filter,
    ),
  }));
  const active = cells.filter((cell) => cell.totals.active > 0).map((cell) => cell.slot);
  return {
    cells,
    slots: grid.slots,
    first: active.length ? Math.max(0, Math.min(...active) - 1) : 0,
    last: active.length ? Math.min(grid.slots.length - 1, Math.max(...active) + 1) : grid.slots.length - 1,
  };
}
