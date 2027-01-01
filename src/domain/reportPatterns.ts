import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import type { Category, OrganizationColor } from "./organization.ts";
import {
  groupDenseReportItems,
  REPORT_OTHER_GROUP_KEY,
  type ReportCategoryRow,
  type ReportCoverageSpan,
  type ReportDailyRow,
  type ReportSourceInterval,
} from "./reports.ts";
import { SUB_SECOND_FLICKER_MS, watcherSeams } from "./reviewContinuity.ts";
import { getLocalDayRange, getZonedDateTimeParts } from "./timeZone.ts";

export type HeatmapBinMinutes = 30 | 60;
export type HeatmapCellStatus = "active" | "unknown" | "idle" | "empty";

export interface CategoryDistributionSlice {
  readonly isOther: boolean;
  readonly key: string;
  readonly categoryId: string | null;
  readonly filterValue: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  readonly durationMs: number;
  readonly shareRatio: number;
  readonly percent: number;
  readonly spanCount: number;
  readonly groupedCount: number;
}

export interface HeatmapTimeSlot {
  readonly slotIndex: number;
  readonly startMinuteOfDay: number;
  readonly endMinuteOfDay: number;
  readonly startLabel: string;
  readonly endLabel: string;
  readonly rangeLabel: string;
}

export interface HeatmapCellCategoryShare {
  readonly categoryId: string | null;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  readonly durationMs: number;
  readonly cellShareRatio: number;
  readonly cellPercent: number;
}

export interface HeatmapCell {
  readonly cellKey: string;
  readonly localDate: string;
  readonly dayIndex: number;
  readonly slotIndex: number;
  readonly rangeLabel: string;
  readonly binDurationMs: number;
  readonly dstSkipped: boolean;
  readonly dstRepeated: boolean;
  readonly activeMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  /** The part of `unknownMs` made of one-millisecond watcher seams, which are rounding, not missing data. */
  readonly seamUnknownMs: number;
  readonly fillRatio: number;
  readonly status: HeatmapCellStatus;
  readonly isMixed: boolean;
  readonly dominantCategory: HeatmapCellCategoryShare | null;
  readonly categories: readonly HeatmapCellCategoryShare[];
  readonly intervalIds: readonly string[];
}

export interface CategoryHeatmapModel {
  readonly binMinutes: HeatmapBinMinutes;
  readonly reportingTimeZone: string;
  readonly days: readonly string[];
  readonly slots: readonly HeatmapTimeSlot[];
  readonly cells: readonly HeatmapCell[];
  readonly populatedCells: readonly HeatmapCell[];
  readonly totalActiveMs: number;
  readonly totalIdleMs: number;
  readonly totalUnknownMs: number;
  readonly mixedCellCount: number;
}

function formatMinuteOfDay(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

export function buildHeatmapTimeSlots(binMinutes: HeatmapBinMinutes): readonly HeatmapTimeSlot[] {
  const slotCount = (24 * 60) / binMinutes;
  const slots: HeatmapTimeSlot[] = [];
  for (let idx = 0; idx < slotCount; idx += 1) {
    const startMinuteOfDay = idx * binMinutes;
    const endMinuteOfDay = startMinuteOfDay + binMinutes;
    const startLabel = formatMinuteOfDay(startMinuteOfDay);
    const endLabel = formatMinuteOfDay(endMinuteOfDay);
    slots.push({
      slotIndex: idx,
      startMinuteOfDay,
      endMinuteOfDay,
      startLabel,
      endLabel,
      rangeLabel: `${startLabel} – ${endLabel}`,
    });
  }
  return slots;
}

/**
 * Produces conserving category distribution slices for the donut ring and ranked legend,
 * collapsing dense tails beyond `maxVisible` into a single expandable `Other` slice.
 */
export function buildCategoryDistribution(
  byCategory: readonly ReportCategoryRow[],
  totalActiveMs: number,
  options?: { readonly maxVisible?: number; readonly expanded?: boolean },
): readonly CategoryDistributionSlice[] {
  const grouped = groupDenseReportItems(
    byCategory.map((row) => ({
      key: `cat:${row.filterValue}`,
      label: row.archived ? `${row.name} (Archived)` : row.name,
      durationMs: row.durationMs,
      raw: row,
    })),
    totalActiveMs,
    {
      maxVisible: options?.maxVisible ?? 6,
      expanded: options?.expanded === true,
    },
  );

  return grouped.map((entry) => {
    if (entry.isOther || entry.item === null) {
      const groupedSpanCount = entry.groupedItems.reduce((acc, g) => acc + g.raw.spanCount, 0);
      return {
        isOther: true,
        key: REPORT_OTHER_GROUP_KEY,
        categoryId: null,
        filterValue: REPORT_OTHER_GROUP_KEY,
        name: entry.label,
        color: "slate",
        archived: false,
        durationMs: entry.durationMs,
        shareRatio: entry.shareRatio,
        percent: entry.percent,
        spanCount: groupedSpanCount,
        groupedCount: entry.groupedItems.length,
      };
    }
    const row = entry.item.raw;
    return {
      isOther: false,
      key: entry.key,
      categoryId: row.categoryId,
      filterValue: row.filterValue,
      name: entry.label,
      color: row.color,
      archived: row.archived,
      durationMs: row.durationMs,
      shareRatio: entry.shareRatio,
      percent: entry.percent,
      spanCount: row.spanCount,
      groupedCount: 0,
    };
  });
}

// 15-minute sub-chunks divide both 30m and 60m bins AND every IANA timezone DST offset
// (including 30-minute shifts like Australia/Lord_Howe and 15/45-minute zones), so no sub-chunk
// ever crosses a local wall-clock bin boundary.
const SUB_CHUNK_MS = 15 * 60_000;

export interface PartitionableInterval {
  readonly id: string;
  readonly localDate: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface PartitionedTimeBin<TInterval extends PartitionableInterval> {
  readonly cellKey: string;
  readonly localDate: string;
  readonly dayIndex: number;
  readonly slotIndex: number;
  readonly rangeLabel: string;
  readonly ranges: readonly { readonly startMs: number; readonly endMs: number }[];
  readonly binDurationMs: number;
  readonly dstSkipped: boolean;
  readonly dstRepeated: boolean;
  readonly activeMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly seamUnknownMs: number;
  readonly status: HeatmapCellStatus;
  readonly intervalIds: readonly string[];
  readonly intervalOverlaps: readonly { readonly item: TInterval; readonly overlapMs: number }[];
}

export interface PartitionedTimeGrid<TInterval extends PartitionableInterval> {
  readonly days: readonly string[];
  readonly slots: readonly HeatmapTimeSlot[];
  readonly bins: readonly PartitionedTimeBin<TInterval>[];
  readonly totalActiveMs: number;
  readonly totalIdleMs: number;
  readonly totalUnknownMs: number;
}

interface MutableBinAccum<TInterval extends PartitionableInterval> {
  dayFullDurationMs: number;
  binDurationMs: number;
  activeMs: number;
  idleMs: number;
  unknownMs: number;
  seamUnknownMs: number;
  readonly ranges: { startMs: number; endMs: number }[];
  readonly intervalOverlapMap: Map<string, { readonly item: TInterval; overlapMs: number }>;
}

/**
 * Whether a heatmap cell or day is missing watcher coverage. One-millisecond watcher seams and other
 * sub-second gaps come from timing between captures, so they stay in `unknownMs` for exact totals
 * but don't get the Unknown hatch.
 */
export function hasMissingCoverage(cell: { readonly unknownMs: number; readonly seamUnknownMs: number }): boolean {
  return cell.unknownMs - cell.seamUnknownMs >= SUB_SECOND_FLICKER_MS;
}

/**
 * Single shared pure time-bin partitioner used by both the Weekly Category Heatmap and the Focus
 * Heatmap. Steps each local day in 15-minute elapsed sub-chunks so standard, partial-range,
 * 23h spring-forward, 25h fall-back, and 30m DST transitions conserve every millisecond.
 */
export function partitionReportRangeIntoTimeBins<TInterval extends PartitionableInterval>(input: {
  readonly reportingTimeZone: string;
  readonly rangeStartMs: number;
  readonly rangeEndMs: number;
  readonly days: readonly string[];
  readonly intervals: readonly TInterval[];
  readonly coverageSpans?: readonly ReportCoverageSpan[];
  readonly incompleteRanges?: readonly { readonly start: string; readonly end: string }[];
  readonly binMinutes: HeatmapBinMinutes;
}): PartitionedTimeGrid<TInterval> {
  const binMs = input.binMinutes * 60_000;
  const seams = watcherSeams(
    (input.coverageSpans ?? []).filter((span) => span.kind === "unknown"),
    input.incompleteRanges,
  );
  const slots = buildHeatmapTimeSlots(input.binMinutes);

  const intervalsByDate = new Map<string, TInterval[]>();
  for (const item of input.intervals) {
    if (item.endMs <= item.startMs) {
      continue;
    }
    const list = intervalsByDate.get(item.localDate);
    if (list !== undefined) {
      list.push(item);
    } else {
      intervalsByDate.set(item.localDate, [item]);
    }
  }

  const coverageByDate = new Map<
    string,
    { readonly span: ReportCoverageSpan; readonly startMs: number; readonly endMs: number }[]
  >();
  for (const span of input.coverageSpans ?? []) {
    const startMs = parseIsoInstantMs(span.start);
    const endMs = parseIsoInstantMs(span.end);
    if (endMs <= startMs) {
      continue;
    }
    const list = coverageByDate.get(span.localDate);
    if (list !== undefined) {
      list.push({ span, startMs, endMs });
    } else {
      coverageByDate.set(span.localDate, [{ span, startMs, endMs }]);
    }
  }

  const bins: PartitionedTimeBin<TInterval>[] = [];
  let totalActiveMs = 0;
  let totalIdleMs = 0;
  let totalUnknownMs = 0;

  for (let dayIndex = 0; dayIndex < input.days.length; dayIndex += 1) {
    const localDate = input.days[dayIndex];
    if (localDate === undefined) {
      continue;
    }
    const dayRange = getLocalDayRange(localDate, input.reportingTimeZone);
    const dayIntervals = intervalsByDate.get(localDate) ?? [];
    const dayCoverage = coverageByDate.get(localDate) ?? [];

    const accumulators: MutableBinAccum<TInterval>[] = slots.map(() => ({
      dayFullDurationMs: 0,
      binDurationMs: 0,
      activeMs: 0,
      idleMs: 0,
      unknownMs: 0,
      seamUnknownMs: 0,
      ranges: [],
      intervalOverlapMap: new Map(),
    }));

    let firstInRangeSlot = slots.length;
    let lastInRangeSlot = -1;

    for (let cursorMs = dayRange.startMs; cursorMs < dayRange.endMs; cursorMs += SUB_CHUNK_MS) {
      const stepEndMs = Math.min(cursorMs + SUB_CHUNK_MS, dayRange.endMs);
      const parts = getZonedDateTimeParts(cursorMs, input.reportingTimeZone);
      const slotIndex = Math.min(
        slots.length - 1,
        Math.floor((parts.hour * 60 + parts.minute) / input.binMinutes),
      );
      const acc = accumulators[slotIndex];
      if (acc === undefined) {
        continue;
      }

      acc.dayFullDurationMs += stepEndMs - cursorMs;

      const clippedStartMs = Math.max(cursorMs, input.rangeStartMs);
      const clippedEndMs = Math.min(stepEndMs, input.rangeEndMs);
      if (clippedEndMs <= clippedStartMs) {
        continue;
      }

      if (slotIndex < firstInRangeSlot) {
        firstInRangeSlot = slotIndex;
      }
      if (slotIndex > lastInRangeSlot) {
        lastInRangeSlot = slotIndex;
      }

      acc.binDurationMs += clippedEndMs - clippedStartMs;
      const lastRange = acc.ranges[acc.ranges.length - 1];
      if (lastRange !== undefined && lastRange.endMs === clippedStartMs) {
        lastRange.endMs = clippedEndMs;
      } else {
        acc.ranges.push({ startMs: clippedStartMs, endMs: clippedEndMs });
      }

      for (const item of dayIntervals) {
        const overlap = Math.min(item.endMs, clippedEndMs) - Math.max(item.startMs, clippedStartMs);
        if (overlap > 0) {
          acc.activeMs += overlap;
          const prev = acc.intervalOverlapMap.get(item.id);
          if (prev !== undefined) {
            prev.overlapMs += overlap;
          } else {
            acc.intervalOverlapMap.set(item.id, { item, overlapMs: overlap });
          }
        }
      }

      for (const cov of dayCoverage) {
        const overlap = Math.min(cov.endMs, clippedEndMs) - Math.max(cov.startMs, clippedStartMs);
        if (overlap > 0) {
          if (cov.span.kind === "unknown") {
            acc.unknownMs += overlap;
            if (seams.get(cov.span.start) === cov.span.end) {
              acc.seamUnknownMs += overlap;
            }
          } else {
            acc.idleMs += overlap;
          }
        }
      }
    }

    for (let slotIndex = 0; slotIndex < slots.length; slotIndex += 1) {
      const slot = slots[slotIndex];
      const acc = accumulators[slotIndex];
      if (slot === undefined || acc === undefined) {
        continue;
      }

      const status: HeatmapCellStatus =
        acc.activeMs > 0
          ? "active"
          : acc.unknownMs > 0
            ? "unknown"
            : acc.idleMs > 0
              ? "idle"
              : "empty";

      const slotInsideQueriedSpan =
        slotIndex >= firstInRangeSlot && slotIndex <= lastInRangeSlot;
      const dstSkipped = acc.dayFullDurationMs === 0 && slotInsideQueriedSpan;
      const dstRepeated = acc.dayFullDurationMs > binMs && acc.binDurationMs > binMs;
      const intervalOverlaps = [...acc.intervalOverlapMap.values()];

      bins.push({
        cellKey: `${localDate}:${String(slotIndex)}`,
        localDate,
        dayIndex,
        slotIndex,
        rangeLabel: slot.rangeLabel,
        ranges: acc.ranges,
        binDurationMs: acc.binDurationMs,
        dstSkipped,
        dstRepeated,
        activeMs: acc.activeMs,
        idleMs: acc.idleMs,
        unknownMs: acc.unknownMs,
        seamUnknownMs: acc.seamUnknownMs,
        status,
        intervalIds: intervalOverlaps.map((entry) => entry.item.id),
        intervalOverlaps,
      });

      totalActiveMs += acc.activeMs;
      totalIdleMs += acc.idleMs;
      totalUnknownMs += acc.unknownMs;
    }
  }

  return {
    days: input.days,
    slots,
    bins,
    totalActiveMs,
    totalIdleMs,
    totalUnknownMs,
  };
}

/**
 * Partitions filtered active intervals and optional Idle/Unknown coverage spans into an
 * aligned local-date × time-of-day category heatmap in `reportingTimeZone`.
 * Preserves exact millisecond conservation across standard, 23h spring-forward, and 25h fall-back DST days.
 */
export function computeCategoryHeatmap(input: {
  readonly reportingTimeZone: string;
  readonly rangeStart: string;
  readonly rangeEnd: string;
  readonly byDay: readonly ReportDailyRow[];
  readonly intervals: readonly ReportSourceInterval[];
  readonly coverageSpans?: readonly ReportCoverageSpan[];
  readonly incompleteRanges?: readonly { readonly start: string; readonly end: string }[];
  readonly categories: readonly Category[];
  readonly binMinutes: HeatmapBinMinutes;
}): CategoryHeatmapModel {
  const days = input.byDay.map((row) => row.localDate);
  const categoryById = new Map<string, Category>(input.categories.map((cat) => [cat.id, cat]));

  const partitioned = partitionReportRangeIntoTimeBins({
    reportingTimeZone: input.reportingTimeZone,
    rangeStartMs: parseIsoInstantMs(input.rangeStart),
    rangeEndMs: parseIsoInstantMs(input.rangeEnd),
    days,
    intervals: input.intervals.map((interval) => ({
      id: interval.id,
      localDate: interval.localDate,
      startMs: parseIsoInstantMs(interval.start),
      endMs: parseIsoInstantMs(interval.end),
      categoryId: interval.categoryId,
    })),
    ...(input.coverageSpans !== undefined ? { coverageSpans: input.coverageSpans } : {}),
    ...(input.incompleteRanges !== undefined ? { incompleteRanges: input.incompleteRanges } : {}),
    binMinutes: input.binMinutes,
  });

  const cells: HeatmapCell[] = [];
  const populatedCells: HeatmapCell[] = [];
  let mixedCellCount = 0;

  for (const bin of partitioned.bins) {
    const categoryMs = new Map<string | null, number>();
    for (const { item, overlapMs } of bin.intervalOverlaps) {
      categoryMs.set(item.categoryId, (categoryMs.get(item.categoryId) ?? 0) + overlapMs);
    }

    const cellCategories: HeatmapCellCategoryShare[] = [...categoryMs.entries()]
      .map(([catId, durationMs]) => {
        const shareRatio = bin.activeMs > 0 ? durationMs / bin.activeMs : 0;
        if (catId === null) {
          return {
            categoryId: null,
            name: "Unassigned",
            color: "slate" as OrganizationColor,
            archived: false,
            durationMs,
            cellShareRatio: shareRatio,
            cellPercent: Math.round(shareRatio * 100),
          };
        }
        const cat = categoryById.get(catId);
        return {
          categoryId: catId,
          name: cat?.name ?? "Unknown category",
          color: cat?.color ?? ("slate" as OrganizationColor),
          archived: cat !== undefined && cat.archivedAt !== null,
          durationMs,
          cellShareRatio: shareRatio,
          cellPercent: Math.round(shareRatio * 100),
        };
      })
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
        return compareLexicographically(left.name, right.name);
      });

    const isMixed = cellCategories.length > 1;
    const dominantCategory = cellCategories[0] ?? null;
    const fillRatio =
      bin.binDurationMs > 0
        ? Math.min(1, (bin.activeMs > 0 ? bin.activeMs : bin.unknownMs) / bin.binDurationMs)
        : 0;

    const cell: HeatmapCell = {
      cellKey: bin.cellKey,
      localDate: bin.localDate,
      dayIndex: bin.dayIndex,
      slotIndex: bin.slotIndex,
      rangeLabel: bin.rangeLabel,
      binDurationMs: bin.binDurationMs,
      dstSkipped: bin.dstSkipped,
      dstRepeated: bin.dstRepeated,
      activeMs: bin.activeMs,
      idleMs: bin.idleMs,
      unknownMs: bin.unknownMs,
      seamUnknownMs: bin.seamUnknownMs,
      fillRatio,
      status: bin.status,
      isMixed,
      dominantCategory,
      categories: cellCategories,
      intervalIds: bin.intervalIds,
    };

    cells.push(cell);
    if (isMixed) {
      mixedCellCount += 1;
    }
    if (cell.status !== "empty") {
      populatedCells.push(cell);
    }
  }

  return {
    binMinutes: input.binMinutes,
    reportingTimeZone: input.reportingTimeZone,
    days: partitioned.days,
    slots: partitioned.slots,
    cells,
    populatedCells,
    totalActiveMs: partitioned.totalActiveMs,
    totalIdleMs: partitioned.totalIdleMs,
    totalUnknownMs: partitioned.totalUnknownMs,
    mixedCellCount,
  };
}
