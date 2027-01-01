import type { EditedTimelineSpan, ReconstructedEditedTimeline } from "./editedTimeline.ts";
import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import {
  matchesOrganizationFilter,
  UNASSIGNED_FILTER_VALUE,
  type Category,
  type OrganizationColor,
  type Project,
  type TimelineOrganizationFilter,
} from "./organization.ts";
import type { ReconstructedObservedTimeline } from "./reconstruct.ts";
import type { CapturedWorkBlock } from "./workBlocks.ts";
import {
  addCalendarDays,
  formatLocalDateInTimeZone,
  getLocalDayRange,
  isValidIsoDate,
} from "./timeZone.ts";
import { getLocalWeekRange, getTimelineSpanSelectionKey } from "./weeklyTimeline.ts";

export const MAX_REPORT_RANGE_DAYS = 14;
export const MAX_REPORT_RANGE_MS = MAX_REPORT_RANGE_DAYS * 24 * 60 * 60_000;

export type ReportBasis = "edited" | "observed";
export type ReportRangePreset = "day" | "week" | "custom";
export type ReportAttributionKind = "site" | "app" | "unattributed";

export type ReportRangeQuery =
  | { readonly kind: "local-day"; readonly deviceId: string; readonly localDate: string }
  | {
      readonly kind: "half-open-range";
      readonly deviceId: string;
      readonly start: string;
      readonly end: string;
    };

export type BuildReportRangeResult =
  | { readonly ok: true; readonly query: ReportRangeQuery }
  | { readonly ok: false; readonly message: string };

export interface SpanAttribution {
  readonly kind: ReportAttributionKind;
  readonly key: string;
  readonly label: string;
  readonly viaApp: string | null;
}

export interface ReportTotals {
  readonly rangeDurationMs: number;
  readonly totalActiveMs: number;
  readonly filteredActiveMs: number;
  readonly observedActiveMs: number;
  readonly manualEntryMs: number;
  /** Active time missing EITHER a project OR a category (intervals missing both counted once). */
  readonly unassignedAnyMs: number;
  readonly unassignedProjectMs: number;
  readonly unassignedCategoryMs: number;
  readonly unattributedMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly hiddenMs: number;
}

export interface ReportCategoryRow {
  readonly categoryId: string | null;
  readonly filterValue: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly spanCount: number;
}

export interface ReportProjectRow {
  readonly projectId: string | null;
  readonly filterValue: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly spanCount: number;
}

export interface ReportAttributionRow {
  readonly kind: ReportAttributionKind;
  readonly key: string;
  readonly label: string;
  readonly viaApps: readonly string[];
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly spanCount: number;
}

export interface ReportDailyRow {
  readonly localDate: string;
  readonly filteredActiveMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly totalActiveMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly hiddenMs: number;
}

export interface ReportSourceInterval {
  readonly id: string;
  readonly selectionKey: string;
  readonly kind: "active" | "manual-entry";
  readonly entryId: string | null;
  readonly localDate: string;
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly label: string;
  readonly attributionKind: ReportAttributionKind;
  readonly attributionKey: string;
  readonly viaApp: string | null;
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly workBlockLabel?: string | undefined;
}

export interface ReportCoverageSpan {
  readonly kind: "idle" | "unknown";
  readonly localDate: string;
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
}

export interface ActivityReport {
  readonly basis: ReportBasis;
  readonly reportingTimeZone: string;
  readonly range: {
    readonly start: string;
    readonly end: string;
    readonly durationMs: number;
  };
  readonly filter: TimelineOrganizationFilter;
  readonly totals: ReportTotals;
  readonly byCategory: readonly ReportCategoryRow[];
  readonly byProject: readonly ReportProjectRow[];
  readonly byAttribution: readonly ReportAttributionRow[];
  readonly byDay: readonly ReportDailyRow[];
  readonly intervals: readonly ReportSourceInterval[];
  readonly coverageSpans: readonly ReportCoverageSpan[];
}

export interface ReportIntervalDrilldownFilter {
  readonly categoryId?: string | null;
  readonly projectId?: string | null;
  readonly attributionKey?: string;
  readonly localDate?: string;
}

/**
 * Pure helper constructing a bounded report range query for Selected day, Selected week,
 * or Custom range. Enforces the 14-day (336-hour) maximum report range across DST transitions.
 */
export function buildReportRangeQuery(input: {
  readonly preset: ReportRangePreset;
  readonly deviceId: string;
  readonly selectedDate: string;
  readonly reportingTimeZone: string;
  readonly customStartDate?: string;
  readonly customEndDate?: string;
}): BuildReportRangeResult {
  if (input.preset === "day") {
    if (!isValidIsoDate(input.selectedDate)) {
      return { ok: false, message: "Choose a valid date for the report range." };
    }
    return {
      ok: true,
      query: {
        kind: "local-day",
        deviceId: input.deviceId,
        localDate: input.selectedDate,
      },
    };
  }

  if (input.preset === "week") {
    if (!isValidIsoDate(input.selectedDate)) {
      return { ok: false, message: "Choose a valid date for the report week." };
    }
    const week = getLocalWeekRange(input.selectedDate, input.reportingTimeZone);
    return {
      ok: true,
      query: {
        kind: "half-open-range",
        deviceId: input.deviceId,
        start: week.start,
        end: week.end,
      },
    };
  }

  const startDate = input.customStartDate ?? "";
  const endDate = input.customEndDate ?? "";
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    return { ok: false, message: "Choose valid start and end dates for the report range." };
  }
  if (endDate < startDate) {
    return { ok: false, message: "Report end date must be on or after start date." };
  }

  const startRange = getLocalDayRange(startDate, input.reportingTimeZone);
  const endRange = getLocalDayRange(endDate, input.reportingTimeZone);
  const spanMs = endRange.endMs - startRange.startMs;
  if (spanMs > MAX_REPORT_RANGE_MS) {
    return {
      ok: false,
      message: `Report range cannot exceed ${String(MAX_REPORT_RANGE_DAYS)} days (336 hours).`,
    };
  }

  return {
    ok: true,
    query: {
      kind: "half-open-range",
      deviceId: input.deviceId,
      start: startRange.start,
      end: endRange.end,
    },
  };
}

/**
 * Resolves app vs website attribution for an active span without ever double counting browser time.
 * - Website-attributed captured spans credit exclusively the sanitized `site` host (keeping `viaApp` metadata).
 * - Other captured spans with an `app` credit that `app` (including browser private/unmatched fallback).
 * - Manual entries (and any active span without site or app) credit `Unattributed`.
 */
export function resolveSpanAttribution(span: EditedTimelineSpan): SpanAttribution {
  if (span.kind === "active") {
    const trimmedSite = span.site?.trim() ?? "";
    if (trimmedSite.length > 0) {
      const trimmedApp = span.app.trim();
      return {
        kind: "site",
        key: `site:${trimmedSite}`,
        label: trimmedSite,
        viaApp: trimmedApp.length > 0 ? trimmedApp : null,
      };
    }
    const trimmedApp = span.app.trim();
    if (trimmedApp.length > 0) {
      return {
        kind: "app",
        key: `app:${trimmedApp}`,
        label: trimmedApp,
        viaApp: null,
      };
    }
  }
  return {
    kind: "unattributed",
    key: "unattributed",
    label: "Unattributed",
    viaApp: null,
  };
}

function buildClippedDaySelectionKey(
  span: EditedTimelineSpan,
  clippedStart: string,
  clippedEnd: string,
): string {
  if (span.kind === "active") {
    return getTimelineSpanSelectionKey({
      ...span,
      start: clippedStart,
      end: clippedEnd,
    });
  }
  return getTimelineSpanSelectionKey(span);
}

interface ClippedLocalDayBucket {
  readonly localDate: string;
  readonly startMs: number;
  readonly endMs: number;
  filteredActiveMs: number;
  totalActiveMs: number;
  idleMs: number;
  unknownMs: number;
  hiddenMs: number;
}

function buildLocalDayBuckets(
  rangeStartMs: number,
  rangeEndMs: number,
  reportingTimeZone: string,
): ClippedLocalDayBucket[] {
  if (rangeEndMs <= rangeStartMs) {
    return [];
  }
  const firstDate = formatLocalDateInTimeZone(rangeStartMs, reportingTimeZone);
  const lastDate = formatLocalDateInTimeZone(rangeEndMs - 1, reportingTimeZone);
  const buckets: ClippedLocalDayBucket[] = [];
  let cursor = firstDate;
  // Guard loop even if a caller invokes computeActivityReport with an atypical range
  const maxDays = Math.ceil((rangeEndMs - rangeStartMs) / (23 * 60 * 60_000)) + 2;
  for (let i = 0; i < maxDays; i += 1) {
    const dayRange = getLocalDayRange(cursor, reportingTimeZone);
    const startMs = Math.max(dayRange.startMs, rangeStartMs);
    const endMs = Math.min(dayRange.endMs, rangeEndMs);
    if (endMs > startMs) {
      buckets.push({
        localDate: cursor,
        startMs,
        endMs,
        filteredActiveMs: 0,
        totalActiveMs: 0,
        idleMs: 0,
        unknownMs: 0,
        hiddenMs: 0,
      });
    }
    if (cursor >= lastDate) {
      break;
    }
    cursor = addCalendarDays(cursor, 1);
  }
  return buckets;
}

export interface OrgCatalogLike {
  readonly id: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archivedAt: string | null;
}

export interface OrgBreakdownRowBase {
  readonly id: string | null;
  readonly filterValue: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
}

export function buildSharedOrgBreakdownRows<TStats extends { readonly durationMs: number }>(
  agg: ReadonlyMap<string, TStats>,
  catalogById: ReadonlyMap<string, OrgCatalogLike>,
  filteredActiveMs: number,
  missingLabel: string,
): (OrgBreakdownRowBase & { readonly stats: TStats })[] {
  const rows = [...agg.entries()]
    .filter(([, stats]) => stats.durationMs > 0)
    .map(([key, stats]) => {
      const shareRatio = filteredActiveMs > 0 ? stats.durationMs / filteredActiveMs : 0;
      const percent = Math.round(shareRatio * 100);
      if (key === UNASSIGNED_FILTER_VALUE) {
        return {
          id: null,
          filterValue: UNASSIGNED_FILTER_VALUE,
          name: "Unassigned",
          color: "slate" as OrganizationColor,
          archived: false,
          durationMs: stats.durationMs,
          shareRatio,
          percent,
          stats,
        };
      }
      const entity = catalogById.get(key);
      return {
        id: key,
        filterValue: key,
        name: entity?.name ?? missingLabel,
        color: entity?.color ?? ("slate" as OrganizationColor),
        archived: entity !== undefined && entity.archivedAt !== null,
        durationMs: stats.durationMs,
        shareRatio,
        percent,
        stats,
      };
    });
  rows.sort((left, right) => {
    if (right.durationMs !== left.durationMs) {
      return right.durationMs - left.durationMs;
    }
    if (left.id === null && right.id !== null) {
      return 1;
    }
    if (left.id !== null && right.id === null) {
      return -1;
    }
    return compareLexicographically(left.name, right.name);
  });
  return rows;
}

export function compareAttributionRows(
  left: { readonly kind: ReportAttributionKind; readonly label: string; readonly durationMs: number },
  right: { readonly kind: ReportAttributionKind; readonly label: string; readonly durationMs: number },
): number {
  if (right.durationMs !== left.durationMs) {
    return right.durationMs - left.durationMs;
  }
  if (left.kind === "unattributed" && right.kind !== "unattributed") {
    return 1;
  }
  if (left.kind !== "unattributed" && right.kind === "unattributed") {
    return -1;
  }
  return (
    compareLexicographically(left.label, right.label) ||
    compareLexicographically(left.kind, right.kind)
  );
}

function buildOrgBreakdownEntries(
  agg: ReadonlyMap<string, { readonly durationMs: number; readonly spanCount: number }>,
  catalogById: ReadonlyMap<string, OrgCatalogLike>,
  filteredActiveMs: number,
  missingLabel: string,
): (OrgBreakdownRowBase & { readonly spanCount: number })[] {
  return buildSharedOrgBreakdownRows(agg, catalogById, filteredActiveMs, missingLabel).map(
    ({ stats, ...base }) => ({ ...base, spanCount: stats.spanCount }),
  );
}

/**
 * Computes deterministic report totals, breakdowns, and privacy-safe supporting intervals
 * directly from reconstructed Observed or Edited timelines.
 * Guarantees exact millisecond conservation across every dimension without summing Observed + Edited.
 */
export function computeActivityReport(input: {
  readonly basis: ReportBasis;
  readonly reportingTimeZone: string;
  readonly rangeStart: string;
  readonly rangeEnd: string;
  readonly rangeDurationMs: number;
  readonly observed: Pick<ReconstructedObservedTimeline, "spans" | "totals">;
  readonly edited: Pick<ReconstructedEditedTimeline, "spans" | "totals">;
  readonly projects: readonly Project[];
  readonly categories: readonly Category[];
  readonly filter: TimelineOrganizationFilter;
  readonly workBlocks?: readonly CapturedWorkBlock[];
}): ActivityReport {
  const rangeStartMs = parseIsoInstantMs(input.rangeStart);
  const rangeEndMs = parseIsoInstantMs(input.rangeEnd);

  const sourceSpans: readonly EditedTimelineSpan[] =
    input.basis === "edited" ? input.edited.spans : input.observed.spans;

  const projectById = new Map<string, Project>(input.projects.map((item) => [item.id, item]));
  const categoryById = new Map<string, Category>(input.categories.map((item) => [item.id, item]));
  const workBlockLabelById = new Map<string, string>();
  if (input.basis === "edited" && input.workBlocks !== undefined) {
    for (const block of input.workBlocks) {
      const trimmed = block.label.trim();
      if (trimmed.length > 0) {
        workBlockLabelById.set(block.id, trimmed);
      }
    }
  }

  const dayBuckets = buildLocalDayBuckets(rangeStartMs, rangeEndMs, input.reportingTimeZone);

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

  const categoryAgg = new Map<string, { durationMs: number; spanCount: number }>();
  const projectAgg = new Map<string, { durationMs: number; spanCount: number }>();
  const attributionAgg = new Map<
    string,
    {
      readonly kind: ReportAttributionKind;
      readonly key: string;
      readonly label: string;
      readonly viaApps: Set<string>;
      durationMs: number;
      spanCount: number;
    }
  >();

  const intervals: ReportSourceInterval[] = [];
  const coverageSpans: ReportCoverageSpan[] = [];

  for (const span of sourceSpans) {
    const spanStartMs = parseIsoInstantMs(span.start);
    const spanEndMs = parseIsoInstantMs(span.end);

    if (span.kind === "idle") {
      idleMs += span.durationMs;
      for (const bucket of dayBuckets) {
        const segStartMs = Math.max(spanStartMs, bucket.startMs);
        const segEndMs = Math.min(spanEndMs, bucket.endMs);
        const overlap = segEndMs - segStartMs;
        if (overlap > 0) {
          bucket.idleMs += overlap;
          coverageSpans.push({
            kind: "idle",
            localDate: bucket.localDate,
            start: new Date(segStartMs).toISOString(),
            end: new Date(segEndMs).toISOString(),
            durationMs: overlap,
          });
        }
      }
      continue;
    }

    if (span.kind === "unknown") {
      unknownMs += span.durationMs;
      for (const bucket of dayBuckets) {
        const segStartMs = Math.max(spanStartMs, bucket.startMs);
        const segEndMs = Math.min(spanEndMs, bucket.endMs);
        const overlap = segEndMs - segStartMs;
        if (overlap > 0) {
          bucket.unknownMs += overlap;
          coverageSpans.push({
            kind: "unknown",
            localDate: bucket.localDate,
            start: new Date(segStartMs).toISOString(),
            end: new Date(segEndMs).toISOString(),
            durationMs: overlap,
          });
        }
      }
      continue;
    }

    if (span.kind === "hidden") {
      hiddenMs += span.durationMs;
      for (const bucket of dayBuckets) {
        const overlap = Math.min(spanEndMs, bucket.endMs) - Math.max(spanStartMs, bucket.startMs);
        if (overlap > 0) {
          bucket.hiddenMs += overlap;
        }
      }
      continue;
    }

    // Active span (either captured `active` or saved `manual-entry`)
    totalActiveMs += span.durationMs;
    const matches = matchesOrganizationFilter(span, input.filter);

    for (const bucket of dayBuckets) {
      const overlap = Math.min(spanEndMs, bucket.endMs) - Math.max(spanStartMs, bucket.startMs);
      if (overlap > 0) {
        bucket.totalActiveMs += overlap;
        if (matches) {
          bucket.filteredActiveMs += overlap;
        }
      }
    }

    if (!matches) {
      continue;
    }

    filteredActiveMs += span.durationMs;
    if (span.kind === "manual-entry") {
      manualEntryMs += span.durationMs;
    } else {
      observedActiveMs += span.durationMs;
    }

    const projectId = span.projectId ?? null;
    const categoryId = span.categoryId ?? null;
    if (projectId === null || categoryId === null) {
      unassignedAnyMs += span.durationMs;
    }
    if (projectId === null) {
      unassignedProjectMs += span.durationMs;
    }
    if (categoryId === null) {
      unassignedCategoryMs += span.durationMs;
    }

    const catKey = categoryId ?? UNASSIGNED_FILTER_VALUE;
    const existingCat = categoryAgg.get(catKey);
    if (existingCat !== undefined) {
      existingCat.durationMs += span.durationMs;
      existingCat.spanCount += 1;
    } else {
      categoryAgg.set(catKey, { durationMs: span.durationMs, spanCount: 1 });
    }

    const projKey = projectId ?? UNASSIGNED_FILTER_VALUE;
    const existingProj = projectAgg.get(projKey);
    if (existingProj !== undefined) {
      existingProj.durationMs += span.durationMs;
      existingProj.spanCount += 1;
    } else {
      projectAgg.set(projKey, { durationMs: span.durationMs, spanCount: 1 });
    }

    const attribution = resolveSpanAttribution(span);
    if (attribution.kind === "unattributed") {
      unattributedMs += span.durationMs;
    }
    const existingAttr = attributionAgg.get(attribution.key);
    if (existingAttr !== undefined) {
      existingAttr.durationMs += span.durationMs;
      existingAttr.spanCount += 1;
      if (attribution.viaApp !== null) {
        existingAttr.viaApps.add(attribution.viaApp);
      }
    } else {
      const viaApps = new Set<string>();
      if (attribution.viaApp !== null) {
        viaApps.add(attribution.viaApp);
      }
      attributionAgg.set(attribution.key, {
        kind: attribution.kind,
        key: attribution.key,
        label: attribution.label,
        viaApps,
        durationMs: span.durationMs,
        spanCount: 1,
      });
    }

    // Slice supporting drill-down intervals by local day so Day-view jump & daily sums align exactly
    for (const bucket of dayBuckets) {
      const segStartMs = Math.max(spanStartMs, bucket.startMs);
      const segEndMs = Math.min(spanEndMs, bucket.endMs);
      if (segEndMs <= segStartMs) {
        continue;
      }
      const segStart = new Date(segStartMs).toISOString();
      const segEnd = new Date(segEndMs).toISOString();
      const selectionKey = buildClippedDaySelectionKey(span, segStart, segEnd);
      const label =
        span.kind === "manual-entry"
          ? span.label
          : attribution.kind === "unattributed"
            ? "Unattributed"
            : attribution.label;

      const workBlockLabel =
        span.kind === "active" && span.workBlockId !== undefined
          ? workBlockLabelById.get(span.workBlockId)
          : undefined;

      intervals.push({
        id: `${bucket.localDate}:${selectionKey}`,
        selectionKey,
        kind: span.kind,
        entryId: span.kind === "manual-entry" ? span.entryId : null,
        localDate: bucket.localDate,
        start: segStart,
        end: segEnd,
        durationMs: segEndMs - segStartMs,
        label,
        attributionKind: attribution.kind,
        attributionKey: attribution.key,
        viaApp: attribution.viaApp,
        projectId,
        categoryId,
        ...(workBlockLabel !== undefined ? { workBlockLabel } : {}),
      });
    }
  }

  const byCategory: ReportCategoryRow[] = buildOrgBreakdownEntries(
    categoryAgg,
    categoryById,
    filteredActiveMs,
    "Unknown category",
  ).map(({ id, ...rest }) => ({ categoryId: id, ...rest }));

  const byProject: ReportProjectRow[] = buildOrgBreakdownEntries(
    projectAgg,
    projectById,
    filteredActiveMs,
    "Unknown project",
  ).map(({ id, ...rest }) => ({ projectId: id, ...rest }));

  const byAttribution: ReportAttributionRow[] = [...attributionAgg.values()]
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
        spanCount: stats.spanCount,
      };
    })
    .sort(compareAttributionRows);

  const byDay: ReportDailyRow[] = dayBuckets.map((bucket) => {
    const shareRatio = filteredActiveMs > 0 ? bucket.filteredActiveMs / filteredActiveMs : 0;
    return {
      localDate: bucket.localDate,
      filteredActiveMs: bucket.filteredActiveMs,
      shareRatio,
      percent: Math.round(shareRatio * 100),
      totalActiveMs: bucket.totalActiveMs,
      idleMs: bucket.idleMs,
      unknownMs: bucket.unknownMs,
      hiddenMs: bucket.hiddenMs,
    };
  });

  intervals.sort(
    (left, right) =>
      compareLexicographically(left.start, right.start) ||
      compareLexicographically(left.end, right.end) ||
      compareLexicographically(left.id, right.id),
  );

  coverageSpans.sort(
    (left, right) =>
      compareLexicographically(left.start, right.start) ||
      compareLexicographically(left.end, right.end) ||
      compareLexicographically(left.kind, right.kind),
  );

  return {
    basis: input.basis,
    reportingTimeZone: input.reportingTimeZone,
    range: {
      start: input.rangeStart,
      end: input.rangeEnd,
      durationMs: input.rangeDurationMs,
    },
    filter: {
      projectId: input.filter.projectId,
      categoryId: input.filter.categoryId,
    },
    totals: {
      rangeDurationMs: input.rangeDurationMs,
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
    byDay,
    intervals,
    coverageSpans,
  };
}

export interface DenseReportItemInput {
  readonly key: string;
  readonly label: string;
  readonly durationMs: number;
}

export interface GroupedDenseReportItem<T extends DenseReportItemInput> {
  readonly isOther: boolean;
  readonly key: string;
  readonly label: string;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly item: T | null;
  readonly groupedItems: readonly T[];
}

export const REPORT_OTHER_GROUP_KEY = "__other__" as const;

/**
 * Collapses dense lists beyond `maxVisible` into a single conserving `Other` entry when
 * `expanded` is false and more than `maxVisible + 1` rows exist (avoiding a 1-item "Other").
 */
export function groupDenseReportItems<T extends DenseReportItemInput>(
  items: readonly T[],
  totalDurationMs: number,
  options?: { readonly maxVisible?: number; readonly expanded?: boolean },
): readonly GroupedDenseReportItem<T>[] {
  const maxVisible = options?.maxVisible ?? 6;
  const expanded = options?.expanded === true;
  if (expanded || items.length <= maxVisible + 1) {
    return items.map((item) => {
      const shareRatio = totalDurationMs > 0 ? item.durationMs / totalDurationMs : 0;
      return {
        isOther: false,
        key: item.key,
        label: item.label,
        durationMs: item.durationMs,
        shareRatio,
        percent: Math.round(shareRatio * 100),
        item,
        groupedItems: [],
      };
    });
  }

  const head = items.slice(0, maxVisible);
  const tail = items.slice(maxVisible);
  const tailDurationMs = tail.reduce((acc, row) => acc + row.durationMs, 0);
  const tailShareRatio = totalDurationMs > 0 ? tailDurationMs / totalDurationMs : 0;

  return [
    ...head.map((item) => {
      const shareRatio = totalDurationMs > 0 ? item.durationMs / totalDurationMs : 0;
      return {
        isOther: false,
        key: item.key,
        label: item.label,
        durationMs: item.durationMs,
        shareRatio,
        percent: Math.round(shareRatio * 100),
        item,
        groupedItems: [],
      };
    }),
    {
      isOther: true,
      key: REPORT_OTHER_GROUP_KEY,
      label: `Other (${String(tail.length)} items)`,
      durationMs: tailDurationMs,
      shareRatio: tailShareRatio,
      percent: Math.round(tailShareRatio * 100),
      item: null,
      groupedItems: tail,
    },
  ];
}

/**
 * Sums exact durations of a list of supporting report intervals.
 */
export function sumReportIntervalsDurationMs(
  intervals: readonly ReportSourceInterval[],
): number {
  let total = 0;
  for (const interval of intervals) {
    total += interval.durationMs;
  }
  return total;
}

/**
 * Filters a report's supporting source intervals for interactive drill-down.
 */
export function filterReportIntervals(
  intervals: readonly ReportSourceInterval[],
  drilldown: ReportIntervalDrilldownFilter,
): ReportSourceInterval[] {
  return intervals.filter((interval) => {
    if (drilldown.categoryId !== undefined && interval.categoryId !== drilldown.categoryId) {
      return false;
    }
    if (drilldown.projectId !== undefined && interval.projectId !== drilldown.projectId) {
      return false;
    }
    if (
      drilldown.attributionKey !== undefined &&
      interval.attributionKey !== drilldown.attributionKey
    ) {
      return false;
    }
    if (drilldown.localDate !== undefined && interval.localDate !== drilldown.localDate) {
      return false;
    }
    return true;
  });
}
