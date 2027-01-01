import {
  buildManualFieldExplanation,
  filterRuleExplanationForSources,
  type FieldAssignmentExplanation,
  type SpanAssignmentExplanation,
} from "./assignmentRules.ts";
import { assertValidHalfOpenInterval } from "./interval.ts";
import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import type { FieldAssignmentSource, SpanFieldOverride } from "./organization.ts";
import {
  resolveUniformSourceUrl,
  type ActiveObservedSpan,
  type IdleObservedSpan,
  type ObservedSourceReference,
  type ObservedTimelineSpan,
  type ReconstructedObservedTimeline,
  type UnknownObservedSpan,
} from "./reconstruct.ts";
import {
  listLocalDateTimeInstants,
  resolveLocalDateTimeToInstantIso,
  type DstDisambiguation,
} from "./timeZone.ts";
import {
  assertNonOverlappingDeviceWorkBlocks,
  type CapturedWorkBlock,
} from "./workBlocks.ts";

export interface SourceAnchor {
  readonly bucketId: string;
  readonly eventId: string;
  readonly originalStart: string;
  readonly originalEnd: string;
}

export type SavedEntryKind = "manual" | "correction";
export type HiddenSpanReason = "deleted" | "moved" | "resized";
export type AnchorSourceStatus = "none" | "matched" | "changed" | "missing" | "outside-range";
export type ConflictResolutionStrategy = "reject" | "trim-existing" | "replace-existing";

export interface SavedTimelineEntry {
  readonly id: string;
  readonly deviceId: string;
  readonly kind: SavedEntryKind;
  readonly label: string;
  readonly note: string;
  readonly start: string;
  readonly end: string;
  readonly projectId?: string | null | undefined;
  readonly categoryId?: string | null | undefined;
  readonly hiddenSpanId: string | null;
  readonly sourceAnchors: readonly SourceAnchor[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface HiddenTimelineSpan {
  readonly id: string;
  readonly deviceId: string;
  readonly start: string;
  readonly end: string;
  readonly reason: HiddenSpanReason;
  readonly linkedEntryId: string | null;
  readonly sourceAnchors: readonly SourceAnchor[];
  readonly createdAt: string;
}

export interface ManualEntryEditedSpan {
  readonly kind: "manual-entry";
  readonly entryId: string;
  readonly entryKind: SavedEntryKind;
  readonly label: string;
  readonly note: string;
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly originalStart: string;
  readonly originalEnd: string;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
  readonly projectId?: string | null | undefined;
  readonly categoryId?: string | null | undefined;
  readonly hiddenSpanId: string | null;
  readonly sourceAnchors: readonly SourceAnchor[];
  readonly sourceStatus: AnchorSourceStatus;
}

export interface HiddenEditedSpan {
  readonly kind: "hidden";
  readonly hiddenSpanId: string;
  readonly reason: HiddenSpanReason;
  readonly linkedEntryId: string | null;
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly originalStart: string;
  readonly originalEnd: string;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
  readonly sourceAnchors: readonly SourceAnchor[];
  readonly sourceStatus: AnchorSourceStatus;
}

export type EditedTimelineSpan =
  | ManualEntryEditedSpan
  | HiddenEditedSpan
  | ActiveObservedSpan
  | IdleObservedSpan
  | UnknownObservedSpan;

export interface EditedTimelineTotals {
  readonly activeMs: number;
  readonly observedActiveMs: number;
  readonly manualEntryMs: number;
  readonly hiddenMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
}

export interface ReconstructedEditedTimeline {
  readonly rangeStart: string;
  readonly rangeEnd: string;
  readonly rangeDurationMs: number;
  readonly observed: ReconstructedObservedTimeline;
  readonly spans: readonly EditedTimelineSpan[];
  readonly totals: EditedTimelineTotals;
}

export interface EntryConflictSummary {
  readonly entryId: string;
  readonly label: string;
  readonly start: string;
  readonly end: string;
}

export interface EntryTrimUpdate {
  readonly entryId: string;
  readonly start: string;
  readonly end: string;
}

export interface EntryTrimSplit {
  readonly fromEntry: SavedTimelineEntry;
  readonly start: string;
  readonly end: string;
}

export type ConflictResolutionPlan =
  | {
      readonly ok: false;
      readonly conflicts: readonly EntryConflictSummary[];
    }
  | {
      readonly ok: true;
      readonly conflicts: readonly EntryConflictSummary[];
      readonly deleteIds: readonly string[];
      readonly updates: readonly EntryTrimUpdate[];
      readonly splits: readonly EntryTrimSplit[];
    };

interface ClippedEntry {
  readonly entry: SavedTimelineEntry;
  readonly originalStartMs: number;
  readonly originalEndMs: number;
  readonly clippedStartMs: number;
  readonly clippedEndMs: number;
  readonly sourceStatus: AnchorSourceStatus;
}

interface ClippedHiddenSpan {
  readonly hidden: HiddenTimelineSpan;
  readonly originalStartMs: number;
  readonly originalEndMs: number;
  readonly clippedStartMs: number;
  readonly clippedEndMs: number;
  readonly createdAtMs: number;
  readonly sourceStatus: AnchorSourceStatus;
}

interface ClippedFieldOverride {
  readonly override: SpanFieldOverride;
  readonly clippedStartMs: number;
  readonly clippedEndMs: number;
  readonly updatedAtMs: number;
}

interface ClippedWorkBlock {
  readonly block: CapturedWorkBlock;
  readonly originalStartMs: number;
  readonly originalEndMs: number;
  readonly clippedStartMs: number;
  readonly clippedEndMs: number;
}

interface IndexedObservedSpan {
  readonly span: ObservedTimelineSpan;
  readonly startMs: number;
  readonly endMs: number;
}

function assertValidRangePair(startIso: string, endIso: string): {
  readonly startMs: number;
  readonly endMs: number;
} {
  const startMs = parseIsoInstantMs(startIso);
  const endMs = parseIsoInstantMs(endIso);
  assertValidHalfOpenInterval({ startMs, endMs });
  return { startMs, endMs };
}

export function findConflictingEntries(
  entries: readonly SavedTimelineEntry[],
  deviceId: string,
  startIso: string,
  endIso: string,
  excludeEntryId?: string,
): SavedTimelineEntry[] {
  const { startMs, endMs } = assertValidRangePair(startIso, endIso);
  const overlapping: SavedTimelineEntry[] = [];

  for (const entry of entries) {
    if (entry.deviceId !== deviceId || entry.id === excludeEntryId) {
      continue;
    }
    const existing = assertValidRangePair(entry.start, entry.end);
    if (existing.startMs < endMs && existing.endMs > startMs) {
      overlapping.push(entry);
    }
  }

  overlapping.sort(
    (left, right) =>
      parseIsoInstantMs(left.start) - parseIsoInstantMs(right.start) ||
      parseIsoInstantMs(left.end) - parseIsoInstantMs(right.end) ||
      compareLexicographically(left.id, right.id),
  );
  return overlapping;
}

export function planEntryConflictResolution(
  entries: readonly SavedTimelineEntry[],
  deviceId: string,
  startIso: string,
  endIso: string,
  strategy: ConflictResolutionStrategy = "reject",
  excludeEntryId?: string,
): ConflictResolutionPlan {
  const { startMs: candidateStartMs, endMs: candidateEndMs } = assertValidRangePair(
    startIso,
    endIso,
  );
  const overlapping = findConflictingEntries(
    entries,
    deviceId,
    startIso,
    endIso,
    excludeEntryId,
  );
  const conflicts: EntryConflictSummary[] = overlapping.map((entry) => ({
    entryId: entry.id,
    label: entry.label,
    start: entry.start,
    end: entry.end,
  }));

  if (overlapping.length === 0) {
    return { ok: true, conflicts: [], deleteIds: [], updates: [], splits: [] };
  }

  if (strategy === "reject") {
    return { ok: false, conflicts };
  }

  if (strategy === "replace-existing") {
    return {
      ok: true,
      conflicts,
      deleteIds: overlapping.map((entry) => entry.id),
      updates: [],
      splits: [],
    };
  }

  const deleteIds: string[] = [];
  const updates: EntryTrimUpdate[] = [];
  const splits: EntryTrimSplit[] = [];

  for (const entry of overlapping) {
    const existingStartMs = parseIsoInstantMs(entry.start);
    const existingEndMs = parseIsoInstantMs(entry.end);

    if (existingStartMs >= candidateStartMs && existingEndMs <= candidateEndMs) {
      deleteIds.push(entry.id);
    } else if (existingStartMs < candidateStartMs && existingEndMs > candidateEndMs) {
      updates.push({
        entryId: entry.id,
        start: entry.start,
        end: new Date(candidateStartMs).toISOString(),
      });
      splits.push({
        fromEntry: entry,
        start: new Date(candidateEndMs).toISOString(),
        end: entry.end,
      });
    } else if (existingStartMs < candidateStartMs) {
      updates.push({
        entryId: entry.id,
        start: entry.start,
        end: new Date(candidateStartMs).toISOString(),
      });
    } else {
      updates.push({
        entryId: entry.id,
        start: new Date(candidateEndMs).toISOString(),
        end: entry.end,
      });
    }
  }

  return { ok: true, conflicts, deleteIds, updates, splits };
}

function makeSourceKey(bucketId: string, eventId: string): string {
  return `${bucketId}\0${eventId}`;
}

function buildObservedSourceMap(
  observed: ReconstructedObservedTimeline,
): Map<string, { readonly originalStart: string; readonly originalEnd: string }> {
  const map = new Map<string, { readonly originalStart: string; readonly originalEnd: string }>();
  for (const span of observed.spans) {
    if (span.kind === "active" || span.kind === "unknown") {
      for (const source of span.sources) {
        map.set(makeSourceKey(source.bucketId, source.eventId), {
          originalStart: source.originalStart,
          originalEnd: source.originalEnd,
        });
      }
    }
  }
  return map;
}

function computeAnchorSourceStatus(
  anchors: readonly SourceAnchor[],
  observedSourceMap: ReadonlyMap<
    string,
    { readonly originalStart: string; readonly originalEnd: string }
  >,
  rangeStartMs: number,
  rangeEndMs: number,
): AnchorSourceStatus {
  if (anchors.length === 0) {
    return "none";
  }

  let hasInRangeAnchor = false;
  let hasChanged = false;

  for (const anchor of anchors) {
    const anchorStartMs = parseIsoInstantMs(anchor.originalStart);
    const anchorEndMs = parseIsoInstantMs(anchor.originalEnd);
    assertValidHalfOpenInterval({ startMs: anchorStartMs, endMs: anchorEndMs });

    if (anchorStartMs >= rangeEndMs || anchorEndMs <= rangeStartMs) {
      continue;
    }

    hasInRangeAnchor = true;
    const observed = observedSourceMap.get(makeSourceKey(anchor.bucketId, anchor.eventId));
    if (observed === undefined) {
      return "missing";
    }
    if (
      parseIsoInstantMs(observed.originalStart) !== anchorStartMs ||
      parseIsoInstantMs(observed.originalEnd) !== anchorEndMs
    ) {
      hasChanged = true;
    }
  }

  if (!hasInRangeAnchor) {
    return "outside-range";
  }
  return hasChanged ? "changed" : "matched";
}

function assertNonOverlappingDeviceEntries(
  entries: readonly SavedTimelineEntry[],
  deviceId: string,
): void {
  const deviceEntries = entries
    .filter((entry) => entry.deviceId === deviceId)
    .map((entry) => ({ entry, ...assertValidRangePair(entry.start, entry.end) }))
    .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);

  for (let index = 1; index < deviceEntries.length; index += 1) {
    const prev = deviceEntries[index - 1];
    const curr = deviceEntries[index];
    if (prev !== undefined && curr !== undefined && curr.startMs < prev.endMs) {
      throw new RangeError(
        `Saved entries "${prev.entry.id}" and "${curr.entry.id}" overlap on device "${deviceId}".`,
      );
    }
  }
}

function clipEntriesToRange(
  entries: readonly SavedTimelineEntry[],
  deviceId: string,
  rangeStartMs: number,
  rangeEndMs: number,
  observedSourceMap: ReadonlyMap<
    string,
    { readonly originalStart: string; readonly originalEnd: string }
  >,
): ClippedEntry[] {
  assertNonOverlappingDeviceEntries(entries, deviceId);
  const clipped: ClippedEntry[] = [];

  for (const entry of entries) {
    if (entry.deviceId !== deviceId) {
      continue;
    }
    const { startMs, endMs } = assertValidRangePair(entry.start, entry.end);
    const clippedStartMs = Math.max(startMs, rangeStartMs);
    const clippedEndMs = Math.min(endMs, rangeEndMs);
    if (clippedEndMs <= clippedStartMs) {
      continue;
    }
    clipped.push({
      entry,
      originalStartMs: startMs,
      originalEndMs: endMs,
      clippedStartMs,
      clippedEndMs,
      sourceStatus: computeAnchorSourceStatus(
        entry.sourceAnchors,
        observedSourceMap,
        rangeStartMs,
        rangeEndMs,
      ),
    });
  }

  clipped.sort((left, right) => left.clippedStartMs - right.clippedStartMs);
  return clipped;
}

function clipHiddenSpansToRange(
  hiddenSpans: readonly HiddenTimelineSpan[],
  deviceId: string,
  rangeStartMs: number,
  rangeEndMs: number,
  observedSourceMap: ReadonlyMap<
    string,
    { readonly originalStart: string; readonly originalEnd: string }
  >,
): ClippedHiddenSpan[] {
  const clipped: ClippedHiddenSpan[] = [];

  for (const hidden of hiddenSpans) {
    if (hidden.deviceId !== deviceId) {
      continue;
    }
    const { startMs, endMs } = assertValidRangePair(hidden.start, hidden.end);
    const createdAtMs = parseIsoInstantMs(hidden.createdAt);
    const clippedStartMs = Math.max(startMs, rangeStartMs);
    const clippedEndMs = Math.min(endMs, rangeEndMs);
    if (clippedEndMs <= clippedStartMs) {
      continue;
    }
    clipped.push({
      hidden,
      originalStartMs: startMs,
      originalEndMs: endMs,
      clippedStartMs,
      clippedEndMs,
      createdAtMs,
      sourceStatus: computeAnchorSourceStatus(
        hidden.sourceAnchors,
        observedSourceMap,
        rangeStartMs,
        rangeEndMs,
      ),
    });
  }

  clipped.sort(
    (left, right) =>
      left.clippedStartMs - right.clippedStartMs ||
      compareLexicographically(left.hidden.id, right.hidden.id),
  );
  return clipped;
}

function clipFieldOverridesToRange(
  fieldOverrides: readonly SpanFieldOverride[],
  deviceId: string,
  rangeStartMs: number,
  rangeEndMs: number,
): ClippedFieldOverride[] {
  const clipped: ClippedFieldOverride[] = [];
  for (const override of fieldOverrides) {
    if (override.deviceId !== deviceId) {
      continue;
    }
    if (!override.projectOverridden && !override.categoryOverridden) {
      continue;
    }
    const { startMs, endMs } = assertValidRangePair(override.start, override.end);
    const updatedAtMs = parseIsoInstantMs(override.updatedAt);
    const clippedStartMs = Math.max(startMs, rangeStartMs);
    const clippedEndMs = Math.min(endMs, rangeEndMs);
    if (clippedEndMs <= clippedStartMs) {
      continue;
    }
    clipped.push({
      override,
      clippedStartMs,
      clippedEndMs,
      updatedAtMs,
    });
  }
  clipped.sort(
    (left, right) =>
      left.clippedStartMs - right.clippedStartMs ||
      compareLexicographically(left.override.id, right.override.id),
  );
  return clipped;
}

function clipWorkBlocksToRange(
  workBlocks: readonly CapturedWorkBlock[],
  deviceId: string,
  rangeStartMs: number,
  rangeEndMs: number,
): ClippedWorkBlock[] {
  assertNonOverlappingDeviceWorkBlocks(workBlocks, deviceId);
  const clipped: ClippedWorkBlock[] = [];
  for (const block of workBlocks) {
    if (block.deviceId !== deviceId) {
      continue;
    }
    const { startMs, endMs } = assertValidRangePair(block.start, block.end);
    const clippedStartMs = Math.max(startMs, rangeStartMs);
    const clippedEndMs = Math.min(endMs, rangeEndMs);
    if (clippedEndMs <= clippedStartMs) {
      continue;
    }
    clipped.push({
      block,
      originalStartMs: startMs,
      originalEndMs: endMs,
      clippedStartMs,
      clippedEndMs,
    });
  }
  clipped.sort((left, right) => left.clippedStartMs - right.clippedStartMs);
  return clipped;
}

function collectBoundaries(
  observedSpans: readonly IndexedObservedSpan[],
  entries: readonly ClippedEntry[],
  hiddenSpans: readonly ClippedHiddenSpan[],
  fieldOverrides: readonly ClippedFieldOverride[],
  workBlocks: readonly ClippedWorkBlock[],
): number[] {
  const points = new Set<number>();
  for (const item of observedSpans) {
    points.add(item.startMs);
    points.add(item.endMs);
  }
  for (const item of entries) {
    points.add(item.clippedStartMs);
    points.add(item.clippedEndMs);
  }
  for (const item of hiddenSpans) {
    points.add(item.clippedStartMs);
    points.add(item.clippedEndMs);
  }
  for (const item of fieldOverrides) {
    points.add(item.clippedStartMs);
    points.add(item.clippedEndMs);
  }
  for (const item of workBlocks) {
    points.add(item.clippedStartMs);
    points.add(item.clippedEndMs);
  }
  return [...points].sort((left, right) => left - right);
}

function pickCoveringFieldOverride(
  fieldOverrides: readonly ClippedFieldOverride[],
  sliceStartMs: number,
  sliceEndMs: number,
  field: "project" | "category",
): ClippedFieldOverride | null {
  let winner: ClippedFieldOverride | null = null;
  for (const candidate of fieldOverrides) {
    const applies =
      field === "project"
        ? candidate.override.projectOverridden
        : candidate.override.categoryOverridden;
    if (!applies) {
      continue;
    }
    if (candidate.clippedStartMs <= sliceStartMs && candidate.clippedEndMs >= sliceEndMs) {
      if (
        winner === null ||
        candidate.updatedAtMs > winner.updatedAtMs ||
        (candidate.updatedAtMs === winner.updatedAtMs &&
          compareLexicographically(candidate.override.id, winner.override.id) > 0)
      ) {
        winner = candidate;
      }
    }
  }
  return winner;
}

function pickCoveringHidden(
  hiddenSpans: readonly ClippedHiddenSpan[],
  sliceStartMs: number,
  sliceEndMs: number,
): ClippedHiddenSpan | null {
  let winner: ClippedHiddenSpan | null = null;
  for (const candidate of hiddenSpans) {
    if (candidate.clippedStartMs <= sliceStartMs && candidate.clippedEndMs >= sliceEndMs) {
      if (
        winner === null ||
        candidate.createdAtMs > winner.createdAtMs ||
        (candidate.createdAtMs === winner.createdAtMs &&
          compareLexicographically(candidate.hidden.id, winner.hidden.id) > 0)
      ) {
        winner = candidate;
      }
    }
  }
  return winner;
}

function sliceObservedSources(
  sources: readonly ObservedSourceReference[],
  sliceStartMs: number,
  sliceEndMs: number,
  rangeStartMs: number,
  rangeEndMs: number,
): ObservedSourceReference[] {
  const sliced: ObservedSourceReference[] = [];
  for (const source of sources) {
    const startMs = Math.max(parseIsoInstantMs(source.start), sliceStartMs);
    const endMs = Math.min(parseIsoInstantMs(source.end), sliceEndMs);
    if (endMs <= startMs) {
      continue;
    }
    const originalStartMs = parseIsoInstantMs(source.originalStart);
    const originalEndMs = parseIsoInstantMs(source.originalEnd);
    sliced.push({
      ...source,
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      durationMs: endMs - startMs,
      continuesBefore: startMs === rangeStartMs && originalStartMs < rangeStartMs,
      continuesAfter: endMs === rangeEndMs && originalEndMs > rangeEndMs,
    });
  }
  return sliced;
}

function mergeCoalescedSources(
  existing: readonly ObservedSourceReference[],
  incoming: readonly ObservedSourceReference[],
): ObservedSourceReference[] {
  const merged = [...existing];
  for (const next of incoming) {
    const prev = merged[merged.length - 1];
    if (
      prev !== undefined &&
      prev.eventId === next.eventId &&
      prev.site === next.site &&
      prev.url === next.url &&
      prev.end === next.start
    ) {
      const startMs = parseIsoInstantMs(prev.start);
      const endMs = parseIsoInstantMs(next.end);
      merged[merged.length - 1] = {
        ...prev,
        end: next.end,
        durationMs: endMs - startMs,
        continuesAfter: next.continuesAfter,
      };
    } else {
      merged.push(next);
    }
  }
  return merged;
}

function buildWorkBlockFieldExplanation(
  field: "project" | "category",
  valueId: string | null,
  block: CapturedWorkBlock,
  priorRuleExplanation: FieldAssignmentExplanation | undefined,
): FieldAssignmentExplanation {
  const base = buildManualFieldExplanation(field, valueId, priorRuleExplanation);
  const blockTag =
    block.label.trim().length > 0 ? `Work Block "${block.label.trim()}"` : "Work Block";
  const reason =
    base.overriddenRuleName !== undefined && base.overriddenRuleName !== null
      ? `Assigned by ${blockTag} (overrides rule "${base.overriddenRuleName}")`
      : `Assigned by ${blockTag}`;
  return { ...base, reason };
}

function applyEditedFieldOverridesToActiveSpan(
  span: ActiveObservedSpan,
  fieldOverrides: readonly ClippedFieldOverride[],
  coveringBlock: CapturedWorkBlock | undefined,
  sliceStartMs: number,
  sliceEndMs: number,
): ActiveObservedSpan {
  const projectWinner = pickCoveringFieldOverride(
    fieldOverrides,
    sliceStartMs,
    sliceEndMs,
    "project",
  );
  const categoryWinner = pickCoveringFieldOverride(
    fieldOverrides,
    sliceStartMs,
    sliceEndMs,
    "category",
  );

  const blockSetsProject =
    projectWinner === null &&
    coveringBlock !== undefined &&
    coveringBlock.projectMode === "manual";
  const blockSetsCategory =
    categoryWinner === null &&
    coveringBlock !== undefined &&
    coveringBlock.categoryMode === "manual";

  const projectId =
    projectWinner !== null
      ? projectWinner.override.projectId
      : blockSetsProject
        ? coveringBlock.projectId
        : (span.projectId ?? null);
  const categoryId =
    categoryWinner !== null
      ? categoryWinner.override.categoryId
      : blockSetsCategory
        ? coveringBlock.categoryId
        : (span.categoryId ?? null);
  const projectSource: FieldAssignmentSource =
    projectWinner !== null || blockSetsProject
      ? "manual"
      : (span.projectSource ?? (projectId !== null ? "rule" : "unassigned"));
  const categorySource: FieldAssignmentSource =
    categoryWinner !== null || blockSetsCategory
      ? "manual"
      : (span.categorySource ?? (categoryId !== null ? "rule" : "unassigned"));
  const projectRuleId =
    projectWinner !== null || blockSetsProject ? null : (span.projectRuleId ?? null);
  const categoryRuleId =
    categoryWinner !== null || blockSetsCategory ? null : (span.categoryRuleId ?? null);

  const overrideIds = [
    ...new Set(
      [projectWinner?.override.id, categoryWinner?.override.id].filter(
        (id): id is string => id !== undefined,
      ),
    ),
  ].sort(compareLexicographically);

  const buildDefaultUnassigned = (field: "project" | "category"): FieldAssignmentExplanation => ({
    field,
    source: "unassigned",
    valueId: null,
    ruleId: null,
    ruleName: null,
    matchedConditions: [],
    reason: "No enabled rule matched",
  });

  let assignmentExplanation: SpanAssignmentExplanation | undefined;
  if (
    span.assignmentExplanation !== undefined ||
    projectWinner !== null ||
    categoryWinner !== null ||
    blockSetsProject ||
    blockSetsCategory
  ) {
    const slicedProjectAuto =
      span.assignmentExplanation !== undefined
        ? filterRuleExplanationForSources(span.assignmentExplanation.project, span.sources)
        : undefined;
    const slicedCategoryAuto =
      span.assignmentExplanation !== undefined
        ? filterRuleExplanationForSources(span.assignmentExplanation.category, span.sources)
        : undefined;

    assignmentExplanation = {
      project:
        projectWinner !== null
          ? buildManualFieldExplanation("project", projectId, slicedProjectAuto)
          : blockSetsProject
            ? buildWorkBlockFieldExplanation("project", projectId, coveringBlock, slicedProjectAuto)
            : (slicedProjectAuto ?? buildDefaultUnassigned("project")),
      category:
        categoryWinner !== null
          ? buildManualFieldExplanation("category", categoryId, slicedCategoryAuto)
          : blockSetsCategory
            ? buildWorkBlockFieldExplanation(
                "category",
                categoryId,
                coveringBlock,
                slicedCategoryAuto,
              )
            : (slicedCategoryAuto ?? buildDefaultUnassigned("category")),
    };
  }

  const {
    projectId: _p,
    categoryId: _c,
    projectSource: _ps,
    categorySource: _cs,
    projectRuleId: _pr,
    categoryRuleId: _cr,
    assignmentExplanation: _ae,
    fieldOverrideIds: _fo,
    workBlockId: _wb,
    ...spanBase
  } = span;

  return {
    ...spanBase,
    ...(projectId !== null || projectSource !== "unassigned"
      ? { projectId, projectSource }
      : {}),
    ...(categoryId !== null || categorySource !== "unassigned"
      ? { categoryId, categorySource }
      : {}),
    ...(projectRuleId !== null ? { projectRuleId } : {}),
    ...(categoryRuleId !== null ? { categoryRuleId } : {}),
    ...(assignmentExplanation !== undefined ? { assignmentExplanation } : {}),
    ...(overrideIds.length > 0 ? { fieldOverrideIds: overrideIds } : {}),
    ...(coveringBlock !== undefined ? { workBlockId: coveringBlock.id } : {}),
  };
}

function sliceObservedSpan(
  span: ObservedTimelineSpan,
  sliceStartMs: number,
  sliceEndMs: number,
  rangeStartMs: number,
  rangeEndMs: number,
  fieldOverrides: readonly ClippedFieldOverride[],
  coveringBlock: CapturedWorkBlock | undefined,
): ObservedTimelineSpan {
  const start = new Date(sliceStartMs).toISOString();
  const end = new Date(sliceEndMs).toISOString();
  const durationMs = sliceEndMs - sliceStartMs;
  const spanStartMs = parseIsoInstantMs(span.start);
  const spanEndMs = parseIsoInstantMs(span.end);
  const continuesBefore = sliceStartMs === spanStartMs ? span.continuesBefore : false;
  const continuesAfter = sliceEndMs === spanEndMs ? span.continuesAfter : false;

  if (span.kind === "active") {
    const sources = sliceObservedSources(
      span.sources,
      sliceStartMs,
      sliceEndMs,
      rangeStartMs,
      rangeEndMs,
    );
    const uniformUrl = span.site !== undefined ? resolveUniformSourceUrl(sources) : undefined;
    const { url: _ignoredUrl, ...spanRest } = span;
    const slicedActive: ActiveObservedSpan = {
      ...spanRest,
      kind: "active",
      start,
      end,
      durationMs,
      app: span.app,
      ...(uniformUrl !== undefined ? { url: uniformUrl } : {}),
      continuesBefore: sources[0]?.continuesBefore ?? continuesBefore,
      continuesAfter: sources[sources.length - 1]?.continuesAfter ?? continuesAfter,
      sources,
    };
    return applyEditedFieldOverridesToActiveSpan(
      slicedActive,
      fieldOverrides,
      coveringBlock,
      sliceStartMs,
      sliceEndMs,
    );
  }

  if (span.kind === "idle") {
    return {
      kind: "idle",
      start,
      end,
      durationMs,
      continuesBefore,
      continuesAfter,
      sourceEventIds: span.sourceEventIds,
    };
  }

  if (span.reason === "missing-idle-status") {
    const sources = sliceObservedSources(
      span.sources,
      sliceStartMs,
      sliceEndMs,
      rangeStartMs,
      rangeEndMs,
    );
    const sourceEventIds = [...new Set(sources.map((s) => s.eventId))].sort(
      compareLexicographically,
    );
    return {
      kind: "unknown",
      reason: "missing-idle-status",
      start,
      end,
      durationMs,
      continuesBefore: sources[0]?.continuesBefore ?? continuesBefore,
      continuesAfter: sources[sources.length - 1]?.continuesAfter ?? continuesAfter,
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
    continuesBefore,
    continuesAfter,
    sources: [],
    sourceEventIds: span.sourceEventIds,
  };
}

function tryMergeWithPrevious(
  prev: EditedTimelineSpan,
  next: EditedTimelineSpan,
): EditedTimelineSpan | null {
  if (prev.end !== next.start) {
    return null;
  }

  const startMs = parseIsoInstantMs(prev.start);
  const endMs = parseIsoInstantMs(next.end);
  const durationMs = endMs - startMs;

  if (prev.kind === "manual-entry" && next.kind === "manual-entry" && prev.entryId === next.entryId) {
    return { ...prev, end: next.end, durationMs, continuesAfter: next.continuesAfter };
  }

  if (prev.kind === "hidden" && next.kind === "hidden" && prev.hiddenSpanId === next.hiddenSpanId) {
    return { ...prev, end: next.end, durationMs, continuesAfter: next.continuesAfter };
  }

  if (
    prev.kind === "active" &&
    next.kind === "active" &&
    prev.app === next.app &&
    (prev.site ?? null) === (next.site ?? null) &&
    (prev.privateBrowsing === true) === (next.privateBrowsing === true) &&
    (prev.projectId ?? null) === (next.projectId ?? null) &&
    (prev.categoryId ?? null) === (next.categoryId ?? null) &&
    (prev.projectSource ?? "unassigned") === (next.projectSource ?? "unassigned") &&
    (prev.categorySource ?? "unassigned") === (next.categorySource ?? "unassigned") &&
    (prev.projectRuleId ?? null) === (next.projectRuleId ?? null) &&
    (prev.categoryRuleId ?? null) === (next.categoryRuleId ?? null) &&
    (prev.workBlockId ?? null) === (next.workBlockId ?? null) &&
    (prev.assignmentExplanation?.project.overriddenRuleId ?? null) ===
      (next.assignmentExplanation?.project.overriddenRuleId ?? null) &&
    (prev.assignmentExplanation?.category.overriddenRuleId ?? null) ===
      (next.assignmentExplanation?.category.overriddenRuleId ?? null)
  ) {
    const mergedOverrideIds = [
      ...new Set([...(prev.fieldOverrideIds ?? []), ...(next.fieldOverrideIds ?? [])]),
    ].sort(compareLexicographically);
    const mergedSources = mergeCoalescedSources(prev.sources, next.sources);
    const uniformUrl =
      prev.site !== undefined ? resolveUniformSourceUrl(mergedSources) : undefined;
    const { url: _ignoredPrevUrl, ...prevRest } = prev;
    return {
      ...prevRest,
      end: next.end,
      durationMs,
      continuesAfter: next.continuesAfter,
      sources: mergedSources,
      ...(uniformUrl !== undefined ? { url: uniformUrl } : {}),
      ...(mergedOverrideIds.length > 0 ? { fieldOverrideIds: mergedOverrideIds } : {}),
    };
  }

  if (prev.kind === "idle" && next.kind === "idle") {
    const ids = [...new Set([...prev.sourceEventIds, ...next.sourceEventIds])].sort(
      compareLexicographically,
    );
    return {
      ...prev,
      end: next.end,
      durationMs,
      continuesAfter: next.continuesAfter,
      sourceEventIds: ids,
    };
  }

  if (prev.kind === "unknown" && next.kind === "unknown" && prev.reason === next.reason) {
    if (prev.reason === "missing-idle-status") {
      const sources = mergeCoalescedSources(prev.sources, next.sources);
      const ids = [...new Set(sources.map((s) => s.eventId))].sort(compareLexicographically);
      return {
        ...prev,
        end: next.end,
        durationMs,
        continuesAfter: next.continuesAfter,
        sources,
        sourceEventIds: ids,
      };
    }
    const ids = [...new Set([...prev.sourceEventIds, ...next.sourceEventIds])].sort(
      compareLexicographically,
    );
    return {
      ...prev,
      end: next.end,
      durationMs,
      continuesAfter: next.continuesAfter,
      sourceEventIds: ids,
    };
  }

  return null;
}

function appendEditedSpan(spans: EditedTimelineSpan[], next: EditedTimelineSpan): void {
  const prev = spans[spans.length - 1];
  if (prev !== undefined) {
    const merged = tryMergeWithPrevious(prev, next);
    if (merged !== null) {
      spans[spans.length - 1] = merged;
      return;
    }
  }
  spans.push(next);
}

/**
 * Sums exact millisecond totals across Edited timeline spans without rounding.
 * Shared across Day, Week, Reports, and MCP so Edited totals never diverge.
 */
export function computeEditedTimelineTotals(
  spans: readonly EditedTimelineSpan[],
): EditedTimelineTotals {
  let observedActiveMs = 0;
  let manualEntryMs = 0;
  let hiddenMs = 0;
  let idleMs = 0;
  let unknownMs = 0;

  for (const span of spans) {
    if (span.kind === "manual-entry") {
      manualEntryMs += span.durationMs;
    } else if (span.kind === "hidden") {
      hiddenMs += span.durationMs;
    } else if (span.kind === "active") {
      observedActiveMs += span.durationMs;
    } else if (span.kind === "idle") {
      idleMs += span.durationMs;
    } else {
      unknownMs += span.durationMs;
    }
  }

  return {
    activeMs: observedActiveMs + manualEntryMs,
    observedActiveMs,
    manualEntryMs,
    hiddenMs,
    idleMs,
    unknownMs,
  };
}

export type EntryDraftRangeValidation =
  | {
      readonly ok: true;
      readonly startIso: string;
      readonly endIso: string;
      readonly durationMs: number;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export type SplitEntryValidation =
  | {
      readonly ok: true;
      readonly splitAtIso: string;
      readonly firstDurationMs: number;
      readonly secondDurationMs: number;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export type MergeCompatibilityResult =
  | {
      readonly ok: true;
      readonly earlier: SavedTimelineEntry;
      readonly later: SavedTimelineEntry;
      readonly mergedStart: string;
      readonly mergedEnd: string;
      readonly mergedDurationMs: number;
      readonly label: string;
      readonly note: string;
      readonly gapMs: number;
    }
  | {
      readonly ok: false;
      readonly reasons: readonly string[];
    };

export function canSplitSavedEntry(
  entry: Pick<SavedTimelineEntry, "kind" | "hiddenSpanId" | "start" | "end">,
): boolean {
  if (entry.kind !== "manual" || entry.hiddenSpanId !== null) {
    return false;
  }
  const { startMs, endMs } = assertValidRangePair(entry.start, entry.end);
  return endMs - startMs >= 2;
}

export function canMergeSavedEntry(
  entry: Pick<SavedTimelineEntry, "id" | "deviceId" | "kind" | "hiddenSpanId">,
  allDeviceEntries: readonly SavedTimelineEntry[],
): boolean {
  if (entry.kind !== "manual" || entry.hiddenSpanId !== null) {
    return false;
  }
  return allDeviceEntries.some(
    (other) => other.id !== entry.id && other.deviceId === entry.deviceId,
  );
}

export function pickDefaultMergeTarget(
  entry: SavedTimelineEntry,
  allDeviceEntries: readonly SavedTimelineEntry[],
): SavedTimelineEntry | null {
  const candidates = allDeviceEntries.filter(
    (candidate) => candidate.id !== entry.id && candidate.deviceId === entry.deviceId,
  );
  if (candidates.length === 0) {
    return null;
  }
  const entryEndMs = parseIsoInstantMs(entry.end);
  const nextChronological = candidates.find(
    (candidate) => parseIsoInstantMs(candidate.start) >= entryEndMs,
  );
  return nextChronological ?? candidates[0] ?? null;
}

export function classifyCorrectionReason(
  anchorStartIso: string,
  anchorEndIso: string,
  nextStartIso: string,
  nextEndIso: string,
): "moved" | "resized" {
  const anchorStartMs = parseIsoInstantMs(anchorStartIso);
  const anchorEndMs = parseIsoInstantMs(anchorEndIso);
  const nextStartMs = parseIsoInstantMs(nextStartIso);
  const nextEndMs = parseIsoInstantMs(nextEndIso);
  return nextStartMs === anchorStartMs || nextEndMs === anchorEndMs ? "resized" : "moved";
}

export function isAmbiguousLocalWallTime(
  localDate: string,
  localTime: string,
  reportingTimeZone: string,
): boolean {
  try {
    return listLocalDateTimeInstants(localDate, localTime, reportingTimeZone).length > 1;
  } catch {
    return false;
  }
}

/**
 * Validates exact local start/end date and time fields in `reportingTimeZone`
 * and resolves them to UTC ISO-8601 half-open boundaries `[startIso, endIso)`.
 * When `preservedStartIso` / `preservedEndIso` are supplied for unmodified fields,
 * those exact instants (including sub-minute seconds or fall-back DST occurrence) are preserved.
 */
export function validateEntryDraftRange(input: {
  readonly startDate: string;
  readonly startTime: string;
  readonly endDate: string;
  readonly endTime: string;
  readonly reportingTimeZone: string;
  readonly startDisambiguation?: DstDisambiguation;
  readonly endDisambiguation?: DstDisambiguation;
  readonly preservedStartIso?: string;
  readonly preservedEndIso?: string;
}): EntryDraftRangeValidation {
  let startIso: string;
  if (input.preservedStartIso !== undefined) {
    startIso = new Date(parseIsoInstantMs(input.preservedStartIso)).toISOString();
  } else {
    try {
      startIso = resolveLocalDateTimeToInstantIso(
        input.startDate,
        input.startTime,
        input.reportingTimeZone,
        input.startDisambiguation ?? "earlier",
      );
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : "Invalid start date or time.",
      };
    }
  }

  let endIso: string;
  if (input.preservedEndIso !== undefined) {
    endIso = new Date(parseIsoInstantMs(input.preservedEndIso)).toISOString();
  } else {
    try {
      endIso = resolveLocalDateTimeToInstantIso(
        input.endDate,
        input.endTime,
        input.reportingTimeZone,
        input.endDisambiguation ?? "earlier",
      );
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : "Invalid end date or time.",
      };
    }
  }

  const startMs = parseIsoInstantMs(startIso);
  const endMs = parseIsoInstantMs(endIso);
  if (endMs <= startMs) {
    return {
      ok: false,
      message: "End date and time must be strictly after start date and time.",
    };
  }

  return {
    ok: true,
    startIso,
    endIso,
    durationMs: endMs - startMs,
  };
}

/**
 * Computes a clean whole-minute midpoint instant inside `(startIso, endIso)` when possible
 * (falling back to whole-second or exact millisecond midpoint for tiny entries) for split defaults.
 */
export function computeMidpointInstantIso(startIso: string, endIso: string): string {
  const { startMs, endMs } = assertValidRangePair(startIso, endIso);
  if (endMs - startMs < 2) {
    throw new RangeError("Interval is too short to split into two non-empty half-open intervals.");
  }
  const rawMidMs = startMs + Math.floor((endMs - startMs) / 2);
  const roundedMinuteMs = Math.round(rawMidMs / 60_000) * 60_000;
  if (roundedMinuteMs > startMs && roundedMinuteMs < endMs) {
    return new Date(roundedMinuteMs).toISOString();
  }
  const roundedSecondMs = Math.round(rawMidMs / 1000) * 1000;
  if (roundedSecondMs > startMs && roundedSecondMs < endMs) {
    return new Date(roundedSecondMs).toISOString();
  }
  return new Date(rawMidMs).toISOString();
}

/**
 * Validates splitting a plain manual saved entry strictly inside `(entry.start, entry.end)`.
 * Rejects linked captured-span corrections so atomic restore link integrity is never broken.
 */
export function validateSplitEntry(
  entry: Pick<SavedTimelineEntry, "kind" | "hiddenSpanId" | "start" | "end">,
  splitAtIso: string,
): SplitEntryValidation {
  if (!canSplitSavedEntry(entry)) {
    return {
      ok: false,
      message:
        "Captured-span corrections linked to hidden anchors cannot be split; edit or restore them individually.",
    };
  }

  const { startMs, endMs } = assertValidRangePair(entry.start, entry.end);
  let splitMs: number;
  try {
    splitMs = parseIsoInstantMs(splitAtIso);
  } catch {
    return { ok: false, message: "Split time must be a valid date and time." };
  }

  if (splitMs <= startMs || splitMs >= endMs) {
    return {
      ok: false,
      message: "Split time must fall strictly between the entry's start and end times.",
    };
  }

  return {
    ok: true,
    splitAtIso: new Date(splitMs).toISOString(),
    firstDurationMs: splitMs - startMs,
    secondDurationMs: endMs - splitMs,
  };
}

/**
 * Evaluates whether two saved entries can be merged without silently discarding
 * metadata, skipping over another saved entry, or breaking linked correction anchors.
 */
export function checkMergeCompatibility(
  first: SavedTimelineEntry,
  second: SavedTimelineEntry,
  allDeviceEntries: readonly SavedTimelineEntry[],
): MergeCompatibilityResult {
  const reasons: string[] = [];

  if (first.id === second.id) {
    reasons.push("Choose two different entries to merge.");
  }
  if (first.deviceId !== second.deviceId) {
    reasons.push("Entries belong to different devices and cannot be merged.");
  }
  if (
    first.kind !== "manual" ||
    second.kind !== "manual" ||
    first.hiddenSpanId !== null ||
    second.hiddenSpanId !== null
  ) {
    reasons.push(
      "Captured-span corrections linked to hidden anchors cannot be merged; restore or edit them individually.",
    );
  }

  const firstRange = assertValidRangePair(first.start, first.end);
  const secondRange = assertValidRangePair(second.start, second.end);
  const [earlier, earlierRange, later, laterRange] =
    firstRange.startMs <= secondRange.startMs
      ? [first, firstRange, second, secondRange]
      : [second, secondRange, first, firstRange];

  if (earlierRange.endMs > laterRange.startMs && first.id !== second.id) {
    reasons.push("Selected entries overlap and cannot be merged cleanly.");
  }

  const earlierLabel = earlier.label.trim();
  const laterLabel = later.label.trim();
  if (earlierLabel !== laterLabel) {
    reasons.push(
      `Labels do not match ("${earlierLabel}" vs "${laterLabel}"). Align their labels before merging.`,
    );
  }

  const earlierNote = earlier.note.trim();
  const laterNote = later.note.trim();
  if (earlierNote.length > 0 && laterNote.length > 0 && earlierNote !== laterNote) {
    reasons.push(
      "Both entries contain different notes. Align or clear one note before merging so text is not lost.",
    );
  }

  if ((earlier.projectId ?? null) !== (later.projectId ?? null)) {
    reasons.push(
      "Entries belong to different projects. Align their project before merging so assignments are not lost.",
    );
  }

  if ((earlier.categoryId ?? null) !== (later.categoryId ?? null)) {
    reasons.push(
      "Entries have different categories. Align their category before merging so assignments are not lost.",
    );
  }

  // Ensure no third saved entry on the same device sits between earlier.end and later.start
  for (const candidate of allDeviceEntries) {
    if (
      candidate.deviceId !== earlier.deviceId ||
      candidate.id === earlier.id ||
      candidate.id === later.id
    ) {
      continue;
    }
    const candidateRange = assertValidRangePair(candidate.start, candidate.end);
    if (candidateRange.startMs < laterRange.endMs && candidateRange.endMs > earlierRange.startMs) {
      reasons.push(
        `Another saved entry ("${candidate.label}") falls between these entries and blocks merging.`,
      );
      break;
    }
  }

  if (reasons.length > 0) {
    return { ok: false, reasons };
  }

  const mergedNote = earlierNote.length > 0 ? earlier.note : later.note;
  return {
    ok: true,
    earlier,
    later,
    mergedStart: earlier.start,
    mergedEnd: later.end,
    mergedDurationMs: laterRange.endMs - earlierRange.startMs,
    label: earlierLabel,
    note: mergedNote,
    gapMs: Math.max(0, laterRange.startMs - earlierRange.endMs),
  };
}

/**
 * Computes the canonical Edited timeline from an immutable Observed timeline
 * and device-scoped saved entries, hidden spans, and captured field overrides.
 * Precedence: saved entry > hidden span > observed activity (with Edited-only field overrides).
 */
export function reconstructEditedTimeline(input: {
  readonly deviceId: string;
  readonly observed: ReconstructedObservedTimeline;
  readonly entries: readonly SavedTimelineEntry[];
  readonly hiddenSpans: readonly HiddenTimelineSpan[];
  readonly fieldOverrides?: readonly SpanFieldOverride[];
  readonly workBlocks?: readonly CapturedWorkBlock[];
}): ReconstructedEditedTimeline {
  const rangeStartMs = parseIsoInstantMs(input.observed.rangeStart);
  const rangeEndMs = parseIsoInstantMs(input.observed.rangeEnd);
  assertValidHalfOpenInterval({ startMs: rangeStartMs, endMs: rangeEndMs });

  const observedSourceMap = buildObservedSourceMap(input.observed);
  const indexedObserved: IndexedObservedSpan[] = input.observed.spans.map((span) => ({
    span,
    startMs: parseIsoInstantMs(span.start),
    endMs: parseIsoInstantMs(span.end),
  }));
  const clippedEntries = clipEntriesToRange(
    input.entries,
    input.deviceId,
    rangeStartMs,
    rangeEndMs,
    observedSourceMap,
  );
  const clippedHidden = clipHiddenSpansToRange(
    input.hiddenSpans,
    input.deviceId,
    rangeStartMs,
    rangeEndMs,
    observedSourceMap,
  );
  const clippedOverrides = clipFieldOverridesToRange(
    input.fieldOverrides ?? [],
    input.deviceId,
    rangeStartMs,
    rangeEndMs,
  );
  const clippedWorkBlocks = clipWorkBlocksToRange(
    input.workBlocks ?? [],
    input.deviceId,
    rangeStartMs,
    rangeEndMs,
  );

  const boundaries = collectBoundaries(
    indexedObserved,
    clippedEntries,
    clippedHidden,
    clippedOverrides,
    clippedWorkBlocks,
  );
  const spans: EditedTimelineSpan[] = [];
  let entryCursor = 0;
  let observedCursor = 0;
  let blockCursor = 0;

  for (let index = 0; index + 1 < boundaries.length; index += 1) {
    const sliceStartMs = boundaries[index];
    const sliceEndMs = boundaries[index + 1];
    if (sliceStartMs === undefined || sliceEndMs === undefined || sliceEndMs <= sliceStartMs) {
      continue;
    }

    while (
      entryCursor < clippedEntries.length &&
      (clippedEntries[entryCursor]?.clippedEndMs ?? 0) <= sliceStartMs
    ) {
      entryCursor += 1;
    }
    while (
      observedCursor < indexedObserved.length &&
      (indexedObserved[observedCursor]?.endMs ?? 0) <= sliceStartMs
    ) {
      observedCursor += 1;
    }
    while (
      blockCursor < clippedWorkBlocks.length &&
      (clippedWorkBlocks[blockCursor]?.clippedEndMs ?? 0) <= sliceStartMs
    ) {
      blockCursor += 1;
    }

    const candidateEntry = clippedEntries[entryCursor];
    const coveringEntry =
      candidateEntry !== undefined &&
      candidateEntry.clippedStartMs <= sliceStartMs &&
      candidateEntry.clippedEndMs >= sliceEndMs
        ? candidateEntry
        : undefined;
    if (coveringEntry !== undefined) {
      appendEditedSpan(spans, {
        kind: "manual-entry",
        entryId: coveringEntry.entry.id,
        entryKind: coveringEntry.entry.kind,
        label: coveringEntry.entry.label,
        note: coveringEntry.entry.note,
        start: new Date(sliceStartMs).toISOString(),
        end: new Date(sliceEndMs).toISOString(),
        durationMs: sliceEndMs - sliceStartMs,
        originalStart: coveringEntry.entry.start,
        originalEnd: coveringEntry.entry.end,
        continuesBefore:
          sliceStartMs === rangeStartMs && coveringEntry.originalStartMs < rangeStartMs,
        continuesAfter:
          sliceEndMs === rangeEndMs && coveringEntry.originalEndMs > rangeEndMs,
        projectId: coveringEntry.entry.projectId ?? null,
        categoryId: coveringEntry.entry.categoryId ?? null,
        hiddenSpanId: coveringEntry.entry.hiddenSpanId,
        sourceAnchors: coveringEntry.entry.sourceAnchors,
        sourceStatus: coveringEntry.sourceStatus,
      });
      continue;
    }

    const coveringHidden = pickCoveringHidden(clippedHidden, sliceStartMs, sliceEndMs);
    if (coveringHidden !== null) {
      appendEditedSpan(spans, {
        kind: "hidden",
        hiddenSpanId: coveringHidden.hidden.id,
        reason: coveringHidden.hidden.reason,
        linkedEntryId: coveringHidden.hidden.linkedEntryId,
        start: new Date(sliceStartMs).toISOString(),
        end: new Date(sliceEndMs).toISOString(),
        durationMs: sliceEndMs - sliceStartMs,
        originalStart: coveringHidden.hidden.start,
        originalEnd: coveringHidden.hidden.end,
        continuesBefore:
          sliceStartMs === rangeStartMs && coveringHidden.originalStartMs < rangeStartMs,
        continuesAfter:
          sliceEndMs === rangeEndMs && coveringHidden.originalEndMs > rangeEndMs,
        sourceAnchors: coveringHidden.hidden.sourceAnchors,
        sourceStatus: coveringHidden.sourceStatus,
      });
      continue;
    }

    const candidateObserved = indexedObserved[observedCursor];
    const coveringObserved =
      candidateObserved !== undefined &&
      candidateObserved.startMs <= sliceStartMs &&
      candidateObserved.endMs >= sliceEndMs
        ? candidateObserved
        : undefined;
    const candidateBlock = clippedWorkBlocks[blockCursor];
    const coveringBlock =
      candidateBlock !== undefined &&
      candidateBlock.clippedStartMs <= sliceStartMs &&
      candidateBlock.clippedEndMs >= sliceEndMs
        ? candidateBlock
        : undefined;

    if (coveringObserved !== undefined) {
      if (coveringBlock !== undefined && coveringBlock.block.hidden && coveringObserved.span.kind === "active") {
        appendEditedSpan(spans, {
          kind: "hidden",
          hiddenSpanId: coveringBlock.block.id,
          reason: "deleted",
          linkedEntryId: null,
          start: new Date(sliceStartMs).toISOString(),
          end: new Date(sliceEndMs).toISOString(),
          durationMs: sliceEndMs - sliceStartMs,
          originalStart: coveringBlock.block.start,
          originalEnd: coveringBlock.block.end,
          continuesBefore:
            sliceStartMs === rangeStartMs && coveringBlock.originalStartMs < rangeStartMs,
          continuesAfter:
            sliceEndMs === rangeEndMs && coveringBlock.originalEndMs > rangeEndMs,
          sourceAnchors: [],
          sourceStatus: "none",
        });
        continue;
      }

      appendEditedSpan(
        spans,
        sliceObservedSpan(
          coveringObserved.span,
          sliceStartMs,
          sliceEndMs,
          rangeStartMs,
          rangeEndMs,
          clippedOverrides,
          coveringBlock?.block,
        ),
      );
    }
  }

  return {
    rangeStart: input.observed.rangeStart,
    rangeEnd: input.observed.rangeEnd,
    rangeDurationMs: input.observed.rangeDurationMs,
    observed: input.observed,
    spans,
    totals: computeEditedTimelineTotals(spans),
  };
}
