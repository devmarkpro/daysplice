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

interface SortableAttributionLike {
  readonly durationMs: number;
  readonly attributionKind: ReportAttributionKind;
  readonly label: string;
  readonly attributionKey: string;
}

function compareAttributionTotals(
  left: SortableAttributionLike,
  right: SortableAttributionLike,
): number {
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
      .sort(compareAttributionTotals);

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

export const SANKEY_ROOT_NODE_ID = "range:root";
export const SANKEY_OTHER_TOOL_NODE_ID = `tool:${TREEMAP_OTHER_KEY}`;
export const DEFAULT_SANKEY_MAX_VISIBLE_TOOLS = 8;

export type SankeyNodeColumn = 0 | 1 | 2;
export type SankeyNodeKind = "range" | "category" | "tool" | "other";

export interface ReportSankeyGroupedTool {
  readonly attributionKey: string;
  readonly attributionKind: ReportAttributionKind;
  readonly label: string;
  readonly viaApps: readonly string[];
  readonly durationMs: number;
  readonly shareOfTotalRatio: number;
  readonly shareOfTotalPercent: number;
  readonly intervalIds: readonly string[];
}

export interface ReportSankeyNode {
  readonly id: string;
  readonly column: SankeyNodeColumn;
  readonly kind: SankeyNodeKind;
  readonly label: string;
  readonly categoryId: string | null;
  readonly categoryFilterValue: string | null;
  readonly color: OrganizationColor;
  readonly attributionKey: string | null;
  readonly attributionKind: ReportAttributionKind | "grouped" | null;
  readonly viaApps: readonly string[];
  readonly durationMs: number;
  readonly shareOfTotalRatio: number;
  readonly shareOfTotalPercent: number;
  readonly groupedCount: number;
  readonly groupedTools: readonly ReportSankeyGroupedTool[];
  readonly intervalIds: readonly string[];
}

export interface ReportSankeyLink {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly sourceLabel: string;
  readonly targetLabel: string;
  readonly categoryId: string | null;
  readonly categoryFilterValue: string;
  readonly categoryName: string;
  readonly categoryColor: OrganizationColor;
  readonly attributionKey: string | null;
  readonly attributionKind: ReportAttributionKind | "grouped" | null;
  readonly viaApps: readonly string[];
  readonly durationMs: number;
  readonly shareOfCategoryRatio: number;
  readonly shareOfCategoryPercent: number;
  readonly shareOfTotalRatio: number;
  readonly shareOfTotalPercent: number;
  readonly intervalIds: readonly string[];
}

export interface ReportSankeyModel {
  readonly totalActiveMs: number;
  readonly rangeLabel: string;
  readonly maxVisibleTools: number;
  readonly otherExpanded: boolean;
  readonly canToggleOther: boolean;
  readonly groupedToolCount: number;
  readonly nodes: readonly ReportSankeyNode[];
  readonly categoryNodes: readonly ReportSankeyNode[];
  readonly toolNodes: readonly ReportSankeyNode[];
  readonly links: readonly ReportSankeyLink[];
  readonly categoryToToolLinks: readonly ReportSankeyLink[];
}

export interface SankeyHighlightSet {
  readonly activeNodeIds: ReadonlySet<string>;
  readonly activeLinkIds: ReadonlySet<string>;
}

interface GlobalToolAccum {
  readonly attributionKey: string;
  readonly attributionKind: ReportAttributionKind;
  readonly label: string;
  readonly viaApps: Set<string>;
  durationMs: number;
  readonly intervalIds: string[];
}

/**
 * Builds the 3-column Range → Category → App/Site/Unattributed/Other Sankey model directly on top
 * of `buildCategoryTreemap` so every category and tool total reconciles 100% with the treemap
 * without double counting.
 */
export function buildReportSankeyFlow(input: {
  readonly rangeLabel: string;
  readonly intervals: readonly ReportSourceInterval[];
  readonly byCategory?: readonly ReportCategoryRow[];
  readonly categories: readonly Category[];
  readonly maxVisibleTools?: number;
  readonly expandedOther?: boolean;
}): ReportSankeyModel {
  const maxVisibleTools = Math.max(
    1,
    Math.round(input.maxVisibleTools ?? DEFAULT_SANKEY_MAX_VISIBLE_TOOLS),
  );
  const expandedOther = input.expandedOther === true;

  const treemap = buildCategoryTreemap({
    intervals: input.intervals,
    ...(input.byCategory !== undefined ? { byCategory: input.byCategory } : {}),
    categories: input.categories,
  });

  if (treemap.totalActiveMs <= 0 || treemap.categories.length === 0) {
    return {
      totalActiveMs: 0,
      rangeLabel: input.rangeLabel,
      maxVisibleTools,
      otherExpanded: expandedOther,
      canToggleOther: false,
      groupedToolCount: 0,
      nodes: [],
      categoryNodes: [],
      toolNodes: [],
      links: [],
      categoryToToolLinks: [],
    };
  }

  // Aggregate global tools across all categories (merging repeated apps/sites without double counting!)
  const globalToolsMap = new Map<string, GlobalToolAccum>();
  for (const cat of treemap.categories) {
    for (const leaf of cat.allChildren) {
      let acc = globalToolsMap.get(leaf.attributionKey);
      if (acc === undefined) {
        acc = {
          attributionKey: leaf.attributionKey,
          attributionKind: leaf.attributionKind,
          label: leaf.label,
          viaApps: new Set<string>(),
          durationMs: 0,
          intervalIds: [],
        };
        globalToolsMap.set(leaf.attributionKey, acc);
      }
      acc.durationMs += leaf.durationMs;
      acc.intervalIds.push(...leaf.intervalIds);
      for (const via of leaf.viaApps) {
        acc.viaApps.add(via);
      }
    }
  }

  const allToolsSorted: ReportSankeyGroupedTool[] = [...globalToolsMap.values()]
    .map((acc) => {
      const shareRatio = acc.durationMs / treemap.totalActiveMs;
      return {
        attributionKey: acc.attributionKey,
        attributionKind: acc.attributionKind,
        label: acc.label,
        viaApps: [...acc.viaApps].sort(compareLexicographically),
        durationMs: acc.durationMs,
        shareOfTotalRatio: shareRatio,
        shareOfTotalPercent: Math.round(shareRatio * 100),
        intervalIds: acc.intervalIds,
      };
    })
    .sort(compareAttributionTotals);

  // Always keep Unattributed as its own visible flow when present; group only named tail tools (>= 2)
  const unattributedTool = allToolsSorted.find((t) => t.attributionKind === "unattributed") ?? null;
  const namedTools = allToolsSorted.filter((t) => t.attributionKind !== "unattributed");
  const namedLimit = unattributedTool !== null ? Math.max(1, maxVisibleTools - 1) : maxVisibleTools;
  const canToggleOther = namedTools.length > namedLimit + 1;
  const shouldGroupTail = canToggleOther && !expandedOther;

  const visibleNamedTools = shouldGroupTail ? namedTools.slice(0, namedLimit) : namedTools;
  const tailTools = shouldGroupTail ? namedTools.slice(namedLimit) : [];
  const groupedToolKeySet = new Set(tailTools.map((t) => t.attributionKey));

  const toToolNode = (tool: ReportSankeyGroupedTool): ReportSankeyNode => ({
    id: `tool:${tool.attributionKey}`,
    column: 2,
    kind: "tool",
    label: tool.label,
    categoryId: null,
    categoryFilterValue: null,
    color: "slate",
    attributionKey: tool.attributionKey,
    attributionKind: tool.attributionKind,
    viaApps: tool.viaApps,
    durationMs: tool.durationMs,
    shareOfTotalRatio: tool.shareOfTotalRatio,
    shareOfTotalPercent: tool.shareOfTotalPercent,
    groupedCount: 0,
    groupedTools: [],
    intervalIds: tool.intervalIds,
  });

  const rootNode: ReportSankeyNode = {
    id: SANKEY_ROOT_NODE_ID,
    column: 0,
    kind: "range",
    label: input.rangeLabel,
    categoryId: null,
    categoryFilterValue: null,
    color: "slate",
    attributionKey: null,
    attributionKind: null,
    viaApps: [],
    durationMs: treemap.totalActiveMs,
    shareOfTotalRatio: 1,
    shareOfTotalPercent: 100,
    groupedCount: 0,
    groupedTools: [],
    intervalIds: treemap.categories.flatMap((cat) => cat.intervalIds),
  };

  const categoryNodes: ReportSankeyNode[] = treemap.categories.map((cat) => ({
    id: `cat:${cat.filterValue}`,
    column: 1,
    kind: "category",
    label: cat.name,
    categoryId: cat.categoryId,
    categoryFilterValue: cat.filterValue,
    color: cat.color,
    attributionKey: null,
    attributionKind: null,
    viaApps: [],
    durationMs: cat.durationMs,
    shareOfTotalRatio: cat.shareOfTotalRatio,
    shareOfTotalPercent: cat.shareOfTotalPercent,
    groupedCount: 0,
    groupedTools: [],
    intervalIds: cat.intervalIds,
  }));

  const toolNodes: ReportSankeyNode[] = [
    ...visibleNamedTools.map(toToolNode),
    ...(unattributedTool !== null ? [toToolNode(unattributedTool)] : []),
  ];

  if (tailTools.length >= 2) {
    const otherMs = tailTools.reduce((acc, t) => acc + t.durationMs, 0);
    const otherShare = otherMs / treemap.totalActiveMs;
    toolNodes.push({
      id: SANKEY_OTHER_TOOL_NODE_ID,
      column: 2,
      kind: "other",
      label: `Other (${String(tailTools.length)} tools)`,
      categoryId: null,
      categoryFilterValue: null,
      color: "slate",
      attributionKey: TREEMAP_OTHER_KEY,
      attributionKind: "grouped",
      viaApps: [],
      durationMs: otherMs,
      shareOfTotalRatio: otherShare,
      shareOfTotalPercent: Math.round(otherShare * 100),
      groupedCount: tailTools.length,
      groupedTools: tailTools,
      intervalIds: tailTools.flatMap((t) => t.intervalIds),
    });
  }

  const rootToCategoryLinks: ReportSankeyLink[] = treemap.categories.map((cat) => ({
    id: `link:${SANKEY_ROOT_NODE_ID}->cat:${cat.filterValue}`,
    sourceId: SANKEY_ROOT_NODE_ID,
    targetId: `cat:${cat.filterValue}`,
    sourceLabel: input.rangeLabel,
    targetLabel: cat.name,
    categoryId: cat.categoryId,
    categoryFilterValue: cat.filterValue,
    categoryName: cat.name,
    categoryColor: cat.color,
    attributionKey: null,
    attributionKind: null,
    viaApps: [],
    durationMs: cat.durationMs,
    shareOfCategoryRatio: 1,
    shareOfCategoryPercent: 100,
    shareOfTotalRatio: cat.shareOfTotalRatio,
    shareOfTotalPercent: cat.shareOfTotalPercent,
    intervalIds: cat.intervalIds,
  }));

  const categoryToToolLinks: ReportSankeyLink[] = [];
  for (const cat of treemap.categories) {
    let groupedDurationMs = 0;
    let groupedCategoryToolCount = 0;
    const groupedIntervalIds: string[] = [];

    for (const leaf of cat.allChildren) {
      if (groupedToolKeySet.has(leaf.attributionKey)) {
        groupedDurationMs += leaf.durationMs;
        groupedCategoryToolCount += 1;
        groupedIntervalIds.push(...leaf.intervalIds);
        continue;
      }
      categoryToToolLinks.push({
        id: `link:cat:${cat.filterValue}->tool:${leaf.attributionKey}`,
        sourceId: `cat:${cat.filterValue}`,
        targetId: `tool:${leaf.attributionKey}`,
        sourceLabel: cat.name,
        targetLabel: leaf.label,
        categoryId: cat.categoryId,
        categoryFilterValue: cat.filterValue,
        categoryName: cat.name,
        categoryColor: cat.color,
        attributionKey: leaf.attributionKey,
        attributionKind: leaf.attributionKind,
        viaApps: leaf.viaApps,
        durationMs: leaf.durationMs,
        shareOfCategoryRatio: leaf.shareOfCategoryRatio,
        shareOfCategoryPercent: leaf.shareOfCategoryPercent,
        shareOfTotalRatio: leaf.shareOfTotalRatio,
        shareOfTotalPercent: leaf.shareOfTotalPercent,
        intervalIds: leaf.intervalIds,
      });
    }

    if (groupedDurationMs > 0) {
      const shareCat = cat.durationMs > 0 ? groupedDurationMs / cat.durationMs : 0;
      const shareTot = groupedDurationMs / treemap.totalActiveMs;
      categoryToToolLinks.push({
        id: `link:cat:${cat.filterValue}->${SANKEY_OTHER_TOOL_NODE_ID}`,
        sourceId: `cat:${cat.filterValue}`,
        targetId: SANKEY_OTHER_TOOL_NODE_ID,
        sourceLabel: cat.name,
        targetLabel: `Other (${String(groupedCategoryToolCount)} ${groupedCategoryToolCount === 1 ? "tool" : "tools"})`,
        categoryId: cat.categoryId,
        categoryFilterValue: cat.filterValue,
        categoryName: cat.name,
        categoryColor: cat.color,
        attributionKey: TREEMAP_OTHER_KEY,
        attributionKind: "grouped",
        viaApps: [],
        durationMs: groupedDurationMs,
        shareOfCategoryRatio: shareCat,
        shareOfCategoryPercent: Math.round(shareCat * 100),
        shareOfTotalRatio: shareTot,
        shareOfTotalPercent: Math.round(shareTot * 100),
        intervalIds: groupedIntervalIds,
      });
    }
  }

  return {
    totalActiveMs: treemap.totalActiveMs,
    rangeLabel: input.rangeLabel,
    maxVisibleTools,
    otherExpanded: expandedOther,
    canToggleOther,
    groupedToolCount: tailTools.length,
    nodes: [rootNode, ...categoryNodes, ...toolNodes],
    categoryNodes,
    toolNodes,
    links: [...rootToCategoryLinks, ...categoryToToolLinks],
    categoryToToolLinks,
  };
}

/**
 * Resolves the exact connected node IDs and link IDs to highlight for a selected Sankey node or link.
 */
export function computeSankeyHighlightSet(
  model: ReportSankeyModel,
  selectedId: string | null,
): SankeyHighlightSet | null {
  if (selectedId === null) {
    return null;
  }

  const activeNodeIds = new Set<string>();
  const activeLinkIds = new Set<string>();

  const matchedLink = model.links.find((l) => l.id === selectedId);
  if (matchedLink !== undefined) {
    activeLinkIds.add(matchedLink.id);
    activeNodeIds.add(matchedLink.sourceId);
    activeNodeIds.add(matchedLink.targetId);
    // Connect upstream range → category when selecting a category → tool flow, or downstream tools when selecting range → category
    if (matchedLink.sourceId.startsWith("cat:")) {
      const upstream = model.links.find(
        (l) => l.sourceId === SANKEY_ROOT_NODE_ID && l.targetId === matchedLink.sourceId,
      );
      if (upstream !== undefined) {
        activeLinkIds.add(upstream.id);
        activeNodeIds.add(SANKEY_ROOT_NODE_ID);
      }
    } else if (matchedLink.sourceId === SANKEY_ROOT_NODE_ID) {
      for (const downstream of model.categoryToToolLinks) {
        if (downstream.sourceId === matchedLink.targetId) {
          activeLinkIds.add(downstream.id);
          activeNodeIds.add(downstream.targetId);
        }
      }
    }
    return { activeNodeIds, activeLinkIds };
  }

  const matchedNode = model.nodes.find((n) => n.id === selectedId);
  if (matchedNode === undefined || matchedNode.kind === "range") {
    return null;
  }

  activeNodeIds.add(matchedNode.id);
  activeNodeIds.add(SANKEY_ROOT_NODE_ID);

  if (matchedNode.kind === "category") {
    for (const link of model.links) {
      if (link.targetId === matchedNode.id || link.sourceId === matchedNode.id) {
        activeLinkIds.add(link.id);
        activeNodeIds.add(link.sourceId);
        activeNodeIds.add(link.targetId);
      }
    }
    return { activeNodeIds, activeLinkIds };
  }

  // Tool or Other node: trace every category feeding this tool back to range:root
  const feedingCategoryIds = new Set<string>();
  for (const link of model.categoryToToolLinks) {
    if (link.targetId === matchedNode.id) {
      activeLinkIds.add(link.id);
      activeNodeIds.add(link.sourceId);
      feedingCategoryIds.add(link.sourceId);
    }
  }
  for (const link of model.links) {
    if (link.sourceId === SANKEY_ROOT_NODE_ID && feedingCategoryIds.has(link.targetId)) {
      activeLinkIds.add(link.id);
    }
  }
  return { activeNodeIds, activeLinkIds };
}
