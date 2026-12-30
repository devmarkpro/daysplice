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

interface MutableCellAccum {
  dayFullDurationMs: number;
  binDurationMs: number;
  activeMs: number;
  idleMs: number;
  unknownMs: number;
  readonly categoryMs: Map<string | null, number>;
  readonly intervalIds: Set<string>;
}

// 15-minute sub-chunks divide both 30m and 60m bins AND every IANA timezone DST offset
// (including 30-minute shifts like Australia/Lord_Howe and 15/45-minute zones), so no sub-chunk
// ever crosses a local wall-clock bin boundary.
const SUB_CHUNK_MS = 15 * 60_000;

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
  readonly categories: readonly Category[];
  readonly binMinutes: HeatmapBinMinutes;
}): CategoryHeatmapModel {
  const rangeStartMs = parseIsoInstantMs(input.rangeStart);
  const rangeEndMs = parseIsoInstantMs(input.rangeEnd);
  const binMs = input.binMinutes * 60_000;
  const slots = buildHeatmapTimeSlots(input.binMinutes);
  const days = input.byDay.map((row) => row.localDate);
  const categoryById = new Map<string, Category>(input.categories.map((cat) => [cat.id, cat]));

  const intervalsByDate = new Map<
    string,
    { readonly interval: ReportSourceInterval; readonly startMs: number; readonly endMs: number }[]
  >();
  for (const interval of input.intervals) {
    const list = intervalsByDate.get(interval.localDate) ?? [];
    list.push({
      interval,
      startMs: parseIsoInstantMs(interval.start),
      endMs: parseIsoInstantMs(interval.end),
    });
    intervalsByDate.set(interval.localDate, list);
  }

  const coverageByDate = new Map<
    string,
    { readonly span: ReportCoverageSpan; readonly startMs: number; readonly endMs: number }[]
  >();
  for (const span of input.coverageSpans ?? []) {
    const list = coverageByDate.get(span.localDate) ?? [];
    list.push({
      span,
      startMs: parseIsoInstantMs(span.start),
      endMs: parseIsoInstantMs(span.end),
    });
    coverageByDate.set(span.localDate, list);
  }

  const cells: HeatmapCell[] = [];
  const populatedCells: HeatmapCell[] = [];
  let totalActiveMs = 0;
  let totalIdleMs = 0;
  let totalUnknownMs = 0;
  let mixedCellCount = 0;

  for (let dayIndex = 0; dayIndex < days.length; dayIndex += 1) {
    const localDate = days[dayIndex];
    if (localDate === undefined) {
      continue;
    }
    const dayRange = getLocalDayRange(localDate, input.reportingTimeZone);
    const dayIntervals = intervalsByDate.get(localDate) ?? [];
    const dayCoverage = coverageByDate.get(localDate) ?? [];

    const accumulators: MutableCellAccum[] = slots.map(() => ({
      dayFullDurationMs: 0,
      binDurationMs: 0,
      activeMs: 0,
      idleMs: 0,
      unknownMs: 0,
      categoryMs: new Map<string | null, number>(),
      intervalIds: new Set<string>(),
    }));

    // Step across the exact local day in 15-minute elapsed sub-chunks so 23h/25h and 30m-DST
    // transitions (e.g. Australia/Lord_Howe) align every sub-chunk to its true local wall-clock bin
    // while conserving every millisecond across the entire range.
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

      const clippedStartMs = Math.max(cursorMs, rangeStartMs);
      const clippedEndMs = Math.min(stepEndMs, rangeEndMs);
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

      for (const item of dayIntervals) {
        const overlap = Math.min(item.endMs, clippedEndMs) - Math.max(item.startMs, clippedStartMs);
        if (overlap > 0) {
          acc.activeMs += overlap;
          acc.categoryMs.set(
            item.interval.categoryId,
            (acc.categoryMs.get(item.interval.categoryId) ?? 0) + overlap,
          );
          acc.intervalIds.add(item.interval.id);
        }
      }

      for (const cov of dayCoverage) {
        const overlap = Math.min(cov.endMs, clippedEndMs) - Math.max(cov.startMs, clippedStartMs);
        if (overlap > 0) {
          if (cov.span.kind === "unknown") {
            acc.unknownMs += overlap;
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

      const cellCategories: HeatmapCellCategoryShare[] = [...acc.categoryMs.entries()]
        .map(([catId, durationMs]) => {
          const shareRatio = acc.activeMs > 0 ? durationMs / acc.activeMs : 0;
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
      const status: HeatmapCellStatus =
        acc.activeMs > 0
          ? "active"
          : acc.unknownMs > 0
            ? "unknown"
            : acc.idleMs > 0
              ? "idle"
              : "empty";

      const fillRatio =
        acc.binDurationMs > 0
          ? Math.min(1, (acc.activeMs > 0 ? acc.activeMs : acc.unknownMs) / acc.binDurationMs)
          : 0;

      const slotInsideQueriedSpan =
        slotIndex >= firstInRangeSlot && slotIndex <= lastInRangeSlot;
      const dstSkipped = acc.dayFullDurationMs === 0 && slotInsideQueriedSpan;
      const dstRepeated = acc.dayFullDurationMs > binMs && acc.binDurationMs > binMs;

      const cell: HeatmapCell = {
        cellKey: `${localDate}:${String(slotIndex)}`,
        localDate,
        dayIndex,
        slotIndex,
        rangeLabel: slot.rangeLabel,
        binDurationMs: acc.binDurationMs,
        dstSkipped,
        dstRepeated,
        activeMs: acc.activeMs,
        idleMs: acc.idleMs,
        unknownMs: acc.unknownMs,
        fillRatio,
        status,
        isMixed,
        dominantCategory,
        categories: cellCategories,
        intervalIds: [...acc.intervalIds],
      };

      cells.push(cell);
      totalActiveMs += cell.activeMs;
      totalIdleMs += cell.idleMs;
      totalUnknownMs += cell.unknownMs;
      if (isMixed) {
        mixedCellCount += 1;
      }
      if (cell.status !== "empty") {
        populatedCells.push(cell);
      }
    }
  }

  return {
    binMinutes: input.binMinutes,
    reportingTimeZone: input.reportingTimeZone,
    days,
    slots,
    cells,
    populatedCells,
    totalActiveMs,
    totalIdleMs,
    totalUnknownMs,
    mixedCellCount,
  };
}
