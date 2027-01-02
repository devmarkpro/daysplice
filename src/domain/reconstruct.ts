import {
  compileAssignmentRuleset,
  evaluateCompiledRuleset,
  formatRuleReasonText,
  type AssignmentRuleDraftInput,
  type CompiledAssignmentRuleset,
  type FieldAssignmentExplanation,
  type MatchedConditionReason,
  type RuleEvaluationOutcome,
  type SpanAssignmentExplanation,
} from "./assignmentRules.ts";
import {
  detectBrowserFamilyFromApp,
  detectBrowserFamilyFromBucket,
  sanitizeWebUrl,
  type BrowserFamily,
} from "./browserAttribution.ts";
import { assertValidHalfOpenInterval } from "./interval.ts";
import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import type { FieldAssignmentSource } from "./organization.ts";
import {
  assertValidReportingTimeZone,
  getLocalDayRange,
} from "./timeZone.ts";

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

export interface ObservedWebEventInput {
  readonly eventId: string;
  readonly bucketId: string;
  readonly deviceId: string;
  readonly browserFamily?: BrowserFamily | undefined;
  readonly client?: string | undefined;
  readonly url?: string | null | undefined;
  readonly incognito?: boolean | undefined;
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
  readonly site?: string | undefined;
  readonly url?: string | undefined;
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
  readonly site?: string | undefined;
  readonly url?: string | undefined;
  readonly privateBrowsing?: boolean | undefined;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
  readonly sources: readonly ObservedSourceReference[];
  readonly projectId?: string | null | undefined;
  readonly categoryId?: string | null | undefined;
  readonly projectSource?: FieldAssignmentSource | undefined;
  readonly categorySource?: FieldAssignmentSource | undefined;
  readonly projectRuleId?: string | null | undefined;
  readonly categoryRuleId?: string | null | undefined;
  readonly assignmentExplanation?: SpanAssignmentExplanation | undefined;
  readonly fieldOverrideIds?: readonly string[] | undefined;
  readonly workBlockId?: string | undefined;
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

interface NormalizedWebEvent extends ClippedSpanBounds {
  readonly eventId: string;
  readonly browserFamily: BrowserFamily;
  readonly site: string | null;
  readonly url: string | null;
  readonly incognito: boolean;
  readonly originalStartMs: number;
  readonly originalEndMs: number;
}

interface MutableSourceSegment {
  readonly eventId: string;
  readonly bucketId: string;
  readonly app: string;
  readonly title: string;
  readonly site: string | undefined;
  readonly url: string | undefined;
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
      readonly site: string | undefined;
      readonly privateBrowsing: boolean;
      readonly projectId: string | null | undefined;
      readonly categoryId: string | null | undefined;
      readonly projectSource: "rule" | "unassigned" | undefined;
      readonly categorySource: "rule" | "unassigned" | undefined;
      readonly projectRuleId: string | null | undefined;
      readonly categoryRuleId: string | null | undefined;
      assignmentExplanation: SpanAssignmentExplanation | undefined;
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

function normalizeWebEvents(
  events: readonly ObservedWebEventInput[],
  deviceId: string,
  rangeStartMs: number,
  rangeEndMs: number,
): NormalizedWebEvent[] {
  const normalized: NormalizedWebEvent[] = [];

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

    const incognito = event.incognito === true;
    const sanitized = sanitizeWebUrl(event.url, { incognito });
    const browserFamily =
      event.browserFamily ?? detectBrowserFamilyFromBucket(event.bucketId, event.client, deviceId);

    normalized.push({
      eventId: event.eventId,
      browserFamily,
      site: sanitized?.site ?? null,
      url: sanitized?.url ?? null,
      incognito,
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

function isHigherPriorityTimedEvent(
  candidate: {
    readonly originalStartMs: number;
    readonly originalEndMs: number;
    readonly eventId: string;
  },
  current: {
    readonly originalStartMs: number;
    readonly originalEndMs: number;
    readonly eventId: string;
  },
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
  webAttribution?: { readonly site: string; readonly url: string },
): MutableSourceSegment {
  return {
    eventId: windowEvent.eventId,
    bucketId: windowEvent.bucketId,
    app: windowEvent.app,
    title: windowEvent.title,
    site: webAttribution?.site,
    url: webAttribution?.url,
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
    previous.site === nextSegment.site &&
    previous.url === nextSegment.url &&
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

function mergeFieldExplanationConditions(
  prev: FieldAssignmentExplanation,
  next: FieldAssignmentExplanation,
): FieldAssignmentExplanation {
  if (prev.source !== "rule" || next.source !== "rule" || prev.ruleId !== next.ruleId) {
    return prev;
  }
  const seen = new Set(prev.matchedConditions.map((c) => c.summary));
  let added = false;
  const combined: MatchedConditionReason[] = [...prev.matchedConditions];
  for (const cond of next.matchedConditions) {
    if (!seen.has(cond.summary)) {
      seen.add(cond.summary);
      combined.push(cond);
      added = true;
    }
  }
  if (!added) {
    return prev;
  }
  return {
    ...prev,
    matchedConditions: combined,
    reason: formatRuleReasonText(prev.ruleName ?? "", combined),
  };
}

export function isPrivateBrowsingBrowserTitle(app: string, title: string): boolean {
  return detectBrowserFamilyFromApp(app) !== null && hasPrivateBrowsingMarker(title);
}

export function hasPrivateBrowsingMarker(title: string): boolean {
  // Browser chrome adds a badge or suffix. A page discussing incognito mode
  // should retain its site attribution when the web watcher says it is public.
  const marker = /(?:^|\s|[([])(?:incognito|inprivate|private browsing|private window)[)\]]?$/i;
  const parts = title.trim().split(/\s[-–\u2014|]\s+/);
  const suffix = parts.pop() ?? "";
  return marker.test(suffix) || (detectBrowserFamilyFromApp(suffix) !== null && marker.test(parts.at(-1)?.trimEnd() ?? ""));
}

interface SliceWebAttributionResult {
  readonly eventId?: string;
  readonly site?: string;
  readonly url?: string;
  readonly privateBrowsing: boolean;
}

function appendActiveSlice(
  merged: MutableSpan[],
  winningWindow: NormalizedWindowEvent,
  webAttribution: SliceWebAttributionResult | undefined,
  ruleOutcome: RuleEvaluationOutcome | undefined,
  sliceStartMs: number,
  sliceEndMs: number,
  rangeStartMs: number,
  rangeEndMs: number,
): void {
  const privateBrowsing = webAttribution?.privateBrowsing === true;
  const effectiveWeb =
    !privateBrowsing && webAttribution?.site !== undefined && webAttribution.url !== undefined
      ? { site: webAttribution.site, url: webAttribution.url }
      : undefined;
  const sourceSegment = createSourceSegment(
    winningWindow,
    sliceStartMs,
    sliceEndMs,
    rangeStartMs,
    rangeEndMs,
    effectiveWeb,
  );
  const resolvedSite = effectiveWeb?.site;
  const resolvedProjectId = ruleOutcome !== undefined ? ruleOutcome.projectId : undefined;
  const resolvedCategoryId = ruleOutcome !== undefined ? ruleOutcome.categoryId : undefined;
  const resolvedProjectSource = ruleOutcome !== undefined ? ruleOutcome.projectSource : undefined;
  const resolvedCategorySource = ruleOutcome !== undefined ? ruleOutcome.categorySource : undefined;
  const resolvedProjectRuleId = ruleOutcome !== undefined ? ruleOutcome.projectRuleId : undefined;
  const resolvedCategoryRuleId = ruleOutcome !== undefined ? ruleOutcome.categoryRuleId : undefined;

  const prev = merged[merged.length - 1];
  if (
    prev !== undefined &&
    prev.kind === "active" &&
    prev.app === winningWindow.app &&
    prev.site === resolvedSite &&
    prev.privateBrowsing === privateBrowsing &&
    prev.projectId === resolvedProjectId &&
    prev.categoryId === resolvedCategoryId &&
    prev.projectRuleId === resolvedProjectRuleId &&
    prev.categoryRuleId === resolvedCategoryRuleId &&
    prev.endMs === sliceStartMs
  ) {
    prev.endMs = sliceEndMs;
    prev.continuesAfter = sourceSegment.continuesAfter;
    if (prev.assignmentExplanation !== undefined && ruleOutcome !== undefined) {
      prev.assignmentExplanation = {
        project: mergeFieldExplanationConditions(
          prev.assignmentExplanation.project,
          ruleOutcome.explanation.project,
        ),
        category: mergeFieldExplanationConditions(
          prev.assignmentExplanation.category,
          ruleOutcome.explanation.category,
        ),
      };
    }
    appendCoalescedSource(prev.sources, sourceSegment);
    return;
  }

  merged.push({
    kind: "active",
    startMs: sliceStartMs,
    endMs: sliceEndMs,
    app: winningWindow.app,
    site: resolvedSite,
    privateBrowsing,
    projectId: resolvedProjectId,
    categoryId: resolvedCategoryId,
    projectSource: resolvedProjectSource,
    categorySource: resolvedCategorySource,
    projectRuleId: resolvedProjectRuleId,
    categoryRuleId: resolvedCategoryRuleId,
    assignmentExplanation: ruleOutcome?.explanation,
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

function resolveSliceWebAttribution(
  winningWindow: NormalizedWindowEvent,
  webHeapsByFamily: ReadonlyMap<BrowserFamily, BinaryHeap<NormalizedWebEvent>>,
  sliceStartMs: number,
): SliceWebAttributionResult | undefined {
  if (isPrivateBrowsingBrowserTitle(winningWindow.app, winningWindow.title)) {
    return { privateBrowsing: true };
  }
  if (webHeapsByFamily.size === 0) {
    return undefined;
  }
  const appFamily = detectBrowserFamilyFromApp(winningWindow.app);
  if (appFamily === null) {
    return undefined;
  }
  const heap = webHeapsByFamily.get(appFamily);
  if (heap === undefined) {
    return undefined;
  }
  evictExpiredFromHeap(heap, sliceStartMs);
  const winningWeb = heap.peek();
  if (winningWeb === undefined) {
    return undefined;
  }
  if (winningWeb.incognito) {
    return { privateBrowsing: true };
  }
  if (winningWeb.site === null || winningWeb.url === null) {
    return undefined;
  }
  return { site: winningWeb.site, url: winningWeb.url, privateBrowsing: false, eventId: winningWeb.eventId };
}

function classifyAndAppendSlice(
  merged: MutableSpan[],
  winningWindow: NormalizedWindowEvent | null,
  webHeapsByFamily: ReadonlyMap<BrowserFamily, BinaryHeap<NormalizedWebEvent>>,
  compiledRuleset: CompiledAssignmentRuleset | null,
  activeAfk: ReadonlySet<NormalizedIdleEvent>,
  activeNotAfk: ReadonlySet<NormalizedIdleEvent>,
  idleCoverageUncertain: boolean,
  sliceStartMs: number,
  sliceEndMs: number,
  rangeStartMs: number,
  rangeEndMs: number,
  contributors?: Set<string>,
): void {
  if (activeAfk.size > 0) {
    if (contributors) {
      for (const event of activeAfk) contributors.add(event.eventId);
    }
    appendIdleSlice(merged, activeAfk, sliceStartMs, sliceEndMs, rangeStartMs, rangeEndMs);
    return;
  }

  const confirmedNotAfk = !idleCoverageUncertain && activeNotAfk.size > 0;
  if (winningWindow) contributors?.add(winningWindow.eventId);
  if (contributors && confirmedNotAfk) {
    for (const event of activeNotAfk) contributors.add(event.eventId);
  }
  if (winningWindow !== null && confirmedNotAfk) {
    const webAttribution = resolveSliceWebAttribution(
      winningWindow,
      webHeapsByFamily,
      sliceStartMs,
    );
    if (webAttribution?.eventId) contributors?.add(webAttribution.eventId);
    const ruleOutcome =
      compiledRuleset !== null
        ? evaluateCompiledRuleset(compiledRuleset, {
            app: winningWindow.app,
            title: winningWindow.title,
            ...(webAttribution !== undefined &&
            !webAttribution.privateBrowsing &&
            webAttribution.site !== undefined &&
            webAttribution.url !== undefined
              ? { site: webAttribution.site, url: webAttribution.url }
              : {}),
          })
        : undefined;
    appendActiveSlice(
      merged,
      winningWindow,
      webAttribution,
      ruleOutcome,
      sliceStartMs,
      sliceEndMs,
      rangeStartMs,
      rangeEndMs,
    );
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
    ...(source.site !== undefined ? { site: source.site } : {}),
    ...(source.url !== undefined ? { url: source.url } : {}),
    start: new Date(source.startMs).toISOString(),
    end: new Date(source.endMs).toISOString(),
    durationMs: source.endMs - source.startMs,
    originalStart: source.originalStartIso,
    originalEnd: source.originalEndIso,
    continuesBefore: source.continuesBefore,
    continuesAfter: source.continuesAfter,
  }));
}

export function resolveUniformSourceUrl(
  sources: readonly ObservedSourceReference[],
): string | undefined {
  const firstUrl = sources[0]?.url;
  if (firstUrl === undefined) {
    return undefined;
  }
  return sources.every((source) => source.url === firstUrl) ? firstUrl : undefined;
}

function finalizeSpan(span: MutableSpan): ObservedTimelineSpan {
  const start = new Date(span.startMs).toISOString();
  const end = new Date(span.endMs).toISOString();
  const durationMs = span.endMs - span.startMs;

  if (span.kind === "active") {
    const finalizedSources = finalizeSources(span.sources);
    const uniformUrl = span.site !== undefined ? resolveUniformSourceUrl(finalizedSources) : undefined;
    return {
      kind: "active",
      start,
      end,
      durationMs,
      app: span.app,
      ...(span.site !== undefined ? { site: span.site } : {}),
      ...(uniformUrl !== undefined ? { url: uniformUrl } : {}),
      ...(span.privateBrowsing ? { privateBrowsing: true } : {}),
      continuesBefore: span.continuesBefore,
      continuesAfter: span.continuesAfter,
      sources: finalizedSources,
      ...(span.projectId !== undefined && span.projectId !== null
        ? {
            projectId: span.projectId,
            projectSource: span.projectSource ?? "rule",
            ...(span.projectRuleId !== undefined && span.projectRuleId !== null
              ? { projectRuleId: span.projectRuleId }
              : {}),
          }
        : {}),
      ...(span.categoryId !== undefined && span.categoryId !== null
        ? {
            categoryId: span.categoryId,
            categorySource: span.categorySource ?? "rule",
            ...(span.categoryRuleId !== undefined && span.categoryRuleId !== null
              ? { categoryRuleId: span.categoryRuleId }
              : {}),
          }
        : {}),
      ...(span.assignmentExplanation !== undefined
        ? { assignmentExplanation: span.assignmentExplanation }
        : {}),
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

/**
 * Sums exact millisecond totals across canonical observed spans without rounding.
 * Shared across Day, Week, Reports, and MCP so Observed totals never diverge.
 */
export function computeObservedTimelineTotals(
  spans: readonly ObservedTimelineSpan[],
): ObservedTimelineTotals {
  let activeMs = 0;
  let idleMs = 0;
  let unknownMs = 0;

  for (const span of spans) {
    if (span.kind === "active") {
      activeMs += span.durationMs;
    } else if (span.kind === "idle") {
      idleMs += span.durationMs;
    } else {
      unknownMs += span.durationMs;
    }
  }

  return { activeMs, idleMs, unknownMs };
}

function summarizeSpans(merged: readonly MutableSpan[]): {
  readonly spans: ObservedTimelineSpan[];
  readonly totals: ObservedTimelineTotals;
} {
  const spans = merged.map(finalizeSpan);
  return {
    spans,
    totals: computeObservedTimelineTotals(spans),
  };
}

/**
 * Reconstructs canonical observed timeline spans and exact millisecond totals
 * for a single device over either a local calendar day in `reportingTimeZone`
 * or an arbitrary half-open instant range `[start, end)`.
 *
 * Shared across Day, Week, Reports, and MCP so Observed calculations never diverge.
 */
interface ReconstructionInput {
  readonly query: ObservedTimelineQuery;
  readonly windowEvents: readonly ObservedWindowEventInput[];
  readonly idleEvents: readonly ObservedIdleEventInput[];
  readonly webEvents?: readonly ObservedWebEventInput[];
  readonly rules?: readonly AssignmentRuleDraftInput[];
  readonly compiledRuleset?: CompiledAssignmentRuleset;
  readonly uncertainIdleRanges?: readonly ObservedUncertainRangeInput[];
}

export function reconstructObservedTimeline(input: ReconstructionInput): ReconstructedObservedTimeline {
  return reconstruct(input);
}

// Record the actual sweep winners before adjacent slices coalesce and lose tab identity.
export function contributingEventIds(input: ReconstructionInput): ReadonlySet<string> {
  const contributors = new Set<string>();
  reconstruct(input, contributors);
  return contributors;
}

function reconstruct(input: ReconstructionInput, contributors?: Set<string>): ReconstructedObservedTimeline {
  const resolvedRange = resolveObservedTimelineRange(input.query);
  const { rangeStartMs, rangeEndMs, rangeDurationMs, rangeStart, rangeEnd } = resolvedRange;
  const compiledCandidate =
    input.compiledRuleset ??
    (input.rules !== undefined && input.rules.length > 0
      ? compileAssignmentRuleset(input.rules)
      : null);
  const activeCompiledRuleset =
    compiledCandidate !== null && compiledCandidate.rules.length > 0 ? compiledCandidate : null;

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
  const webs = normalizeWebEvents(
    input.webEvents ?? [],
    input.query.deviceId,
    rangeStartMs,
    rangeEndMs,
  );
  const uncertainIdle = normalizeUncertainRanges(
    input.uncertainIdleRanges ?? [],
    rangeStartMs,
    rangeEndMs,
  );
  const boundaries = collectSortedBoundaries([windows, idles, webs, uncertainIdle]);

  const merged: MutableSpan[] = [];
  const windowHeap = new BinaryHeap<NormalizedWindowEvent>(isHigherPriorityTimedEvent);
  const webHeapsByFamily = new Map<BrowserFamily, BinaryHeap<NormalizedWebEvent>>();
  const idleEndHeap = new BinaryHeap<NormalizedIdleEvent>(hasEarlierClippedEnd);
  const uncertainEndHeap = new BinaryHeap<ClippedSpanBounds>(hasEarlierClippedEnd);
  const activeAfk = new Set<NormalizedIdleEvent>();
  const activeNotAfk = new Set<NormalizedIdleEvent>();
  let activeUncertainCount = 0;

  let winCursor = 0;
  let webCursor = 0;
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

    webCursor = enqueueStartingItems(webs, webCursor, sliceStartMs, (event) => {
      let heap = webHeapsByFamily.get(event.browserFamily);
      if (heap === undefined) {
        heap = new BinaryHeap<NormalizedWebEvent>(isHigherPriorityTimedEvent);
        webHeapsByFamily.set(event.browserFamily, heap);
      }
      heap.push(event);
    });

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
      webHeapsByFamily,
      activeCompiledRuleset,
      activeAfk,
      activeNotAfk,
      activeUncertainCount > 0,
      sliceStartMs,
      sliceEndMs,
      rangeStartMs,
      rangeEndMs,
      contributors,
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
