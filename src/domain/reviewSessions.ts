import { SUB_SECOND_FLICKER_MS, WATCHER_SEAM_MS } from "./reviewContinuity.ts";
import type { EditedTimelineSpan } from "./editedTimeline.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";
import {
  getSpanOrganization,
  matchesOrganizationFilter,
  type TimelineOrganizationFilter,
} from "./organization.ts";
import type { ObservedTimelineSpan } from "./reconstruct.ts";
import { partitionReportRangeIntoTimeBins } from "./reportPatterns.ts";
import { getTimelineSpanContinuationGroupId, getTimelineSpanSelectionKey, type WeeklyTimelineSliceResult } from "./weeklyTimeline.ts";
import {
  computeWorkBlockDriftStatus,
  sortWorkBlocks,
  type CapturedWorkBlock,
  type WorkBlockDriftStatus,
} from "./workBlocks.ts";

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

export interface ReviewSessionsOptions {
  readonly workBlocks?: readonly CapturedWorkBlock[];
  readonly observedSpans?: readonly ObservedTimelineSpan[];
  readonly rangeStartMs?: number;
  readonly rangeEndMs?: number;
}

function buildHeuristicGroups(
  spans: readonly EditedTimelineSpan[],
  localDate: string,
  indexOffset: number,
): { readonly first: number; readonly members: ReviewMember[] }[] {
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
    const sustainedChange =
      sustained.has(index) && activeMs >= SUSTAINED_MS && context(span) !== anchor;
    if (
      !seam &&
      (!canContinue ||
        span.kind !== "active" ||
        sustainedChange ||
        startMs - started >= 45 * 60_000)
    ) {
      current = [];
      groups.push({ first: indexOffset + index, members: current });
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
      continuationGroupId: getTimelineSpanContinuationGroupId(span),
    });
  }
  return groups;
}

// Always called for a single local date. Renders saved Captured Work Blocks first
// as stable pinned chapters, and groups unclaimed spans by sustained work change,
// breaks, or saved entries without splitting long captures.
export function reviewSessions(
  spans: readonly EditedTimelineSpan[],
  localDate: string,
  filter: TimelineOrganizationFilter,
  options?: ReviewSessionsOptions,
) {
  const workBlocks = options?.workBlocks ?? [];
  if (workBlocks.length === 0) {
    return buildHeuristicGroups(spans, localDate, 0).map(({ first, members }) => ({
      first,
      chapterKey: members[0]?.span.start ?? `group:${localDate}:${String(first)}`,
      block: undefined as CapturedWorkBlock | undefined,
      continuesBefore: false,
      continuesAfter: false,
      driftStatus: "none" as WorkBlockDriftStatus,
      ...summarizeMembers(members, filter),
    }));
  }

  const firstSpan = spans[0];
  const lastSpan = spans[spans.length - 1];
  const dayStartMs =
    options?.rangeStartMs ?? (firstSpan !== undefined ? parseIsoInstantMs(firstSpan.start) : 0);
  const dayEndMs =
    options?.rangeEndMs ??
    (lastSpan !== undefined ? parseIsoInstantMs(lastSpan.end) : dayStartMs);

  const dayBlocks = sortWorkBlocks(workBlocks).filter((block) => {
    const bStart = parseIsoInstantMs(block.start);
    const bEnd = parseIsoInstantMs(block.end);
    return dayEndMs > dayStartMs ? bEnd > dayStartMs && bStart < dayEndMs : true;
  });

  if (dayBlocks.length === 0) {
    return buildHeuristicGroups(spans, localDate, 0).map(({ first, members }) => ({
      first,
      chapterKey: members[0]?.span.start ?? `group:${localDate}:${String(first)}`,
      block: undefined as CapturedWorkBlock | undefined,
      continuesBefore: false,
      continuesAfter: false,
      driftStatus: "none" as WorkBlockDriftStatus,
      ...summarizeMembers(members, filter),
    }));
  }

  const observedForDrift: readonly ObservedTimelineSpan[] =
    options?.observedSpans ??
    spans.filter(
      (span): span is ObservedTimelineSpan =>
        span.kind === "active" || span.kind === "idle" || span.kind === "unknown",
    );

  interface RawChapter {
    readonly first: number;
    readonly members: ReviewMember[];
    readonly chapterKey: string;
    readonly block: CapturedWorkBlock | undefined;
    readonly continuesBefore: boolean;
    readonly continuesAfter: boolean;
    readonly driftStatus: WorkBlockDriftStatus;
  }

  interface IndexedMember {
    readonly index: number;
    readonly member: ReviewMember;
  }

  function sliceSpanForRange(
    span: EditedTimelineSpan,
    sliceStartMs: number,
    sliceEndMs: number,
  ): EditedTimelineSpan {
    const spanStartMs = parseIsoInstantMs(span.start);
    const spanEndMs = parseIsoInstantMs(span.end);
    if (sliceStartMs === spanStartMs && sliceEndMs === spanEndMs) {
      return span;
    }
    return {
      ...span,
      start: new Date(sliceStartMs).toISOString(),
      end: new Date(sliceEndMs).toISOString(),
      durationMs: sliceEndMs - sliceStartMs,
    };
  }

  function buildHeuristicFromIndexed(items: readonly IndexedMember[]): RawChapter[] {
    if (items.length === 0) return [];
    const syntheticSpans = items.map((item) => item.member.span);
    const rawGroups = buildHeuristicGroups(syntheticSpans, localDate, 0);
    return rawGroups.map((grp) => {
      const mappedMembers = grp.members.map((_, idx) => items[grp.first + idx]?.member).filter(
        (m): m is ReviewMember => m !== undefined,
      );
      const firstOrigIdx = items[grp.first]?.index ?? 0;
      return {
        first: firstOrigIdx,
        members: mappedMembers,
        chapterKey: mappedMembers[0]?.span.start ?? `group:${localDate}:${String(firstOrigIdx)}`,
        block: undefined,
        continuesBefore: false,
        continuesAfter: false,
        driftStatus: "none" as WorkBlockDriftStatus,
      };
    });
  }

  // Partition every span cleanly against non-overlapping sorted dayBlocks so spans that
  // cross a Work Block boundary (manual entries, coalesced idle/unknown/hidden spans) are
  // clipped to exact overlaps without double-counting or leaking outside-block time.
  const gapBuckets: IndexedMember[][] = Array.from({ length: dayBlocks.length + 1 }, () => []);
  const blockMembers: ReviewMember[][] = Array.from({ length: dayBlocks.length }, () => []);
  const blockFirstIndices: number[] = Array.from({ length: dayBlocks.length }, () => spans.length);

  const parsedBlocks = dayBlocks.map((block) => ({
    block,
    startMs: parseIsoInstantMs(block.start),
    endMs: parseIsoInstantMs(block.end),
  }));

  for (let idx = 0; idx < spans.length; idx += 1) {
    const span = spans[idx];
    if (span === undefined) continue;
    const sStartMs = parseIsoInstantMs(span.start);
    const sEndMs = parseIsoInstantMs(span.end);
    const selectionKey = getTimelineSpanSelectionKey(span);
    let pieceStartMs = sStartMs;

    for (let bIdx = 0; bIdx < parsedBlocks.length; bIdx += 1) {
      const parsed = parsedBlocks[bIdx];
      if (parsed === undefined) continue;
      if (parsed.endMs <= pieceStartMs) {
        continue;
      }
      if (parsed.startMs >= sEndMs) {
        break;
      }

      // Unclaimed piece strictly before this block
      if (pieceStartMs < parsed.startMs) {
        const gapEndMs = Math.min(sEndMs, parsed.startMs);
        const sliced = sliceSpanForRange(span, pieceStartMs, gapEndMs);
        gapBuckets[bIdx]?.push({
          index: idx,
          member: {
            span: sliced,
            localDate,
            durationMs: gapEndMs - pieceStartMs,
            selectionKey,
            continuationGroupId: getTimelineSpanContinuationGroupId(span),
          },
        });
        pieceStartMs = gapEndMs;
      }

      // Overlap piece inside this block
      const overlapEndMs = Math.min(sEndMs, parsed.endMs);
      if (overlapEndMs > pieceStartMs) {
        const sliced = sliceSpanForRange(span, pieceStartMs, overlapEndMs);
        blockMembers[bIdx]?.push({
          span: sliced,
          localDate,
          durationMs: overlapEndMs - pieceStartMs,
          selectionKey,
          continuationGroupId: getTimelineSpanContinuationGroupId(span),
        });
        if (idx < (blockFirstIndices[bIdx] ?? spans.length)) {
          blockFirstIndices[bIdx] = idx;
        }
        pieceStartMs = overlapEndMs;
      }
    }

    // Trailing unclaimed piece after the last overlapping block
    if (pieceStartMs < sEndMs) {
      let targetGap = parsedBlocks.length;
      for (let bIdx = 0; bIdx < parsedBlocks.length; bIdx += 1) {
        const parsed = parsedBlocks[bIdx];
        if (parsed !== undefined && parsed.startMs >= sEndMs) {
          targetGap = bIdx;
          break;
        }
      }
      const sliced = sliceSpanForRange(span, pieceStartMs, sEndMs);
      gapBuckets[targetGap]?.push({
        index: idx,
        member: {
          span: sliced,
          localDate,
          durationMs: sEndMs - pieceStartMs,
          selectionKey,
          continuationGroupId: getTimelineSpanContinuationGroupId(span),
        },
      });
    }
  }

  const chapters: RawChapter[] = [];
  for (let bIdx = 0; bIdx < parsedBlocks.length; bIdx += 1) {
    const gap = gapBuckets[bIdx];
    if (gap !== undefined && gap.length > 0) {
      chapters.push(...buildHeuristicFromIndexed(gap));
    }
    const parsed = parsedBlocks[bIdx];
    const members = blockMembers[bIdx] ?? [];
    if (parsed !== undefined) {
      const firstIdx = blockFirstIndices[bIdx] ?? spans.length;
      chapters.push({
        first: firstIdx < spans.length ? firstIdx : 0,
        members,
        chapterKey: `${parsed.block.id}:${localDate}`,
        block: parsed.block,
        continuesBefore: dayEndMs > dayStartMs && parsed.startMs < dayStartMs,
        continuesAfter: dayEndMs > dayStartMs && parsed.endMs > dayEndMs,
        driftStatus: computeWorkBlockDriftStatus(
          parsed.block,
          observedForDrift,
          dayStartMs,
          dayEndMs,
        ),
      });
    }
  }

  const trailingGap = gapBuckets[parsedBlocks.length];
  if (trailingGap !== undefined && trailingGap.length > 0) {
    chapters.push(...buildHeuristicFromIndexed(trailingGap));
  }

  return chapters.map((chapter) => ({
    first: chapter.first,
    chapterKey: chapter.chapterKey,
    block: chapter.block,
    continuesBefore: chapter.continuesBefore,
    continuesAfter: chapter.continuesAfter,
    driftStatus: chapter.driftStatus,
    ...summarizeMembers(chapter.members, filter),
  }));
}

/** A break this long gets a taller separator in Day sessions, so the breaks that shape a day stand out. */
export const LONG_SESSION_GAP_MS = 60 * 60_000;

export interface SessionGapPart {
  readonly kind: "idle" | "unknown";
  readonly durationMs: number;
}

/** Idle and Unknown time between Day sessions, shown as one separator instead of session rows. */
export interface SessionGap {
  readonly kind: "gap";
  readonly key: string;
  readonly chapterKeys: readonly string[];
  /** Span index just past the last member, matching a session row's landing attribute. */
  readonly storyEnd: number;
  readonly start: string;
  readonly end: string;
  readonly members: readonly ReviewMember[];
  readonly idleMs: number;
  readonly unknownMs: number;
  /** Kinds that last at least a second, longest first, so watcher timing never names a gap. */
  readonly parts: readonly SessionGapPart[];
  readonly long: boolean;
}

export type SessionFeedItem<G> = { readonly kind: "session"; readonly group: G } | SessionGap;

interface FoldableGroup {
  readonly first: number;
  readonly chapterKey: string;
  readonly block: CapturedWorkBlock | undefined;
  readonly members: readonly ReviewMember[];
}

function isGapGroup(group: FoldableGroup) {
  return (
    group.block === undefined &&
    group.members.length > 0 &&
    group.members.every(({ span }) => span.kind === "idle" || span.kind === "unknown")
  );
}

function toSessionGap(groups: readonly FoldableGroup[]): SessionGap | null {
  const members = groups.flatMap((group) => group.members);
  const firstMember = members[0];
  const lastMember = members.at(-1);
  const lastGroup = groups.at(-1);
  if (firstMember === undefined || lastMember === undefined || lastGroup === undefined) return null;
  let idleMs = 0;
  let unknownMs = 0;
  for (const { span, durationMs } of members) {
    if (span.kind === "idle") idleMs += durationMs;
    else unknownMs += durationMs;
  }
  // Sub-second Unknown time on its own is watcher timing: it stays in every total but gets no row.
  if (idleMs === 0 && unknownMs < SUB_SECOND_FLICKER_MS) return null;
  const parts: SessionGapPart[] = [];
  if (idleMs >= SUB_SECOND_FLICKER_MS) parts.push({ kind: "idle", durationMs: idleMs });
  if (unknownMs >= SUB_SECOND_FLICKER_MS) parts.push({ kind: "unknown", durationMs: unknownMs });
  if (parts.length === 0) parts.push({ kind: "idle", durationMs: idleMs });
  parts.sort((a, b) => b.durationMs - a.durationMs);
  return {
    kind: "gap",
    key: groups[0]?.chapterKey ?? firstMember.span.start,
    chapterKeys: groups.map((group) => group.chapterKey),
    storyEnd: lastGroup.first + lastGroup.members.length,
    start: firstMember.span.start,
    end: lastMember.span.end,
    members,
    idleMs,
    unknownMs,
    parts,
    long: idleMs + unknownMs >= LONG_SESSION_GAP_MS,
  };
}

/**
 * Replaces each run of adjacent Idle and Unknown groups with one separator for display.
 * Grouping is unchanged, so session boundaries, title fingerprints and assignment scopes stay put.
 * Hidden spans, saved entries and Work Blocks are changes the person made, so they keep their rows.
 */
export function foldSessionGaps<G extends FoldableGroup>(groups: readonly G[]): SessionFeedItem<G>[] {
  const items: SessionFeedItem<G>[] = [];
  let pending: G[] = [];
  const flush = () => {
    const gap = toSessionGap(pending);
    if (gap !== null) items.push(gap);
    pending = [];
  };
  for (const group of groups) {
    if (isGapGroup(group)) {
      pending.push(group);
      continue;
    }
    flush();
    items.push({ kind: "session", group });
  }
  flush();
  return items;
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
