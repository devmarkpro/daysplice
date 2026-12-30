import { compareLexicographically } from "./isoInstant.ts";
import {
  UNASSIGNED_FILTER_VALUE,
  type Category,
  type OrganizationColor,
} from "./organization.ts";
import type {
  ReportAttributionKind,
  ReportCategoryRow,
  ReportSourceInterval,
} from "./reports.ts";

export const TREEMAP_OTHER_KEY = "__other_tools__";
export const DEFAULT_TREEMAP_MAX_VISIBLE_CHILDREN = 6;
export const DEFAULT_TREEMAP_MIN_TILE_SHARE_RATIO = 0.025;

export interface CategoryTreemapLeaf {
  readonly isOther: false;
  readonly tileKey: string;
  readonly categoryId: string | null;
  readonly categoryFilterValue: string;
  readonly categoryName: string;
  readonly categoryColor: OrganizationColor;
  readonly attributionKey: string;
  readonly attributionKind: ReportAttributionKind;
  readonly label: string;
  readonly viaApps: readonly string[];
  readonly durationMs: number;
  readonly shareOfCategoryRatio: number;
  readonly shareOfCategoryPercent: number;
  readonly shareOfTotalRatio: number;
  readonly shareOfTotalPercent: number;
  readonly spanCount: number;
  readonly intervalIds: readonly string[];
}

export interface CategoryTreemapOtherGroup {
  readonly isOther: true;
  readonly tileKey: string;
  readonly categoryId: string | null;
  readonly categoryFilterValue: string;
  readonly categoryName: string;
  readonly categoryColor: OrganizationColor;
  readonly attributionKey: typeof TREEMAP_OTHER_KEY;
  readonly attributionKind: "grouped";
  readonly label: string;
  readonly durationMs: number;
  readonly shareOfCategoryRatio: number;
  readonly shareOfCategoryPercent: number;
  readonly shareOfTotalRatio: number;
  readonly shareOfTotalPercent: number;
  readonly spanCount: number;
  readonly groupedCount: number;
  readonly groupedChildren: readonly CategoryTreemapLeaf[];
  readonly intervalIds: readonly string[];
}

export type CategoryTreemapTile = CategoryTreemapLeaf | CategoryTreemapOtherGroup;

export interface CategoryTreemapNode {
  readonly categoryId: string | null;
  readonly filterValue: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  readonly durationMs: number;
  readonly shareOfTotalRatio: number;
  readonly shareOfTotalPercent: number;
  readonly spanCount: number;
  readonly allChildren: readonly CategoryTreemapLeaf[];
  readonly visibleChildren: readonly CategoryTreemapTile[];
  readonly otherGroup: CategoryTreemapOtherGroup | null;
  readonly intervalIds: readonly string[];
}

export interface CategoryTreemapModel {
  readonly totalActiveMs: number;
  readonly scopeTotalMs: number;
  readonly focusedCategoryFilterValue: string | null;
  readonly minTileShareRatio: number;
  readonly maxVisibleChildren: number;
  readonly categories: readonly CategoryTreemapNode[];
  readonly visibleCategories: readonly CategoryTreemapNode[];
  readonly totalLeafCount: number;
  readonly groupedCategoryCount: number;
  readonly totalGroupedToolCount: number;
}

interface MutableLeafAccum {
  readonly attributionKey: string;
  readonly attributionKind: ReportAttributionKind;
  readonly label: string;
  readonly viaApps: Set<string>;
  durationMs: number;
  spanCount: number;
  readonly intervalIds: string[];
}

interface MutableCategoryAccum {
  readonly categoryId: string | null;
  readonly filterValue: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  durationMs: number;
  spanCount: number;
  readonly intervalIds: string[];
  readonly leaves: Map<string, MutableLeafAccum>;
}

function compareLeaves(left: CategoryTreemapLeaf, right: CategoryTreemapLeaf): number {
  if (right.durationMs !== left.durationMs) {
    return right.durationMs - left.durationMs;
  }
  if (left.attributionKind === "unattributed" && right.attributionKind !== "unattributed") {
    return 1;
  }
  if (left.attributionKind !== "unattributed" && right.attributionKind === "unattributed") {
    return -1;
  }
  return (
    compareLexicographically(left.label, right.label) ||
    compareLexicographically(left.attributionKind, right.attributionKind) ||
    compareLexicographically(left.attributionKey, right.attributionKey)
  );
}

function compareCategories(left: MutableCategoryAccum, right: MutableCategoryAccum): number {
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
}

/**
 * Builds the exact two-level Category → App / Site / Unattributed hierarchy used by the
 * Category Treemap (#20) and shared with the Sankey Flow (#21) so every parent total,
 * repeated-app split across categories, unattributed manual entry, and grouped `Other`
 * remainder reconciles to the exact millisecond.
 */
export function buildCategoryTreemap(input: {
  readonly intervals: readonly ReportSourceInterval[];
  readonly byCategory?: readonly ReportCategoryRow[];
  readonly categories: readonly Category[];
  readonly focusedCategoryFilterValue?: string | null;
  readonly maxVisibleChildren?: number;
  readonly minTileShareRatio?: number;
}): CategoryTreemapModel {
  const maxVisibleChildren = Math.max(
    1,
    Math.round(input.maxVisibleChildren ?? DEFAULT_TREEMAP_MAX_VISIBLE_CHILDREN),
  );
  const minTileShareRatio = Math.max(
    0,
    Math.min(0.5, input.minTileShareRatio ?? DEFAULT_TREEMAP_MIN_TILE_SHARE_RATIO),
  );

  const categoryById = new Map<string, Category>(input.categories.map((cat) => [cat.id, cat]));
  const rowByFilterValue = new Map<string, ReportCategoryRow>(
    (input.byCategory ?? []).map((row) => [row.filterValue, row]),
  );

  const catMap = new Map<string, MutableCategoryAccum>();
  let totalActiveMs = 0;

  for (const interval of input.intervals) {
    if (interval.durationMs <= 0) {
      continue;
    }
    totalActiveMs += interval.durationMs;

    const filterValue = interval.categoryId ?? UNASSIGNED_FILTER_VALUE;
    let catAcc = catMap.get(filterValue);
    if (catAcc === undefined) {
      const cat = interval.categoryId !== null ? categoryById.get(interval.categoryId) : undefined;
      const row = rowByFilterValue.get(filterValue);
      const archived =
        row?.archived ?? (cat !== undefined && cat.archivedAt !== null);
      const rawName =
        interval.categoryId === null
          ? "Unassigned"
          : (row?.name ?? cat?.name ?? interval.categoryId);
      const displayName =
        archived && !rawName.endsWith("(Archived)") ? `${rawName} (Archived)` : rawName;
      catAcc = {
        categoryId: interval.categoryId,
        filterValue,
        name: displayName,
        color:
          interval.categoryId === null
            ? "slate"
            : (row?.color ?? cat?.color ?? "slate"),
        archived,
        durationMs: 0,
        spanCount: 0,
        intervalIds: [],
        leaves: new Map(),
      };
      catMap.set(filterValue, catAcc);
    }

    catAcc.durationMs += interval.durationMs;
    catAcc.spanCount += 1;
    catAcc.intervalIds.push(interval.id);

    const leafLabel =
      interval.attributionKind === "unattributed" ? "Unattributed" : interval.label;
    let leafAcc = catAcc.leaves.get(interval.attributionKey);
    if (leafAcc === undefined) {
      leafAcc = {
        attributionKey: interval.attributionKey,
        attributionKind: interval.attributionKind,
        label: leafLabel,
        viaApps: new Set<string>(),
        durationMs: 0,
        spanCount: 0,
        intervalIds: [],
      };
      catAcc.leaves.set(interval.attributionKey, leafAcc);
    }
    leafAcc.durationMs += interval.durationMs;
    leafAcc.spanCount += 1;
    leafAcc.intervalIds.push(interval.id);
    if (interval.viaApp !== null && interval.viaApp.trim().length > 0) {
      leafAcc.viaApps.add(interval.viaApp);
    }
  }

  const orderedCats = [...catMap.values()].sort(compareCategories);

  const focusedFilterValue =
    input.focusedCategoryFilterValue !== undefined &&
    input.focusedCategoryFilterValue !== null &&
    catMap.has(input.focusedCategoryFilterValue)
      ? input.focusedCategoryFilterValue
      : null;

  const focusedAcc = focusedFilterValue !== null ? catMap.get(focusedFilterValue) : undefined;
  const scopeTotalMs = focusedAcc !== undefined ? focusedAcc.durationMs : totalActiveMs;

  let totalLeafCount = 0;
  let groupedCategoryCount = 0;
  let totalGroupedToolCount = 0;

  const categories: CategoryTreemapNode[] = orderedCats.map((catAcc) => {
    const shareOfTotalRatio = totalActiveMs > 0 ? catAcc.durationMs / totalActiveMs : 0;

    const allChildren: CategoryTreemapLeaf[] = [...catAcc.leaves.values()]
      .map((leaf) => {
        const shareCatRatio = catAcc.durationMs > 0 ? leaf.durationMs / catAcc.durationMs : 0;
        const shareTotRatio = totalActiveMs > 0 ? leaf.durationMs / totalActiveMs : 0;
        return {
          isOther: false as const,
          tileKey: `${catAcc.filterValue}::${leaf.attributionKey}`,
          categoryId: catAcc.categoryId,
          categoryFilterValue: catAcc.filterValue,
          categoryName: catAcc.name,
          categoryColor: catAcc.color,
          attributionKey: leaf.attributionKey,
          attributionKind: leaf.attributionKind,
          label: leaf.label,
          viaApps: [...leaf.viaApps].sort(compareLexicographically),
          durationMs: leaf.durationMs,
          shareOfCategoryRatio: shareCatRatio,
          shareOfCategoryPercent: Math.round(shareCatRatio * 100),
          shareOfTotalRatio: shareTotRatio,
          shareOfTotalPercent: Math.round(shareTotRatio * 100),
          spanCount: leaf.spanCount,
          intervalIds: leaf.intervalIds,
        };
      })
      .sort(compareLeaves);

    totalLeafCount += allChildren.length;

    // Partition into major vs tiny leaves using the current view's scope total.
    // Always keep the top child visible and never collapse a single item into "Other (1 tool)".
    const major: CategoryTreemapLeaf[] = [];
    const tiny: CategoryTreemapLeaf[] = [];
    const groupingBaseMs =
      focusedFilterValue === catAcc.filterValue ? catAcc.durationMs : totalActiveMs;

    for (let idx = 0; idx < allChildren.length; idx += 1) {
      const child = allChildren[idx];
      if (child === undefined) {
        continue;
      }
      const isTiny =
        idx >= maxVisibleChildren ||
        (idx >= 1 &&
          groupingBaseMs > 0 &&
          child.durationMs / groupingBaseMs < minTileShareRatio);
      if (isTiny) {
        tiny.push(child);
      } else {
        major.push(child);
      }
    }

    let otherGroup: CategoryTreemapOtherGroup | null = null;
    let visibleChildren: CategoryTreemapTile[];

    if (tiny.length >= 2) {
      const otherDurationMs = tiny.reduce((acc, item) => acc + item.durationMs, 0);
      const otherSpanCount = tiny.reduce((acc, item) => acc + item.spanCount, 0);
      const otherIntervalIds = tiny.flatMap((item) => item.intervalIds);
      const otherCatRatio = catAcc.durationMs > 0 ? otherDurationMs / catAcc.durationMs : 0;
      const otherTotRatio = totalActiveMs > 0 ? otherDurationMs / totalActiveMs : 0;

      otherGroup = {
        isOther: true,
        tileKey: `${catAcc.filterValue}::${TREEMAP_OTHER_KEY}`,
        categoryId: catAcc.categoryId,
        categoryFilterValue: catAcc.filterValue,
        categoryName: catAcc.name,
        categoryColor: catAcc.color,
        attributionKey: TREEMAP_OTHER_KEY,
        attributionKind: "grouped",
        label: `Other (${String(tiny.length)} tools)`,
        durationMs: otherDurationMs,
        shareOfCategoryRatio: otherCatRatio,
        shareOfCategoryPercent: Math.round(otherCatRatio * 100),
        shareOfTotalRatio: otherTotRatio,
        shareOfTotalPercent: Math.round(otherTotRatio * 100),
        spanCount: otherSpanCount,
        groupedCount: tiny.length,
        groupedChildren: tiny,
        intervalIds: otherIntervalIds,
      };
      visibleChildren = [...major, otherGroup];
      groupedCategoryCount += 1;
      totalGroupedToolCount += tiny.length;
    } else {
      visibleChildren = allChildren;
    }

    return {
      categoryId: catAcc.categoryId,
      filterValue: catAcc.filterValue,
      name: catAcc.name,
      color: catAcc.color,
      archived: catAcc.archived,
      durationMs: catAcc.durationMs,
      shareOfTotalRatio,
      shareOfTotalPercent: Math.round(shareOfTotalRatio * 100),
      spanCount: catAcc.spanCount,
      allChildren,
      visibleChildren,
      otherGroup,
      intervalIds: catAcc.intervalIds,
    };
  });

  const visibleCategories =
    focusedFilterValue !== null
      ? categories.filter((cat) => cat.filterValue === focusedFilterValue)
      : categories;

  return {
    totalActiveMs,
    scopeTotalMs,
    focusedCategoryFilterValue: focusedFilterValue,
    minTileShareRatio,
    maxVisibleChildren,
    categories,
    visibleCategories,
    totalLeafCount,
    groupedCategoryCount,
    totalGroupedToolCount,
  };
}
