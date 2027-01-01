import type { EditedTimelineSpan, SourceAnchor } from "./editedTimeline.ts";
import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import {
  getSpanOrganization,
  type FieldOverrideAction,
} from "./organization.ts";
import type { ActiveObservedSpan, ObservedSourceReference } from "./reconstruct.ts";
import { WATCHER_SEAM_MS } from "./reviewContinuity.ts";
import { isWatcherSeam, reviewLabel, type ReviewMember } from "./reviewSessions.ts";

export const BATCH_ASSIGN_MAX_RANGES = 200;
export const BATCH_ASSIGN_MAX_ENTRY_UPDATES = 200;
export const BATCH_ASSIGN_MAX_TOTAL_ANCHORS = 1024;
export const MAX_PLANNED_SOURCE_ANCHORS = 64;
export const SUB_SECOND_FLICKER_MS = 1000;
export const MIN_COLLAPSIBLE_FLICKER_RUN = 3;

export interface EvidenceFingerprint {
  readonly captureCount: number;
  readonly activeMs: number;
  readonly firstStart: string | null;
  readonly lastEnd: string | null;
  readonly digest: string;
}

export interface PlannedActiveCaptureSlice {
  readonly start: string;
  readonly end: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly hasManualProjectOverride: boolean;
  readonly hasManualCategoryOverride: boolean;
  readonly sources: readonly ObservedSourceReference[];
}

export interface PlannedActiveRun {
  readonly start: string;
  readonly end: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly activeMs: number;
  readonly captureCount: number;
  readonly seamCount: number;
  readonly sourceAnchors: readonly SourceAnchor[];
}

export interface PlannedEntryItem {
  readonly entryId: string;
  readonly label: string;
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly extendsBeyondBounds: boolean;
}

export interface FieldSelectionSummary {
  readonly state: "unassigned" | "uniform" | "mixed";
  readonly uniformValue: string | null;
  readonly unassignedCount: number;
  readonly totalCount: number;
  readonly hasManualOverride: boolean;
  readonly breakdown: readonly { readonly value: string | null; readonly durationMs: number; readonly count: number }[];
}

export interface RangeSelectionPlan {
  readonly activeRuns: readonly PlannedActiveRun[];
  readonly activeCaptures: readonly PlannedActiveCaptureSlice[];
  readonly bridgedSeamStartsMs: readonly number[];
  readonly activeCaptureCount: number;
  readonly activeMs: number;
  readonly seamCount: number;
  readonly unchangedIdleMs: number;
  readonly unchangedUnknownMs: number;
  readonly unchangedHiddenMs: number;
  readonly unchangedCount: number;
  readonly entries: readonly PlannedEntryItem[];
  readonly projectSummary: FieldSelectionSummary;
  readonly categorySummary: FieldSelectionSummary;
  readonly fingerprint: EvidenceFingerprint;
}

export type BatchFieldIntent =
  | { readonly mode: "keep" }
  | { readonly mode: "set-all"; readonly value: string | null }
  | { readonly mode: "only-unassigned"; readonly value: string | null }
  | { readonly mode: "reset-automatic" };

export interface PlannedBatchOverrideRange {
  readonly start: string;
  readonly end: string;
  readonly project?: FieldOverrideAction;
  readonly category?: FieldOverrideAction;
  readonly sourceAnchors: readonly SourceAnchor[];
}

export interface PlannedBatchEntryUpdate {
  readonly entryId: string;
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
}

export interface BatchAssignPlanResult {
  readonly ranges: readonly PlannedBatchOverrideRange[];
  readonly entryUpdates: readonly PlannedBatchEntryUpdate[];
  readonly isNoOp: boolean;
  readonly exceedsLimit: boolean;
}

export type CollapsedMemberItem =
  | {
      readonly kind: "single";
      readonly member: ReviewMember;
    }
  | {
      readonly kind: "flicker-group";
      readonly key: string;
      readonly members: readonly ReviewMember[];
      readonly totalDurationMs: number;
      readonly start: string;
      readonly end: string;
      readonly distinctLabels: readonly string[];
    };

const FNV1A_64_OFFSET = 0xcbf29ce484222325n;
const FNV1A_64_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

function fnv1a64Hex(chunks: readonly string[]): string {
  if (chunks.length === 0) {
    return "0000000000000000";
  }
  let hash = FNV1A_64_OFFSET;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 1) {
      hash ^= BigInt(chunk.charCodeAt(i));
      hash = (hash * FNV1A_64_PRIME) & MASK_64;
    }
    hash ^= 0xffn;
    hash = (hash * FNV1A_64_PRIME) & MASK_64;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * Deduplicates and bounds minimal source anchors to at most `MAX_PLANNED_SOURCE_ANCHORS` (64),
 * retaining the first 63 anchors plus the final anchor when a dense stretch has >64 events.
 */
export function collectMinimalSourceAnchors(
  sources: readonly ObservedSourceReference[],
): SourceAnchor[] {
  const seen = new Set<string>();
  const anchors: SourceAnchor[] = [];
  for (const source of sources) {
    const key = `${source.bucketId}\0${source.eventId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    anchors.push({
      bucketId: source.bucketId,
      eventId: source.eventId,
      originalStart: source.originalStart,
      originalEnd: source.originalEnd,
    });
  }
  if (anchors.length <= MAX_PLANNED_SOURCE_ANCHORS) {
    return anchors;
  }
  const last = anchors[anchors.length - 1];
  return last !== undefined
    ? [...anchors.slice(0, MAX_PLANNED_SOURCE_ANCHORS - 1), last]
    : anchors.slice(0, MAX_PLANNED_SOURCE_ANCHORS);
}

/**
 * Computes a deterministic, privacy-safe evidence fingerprint over active captured spans,
 * replacing the 64-item anchor cap without storing any window titles, URLs, or notes.
 */
export function computeEvidenceFingerprint(
  captures: readonly Pick<
    ActiveObservedSpan | PlannedActiveCaptureSlice,
    "start" | "end" | "durationMs" | "sources"
  >[],
): EvidenceFingerprint {
  if (captures.length === 0) {
    return {
      captureCount: 0,
      activeMs: 0,
      firstStart: null,
      lastEnd: null,
      digest: "0000000000000000",
    };
  }
  let activeMs = 0;
  let firstStart: string | null = null;
  let lastEnd: string | null = null;
  const sourceKeys = new Set<string>();

  for (const capture of captures) {
    activeMs += capture.durationMs;
    if (firstStart === null || capture.start < firstStart) {
      firstStart = capture.start;
    }
    if (lastEnd === null || capture.end > lastEnd) {
      lastEnd = capture.end;
    }
    if (capture.sources.length > 0) {
      for (const src of capture.sources) {
        sourceKeys.add(
          `${src.bucketId}\0${src.eventId}\0${src.originalStart}\0${src.originalEnd}`,
        );
      }
    } else {
      sourceKeys.add(`span\0${capture.start}\0${capture.end}`);
    }
  }

  const sortedKeys = [...sourceKeys].sort(compareLexicographically);
  return {
    captureCount: captures.length,
    activeMs,
    firstStart,
    lastEnd,
    digest: fnv1a64Hex(sortedKeys),
  };
}

function mergeActiveCapturesIntoRuns(
  captures: readonly PlannedActiveCaptureSlice[],
  seamStartsMs: ReadonlySet<number>,
): PlannedActiveRun[] {
  const firstCapture = captures[0];
  if (firstCapture === undefined) {
    return [];
  }
  const runs: PlannedActiveRun[] = [];
  let runStartMs = firstCapture.startMs;
  let runEndMs = firstCapture.endMs;
  let runActiveMs = firstCapture.durationMs;
  let runCaptureCount = 1;
  let runSeamCount = 0;
  let runSources: ObservedSourceReference[] = [...firstCapture.sources];

  for (let i = 1; i < captures.length; i += 1) {
    const next = captures[i];
    if (next === undefined) {
      continue;
    }
    const gapMs = next.startMs - runEndMs;
    const bridgedBySeam = gapMs === WATCHER_SEAM_MS && seamStartsMs.has(runEndMs);
    if (gapMs <= 0 || bridgedBySeam) {
      if (next.endMs > runEndMs) {
        runEndMs = next.endMs;
      }
      runActiveMs += next.durationMs;
      runCaptureCount += 1;
      if (bridgedBySeam) {
        runSeamCount += 1;
      }
      for (const src of next.sources) {
        runSources.push(src);
      }
    } else {
      runs.push({
        start: new Date(runStartMs).toISOString(),
        end: new Date(runEndMs).toISOString(),
        startMs: runStartMs,
        endMs: runEndMs,
        activeMs: runActiveMs,
        captureCount: runCaptureCount,
        seamCount: runSeamCount,
        sourceAnchors: collectMinimalSourceAnchors(runSources),
      });
      runStartMs = next.startMs;
      runEndMs = next.endMs;
      runActiveMs = next.durationMs;
      runCaptureCount = 1;
      runSeamCount = 0;
      runSources = [...next.sources];
    }
  }

  runs.push({
    start: new Date(runStartMs).toISOString(),
    end: new Date(runEndMs).toISOString(),
    startMs: runStartMs,
    endMs: runEndMs,
    activeMs: runActiveMs,
    captureCount: runCaptureCount,
    seamCount: runSeamCount,
    sourceAnchors: collectMinimalSourceAnchors(runSources),
  });

  return runs;
}

function summarizeSelectionField(
  captures: readonly PlannedActiveCaptureSlice[],
  entries: readonly PlannedEntryItem[],
  field: "project" | "category",
): FieldSelectionSummary {
  const stats = new Map<string | null, { durationMs: number; count: number }>();
  let totalCount = 0;
  let unassignedCount = 0;
  let hasManualOverride = false;

  const record = (value: string | null, durationMs: number, manual: boolean) => {
    totalCount += 1;
    if (value === null) {
      unassignedCount += 1;
    }
    if (manual) {
      hasManualOverride = true;
    }
    const prior = stats.get(value);
    if (prior !== undefined) {
      prior.durationMs += durationMs;
      prior.count += 1;
    } else {
      stats.set(value, { durationMs, count: 1 });
    }
  };

  for (const capture of captures) {
    record(
      field === "project" ? capture.projectId : capture.categoryId,
      capture.durationMs,
      field === "project" ? capture.hasManualProjectOverride : capture.hasManualCategoryOverride,
    );
  }
  for (const entry of entries) {
    record(
      field === "project" ? entry.projectId : entry.categoryId,
      entry.durationMs,
      false,
    );
  }

  const breakdown = [...stats.entries()]
    .map(([value, item]) => ({ value, durationMs: item.durationMs, count: item.count }))
    .sort((a, b) => b.durationMs - a.durationMs || b.count - a.count);

  const onlyBreakdown = breakdown[0];
  if (totalCount === 0 || (breakdown.length === 1 && onlyBreakdown?.value === null)) {
    return {
      state: "unassigned",
      uniformValue: null,
      unassignedCount,
      totalCount,
      hasManualOverride,
      breakdown,
    };
  }
  if (breakdown.length === 1 && onlyBreakdown !== undefined) {
    return {
      state: "uniform",
      uniformValue: onlyBreakdown.value,
      unassignedCount,
      totalCount,
      hasManualOverride,
      breakdown,
    };
  }
  return {
    state: "mixed",
    uniformValue: null,
    unassignedCount,
    totalCount,
    hasManualOverride,
    breakdown,
  };
}

/**
 * Partitions any selected set of timeline spans (a Day Session, a Week 30-minute slot, or a
 * Day Intervals multi-select) into seam-merged active override runs, unchanged non-active
 * counts, touching saved entries, mixed-field summaries, and a deterministic evidence fingerprint.
 */
export function planRangeSelection(input: {
  readonly spans: readonly EditedTimelineSpan[];
  readonly contextSpans?: readonly EditedTimelineSpan[];
  readonly clipRange?: { readonly startMs: number; readonly endMs: number };
  readonly clipRanges?: readonly { readonly startMs: number; readonly endMs: number }[];
  readonly includedEntryIds?: ReadonlySet<string>;
}): RangeSelectionPlan {
  const seamStartsMs = new Set<number>();
  for (const span of input.contextSpans ?? input.spans) {
    if (isWatcherSeam(span)) {
      seamStartsMs.add(parseIsoInstantMs(span.start));
    }
  }

  const normalizedClipRanges: readonly { readonly startMs: number; readonly endMs: number }[] | null =
    input.clipRanges !== undefined
      ? [...input.clipRanges]
          .filter((item) => item.endMs > item.startMs)
          .sort((a, b) => a.startMs - b.startMs)
      : input.clipRange !== undefined
        ? input.clipRange.endMs > input.clipRange.startMs
          ? [input.clipRange]
          : []
        : null;

  const sorted = [...input.spans].sort(
    (left, right) =>
      parseIsoInstantMs(left.start) - parseIsoInstantMs(right.start) ||
      parseIsoInstantMs(left.end) - parseIsoInstantMs(right.end),
  );

  const activeCaptures: PlannedActiveCaptureSlice[] = [];
  const seenActiveKeys = new Set<string>();
  const entryMap = new Map<string, PlannedEntryItem>();
  let seamCount = 0;
  let unchangedIdleMs = 0;
  let unchangedUnknownMs = 0;
  let unchangedHiddenMs = 0;
  let unchangedCount = 0;

  for (const span of sorted) {
    const rawStartMs = parseIsoInstantMs(span.start);
    const rawEndMs = parseIsoInstantMs(span.end);
    if (rawEndMs <= rawStartMs) {
      continue;
    }

    const slices: readonly { readonly startMs: number; readonly endMs: number }[] =
      normalizedClipRanges === null
        ? [{ startMs: rawStartMs, endMs: rawEndMs }]
        : normalizedClipRanges
            .map((clip) => ({
              startMs: Math.max(rawStartMs, clip.startMs),
              endMs: Math.min(rawEndMs, clip.endMs),
            }))
            .filter((slice) => slice.endMs > slice.startMs);

    if (slices.length === 0) {
      continue;
    }

    if (span.kind === "active") {
      const org = getSpanOrganization(span);
      for (const slice of slices) {
        const key = `${String(slice.startMs)}:${String(slice.endMs)}`;
        if (seenActiveKeys.has(key)) {
          continue;
        }
        seenActiveKeys.add(key);
        activeCaptures.push({
          start: new Date(slice.startMs).toISOString(),
          end: new Date(slice.endMs).toISOString(),
          startMs: slice.startMs,
          endMs: slice.endMs,
          durationMs: slice.endMs - slice.startMs,
          projectId: org.projectId,
          categoryId: org.categoryId,
          hasManualProjectOverride: org.projectSource === "manual",
          hasManualCategoryOverride: org.categorySource === "manual",
          sources: span.sources,
        });
      }
      continue;
    }

    if (span.kind === "manual-entry") {
      const origStartMs = parseIsoInstantMs(span.originalStart);
      const origEndMs = parseIsoInstantMs(span.originalEnd);
      const totalClippedMs = slices.reduce((sum, slice) => sum + (slice.endMs - slice.startMs), 0);
      const extendsBeyondBounds =
        normalizedClipRanges !== null
          ? totalClippedMs < origEndMs - origStartMs
          : span.continuesBefore || span.continuesAfter;
      if (!entryMap.has(span.entryId)) {
        entryMap.set(span.entryId, {
          entryId: span.entryId,
          label: span.label,
          start: span.originalStart,
          end: span.originalEnd,
          durationMs: origEndMs - origStartMs,
          projectId: span.projectId ?? null,
          categoryId: span.categoryId ?? null,
          extendsBeyondBounds,
        });
      }
      continue;
    }

    for (const slice of slices) {
      const clippedDurationMs = slice.endMs - slice.startMs;
      if (isWatcherSeam(span)) {
        seamCount += 1;
        unchangedUnknownMs += clippedDurationMs;
        continue;
      }

      unchangedCount += 1;
      if (span.kind === "idle") {
        unchangedIdleMs += clippedDurationMs;
      } else if (span.kind === "unknown") {
        unchangedUnknownMs += clippedDurationMs;
      } else {
        unchangedHiddenMs += clippedDurationMs;
      }
    }
  }

  activeCaptures.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const activeRuns = mergeActiveCapturesIntoRuns(activeCaptures, seamStartsMs);
  const bridgedSeamStartsMs: number[] = [];
  for (let i = 1; i < activeCaptures.length; i += 1) {
    const prev = activeCaptures[i - 1];
    const curr = activeCaptures[i];
    if (
      prev !== undefined &&
      curr !== undefined &&
      curr.startMs - prev.endMs === WATCHER_SEAM_MS &&
      seamStartsMs.has(prev.endMs)
    ) {
      bridgedSeamStartsMs.push(prev.endMs);
    }
  }
  const entries = [...entryMap.values()];
  const includedIds = input.includedEntryIds;
  const summarizedEntries =
    includedIds !== undefined
      ? entries.filter((entry) => includedIds.has(entry.entryId))
      : entries;
  const activeMs = activeCaptures.reduce((sum, item) => sum + item.durationMs, 0);

  return {
    activeRuns,
    activeCaptures,
    bridgedSeamStartsMs,
    activeCaptureCount: activeCaptures.length,
    activeMs,
    seamCount,
    unchangedIdleMs,
    unchangedUnknownMs,
    unchangedHiddenMs,
    unchangedCount,
    entries,
    projectSummary: summarizeSelectionField(activeCaptures, summarizedEntries, "project"),
    categorySummary: summarizeSelectionField(activeCaptures, summarizedEntries, "category"),
    fingerprint: computeEvidenceFingerprint(activeCaptures),
  };
}

function toOverrideAction(intent: BatchFieldIntent): FieldOverrideAction | undefined {
  if (intent.mode === "keep") return undefined;
  if (intent.mode === "reset-automatic") return { mode: "automatic" };
  return { mode: "manual", value: intent.value };
}

function runsForFieldIntent(
  plan: RangeSelectionPlan,
  field: "project" | "category",
  intent: BatchFieldIntent,
  seamStartsMs: ReadonlySet<number>,
): readonly PlannedActiveRun[] {
  if (intent.mode === "keep") {
    return [];
  }
  if (intent.mode === "only-unassigned") {
    const unassigned = plan.activeCaptures.filter((item) =>
      field === "project" ? item.projectId === null : item.categoryId === null,
    );
    return mergeActiveCapturesIntoRuns(unassigned, seamStartsMs);
  }
  return plan.activeRuns;
}

/**
 * Converts a `RangeSelectionPlan` plus per-field intents into a minimal atomic batch-assign payload.
 */
export function buildBatchAssignPlan(input: {
  readonly plan: RangeSelectionPlan;
  readonly project: BatchFieldIntent;
  readonly category: BatchFieldIntent;
  readonly includeEntryIds?: ReadonlySet<string>;
  readonly contextSpans?: readonly EditedTimelineSpan[];
}): BatchAssignPlanResult {
  const seamStartsMs = new Set<number>(input.plan.bridgedSeamStartsMs);
  for (const span of input.contextSpans ?? []) {
    if (isWatcherSeam(span)) {
      seamStartsMs.add(parseIsoInstantMs(span.start));
    }
  }

  const projectAction = toOverrideAction(input.project);
  const categoryAction = toOverrideAction(input.category);

  const rangeMap = new Map<string, PlannedBatchOverrideRange>();
  const addRange = (
    run: PlannedActiveRun,
    field: "project" | "category",
    action: FieldOverrideAction,
  ) => {
    const key = `${run.start}\0${run.end}`;
    const existing = rangeMap.get(key);
    if (existing !== undefined) {
      rangeMap.set(key, {
        ...existing,
        ...(field === "project" ? { project: action } : { category: action }),
      });
    } else {
      rangeMap.set(key, {
        start: run.start,
        end: run.end,
        ...(field === "project" ? { project: action } : { category: action }),
        sourceAnchors: run.sourceAnchors,
      });
    }
  };

  if (projectAction !== undefined) {
    for (const run of runsForFieldIntent(input.plan, "project", input.project, seamStartsMs)) {
      addRange(run, "project", projectAction);
    }
  }
  if (categoryAction !== undefined) {
    for (const run of runsForFieldIntent(input.plan, "category", input.category, seamStartsMs)) {
      addRange(run, "category", categoryAction);
    }
  }

  const sortedRanges = [...rangeMap.values()].sort(
    (a, b) => parseIsoInstantMs(a.start) - parseIsoInstantMs(b.start),
  );
  const totalAnchors = sortedRanges.reduce((sum, item) => sum + item.sourceAnchors.length, 0);
  const perRangeAnchorCap =
    totalAnchors > BATCH_ASSIGN_MAX_TOTAL_ANCHORS && sortedRanges.length > 0
      ? Math.max(1, Math.floor(BATCH_ASSIGN_MAX_TOTAL_ANCHORS / sortedRanges.length))
      : MAX_PLANNED_SOURCE_ANCHORS;
  const ranges: PlannedBatchOverrideRange[] =
    totalAnchors > BATCH_ASSIGN_MAX_TOTAL_ANCHORS
      ? sortedRanges.map((item) => {
          if (item.sourceAnchors.length <= perRangeAnchorCap) {
            return item;
          }
          const lastAnchor = item.sourceAnchors[item.sourceAnchors.length - 1];
          const trimmed =
            perRangeAnchorCap === 1 || lastAnchor === undefined
              ? item.sourceAnchors.slice(0, perRangeAnchorCap)
              : [...item.sourceAnchors.slice(0, perRangeAnchorCap - 1), lastAnchor];
          return { ...item, sourceAnchors: trimmed };
        })
      : sortedRanges;

  const entryUpdates: PlannedBatchEntryUpdate[] = [];
  const includeIds = input.includeEntryIds ?? new Set<string>();
  for (const entry of input.plan.entries) {
    if (!includeIds.has(entry.entryId)) {
      continue;
    }
    let nextProject: string | null | undefined;
    if (input.project.mode === "set-all") {
      if (entry.projectId !== input.project.value) nextProject = input.project.value;
    } else if (input.project.mode === "only-unassigned") {
      if (entry.projectId === null && input.project.value !== null) {
        nextProject = input.project.value;
      }
    }
    let nextCategory: string | null | undefined;
    if (input.category.mode === "set-all") {
      if (entry.categoryId !== input.category.value) nextCategory = input.category.value;
    } else if (input.category.mode === "only-unassigned") {
      if (entry.categoryId === null && input.category.value !== null) {
        nextCategory = input.category.value;
      }
    }
    if (nextProject !== undefined || nextCategory !== undefined) {
      entryUpdates.push({
        entryId: entry.entryId,
        ...(nextProject !== undefined ? { projectId: nextProject } : {}),
        ...(nextCategory !== undefined ? { categoryId: nextCategory } : {}),
      });
    }
  }

  return {
    ranges,
    entryUpdates,
    isNoOp: ranges.length === 0 && entryUpdates.length === 0,
    exceedsLimit:
      ranges.length > BATCH_ASSIGN_MAX_RANGES ||
      entryUpdates.length > BATCH_ASSIGN_MAX_ENTRY_UPDATES,
  };
}

/**
 * Display-only presentation helper for expanded session drawers: collapses runs of `>= 3`
 * consecutive active sub-second (`< 1000ms`) captures into an expandable summary row without
 * dropping or mutating any underlying evidence.
 */
export function collapseSubSecondFlickers(
  members: readonly ReviewMember[],
): CollapsedMemberItem[] {
  const result: CollapsedMemberItem[] = [];
  let buffer: ReviewMember[] = [];

  const flush = () => {
    const first = buffer[0];
    const last = buffer[buffer.length - 1];
    if (
      buffer.length >= MIN_COLLAPSIBLE_FLICKER_RUN &&
      first !== undefined &&
      last !== undefined
    ) {
      const labels: string[] = [];
      const seen = new Set<string>();
      let totalDurationMs = 0;
      for (const item of buffer) {
        totalDurationMs += item.durationMs;
        const lbl = reviewLabel(item.span);
        if (!seen.has(lbl)) {
          seen.add(lbl);
          labels.push(lbl);
        }
      }
      result.push({
        kind: "flicker-group",
        key: `flickers:${first.span.start}:${last.span.end}`,
        members: buffer,
        totalDurationMs,
        start: first.span.start,
        end: last.span.end,
        distinctLabels: labels,
      });
    } else {
      for (const item of buffer) {
        result.push({ kind: "single", member: item });
      }
    }
    buffer = [];
  };

  for (const item of members) {
    if (item.span.kind === "active" && item.span.durationMs < SUB_SECOND_FLICKER_MS) {
      buffer.push(item);
    } else {
      flush();
      result.push({ kind: "single", member: item });
    }
  }
  flush();
  return result;
}
