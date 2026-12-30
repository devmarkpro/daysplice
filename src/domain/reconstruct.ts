import { assertValidHalfOpenInterval } from "./interval.ts";
import {
  assertValidReportingTimeZone,
  getLocalDayRange,
  parseIsoDateParts,
} from "./timeZone.ts";

const ISO_INSTANT_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|([+-])(\d{2}):(\d{2}))$/;

export interface ObservedWindowEventInput {
  readonly eventId: string;
  readonly bucketId: string;
  readonly deviceId: string;
  readonly app: string;
  readonly title: string;
  readonly start: string;
  readonly end: string;
}

export interface ObservedIdleEventInput {
  readonly eventId: string;
  readonly bucketId: string;
  readonly deviceId: string;
  readonly status: "afk" | "not-afk";
  readonly start: string;
  readonly end: string;
}

export interface ObservedUncertainRangeInput {
  readonly start: string;
  readonly end: string;
}

export type ObservedTimelineQuery =
  | {
      readonly kind: "local-day";
      readonly deviceId: string;
      readonly reportingTimeZone: string;
      readonly localDate: string;
    }
  | {
      readonly kind: "half-open-range";
      readonly deviceId: string;
      readonly reportingTimeZone: string;
      readonly start: string;
      readonly end: string;
    };

export interface ResolvedTimelineRange {
  readonly reportingTimeZone: string;
  readonly rangeStartMs: number;
  readonly rangeEndMs: number;
  readonly rangeDurationMs: number;
  readonly rangeStart: string;
  readonly rangeEnd: string;
}

export interface ObservedSourceReference {
  readonly eventId: string;
  readonly bucketId: string;
  readonly app: string;
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly originalStart: string;
  readonly originalEnd: string;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
}

export interface ActiveObservedSpan {
  readonly kind: "active";
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly app: string;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
  readonly sources: readonly ObservedSourceReference[];
}

export interface IdleObservedSpan {
  readonly kind: "idle";
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
  readonly sourceEventIds: readonly string[];
}

export interface UnknownObservedSpan {
  readonly kind: "unknown";
  readonly reason: "missing-idle-status" | "missing-window-data";
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
  readonly sources: readonly ObservedSourceReference[];
  readonly sourceEventIds: readonly string[];
}

export type ObservedTimelineSpan = ActiveObservedSpan | IdleObservedSpan | UnknownObservedSpan;

export interface ObservedTimelineTotals {
  readonly activeMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
}

export interface ReconstructedObservedTimeline {
  readonly rangeStart: string;
  readonly rangeEnd: string;
  readonly rangeDurationMs: number;
  readonly spans: readonly ObservedTimelineSpan[];
  readonly totals: ObservedTimelineTotals;
}

interface ClippedSpanBounds {
  readonly clippedStartMs: number;
  readonly clippedEndMs: number;
}

interface NormalizedWindowEvent extends ClippedSpanBounds {
  readonly eventId: string;
  readonly bucketId: string;
  readonly app: string;
  readonly title: string;
  readonly originalStartMs: number;
  readonly originalEndMs: number;
  readonly originalStartIso: string;
  readonly originalEndIso: string;
}

interface NormalizedIdleEvent extends ClippedSpanBounds {
  readonly eventId: string;
  readonly status: "afk" | "not-afk";
  readonly originalStartMs: number;
  readonly originalEndMs: number;
}

interface MutableSourceSegment {
  readonly eventId: string;
  readonly bucketId: string;
  readonly app: string;
  readonly title: string;
  readonly startMs: number;
  endMs: number;
  readonly originalStartIso: string;
  readonly originalEndIso: string;
  readonly continuesBefore: boolean;
  continuesAfter: boolean;
}

type MutableSpan =
  | {
      readonly kind: "active";
      readonly startMs: number;
      endMs: number;
      readonly app: string;
      readonly continuesBefore: boolean;
      continuesAfter: boolean;
      readonly sources: MutableSourceSegment[];
    }
  | {
      readonly kind: "idle";
      readonly startMs: number;
      endMs: number;
      readonly continuesBefore: boolean;
      continuesAfter: boolean;
      readonly sourceEventIds: Set<string>;
    }
  | {
      readonly kind: "unknown";
      readonly reason: "missing-idle-status";
      readonly startMs: number;
      endMs: number;
      readonly continuesBefore: boolean;
      continuesAfter: boolean;
      readonly sources: MutableSourceSegment[];
    }
  | {
      readonly kind: "unknown";
      readonly reason: "missing-window-data";
      readonly startMs: number;
      endMs: number;
      readonly continuesBefore: boolean;
      continuesAfter: boolean;
      readonly sourceEventIds: Set<string>;
    };

/**
 * Pure binary heap where `hasHigherPriority(a, b)` returns true when `a`
 * belongs closer to the root than `b`. Keeps sweep-line reconstruction
 * O((N + M) log(N + M)) even under dense overlapping event bursts.
 */
class BinaryHeap<T> {
  private readonly items: T[] = [];
  private readonly hasHigherPriority: (candidate: T, current: T) => boolean;

  constructor(hasHigherPriority: (candidate: T, current: T) => boolean) {
    this.hasHigherPriority = hasHigherPriority;
  }

  peek(): T | undefined {
    return this.items[0];
  }

  push(item: T): void {
    this.items.push(item);
    this.siftUp(this.items.length - 1);
  }

  pop(): T | undefined {
    if (this.items.length === 0) {
      return undefined;
    }
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0 && last !== undefined) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(startIndex: number): void {
    let index = startIndex;
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      const child = this.items[index];
      const parent = this.items[parentIndex];
      if (child === undefined || parent === undefined || !this.hasHigherPriority(child, parent)) {
        break;
      }
      this.items[index] = parent;
      this.items[parentIndex] = child;
      index = parentIndex;
    }
  }

  private siftDown(startIndex: number): void {
    let index = startIndex;
    const length = this.items.length;
    while (true) {
      const leftIndex = index * 2 + 1;
      const rightIndex = leftIndex + 1;
      let bestIndex = index;

      const best = this.items[bestIndex];
      const left = this.items[leftIndex];
      if (
        leftIndex < length &&
        left !== undefined &&
        best !== undefined &&
        this.hasHigherPriority(left, best)
      ) {
        bestIndex = leftIndex;
      }

      const bestAfterLeft = this.items[bestIndex];
      const right = this.items[rightIndex];
      if (
        rightIndex < length &&
        right !== undefined &&
        bestAfterLeft !== undefined &&
        this.hasHigherPriority(right, bestAfterLeft)
      ) {
        bestIndex = rightIndex;
      }

      if (bestIndex === index) {
        break;
      }

      const current = this.items[index];
      const next = this.items[bestIndex];
      if (current === undefined || next === undefined) {
        break;
      }
      this.items[index] = next;
      this.items[bestIndex] = current;
      index = bestIndex;
    }
  }
}

function compareLexicographically(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

function parseIsoInstantMs(isoTimestamp: string): number {
  const match = ISO_INSTANT_PATTERN.exec(isoTimestamp);
  if (match === null) {
    throw new RangeError(
      `Invalid ISO-8601 instant "${isoTimestamp}": an explicit UTC (Z) or offset designator is required.`,
    );
  }

  const datePart = match[1];
  if (datePart === undefined) {
    throw new RangeError(`Invalid ISO-8601 instant "${isoTimestamp}".`);
  }
  parseIsoDateParts(datePart);

  const hour = Number(match[2]);
  const minute = Number(match[3]);
  const second = Number(match[4]);
  if (hour > 23 || minute > 59 || second > 59) {
    throw new RangeError(`Invalid time component in ISO-8601 instant "${isoTimestamp}".`);
  }

  if (match[5] !== undefined) {
    const offsetHour = Number(match[6]);
    const offsetMinute = Number(match[7]);
    if (offsetHour > 23 || offsetMinute > 59) {
      throw new RangeError(`Invalid timezone offset in ISO-8601 instant "${isoTimestamp}".`);
    }
  }

  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`Invalid ISO-8601 instant "${isoTimestamp}".`);
  }
  return ms;
}

export function resolveObservedTimelineRange(query: ObservedTimelineQuery): ResolvedTimelineRange {
  const reportingTimeZone = assertValidReportingTimeZone(query.reportingTimeZone);

  if (query.kind === "local-day") {
    const dayRange = getLocalDayRange(query.localDate, reportingTimeZone);
    return {
      reportingTimeZone,
      rangeStartMs: dayRange.startMs,
      rangeEndMs: dayRange.endMs,
      rangeDurationMs: dayRange.durationMs,
      rangeStart: dayRange.start,
      rangeEnd: dayRange.end,
    };
  }

  const rangeStartMs = parseIsoInstantMs(query.start);
  const rangeEndMs = parseIsoInstantMs(query.end);
  assertValidHalfOpenInterval({ startMs: rangeStartMs, endMs: rangeEndMs });

  return {
    reportingTimeZone,
    rangeStartMs,
    rangeEndMs,
    rangeDurationMs: rangeEndMs - rangeStartMs,
    rangeStart: new Date(rangeStartMs).toISOString(),
    rangeEnd: new Date(rangeEndMs).toISOString(),
  };
}

function normalizeWindowEvents(
  events: readonly ObservedWindowEventInput[],
  deviceId: string,
  rangeStartMs: number,
  rangeEndMs: number,
): NormalizedWindowEvent[] {
  const normalized: NormalizedWindowEvent[] = [];

  for (const event of events) {
    const originalStartMs = parseIsoInstantMs(event.start);
    const originalEndMs = parseIsoInstantMs(event.end);
    assertValidHalfOpenInterval({ startMs: originalStartMs, endMs: originalEndMs });

    if (event.deviceId !== deviceId) {
      continue;
    }

    const clippedStartMs = Math.max(originalStartMs, rangeStartMs);
    const clippedEndMs = Math.min(originalEndMs, rangeEndMs);
    if (clippedEndMs <= clippedStartMs) {
      continue;
    }

    normalized.push({
      eventId: event.eventId,
      bucketId: event.bucketId,
      app: event.app,
      title: event.title,
      originalStartMs,
      originalEndMs,
      originalStartIso: new Date(originalStartMs).toISOString(),
      originalEndIso: new Date(originalEndMs).toISOString(),
      clippedStartMs,
      clippedEndMs,
    });
  }

  normalized.sort(
    (left, right) =>
      left.clippedStartMs - right.clippedStartMs ||
      left.clippedEndMs - right.clippedEndMs ||
      compareLexicographically(left.eventId, right.eventId),
  );
  return normalized;
}

function normalizeIdleEvents(
  events: readonly ObservedIdleEventInput[],
  deviceId: string,
  rangeStartMs: number,
  rangeEndMs: number,
): NormalizedIdleEvent[] {
  const normalized: NormalizedIdleEvent[] = [];

  for (const event of events) {
    const originalStartMs = parseIsoInstantMs(event.start);
    const originalEndMs = parseIsoInstantMs(event.end);
    assertValidHalfOpenInterval({ startMs: originalStartMs, endMs: originalEndMs });

    if (event.deviceId !== deviceId) {
      continue;
    }

    const clippedStartMs = Math.max(originalStartMs, rangeStartMs);
    const clippedEndMs = Math.min(originalEndMs, rangeEndMs);
    if (clippedEndMs <= clippedStartMs) {
      continue;
    }

    normalized.push({
      eventId: event.eventId,
      status: event.status,
      originalStartMs,
      originalEndMs,
      clippedStartMs,
      clippedEndMs,
    });
  }

  normalized.sort(
    (left, right) =>
      left.clippedStartMs - right.clippedStartMs ||
      left.clippedEndMs - right.clippedEndMs ||
      compareLexicographically(left.eventId, right.eventId),
  );
  return normalized;
}

function normalizeUncertainRanges(
  ranges: readonly ObservedUncertainRangeInput[],
  rangeStartMs: number,
  rangeEndMs: number,
): ClippedSpanBounds[] {
  const normalized: ClippedSpanBounds[] = [];

  for (const range of ranges) {
    const startMs = parseIsoInstantMs(range.start);
    const endMs = parseIsoInstantMs(range.end);
    assertValidHalfOpenInterval({ startMs, endMs });

    const clippedStartMs = Math.max(startMs, rangeStartMs);
    const clippedEndMs = Math.min(endMs, rangeEndMs);
    if (clippedEndMs > clippedStartMs) {
      normalized.push({ clippedStartMs, clippedEndMs });
    }
  }

  normalized.sort(
    (left, right) => left.clippedStartMs - right.clippedStartMs || left.clippedEndMs - right.clippedEndMs,
  );
  return normalized;
}

function collectSortedBoundaries(
  groups: readonly (readonly ClippedSpanBounds[])[],
): number[] {
  const pointSet = new Set<number>();
  for (const group of groups) {
    for (const item of group) {
      pointSet.add(item.clippedStartMs);
      pointSet.add(item.clippedEndMs);
    }
  }
  return [...pointSet].sort((left, right) => left - right);
}

function isHigherPriorityWindow(
  candidate: NormalizedWindowEvent,
  current: NormalizedWindowEvent,
): boolean {
  if (candidate.originalStartMs !== current.originalStartMs) {
    return candidate.originalStartMs > current.originalStartMs;
  }
  if (candidate.originalEndMs !== current.originalEndMs) {
    return candidate.originalEndMs > current.originalEndMs;
  }
  return compareLexicographically(candidate.eventId, current.eventId) > 0;
}

function hasEarlierClippedEnd(candidate: ClippedSpanBounds, current: ClippedSpanBounds): boolean {
  return candidate.clippedEndMs < current.clippedEndMs;
}

function createSourceSegment(
  windowEvent: NormalizedWindowEvent,
  sliceStartMs: number,
  sliceEndMs: number,
  rangeStartMs: number,
  rangeEndMs: number,
): MutableSourceSegment {
  return {
    eventId: windowEvent.eventId,
    bucketId: windowEvent.bucketId,
    app: windowEvent.app,
    title: windowEvent.title,
    startMs: sliceStartMs,
    endMs: sliceEndMs,
    originalStartIso: windowEvent.originalStartIso,
    originalEndIso: windowEvent.originalEndIso,
    continuesBefore: sliceStartMs === rangeStartMs && windowEvent.originalStartMs < rangeStartMs,
    continuesAfter: sliceEndMs === rangeEndMs && windowEvent.originalEndMs > rangeEndMs,
  };
}

function appendCoalescedSource(
  targetSources: MutableSourceSegment[],
  nextSegment: MutableSourceSegment,
): void {
  const previous = targetSources[targetSources.length - 1];
  if (
    previous !== undefined &&
    previous.eventId === nextSegment.eventId &&
    previous.endMs === nextSegment.startMs
  ) {
    previous.endMs = nextSegment.endMs;
    previous.continuesAfter = nextSegment.continuesAfter;
    return;
  }
  targetSources.push(nextSegment);
}

function hasEventContinuingBefore(
  events: ReadonlySet<NormalizedIdleEvent>,
  rangeStartMs: number,
): boolean {
  for (const event of events) {
    if (event.originalStartMs < rangeStartMs) {
      return true;
    }
  }
  return false;
}

function hasEventContinuingAfter(
  events: ReadonlySet<NormalizedIdleEvent>,
  rangeEndMs: number,
): boolean {
  for (const event of events) {
    if (event.originalEndMs > rangeEndMs) {
      return true;
    }
  }
  return false;
}

function appendIdleSlice(
  merged: MutableSpan[],
  afkEvents: ReadonlySet<NormalizedIdleEvent>,
  sliceStartMs: number,
  sliceEndMs: number,
  rangeStartMs: number,
  rangeEndMs: number,
): void {
  const continuesBefore =
    sliceStartMs === rangeStartMs && hasEventContinuingBefore(afkEvents, rangeStartMs);
  const continuesAfter =
    sliceEndMs === rangeEndMs && hasEventContinuingAfter(afkEvents, rangeEndMs);

  const prev = merged[merged.length - 1];
  if (prev !== undefined && prev.kind === "idle" && prev.endMs === sliceStartMs) {
    prev.endMs = sliceEndMs;
    prev.continuesAfter = continuesAfter;
    for (const event of afkEvents) {
      prev.sourceEventIds.add(event.eventId);
    }
    return;
  }

  const sourceEventIds = new Set<string>();
  for (const event of afkEvents) {
    sourceEventIds.add(event.eventId);
  }
  merged.push({
    kind: "idle",
    startMs: sliceStartMs,
    endMs: sliceEndMs,
    continuesBefore,
    continuesAfter,
    sourceEventIds,
  });
}

function appendActiveSlice(
  merged: MutableSpan[],
  winningWindow: NormalizedWindowEvent,
  sliceStartMs: number,
  sliceEndMs: number,
  rangeStartMs: number,
  rangeEndMs: number,
): void {
  const sourceSegment = createSourceSegment(
    winningWindow,
    sliceStartMs,
    sliceEndMs,
    rangeStartMs,
    rangeEndMs,
  );

  const prev = merged[merged.length - 1];
  if (
    prev !== undefined &&
    prev.kind === "active" &&
    prev.app === winningWindow.app &&
    prev.endMs === sliceStartMs
  ) {
    prev.endMs = sliceEndMs;
    prev.continuesAfter = sourceSegment.continuesAfter;
    appendCoalescedSource(prev.sources, sourceSegment);
    return;
  }

  merged.push({
    kind: "active",
    startMs: sliceStartMs,
    endMs: sliceEndMs,
    app: winningWindow.app,
    continuesBefore: sourceSegment.continuesBefore,
    continuesAfter: sourceSegment.continuesAfter,
    sources: [sourceSegment],
  });
}

function appendMissingIdleUnknownSlice(
  merged: MutableSpan[],
  winningWindow: NormalizedWindowEvent,
  sliceStartMs: number,
  sliceEndMs: number,
  rangeStartMs: number,
  rangeEndMs: number,
): void {
  const sourceSegment = createSourceSegment(
    winningWindow,
    sliceStartMs,
    sliceEndMs,
    rangeStartMs,
    rangeEndMs,
  );

  const prev = merged[merged.length - 1];
  if (
    prev !== undefined &&
    prev.kind === "unknown" &&
    prev.reason === "missing-idle-status" &&
    prev.endMs === sliceStartMs
  ) {
    prev.endMs = sliceEndMs;
    prev.continuesAfter = sourceSegment.continuesAfter;
    appendCoalescedSource(prev.sources, sourceSegment);
    return;
  }

  merged.push({
    kind: "unknown",
    reason: "missing-idle-status",
    startMs: sliceStartMs,
    endMs: sliceEndMs,
    continuesBefore: sourceSegment.continuesBefore,
    continuesAfter: sourceSegment.continuesAfter,
    sources: [sourceSegment],
  });
}

function appendMissingWindowUnknownSlice(
  merged: MutableSpan[],
  notAfkEvents: ReadonlySet<NormalizedIdleEvent>,
  sliceStartMs: number,
  sliceEndMs: number,
  rangeStartMs: number,
  rangeEndMs: number,
): void {
  const continuesBefore =
    sliceStartMs === rangeStartMs && hasEventContinuingBefore(notAfkEvents, rangeStartMs);
  const continuesAfter =
    sliceEndMs === rangeEndMs && hasEventContinuingAfter(notAfkEvents, rangeEndMs);

  const prev = merged[merged.length - 1];
  if (
    prev !== undefined &&
    prev.kind === "unknown" &&
    prev.reason === "missing-window-data" &&
    prev.endMs === sliceStartMs
  ) {
    prev.endMs = sliceEndMs;
    prev.continuesAfter = continuesAfter;
    for (const event of notAfkEvents) {
      prev.sourceEventIds.add(event.eventId);
    }
    return;
  }

  const sourceEventIds = new Set<string>();
  for (const event of notAfkEvents) {
    sourceEventIds.add(event.eventId);
  }
  merged.push({
    kind: "unknown",
    reason: "missing-window-data",
    startMs: sliceStartMs,
    endMs: sliceEndMs,
    continuesBefore,
    continuesAfter,
    sourceEventIds,
  });
}

function classifyAndAppendSlice(
  merged: MutableSpan[],
  winningWindow: NormalizedWindowEvent | null,
  activeAfk: ReadonlySet<NormalizedIdleEvent>,
  activeNotAfk: ReadonlySet<NormalizedIdleEvent>,
  idleCoverageUncertain: boolean,
  sliceStartMs: number,
  sliceEndMs: number,
  rangeStartMs: number,
  rangeEndMs: number,
): void {
  if (activeAfk.size > 0) {
    appendIdleSlice(merged, activeAfk, sliceStartMs, sliceEndMs, rangeStartMs, rangeEndMs);
    return;
  }

  const confirmedNotAfk = !idleCoverageUncertain && activeNotAfk.size > 0;
  if (winningWindow !== null && confirmedNotAfk) {
    appendActiveSlice(merged, winningWindow, sliceStartMs, sliceEndMs, rangeStartMs, rangeEndMs);
    return;
  }

  if (winningWindow !== null) {
    appendMissingIdleUnknownSlice(
      merged,
      winningWindow,
      sliceStartMs,
      sliceEndMs,
      rangeStartMs,
      rangeEndMs,
    );
    return;
  }

  if (activeNotAfk.size > 0) {
    appendMissingWindowUnknownSlice(
      merged,
      activeNotAfk,
      sliceStartMs,
      sliceEndMs,
      rangeStartMs,
      rangeEndMs,
    );
  }
}

function finalizeSources(
  sources: readonly MutableSourceSegment[],
): ObservedSourceReference[] {
  return sources.map((source) => ({
    eventId: source.eventId,
    bucketId: source.bucketId,
    app: source.app,
    title: source.title,
    start: new Date(source.startMs).toISOString(),
    end: new Date(source.endMs).toISOString(),
    durationMs: source.endMs - source.startMs,
    originalStart: source.originalStartIso,
    originalEnd: source.originalEndIso,
    continuesBefore: source.continuesBefore,
    continuesAfter: source.continuesAfter,
  }));
}

function finalizeSpan(span: MutableSpan): ObservedTimelineSpan {
  const start = new Date(span.startMs).toISOString();
  const end = new Date(span.endMs).toISOString();
  const durationMs = span.endMs - span.startMs;

  if (span.kind === "active") {
    return {
      kind: "active",
      start,
      end,
      durationMs,
      app: span.app,
      continuesBefore: span.continuesBefore,
      continuesAfter: span.continuesAfter,
      sources: finalizeSources(span.sources),
    };
  }

  if (span.kind === "idle") {
    return {
      kind: "idle",
      start,
      end,
      durationMs,
      continuesBefore: span.continuesBefore,
      continuesAfter: span.continuesAfter,
      sourceEventIds: [...span.sourceEventIds].sort(compareLexicographically),
    };
  }

  if (span.reason === "missing-idle-status") {
    const sources = finalizeSources(span.sources);
    const sourceEventIds = [...new Set(sources.map((source) => source.eventId))].sort(
      compareLexicographically,
    );
    return {
      kind: "unknown",
      reason: "missing-idle-status",
      start,
      end,
      durationMs,
      continuesBefore: span.continuesBefore,
      continuesAfter: span.continuesAfter,
      sources,
      sourceEventIds,
    };
  }

  return {
    kind: "unknown",
    reason: "missing-window-data",
    start,
    end,
    durationMs,
    continuesBefore: span.continuesBefore,
    continuesAfter: span.continuesAfter,
    sources: [],
    sourceEventIds: [...span.sourceEventIds].sort(compareLexicographically),
  };
}

function enqueueStartingItems<T extends ClippedSpanBounds>(
  sortedItems: readonly T[],
  startCursor: number,
  sliceStartMs: number,
  onEnter: (item: T) => void,
): number {
  let cursor = startCursor;
  while (cursor < sortedItems.length) {
    const candidate = sortedItems[cursor];
    if (candidate === undefined || candidate.clippedStartMs > sliceStartMs) {
      break;
    }
    if (candidate.clippedEndMs > sliceStartMs) {
      onEnter(candidate);
    }
    cursor += 1;
  }
  return cursor;
}

function evictExpiredFromHeap<T extends ClippedSpanBounds>(
  heap: BinaryHeap<T>,
  sliceStartMs: number,
  onEvict?: (item: T) => void,
): void {
  while (true) {
    const top = heap.peek();
    if (top === undefined || top.clippedEndMs > sliceStartMs) {
      break;
    }
    heap.pop();
    onEvict?.(top);
  }
}

function summarizeSpans(merged: readonly MutableSpan[]): {
  readonly spans: ObservedTimelineSpan[];
  readonly totals: ObservedTimelineTotals;
} {
  let activeMs = 0;
  let idleMs = 0;
  let unknownMs = 0;
  const spans: ObservedTimelineSpan[] = [];

  for (const span of merged) {
    const finalized = finalizeSpan(span);
    spans.push(finalized);
    if (finalized.kind === "active") {
      activeMs += finalized.durationMs;
    } else if (finalized.kind === "idle") {
      idleMs += finalized.durationMs;
    } else {
      unknownMs += finalized.durationMs;
    }
  }

  return {
    spans,
    totals: { activeMs, idleMs, unknownMs },
  };
}

/**
 * Reconstructs canonical observed timeline spans and exact millisecond totals
 * for a single device over either a local calendar day in `reportingTimeZone`
 * or an arbitrary half-open instant range `[start, end)`.
 *
 * Shared across Day, Week, Reports, and MCP so Observed calculations never diverge.
 */
export function reconstructObservedTimeline(input: {
  readonly query: ObservedTimelineQuery;
  readonly windowEvents: readonly ObservedWindowEventInput[];
  readonly idleEvents: readonly ObservedIdleEventInput[];
  readonly uncertainIdleRanges?: readonly ObservedUncertainRangeInput[];
}): ReconstructedObservedTimeline {
  const resolvedRange = resolveObservedTimelineRange(input.query);
  const { rangeStartMs, rangeEndMs, rangeDurationMs, rangeStart, rangeEnd } = resolvedRange;

  const windows = normalizeWindowEvents(
    input.windowEvents,
    input.query.deviceId,
    rangeStartMs,
    rangeEndMs,
  );
  const idles = normalizeIdleEvents(
    input.idleEvents,
    input.query.deviceId,
    rangeStartMs,
    rangeEndMs,
  );
  const uncertainIdle = normalizeUncertainRanges(
    input.uncertainIdleRanges ?? [],
    rangeStartMs,
    rangeEndMs,
  );
  const boundaries = collectSortedBoundaries([windows, idles, uncertainIdle]);

  const merged: MutableSpan[] = [];
  const windowHeap = new BinaryHeap<NormalizedWindowEvent>(isHigherPriorityWindow);
  const idleEndHeap = new BinaryHeap<NormalizedIdleEvent>(hasEarlierClippedEnd);
  const uncertainEndHeap = new BinaryHeap<ClippedSpanBounds>(hasEarlierClippedEnd);
  const activeAfk = new Set<NormalizedIdleEvent>();
  const activeNotAfk = new Set<NormalizedIdleEvent>();
  let activeUncertainCount = 0;

  let winCursor = 0;
  let idleCursor = 0;
  let uncertainCursor = 0;

  for (let index = 0; index + 1 < boundaries.length; index += 1) {
    const sliceStartMs = boundaries[index];
    const sliceEndMs = boundaries[index + 1];
    if (sliceStartMs === undefined || sliceEndMs === undefined || sliceEndMs <= sliceStartMs) {
      continue;
    }

    winCursor = enqueueStartingItems(windows, winCursor, sliceStartMs, (event) => {
      windowHeap.push(event);
    });
    evictExpiredFromHeap(windowHeap, sliceStartMs);

    idleCursor = enqueueStartingItems(idles, idleCursor, sliceStartMs, (event) => {
      idleEndHeap.push(event);
      if (event.status === "afk") {
        activeAfk.add(event);
      } else {
        activeNotAfk.add(event);
      }
    });
    evictExpiredFromHeap(idleEndHeap, sliceStartMs, (event) => {
      if (event.status === "afk") {
        activeAfk.delete(event);
      } else {
        activeNotAfk.delete(event);
      }
    });

    uncertainCursor = enqueueStartingItems(uncertainIdle, uncertainCursor, sliceStartMs, (range) => {
      uncertainEndHeap.push(range);
      activeUncertainCount += 1;
    });
    evictExpiredFromHeap(uncertainEndHeap, sliceStartMs, () => {
      activeUncertainCount -= 1;
    });

    classifyAndAppendSlice(
      merged,
      windowHeap.peek() ?? null,
      activeAfk,
      activeNotAfk,
      activeUncertainCount > 0,
      sliceStartMs,
      sliceEndMs,
      rangeStartMs,
      rangeEndMs,
    );
  }

  const { spans, totals } = summarizeSpans(merged);
  return {
    rangeStart,
    rangeEnd,
    rangeDurationMs,
    spans,
    totals,
  };
}
