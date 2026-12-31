import type { EditedTimelineSpan, ReconstructedEditedTimeline } from "./editedTimeline.ts";
import {
  getIsoWeekKeyForDate,
  getMonthKeyForDate,
  selectAdaptiveRollupGranularity,
  type ResolvedLongRangeBounds,
  type RollupBucketGranularity,
} from "./horizons.ts";
import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import {
  matchesOrganizationFields,
  UNASSIGNED_FILTER_VALUE,
  type Category,
  type OrganizationColor,
  type Project,
  type TimelineOrganizationFilter,
} from "./organization.ts";
import type { ReconstructedObservedTimeline } from "./reconstruct.ts";
import {
  buildSharedOrgBreakdownRows,
  compareAttributionRows,
  resolveSpanAttribution,
  type OrgCatalogLike,
  type ReportAttributionKind,
  type ReportBasis,
  type ReportTotals,
} from "./reports.ts";
import { getLocalDayRange } from "./timeZone.ts";
import { getLocalWeekDates } from "./weeklyTimeline.ts";

export const DEFAULT_ROLLUP_MAX_ATTRIBUTION_ROWS = 50;
export const DEFAULT_ROLLUP_MAX_INCOMPLETE_RANGES = 100;

export type DailyCoverageState = "complete" | "partial" | "empty" | "missing-watcher";
export type DailyWatcherReadState = "ok" | "empty" | "missing-watcher";

export interface DailyIncompleteRangeFact {
  readonly watcher: "window" | "afk";
  readonly bucketId: string;
  readonly start: string;
  readonly end: string;
  readonly reason: "limit-saturated" | "request-budget-exceeded";
}

export interface DailyWebIncompleteRangeFact {
  readonly bucketId: string;
  readonly start: string;
  readonly end: string;
  readonly reason: "limit-saturated" | "request-budget-exceeded" | "read-failed";
}

/**
 * Privacy-safe per-day aggregate cell.
 * Structurally omits raw window titles, full URLs, saved entry notes, entry labels, and rule patterns.
 */
export interface DailyRollupCell {
  readonly entryKind: "active" | "manual-entry";
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly attributionKind: ReportAttributionKind;
  readonly attributionKey: string;
  readonly attributionLabel: string;
  readonly viaApps: readonly string[];
  readonly durationMs: number;
}

export interface DailyRollupBasisFacts {
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly hiddenMs: number;
  readonly cells: readonly DailyRollupCell[];
}

export interface DailyRollupFacts {
  readonly localDate: string;
  readonly start: string;
  readonly end: string;
  readonly rangeDurationMs: number;
  readonly watcherState: DailyWatcherReadState;
  readonly incompleteRanges: readonly DailyIncompleteRangeFact[];
  readonly webIncompleteRanges: readonly DailyWebIncompleteRangeFact[];
  readonly observed: DailyRollupBasisFacts;
  readonly edited: DailyRollupBasisFacts;
}

export interface RollupBucketCategorySlice {
  readonly categoryId: string | null;
  readonly filterValue: string;
  readonly durationMs: number;
}

export interface RollupBucketProjectSlice {
  readonly projectId: string | null;
  readonly filterValue: string;
  readonly durationMs: number;
}

export interface RollupCategoryRow {
  readonly categoryId: string | null;
  readonly filterValue: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly activeDays: number;
}

export interface RollupProjectRow {
  readonly projectId: string | null;
  readonly filterValue: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly activeDays: number;
}

export interface RollupAttributionRow {
  readonly kind: ReportAttributionKind;
  readonly key: string;
  readonly label: string;
  readonly viaApps: readonly string[];
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly activeDays: number;
}

export interface RollupOtherAttribution {
  readonly itemCount: number;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
}

export interface RollupDayBucket {
  readonly localDate: string;
  readonly weekKey: string;
  readonly monthKey: string;
  readonly rangeDurationMs: number;
  readonly filteredActiveMs: number;
  readonly totalActiveMs: number;
  readonly observedActiveMs: number;
  readonly manualEntryMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly hiddenMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly coverageState: DailyCoverageState;
  readonly incomplete: boolean;
  readonly webIncomplete: boolean;
  readonly byCategory: readonly RollupBucketCategorySlice[];
  readonly byProject: readonly RollupBucketProjectSlice[];
}

export interface RollupWeekBucket {
  readonly weekKey: string;
  readonly weekStartDate: string;
  readonly weekEndDate: string;
  readonly clippedStartDate: string;
  readonly clippedEndDate: string;
  readonly dayCount: number;
  readonly activeDays: number;
  readonly partialDays: number;
  readonly missingWatcherDays: number;
  readonly rangeDurationMs: number;
  readonly filteredActiveMs: number;
  readonly totalActiveMs: number;
  readonly observedActiveMs: number;
  readonly manualEntryMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly hiddenMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly byCategory: readonly RollupBucketCategorySlice[];
  readonly byProject: readonly RollupBucketProjectSlice[];
}

export interface RollupMonthBucket {
  readonly monthKey: string;
  readonly clippedStartDate: string;
  readonly clippedEndDate: string;
  readonly dayCount: number;
  readonly activeDays: number;
  readonly partialDays: number;
  readonly missingWatcherDays: number;
  readonly rangeDurationMs: number;
  readonly filteredActiveMs: number;
  readonly totalActiveMs: number;
  readonly observedActiveMs: number;
  readonly manualEntryMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly hiddenMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly byCategory: readonly RollupBucketCategorySlice[];
  readonly byProject: readonly RollupBucketProjectSlice[];
}

export interface RollupCoverageSummary {
  readonly totalDays: number;
  readonly completeDays: number;
  readonly partialDays: number;
  readonly emptyDays: number;
  readonly missingWatcherDays: number;
  readonly activeDays: number;
  readonly webIncompleteDays: number;
  readonly truncated: boolean;
  readonly incompleteRangeCount: number;
  readonly webIncompleteRangeCount: number;
}

export interface LongRangeRollupResult {
  readonly basis: ReportBasis;
  readonly reportingTimeZone: string;
  readonly range: {
    readonly start: string;
    readonly end: string;
    readonly durationMs: number;
    readonly startDate: string;
    readonly endDate: string;
    readonly dayCount: number;
  };
  readonly recommendedGranularity: RollupBucketGranularity;
  readonly state: DailyWatcherReadState;
  readonly truncated: boolean;
  readonly incompleteRanges: readonly DailyIncompleteRangeFact[];
  readonly webIncompleteRanges: readonly DailyWebIncompleteRangeFact[];
  readonly coverage: RollupCoverageSummary;
  readonly filter: TimelineOrganizationFilter;
  readonly totals: ReportTotals;
  readonly byCategory: readonly RollupCategoryRow[];
  readonly byProject: readonly RollupProjectRow[];
  readonly byAttribution: readonly RollupAttributionRow[];
  readonly otherAttribution: RollupOtherAttribution;
  readonly byDay: readonly RollupDayBucket[];
  readonly byWeek: readonly RollupWeekBucket[];
  readonly byMonth: readonly RollupMonthBucket[];
}

interface MutableCell {
  readonly entryKind: "active" | "manual-entry";
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly attributionKind: ReportAttributionKind;
  readonly attributionKey: string;
  readonly attributionLabel: string;
  readonly viaApps: Set<string>;
  durationMs: number;
}

interface MutableDayBasis {
  idleMs: number;
  unknownMs: number;
  hiddenMs: number;
  readonly cells: Map<string, MutableCell>;
}

function createMutableDayBasis(): MutableDayBasis {
  return {
    idleMs: 0,
    unknownMs: 0,
    hiddenMs: 0,
    cells: new Map(),
  };
}

function accumulateSpansIntoDayBases(
  spans: readonly EditedTimelineSpan[],
  dayRanges: readonly { readonly startMs: number; readonly endMs: number }[],
  targets: readonly MutableDayBasis[],
): void {
  for (const span of spans) {
    const spanStartMs = parseIsoInstantMs(span.start);
    const spanEndMs = parseIsoInstantMs(span.end);
    if (spanEndMs <= spanStartMs) {
      continue;
    }

    if (span.kind === "idle" || span.kind === "unknown" || span.kind === "hidden") {
      for (let i = 0; i < dayRanges.length; i += 1) {
        const day = dayRanges[i];
        const target = targets[i];
        if (day === undefined || target === undefined) {
          continue;
        }
        const overlap = Math.min(spanEndMs, day.endMs) - Math.max(spanStartMs, day.startMs);
        if (overlap <= 0) {
          continue;
        }
        if (span.kind === "idle") {
          target.idleMs += overlap;
        } else if (span.kind === "unknown") {
          target.unknownMs += overlap;
        } else {
          target.hiddenMs += overlap;
        }
      }
      continue;
    }

    const projectId = span.projectId ?? null;
    const categoryId = span.categoryId ?? null;
    const attribution = resolveSpanAttribution(span);
    const cellKey = `${span.kind}\0${projectId ?? ""}\0${categoryId ?? ""}\0${attribution.key}`;

    for (let i = 0; i < dayRanges.length; i += 1) {
      const day = dayRanges[i];
      const target = targets[i];
      if (day === undefined || target === undefined) {
        continue;
      }
      const overlap = Math.min(spanEndMs, day.endMs) - Math.max(spanStartMs, day.startMs);
      if (overlap <= 0) {
        continue;
      }
      const existing = target.cells.get(cellKey);
      if (existing !== undefined) {
        existing.durationMs += overlap;
        if (attribution.viaApp !== null) {
          existing.viaApps.add(attribution.viaApp);
        }
      } else {
        const viaApps = new Set<string>();
        if (attribution.viaApp !== null) {
          viaApps.add(attribution.viaApp);
        }
        target.cells.set(cellKey, {
          entryKind: span.kind,
          projectId,
          categoryId,
          attributionKind: attribution.kind,
          attributionKey: attribution.key,
          attributionLabel: attribution.label,
          viaApps,
          durationMs: overlap,
        });
      }
    }
  }
}

function finalizeDayBasis(basis: MutableDayBasis): DailyRollupBasisFacts {
  const cells: DailyRollupCell[] = [...basis.cells.values()]
    .filter((cell) => cell.durationMs > 0)
    .map((cell) => ({
      entryKind: cell.entryKind,
      projectId: cell.projectId,
      categoryId: cell.categoryId,
      attributionKind: cell.attributionKind,
      attributionKey: cell.attributionKey,
      attributionLabel: cell.attributionLabel,
      viaApps: [...cell.viaApps].sort(compareLexicographically),
      durationMs: cell.durationMs,
    }))
    .sort(
      (left, right) =>
        compareLexicographically(left.entryKind, right.entryKind) ||
        compareLexicographically(left.attributionKey, right.attributionKey) ||
        compareLexicographically(left.projectId ?? "", right.projectId ?? "") ||
        compareLexicographically(left.categoryId ?? "", right.categoryId ?? ""),
    );

  return {
    idleMs: basis.idleMs,
    unknownMs: basis.unknownMs,
    hiddenMs: basis.hiddenMs,
    cells,
  };
}

function coalesceIncompleteRangeFacts(
  ranges: readonly DailyIncompleteRangeFact[],
): DailyIncompleteRangeFact[] {
  if (ranges.length === 0) {
    return [];
  }
  const numeric = ranges
    .map((entry) => ({
      watcher: entry.watcher,
      bucketId: entry.bucketId,
      reason: entry.reason,
      startMs: parseIsoInstantMs(entry.start),
      endMs: parseIsoInstantMs(entry.end),
    }))
    .filter((entry) => entry.endMs > entry.startMs)
    .sort(
      (a, b) =>
        compareLexicographically(a.watcher, b.watcher) ||
        compareLexicographically(a.bucketId, b.bucketId) ||
        compareLexicographically(a.reason, b.reason) ||
        a.startMs - b.startMs ||
        a.endMs - b.endMs,
    );

  const merged: typeof numeric = [];
  for (const item of numeric) {
    const prev = merged[merged.length - 1];
    if (
      prev !== undefined &&
      prev.watcher === item.watcher &&
      prev.bucketId === item.bucketId &&
      prev.reason === item.reason &&
      item.startMs <= prev.endMs
    ) {
      merged[merged.length - 1] = { ...prev, endMs: Math.max(prev.endMs, item.endMs) };
    } else {
      merged.push(item);
    }
  }

  return merged
    .sort(
      (a, b) =>
        a.startMs - b.startMs ||
        a.endMs - b.endMs ||
        compareLexicographically(a.watcher, b.watcher) ||
        compareLexicographically(a.bucketId, b.bucketId) ||
        compareLexicographically(a.reason, b.reason),
    )
    .map((entry) => ({
      watcher: entry.watcher,
      bucketId: entry.bucketId,
      start: new Date(entry.startMs).toISOString(),
      end: new Date(entry.endMs).toISOString(),
      reason: entry.reason,
    }));
}

function coalesceWebIncompleteRangeFacts(
  ranges: readonly DailyWebIncompleteRangeFact[],
): DailyWebIncompleteRangeFact[] {
  if (ranges.length === 0) {
    return [];
  }
  const numeric = ranges
    .map((entry) => ({
      bucketId: entry.bucketId,
      reason: entry.reason,
      startMs: parseIsoInstantMs(entry.start),
      endMs: parseIsoInstantMs(entry.end),
    }))
    .filter((entry) => entry.endMs > entry.startMs)
    .sort(
      (a, b) =>
        compareLexicographically(a.bucketId, b.bucketId) ||
        compareLexicographically(a.reason, b.reason) ||
        a.startMs - b.startMs ||
        a.endMs - b.endMs,
    );

  const merged: typeof numeric = [];
  for (const item of numeric) {
    const prev = merged[merged.length - 1];
    if (
      prev !== undefined &&
      prev.bucketId === item.bucketId &&
      prev.reason === item.reason &&
      item.startMs <= prev.endMs
    ) {
      merged[merged.length - 1] = { ...prev, endMs: Math.max(prev.endMs, item.endMs) };
    } else {
      merged.push(item);
    }
  }

  return merged
    .sort(
      (a, b) =>
        a.startMs - b.startMs ||
        a.endMs - b.endMs ||
        compareLexicographically(a.bucketId, b.bucketId) ||
        compareLexicographically(a.reason, b.reason),
    )
    .map((entry) => ({
      bucketId: entry.bucketId,
      start: new Date(entry.startMs).toISOString(),
      end: new Date(entry.endMs).toISOString(),
      reason: entry.reason,
    }));
}

/**
 * Extracts privacy-safe per-local-day rollup facts (for BOTH Observed and Edited bases)
 * from a reconstructed chunk aligned to consecutive local calendar dates.
 * Discards all private window titles, full URLs, saved entry notes, entry labels, and rule patterns.
 */
export function extractDailyRollupFactsFromChunk(input: {
  readonly dates: readonly string[];
  readonly reportingTimeZone: string;
  readonly watcherState: DailyWatcherReadState;
  readonly observed: Pick<ReconstructedObservedTimeline, "spans">;
  readonly edited: Pick<ReconstructedEditedTimeline, "spans">;
  readonly incompleteRanges: readonly DailyIncompleteRangeFact[];
  readonly webIncompleteRanges?: readonly DailyWebIncompleteRangeFact[];
}): DailyRollupFacts[] {
  const dayRanges = input.dates.map((date) => getLocalDayRange(date, input.reportingTimeZone));
  const observedTargets = dayRanges.map(() => createMutableDayBasis());
  const editedTargets = dayRanges.map(() => createMutableDayBasis());

  accumulateSpansIntoDayBases(input.observed.spans, dayRanges, observedTargets);
  accumulateSpansIntoDayBases(input.edited.spans, dayRanges, editedTargets);

  const webIncomplete = input.webIncompleteRanges ?? [];

  return dayRanges.map((dayRange, index) => {
    const clippedIncomplete: DailyIncompleteRangeFact[] = [];
    for (const entry of input.incompleteRanges) {
      const startMs = Math.max(parseIsoInstantMs(entry.start), dayRange.startMs);
      const endMs = Math.min(parseIsoInstantMs(entry.end), dayRange.endMs);
      if (endMs > startMs) {
        clippedIncomplete.push({
          watcher: entry.watcher,
          bucketId: entry.bucketId,
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
          reason: entry.reason,
        });
      }
    }

    const clippedWebIncomplete: DailyWebIncompleteRangeFact[] = [];
    for (const entry of webIncomplete) {
      const startMs = Math.max(parseIsoInstantMs(entry.start), dayRange.startMs);
      const endMs = Math.min(parseIsoInstantMs(entry.end), dayRange.endMs);
      if (endMs > startMs) {
        clippedWebIncomplete.push({
          bucketId: entry.bucketId,
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
          reason: entry.reason,
        });
      }
    }

    const observedFacts = finalizeDayBasis(observedTargets[index] ?? createMutableDayBasis());
    const editedFacts = finalizeDayBasis(editedTargets[index] ?? createMutableDayBasis());
    const hasAnyObservedEvidence =
      observedFacts.cells.length > 0 ||
      observedFacts.idleMs > 0 ||
      observedFacts.unknownMs > 0 ||
      clippedIncomplete.length > 0 ||
      clippedWebIncomplete.length > 0;

    let dayWatcherState: DailyWatcherReadState = input.watcherState;
    if (input.watcherState !== "missing-watcher") {
      dayWatcherState = hasAnyObservedEvidence ? "ok" : "empty";
    }

    return {
      localDate: dayRange.localDate,
      start: dayRange.start,
      end: dayRange.end,
      rangeDurationMs: dayRange.durationMs,
      watcherState: dayWatcherState,
      incompleteRanges: coalesceIncompleteRangeFacts(clippedIncomplete),
      webIncompleteRanges: coalesceWebIncompleteRangeFacts(clippedWebIncomplete),
      observed: observedFacts,
      edited: editedFacts,
    };
  });
}

function sortCategorySlices(
  map: ReadonlyMap<string, number>,
): RollupBucketCategorySlice[] {
  return [...map.entries()]
    .filter(([, durationMs]) => durationMs > 0)
    .map(([key, durationMs]) => ({
      categoryId: key === UNASSIGNED_FILTER_VALUE ? null : key,
      filterValue: key,
      durationMs,
    }))
    .sort((left, right) => {
      if (right.durationMs !== left.durationMs) {
        return right.durationMs - left.durationMs;
      }
      if (left.categoryId === null && right.categoryId !== null) {
        return 1;
      }
      if (left.categoryId !== null && right.categoryId === null) {
        return -1;
      }
      return compareLexicographically(left.filterValue, right.filterValue);
    });
}

function sortProjectSlices(
  map: ReadonlyMap<string, number>,
): RollupBucketProjectSlice[] {
  return [...map.entries()]
    .filter(([, durationMs]) => durationMs > 0)
    .map(([key, durationMs]) => ({
      projectId: key === UNASSIGNED_FILTER_VALUE ? null : key,
      filterValue: key,
      durationMs,
    }))
    .sort((left, right) => {
      if (right.durationMs !== left.durationMs) {
        return right.durationMs - left.durationMs;
      }
      if (left.projectId === null && right.projectId !== null) {
        return 1;
      }
      if (left.projectId !== null && right.projectId === null) {
        return -1;
      }
      return compareLexicographically(left.filterValue, right.filterValue);
    });
}

function buildOrgRollupRows(
  agg: ReadonlyMap<string, { readonly durationMs: number; readonly activeDates: ReadonlySet<string> }>,
  catalogById: ReadonlyMap<string, OrgCatalogLike>,
  filteredActiveMs: number,
  missingLabel: string,
): {
  readonly id: string | null;
  readonly filterValue: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly activeDays: number;
}[] {
  return buildSharedOrgBreakdownRows(agg, catalogById, filteredActiveMs, missingLabel).map(
    ({ stats, ...base }) => ({ ...base, activeDays: stats.activeDates.size }),
  );
}

function addDurationToMap(map: Map<string, number>, key: string, deltaMs: number): void {
  map.set(key, (map.get(key) ?? 0) + deltaMs);
}

/**
 * Assembles a bounded, millisecond-reconciled long-range rollup across daily, weekly, and monthly
 * buckets directly from privacy-safe per-day rollup facts.
 */
export function assembleLongRangeRollup(input: {
  readonly basis: ReportBasis;
  readonly reportingTimeZone: string;
  readonly bounds: ResolvedLongRangeBounds;
  readonly dailyFacts: readonly DailyRollupFacts[];
  readonly deviceWindowWatcher: "present" | "missing";
  readonly projects: readonly Project[];
  readonly categories: readonly Category[];
  readonly filter: TimelineOrganizationFilter;
  readonly maxAttributionRows?: number;
  readonly maxIncompleteRanges?: number;
}): LongRangeRollupResult {
  const maxAttributionRows = input.maxAttributionRows ?? DEFAULT_ROLLUP_MAX_ATTRIBUTION_ROWS;
  const maxIncompleteRanges = input.maxIncompleteRanges ?? DEFAULT_ROLLUP_MAX_INCOMPLETE_RANGES;

  if (input.dailyFacts.length !== input.bounds.dates.length) {
    throw new RangeError(
      `Expected ${String(input.bounds.dates.length)} daily rollup facts, received ${String(input.dailyFacts.length)}.`,
    );
  }

  const projectById = new Map<string, Project>(input.projects.map((item) => [item.id, item]));
  const categoryById = new Map<string, Category>(input.categories.map((item) => [item.id, item]));

  let totalRangeDurationMs = 0;
  let totalActiveMs = 0;
  let filteredActiveMs = 0;
  let observedActiveMs = 0;
  let manualEntryMs = 0;
  let unassignedAnyMs = 0;
  let unassignedProjectMs = 0;
  let unassignedCategoryMs = 0;
  let unattributedMs = 0;
  let idleMs = 0;
  let unknownMs = 0;
  let hiddenMs = 0;

  let completeDays = 0;
  let partialDays = 0;
  let emptyDays = 0;
  let missingWatcherDays = 0;
  let activeDays = 0;
  let webIncompleteDays = 0;

  const allIncomplete: DailyIncompleteRangeFact[] = [];
  const allWebIncomplete: DailyWebIncompleteRangeFact[] = [];

  const categoryAgg = new Map<string, { durationMs: number; activeDates: Set<string> }>();
  const projectAgg = new Map<string, { durationMs: number; activeDates: Set<string> }>();
  const attributionAgg = new Map<
    string,
    {
      readonly kind: ReportAttributionKind;
      readonly key: string;
      readonly label: string;
      readonly viaApps: Set<string>;
      durationMs: number;
      readonly activeDates: Set<string>;
    }
  >();

  interface PendingDay {
    readonly localDate: string;
    readonly weekKey: string;
    readonly monthKey: string;
    readonly rangeDurationMs: number;
    readonly filteredActiveMs: number;
    readonly totalActiveMs: number;
    readonly observedActiveMs: number;
    readonly manualEntryMs: number;
    readonly idleMs: number;
    readonly unknownMs: number;
    readonly hiddenMs: number;
    readonly coverageState: DailyCoverageState;
    readonly incomplete: boolean;
    readonly webIncomplete: boolean;
    readonly byCategoryMap: Map<string, number>;
    readonly byProjectMap: Map<string, number>;
  }

  const pendingDays: PendingDay[] = [];

  for (let i = 0; i < input.bounds.dates.length; i += 1) {
    const expectedDate = input.bounds.dates[i];
    const day = input.dailyFacts[i];
    if (expectedDate === undefined || day === undefined || day.localDate !== expectedDate) {
      throw new RangeError(
        `Daily rollup facts must align 1:1 with bounds.dates (mismatch at index ${String(i)}).`,
      );
    }

    const basisFacts = input.basis === "edited" ? day.edited : day.observed;
    totalRangeDurationMs += day.rangeDurationMs;
    idleMs += basisFacts.idleMs;
    unknownMs += basisFacts.unknownMs;
    hiddenMs += basisFacts.hiddenMs;

    allIncomplete.push(...day.incompleteRanges);
    allWebIncomplete.push(...day.webIncompleteRanges);

    const dayCategoryMap = new Map<string, number>();
    const dayProjectMap = new Map<string, number>();
    let dayTotalActiveMs = 0;
    let dayFilteredActiveMs = 0;
    let dayObservedActiveMs = 0;
    let dayManualEntryMs = 0;

    for (const cell of basisFacts.cells) {
      if (cell.durationMs <= 0) {
        continue;
      }
      dayTotalActiveMs += cell.durationMs;
      totalActiveMs += cell.durationMs;

      if (!matchesOrganizationFields(cell, input.filter)) {
        continue;
      }

      dayFilteredActiveMs += cell.durationMs;
      filteredActiveMs += cell.durationMs;
      if (cell.entryKind === "manual-entry") {
        dayManualEntryMs += cell.durationMs;
        manualEntryMs += cell.durationMs;
      } else {
        dayObservedActiveMs += cell.durationMs;
        observedActiveMs += cell.durationMs;
      }

      if (cell.projectId === null || cell.categoryId === null) {
        unassignedAnyMs += cell.durationMs;
      }
      if (cell.projectId === null) {
        unassignedProjectMs += cell.durationMs;
      }
      if (cell.categoryId === null) {
        unassignedCategoryMs += cell.durationMs;
      }
      if (cell.attributionKind === "unattributed") {
        unattributedMs += cell.durationMs;
      }

      const catKey = cell.categoryId ?? UNASSIGNED_FILTER_VALUE;
      addDurationToMap(dayCategoryMap, catKey, cell.durationMs);
      const existingCat = categoryAgg.get(catKey);
      if (existingCat !== undefined) {
        existingCat.durationMs += cell.durationMs;
        existingCat.activeDates.add(day.localDate);
      } else {
        categoryAgg.set(catKey, {
          durationMs: cell.durationMs,
          activeDates: new Set([day.localDate]),
        });
      }

      const projKey = cell.projectId ?? UNASSIGNED_FILTER_VALUE;
      addDurationToMap(dayProjectMap, projKey, cell.durationMs);
      const existingProj = projectAgg.get(projKey);
      if (existingProj !== undefined) {
        existingProj.durationMs += cell.durationMs;
        existingProj.activeDates.add(day.localDate);
      } else {
        projectAgg.set(projKey, {
          durationMs: cell.durationMs,
          activeDates: new Set([day.localDate]),
        });
      }

      const existingAttr = attributionAgg.get(cell.attributionKey);
      if (existingAttr !== undefined) {
        existingAttr.durationMs += cell.durationMs;
        existingAttr.activeDates.add(day.localDate);
        for (const viaApp of cell.viaApps) {
          existingAttr.viaApps.add(viaApp);
        }
      } else {
        attributionAgg.set(cell.attributionKey, {
          kind: cell.attributionKind,
          key: cell.attributionKey,
          label: cell.attributionLabel,
          viaApps: new Set(cell.viaApps),
          durationMs: cell.durationMs,
          activeDates: new Set([day.localDate]),
        });
      }
    }

    const incomplete = day.incompleteRanges.length > 0;
    const webIncomplete = day.webIncompleteRanges.length > 0;
    if (webIncomplete) {
      webIncompleteDays += 1;
    }
    if (dayFilteredActiveMs > 0) {
      activeDays += 1;
    }

    let coverageState: DailyCoverageState;
    if (input.deviceWindowWatcher === "missing" || day.watcherState === "missing-watcher") {
      coverageState = "missing-watcher";
      missingWatcherDays += 1;
    } else if (
      incomplete ||
      (dayTotalActiveMs === 0 && basisFacts.idleMs === 0 && basisFacts.unknownMs > 0)
    ) {
      coverageState = "partial";
      partialDays += 1;
    } else if (
      dayTotalActiveMs === 0 &&
      basisFacts.idleMs === 0 &&
      basisFacts.unknownMs === 0 &&
      basisFacts.hiddenMs === 0
    ) {
      coverageState = "empty";
      emptyDays += 1;
    } else {
      coverageState = "complete";
      completeDays += 1;
    }

    pendingDays.push({
      localDate: day.localDate,
      weekKey: getIsoWeekKeyForDate(day.localDate),
      monthKey: getMonthKeyForDate(day.localDate),
      rangeDurationMs: day.rangeDurationMs,
      filteredActiveMs: dayFilteredActiveMs,
      totalActiveMs: dayTotalActiveMs,
      observedActiveMs: dayObservedActiveMs,
      manualEntryMs: dayManualEntryMs,
      idleMs: basisFacts.idleMs,
      unknownMs: basisFacts.unknownMs,
      hiddenMs: basisFacts.hiddenMs,
      coverageState,
      incomplete,
      webIncomplete,
      byCategoryMap: dayCategoryMap,
      byProjectMap: dayProjectMap,
    });
  }

  if (totalRangeDurationMs !== input.bounds.durationMs) {
    throw new RangeError(
      `Daily rollup facts rangeDurationMs (${String(totalRangeDurationMs)}) must equal bounds.durationMs (${String(input.bounds.durationMs)}).`,
    );
  }

  const byCategory: RollupCategoryRow[] = buildOrgRollupRows(
    categoryAgg,
    categoryById,
    filteredActiveMs,
    "Unknown category",
  ).map(({ id, ...rest }) => ({ categoryId: id, ...rest }));

  const byProject: RollupProjectRow[] = buildOrgRollupRows(
    projectAgg,
    projectById,
    filteredActiveMs,
    "Unknown project",
  ).map(({ id, ...rest }) => ({ projectId: id, ...rest }));

  const sortedAttributions: RollupAttributionRow[] = [...attributionAgg.values()]
    .filter((stats) => stats.durationMs > 0)
    .map((stats) => {
      const shareRatio = filteredActiveMs > 0 ? stats.durationMs / filteredActiveMs : 0;
      return {
        kind: stats.kind,
        key: stats.key,
        label: stats.label,
        viaApps: [...stats.viaApps].sort(compareLexicographically),
        durationMs: stats.durationMs,
        shareRatio,
        percent: Math.round(shareRatio * 100),
        activeDays: stats.activeDates.size,
      };
    })
    .sort(compareAttributionRows);

  let byAttribution: RollupAttributionRow[];
  let otherAttribution: RollupOtherAttribution;
  if (sortedAttributions.length <= maxAttributionRows) {
    byAttribution = sortedAttributions;
    otherAttribution = { itemCount: 0, durationMs: 0, shareRatio: 0, percent: 0 };
  } else {
    const kept = sortedAttributions.slice(0, maxAttributionRows);
    const tail = sortedAttributions.slice(maxAttributionRows);
    const unattributedInTailIdx = tail.findIndex((row) => row.kind === "unattributed");
    if (unattributedInTailIdx >= 0 && maxAttributionRows >= 1) {
      const unattributedRow = tail[unattributedInTailIdx];
      const displaced = kept.pop();
      if (unattributedRow !== undefined) {
        kept.push(unattributedRow);
        tail.splice(unattributedInTailIdx, 1);
      }
      if (displaced !== undefined) {
        tail.unshift(displaced);
      }
    }
    const otherDurationMs = tail.reduce((sum, row) => sum + row.durationMs, 0);
    const otherShareRatio = filteredActiveMs > 0 ? otherDurationMs / filteredActiveMs : 0;
    byAttribution = kept;
    otherAttribution = {
      itemCount: tail.length,
      durationMs: otherDurationMs,
      shareRatio: otherShareRatio,
      percent: Math.round(otherShareRatio * 100),
    };
  }

  const byDay: RollupDayBucket[] = pendingDays.map((day) => {
    const shareRatio = filteredActiveMs > 0 ? day.filteredActiveMs / filteredActiveMs : 0;
    return {
      localDate: day.localDate,
      weekKey: day.weekKey,
      monthKey: day.monthKey,
      rangeDurationMs: day.rangeDurationMs,
      filteredActiveMs: day.filteredActiveMs,
      totalActiveMs: day.totalActiveMs,
      observedActiveMs: day.observedActiveMs,
      manualEntryMs: day.manualEntryMs,
      idleMs: day.idleMs,
      unknownMs: day.unknownMs,
      hiddenMs: day.hiddenMs,
      shareRatio,
      percent: Math.round(shareRatio * 100),
      coverageState: day.coverageState,
      incomplete: day.incomplete,
      webIncomplete: day.webIncomplete,
      byCategory: sortCategorySlices(day.byCategoryMap),
      byProject: sortProjectSlices(day.byProjectMap),
    };
  });

  // Group days into chronological ISO weeks
  const weekGroups: {
    readonly weekKey: string;
    readonly weekStartDate: string;
    readonly weekEndDate: string;
    readonly clippedStartDate: string;
    clippedEndDate: string;
    dayCount: number;
    activeDays: number;
    partialDays: number;
    missingWatcherDays: number;
    rangeDurationMs: number;
    filteredActiveMs: number;
    totalActiveMs: number;
    observedActiveMs: number;
    manualEntryMs: number;
    idleMs: number;
    unknownMs: number;
    hiddenMs: number;
    readonly byCategoryMap: Map<string, number>;
    readonly byProjectMap: Map<string, number>;
  }[] = [];

  for (const day of pendingDays) {
    let group = weekGroups[weekGroups.length - 1];
    if (group === undefined || group.weekKey !== day.weekKey) {
      const weekDates = getLocalWeekDates(day.localDate);
      group = {
        weekKey: day.weekKey,
        weekStartDate: weekDates[0],
        weekEndDate: weekDates[6],
        clippedStartDate: day.localDate,
        clippedEndDate: day.localDate,
        dayCount: 0,
        activeDays: 0,
        partialDays: 0,
        missingWatcherDays: 0,
        rangeDurationMs: 0,
        filteredActiveMs: 0,
        totalActiveMs: 0,
        observedActiveMs: 0,
        manualEntryMs: 0,
        idleMs: 0,
        unknownMs: 0,
        hiddenMs: 0,
        byCategoryMap: new Map(),
        byProjectMap: new Map(),
      };
      weekGroups.push(group);
    }
    group.clippedEndDate = day.localDate;
    group.dayCount += 1;
    if (day.filteredActiveMs > 0) {
      group.activeDays += 1;
    }
    if (day.coverageState === "partial") {
      group.partialDays += 1;
    }
    if (day.coverageState === "missing-watcher") {
      group.missingWatcherDays += 1;
    }
    group.rangeDurationMs += day.rangeDurationMs;
    group.filteredActiveMs += day.filteredActiveMs;
    group.totalActiveMs += day.totalActiveMs;
    group.observedActiveMs += day.observedActiveMs;
    group.manualEntryMs += day.manualEntryMs;
    group.idleMs += day.idleMs;
    group.unknownMs += day.unknownMs;
    group.hiddenMs += day.hiddenMs;
    for (const [k, v] of day.byCategoryMap.entries()) {
      addDurationToMap(group.byCategoryMap, k, v);
    }
    for (const [k, v] of day.byProjectMap.entries()) {
      addDurationToMap(group.byProjectMap, k, v);
    }
  }

  const byWeek: RollupWeekBucket[] = weekGroups.map((group) => {
    const shareRatio = filteredActiveMs > 0 ? group.filteredActiveMs / filteredActiveMs : 0;
    return {
      weekKey: group.weekKey,
      weekStartDate: group.weekStartDate,
      weekEndDate: group.weekEndDate,
      clippedStartDate: group.clippedStartDate,
      clippedEndDate: group.clippedEndDate,
      dayCount: group.dayCount,
      activeDays: group.activeDays,
      partialDays: group.partialDays,
      missingWatcherDays: group.missingWatcherDays,
      rangeDurationMs: group.rangeDurationMs,
      filteredActiveMs: group.filteredActiveMs,
      totalActiveMs: group.totalActiveMs,
      observedActiveMs: group.observedActiveMs,
      manualEntryMs: group.manualEntryMs,
      idleMs: group.idleMs,
      unknownMs: group.unknownMs,
      hiddenMs: group.hiddenMs,
      shareRatio,
      percent: Math.round(shareRatio * 100),
      byCategory: sortCategorySlices(group.byCategoryMap),
      byProject: sortProjectSlices(group.byProjectMap),
    };
  });

  // Group days into chronological calendar months
  const monthGroups: {
    readonly monthKey: string;
    readonly clippedStartDate: string;
    clippedEndDate: string;
    dayCount: number;
    activeDays: number;
    partialDays: number;
    missingWatcherDays: number;
    rangeDurationMs: number;
    filteredActiveMs: number;
    totalActiveMs: number;
    observedActiveMs: number;
    manualEntryMs: number;
    idleMs: number;
    unknownMs: number;
    hiddenMs: number;
    readonly byCategoryMap: Map<string, number>;
    readonly byProjectMap: Map<string, number>;
  }[] = [];

  for (const day of pendingDays) {
    let group = monthGroups[monthGroups.length - 1];
    if (group === undefined || group.monthKey !== day.monthKey) {
      group = {
        monthKey: day.monthKey,
        clippedStartDate: day.localDate,
        clippedEndDate: day.localDate,
        dayCount: 0,
        activeDays: 0,
        partialDays: 0,
        missingWatcherDays: 0,
        rangeDurationMs: 0,
        filteredActiveMs: 0,
        totalActiveMs: 0,
        observedActiveMs: 0,
        manualEntryMs: 0,
        idleMs: 0,
        unknownMs: 0,
        hiddenMs: 0,
        byCategoryMap: new Map(),
        byProjectMap: new Map(),
      };
      monthGroups.push(group);
    }
    group.clippedEndDate = day.localDate;
    group.dayCount += 1;
    if (day.filteredActiveMs > 0) {
      group.activeDays += 1;
    }
    if (day.coverageState === "partial") {
      group.partialDays += 1;
    }
    if (day.coverageState === "missing-watcher") {
      group.missingWatcherDays += 1;
    }
    group.rangeDurationMs += day.rangeDurationMs;
    group.filteredActiveMs += day.filteredActiveMs;
    group.totalActiveMs += day.totalActiveMs;
    group.observedActiveMs += day.observedActiveMs;
    group.manualEntryMs += day.manualEntryMs;
    group.idleMs += day.idleMs;
    group.unknownMs += day.unknownMs;
    group.hiddenMs += day.hiddenMs;
    for (const [k, v] of day.byCategoryMap.entries()) {
      addDurationToMap(group.byCategoryMap, k, v);
    }
    for (const [k, v] of day.byProjectMap.entries()) {
      addDurationToMap(group.byProjectMap, k, v);
    }
  }

  const byMonth: RollupMonthBucket[] = monthGroups.map((group) => {
    const shareRatio = filteredActiveMs > 0 ? group.filteredActiveMs / filteredActiveMs : 0;
    return {
      monthKey: group.monthKey,
      clippedStartDate: group.clippedStartDate,
      clippedEndDate: group.clippedEndDate,
      dayCount: group.dayCount,
      activeDays: group.activeDays,
      partialDays: group.partialDays,
      missingWatcherDays: group.missingWatcherDays,
      rangeDurationMs: group.rangeDurationMs,
      filteredActiveMs: group.filteredActiveMs,
      totalActiveMs: group.totalActiveMs,
      observedActiveMs: group.observedActiveMs,
      manualEntryMs: group.manualEntryMs,
      idleMs: group.idleMs,
      unknownMs: group.unknownMs,
      hiddenMs: group.hiddenMs,
      shareRatio,
      percent: Math.round(shareRatio * 100),
      byCategory: sortCategorySlices(group.byCategoryMap),
      byProject: sortProjectSlices(group.byProjectMap),
    };
  });

  const coalescedIncomplete = coalesceIncompleteRangeFacts(allIncomplete);
  const coalescedWebIncomplete = coalesceWebIncompleteRangeFacts(allWebIncomplete);
  const truncated = coalescedIncomplete.length > 0;

  let state: DailyWatcherReadState = "ok";
  if (input.deviceWindowWatcher === "missing") {
    state = "missing-watcher";
  } else if (
    !truncated &&
    coalescedWebIncomplete.length === 0 &&
    totalActiveMs === 0 &&
    idleMs === 0 &&
    unknownMs === 0 &&
    hiddenMs === 0
  ) {
    state = "empty";
  }

  return {
    basis: input.basis,
    reportingTimeZone: input.reportingTimeZone,
    range: {
      start: input.bounds.start,
      end: input.bounds.end,
      durationMs: totalRangeDurationMs,
      startDate: input.bounds.startDate,
      endDate: input.bounds.endDate,
      dayCount: input.bounds.dayCount,
    },
    recommendedGranularity: selectAdaptiveRollupGranularity(input.bounds.dayCount),
    state,
    truncated,
    incompleteRanges: coalescedIncomplete.slice(0, maxIncompleteRanges),
    webIncompleteRanges: coalescedWebIncomplete.slice(0, maxIncompleteRanges),
    coverage: {
      totalDays: input.bounds.dayCount,
      completeDays,
      partialDays,
      emptyDays,
      missingWatcherDays,
      activeDays,
      webIncompleteDays,
      truncated,
      incompleteRangeCount: coalescedIncomplete.length,
      webIncompleteRangeCount: coalescedWebIncomplete.length,
    },
    filter: {
      projectId: input.filter.projectId,
      categoryId: input.filter.categoryId,
    },
    totals: {
      rangeDurationMs: totalRangeDurationMs,
      totalActiveMs,
      filteredActiveMs,
      observedActiveMs,
      manualEntryMs,
      unassignedAnyMs,
      unassignedProjectMs,
      unassignedCategoryMs,
      unattributedMs,
      idleMs,
      unknownMs,
      hiddenMs,
    },
    byCategory,
    byProject,
    byAttribution,
    otherAttribution,
    byDay,
    byWeek,
    byMonth,
  };
}
