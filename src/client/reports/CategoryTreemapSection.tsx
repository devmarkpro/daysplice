import { Fragment, lazy, Suspense, useId, useMemo, useState, type CSSProperties } from "react";
import type {
  CategoryV1,
  ProjectV1,
  ReportSourceIntervalV1,
  ReportSummaryResponseV1,
} from "../../contracts/index.ts";
import {
  buildCategoryTreemap,
  formatDurationMs,
  type CategoryTreemapLeaf,
  type CategoryTreemapNode,
  type CategoryTreemapOtherGroup,
  type CategoryTreemapTile,
} from "../../domain/index.ts";
import { colorVarForCategoryColor, isCanvas2dAvailable } from "./echartsTheme.ts";
import { formatAttributionKindBadge, ReportIntervalsTable } from "./ReportIntervalsTable.tsx";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import { ToolIconStack, type ToolIconStackItem } from "../ui/ToolIconStack.tsx";
import styles from "./ReportsWorkspace.module.css";

const LazyEChartsCategoryTreemap = lazy(() => import("./EChartsCategoryTreemap.tsx"));

export interface CategoryTreemapSectionProps {
  readonly report: ReportSummaryResponseV1;
  readonly showChart: boolean;
  readonly projectMap: ReadonlyMap<string, ProjectV1>;
  readonly categoryMap: ReadonlyMap<string, CategoryV1>;
  readonly focusedCategoryFilterValue: string | null;
  readonly selectedTileKey: string | null;
  readonly onChangeFocusedCategory: (filterValue: string | null) => void;
  readonly onChangeSelectedTileKey: (tileKey: string | null) => void;
  readonly onOpenIntervalInDayView: (interval: ReportSourceIntervalV1) => void;
}

type TreemapSelection =
  | { readonly kind: "leaf"; readonly leaf: CategoryTreemapLeaf }
  | { readonly kind: "other"; readonly group: CategoryTreemapOtherGroup }
  | { readonly kind: "category"; readonly category: CategoryTreemapNode };

function resolveTreemapSelection(
  categories: readonly CategoryTreemapNode[],
  selectedTileKey: string | null,
): TreemapSelection | null {
  if (selectedTileKey === null) {
    return null;
  }
  if (selectedTileKey.startsWith("cat:")) {
    const filterVal = selectedTileKey.slice(4);
    const foundCat = categories.find((c) => c.filterValue === filterVal);
    return foundCat !== undefined ? { kind: "category", category: foundCat } : null;
  }
  for (const cat of categories) {
    if (cat.otherGroup !== null && cat.otherGroup.tileKey === selectedTileKey) {
      return { kind: "other", group: cat.otherGroup };
    }
    const leaf = cat.allChildren.find((ch) => ch.tileKey === selectedTileKey);
    if (leaf !== undefined) {
      return { kind: "leaf", leaf };
    }
  }
  return null;
}

export function CategoryTreemapSection({
  report,
  showChart,
  projectMap,
  categoryMap,
  focusedCategoryFilterValue,
  selectedTileKey,
  onChangeFocusedCategory,
  onChangeSelectedTileKey,
  onOpenIntervalInDayView,
}: CategoryTreemapSectionProps) {
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const otherHeadingId = `${baseId}-other`;
  const detailHeadingId = `${baseId}-detail`;

  const [showTableInChartMode, setShowTableInChartMode] = useState(false);
  const [canvasUnavailable, setCanvasUnavailable] = useState(() => !isCanvas2dAvailable());
  const [expandedOtherCategory, setExpandedOtherCategory] = useState<string | null>(null);

  const treemap = useMemo(
    () =>
      buildCategoryTreemap({
        intervals: report.intervals,
        byCategory: report.byCategory,
        categories: report.categories,
        focusedCategoryFilterValue,
      }),
    [report.intervals, report.byCategory, report.categories, focusedCategoryFilterValue],
  );

  const intervalById = useMemo(
    () => new Map(report.intervals.map((item) => [item.id, item])),
    [report.intervals],
  );

  const activeSelection = useMemo(
    () => resolveTreemapSelection(treemap.visibleCategories, selectedTileKey),
    [treemap, selectedTileKey],
  );

  const activeOtherGroup = useMemo<CategoryTreemapOtherGroup | null>(() => {
    if (activeSelection?.kind === "other") {
      return activeSelection.group;
    }
    if (activeSelection?.kind === "leaf") {
      const cat = treemap.visibleCategories.find(
        (c) => c.filterValue === activeSelection.leaf.categoryFilterValue,
      );
      if (
        cat?.otherGroup !== null &&
        cat?.otherGroup !== undefined &&
        cat.otherGroup.groupedChildren.some((ch) => ch.tileKey === activeSelection.leaf.tileKey)
      ) {
        return cat.otherGroup;
      }
    }
    if (expandedOtherCategory !== null) {
      const cat = treemap.visibleCategories.find((c) => c.filterValue === expandedOtherCategory);
      return cat?.otherGroup ?? null;
    }
    return null;
  }, [activeSelection, expandedOtherCategory, treemap]);

  const activeIntervals = useMemo(() => {
    if (activeSelection === null) {
      return [];
    }
    const ids =
      activeSelection.kind === "leaf"
        ? activeSelection.leaf.intervalIds
        : activeSelection.kind === "other"
          ? activeSelection.group.intervalIds
          : activeSelection.category.intervalIds;
    const resolved: ReportSourceIntervalV1[] = [];
    for (const id of ids) {
      const found = intervalById.get(id);
      if (found !== undefined) {
        resolved.push(found);
      }
    }
    return resolved;
  }, [activeSelection, intervalById]);

  const showAccessibleTable = !showChart || showTableInChartMode || canvasUnavailable;
  const basisLabel = report.basis === "edited" ? "Edited" : "Observed";
  const focusedCategoryNode =
    treemap.focusedCategoryFilterValue !== null
      ? treemap.visibleCategories[0] ?? null
      : null;

  function handleSelectTile(tile: CategoryTreemapTile): void {
    if (tile.isOther) {
      if (activeOtherGroup?.tileKey === tile.tileKey && selectedTileKey === tile.tileKey) {
        setExpandedOtherCategory(null);
        onChangeSelectedTileKey(null);
        return;
      }
      setExpandedOtherCategory(tile.categoryFilterValue);
      onChangeSelectedTileKey(tile.tileKey);
      return;
    }
    onChangeSelectedTileKey(selectedTileKey === tile.tileKey ? null : tile.tileKey);
  }

  function handleSelectCategoryNode(cat: CategoryTreemapNode): void {
    const key = `cat:${cat.filterValue}`;
    onChangeSelectedTileKey(selectedTileKey === key ? null : key);
  }

  function handleFocusCategory(filterValue: string | null): void {
    onChangeFocusedCategory(filterValue);
    setExpandedOtherCategory(null);
    if (filterValue !== null && selectedTileKey !== null) {
      const belongsToFocused =
        selectedTileKey === `cat:${filterValue}` || selectedTileKey.startsWith(`${filterValue}::`);
      if (!belongsToFocused) {
        onChangeSelectedTileKey(null);
      }
    }
  }

  return (
    <section
      id="treemap"
      className={styles.sectionPanel}
      aria-labelledby={headingId}
      data-testid="category-treemap-section"
    >
      <div className={styles.sectionHeader}>
        <div>
          <h2 id={headingId} className={styles.sectionTitle}>
            Which tools dominated each category?
          </h2>
          <p className={styles.metaText} data-testid="treemap-meta">
            {basisLabel} · {formatDurationMs(treemap.totalActiveMs)} across{" "}
            {String(treemap.categories.length)}{" "}
            {treemap.categories.length === 1 ? "category" : "categories"} and{" "}
            {String(treemap.totalLeafCount)}{" "}
            {treemap.totalLeafCount === 1 ? "tool slice" : "tool slices"}
            {focusedCategoryNode !== null
              ? ` · Zoomed: ${focusedCategoryNode.name} (${formatDurationMs(focusedCategoryNode.durationMs)})`
              : ""}{" "}
            · Tiny tiles (&lt;{String(Number((treemap.minTileShareRatio * 100).toFixed(1)))}% or
            beyond top {String(treemap.maxVisibleChildren)}) grouped into expandable Other
          </p>
        </div>

        <div className={styles.controlsGroup}>
          {showChart && treemap.categories.length > 0 && (
            <button
              type="button"
              className={styles.secondaryButton}
              aria-expanded={showTableInChartMode}
              onClick={() => setShowTableInChartMode((current) => !current)}
            >
              {showTableInChartMode ? "Hide treemap table" : "Show treemap table"}
            </button>
          )}
        </div>
      </div>

      {treemap.categories.length === 0 ? (
        <div className={styles.emptyState} data-testid="treemap-empty-state">
          No active app, website, or manual intervals match this report range and filter.
        </div>
      ) : (
        <>
          <div
            className={styles.treemapCategoryBar}
            role="group"
            aria-label="Zoom treemap by category"
            data-testid="treemap-category-pills"
          >
            <button
              type="button"
              className={styles.treemapCategoryPill}
              aria-pressed={treemap.focusedCategoryFilterValue === null}
              onClick={() => handleFocusCategory(null)}
            >
              <span>All categories</span>
              <span className={styles.metaText}>{formatDurationMs(treemap.totalActiveMs)}</span>
            </button>

            {treemap.categories.map((cat) => {
              const isFocused = treemap.focusedCategoryFilterValue === cat.filterValue;
              return (
                <button
                  key={cat.filterValue}
                  type="button"
                  className={styles.treemapCategoryPill}
                  aria-pressed={isFocused}
                  onClick={() => handleFocusCategory(isFocused ? null : cat.filterValue)}
                >
                  <span
                    className={styles.swatch}
                    style={
                      {
                        "--row-tone": `var(${colorVarForCategoryColor(cat.categoryId, cat.color)})`,
                      } as CSSProperties
                    }
                    aria-hidden="true"
                  />
                  <span>{cat.name}</span>
                  <span className={styles.metaText}>
                    {formatDurationMs(cat.durationMs)} ({String(cat.shareOfTotalPercent)}%)
                  </span>
                </button>
              );
            })}
          </div>

          {showChart && (
            <Suspense
              fallback={
                <p className={`${styles.loadingChart} ${styles.treemapCanvasHost}`} role="status">
                  Loading category treemap…
                </p>
              }
            >
              <LazyEChartsCategoryTreemap
                ariaLabel={`Nested category treemap comparing apps, websites, and unattributed manual entries across ${String(treemap.visibleCategories.length)} ${treemap.visibleCategories.length === 1 ? "category" : "categories"} totaling ${formatDurationMs(treemap.scopeTotalMs)} (${basisLabel}).`}
                model={treemap}
                selectedTileKey={selectedTileKey}
                onSelectCategory={handleSelectCategoryNode}
                onSelectTile={handleSelectTile}
                onRenderFailed={() => setCanvasUnavailable(true)}
              />
            </Suspense>
          )}

          {activeOtherGroup !== null && (
            <div
              className={styles.focusDefsPanel}
              role="region"
              aria-labelledby={otherHeadingId}
              data-testid="treemap-other-list"
            >
              <div className={styles.sectionHeader}>
                <div>
                  <h3 id={otherHeadingId} className={styles.detailHeading}>
                    Expanded remainder: {activeOtherGroup.categoryName} · {activeOtherGroup.label}
                  </h3>
                  <p className={styles.metaText}>
                    {formatDurationMs(activeOtherGroup.durationMs)} (
                    {String(activeOtherGroup.shareOfCategoryPercent)}% of{" "}
                    {activeOtherGroup.categoryName} · {String(activeOtherGroup.shareOfTotalPercent)}
                    % of filtered active) sorted largest first
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => {
                    setExpandedOtherCategory(null);
                    if (selectedTileKey === activeOtherGroup.tileKey) {
                      onChangeSelectedTileKey(null);
                    }
                  }}
                >
                  Close remainder list
                </button>
              </div>

              <div className={styles.tableScroll}>
                <table
                  className={styles.reportTable}
                  aria-label={`Expanded small tools inside ${activeOtherGroup.categoryName}`}
                >
                  <thead>
                    <tr>
                      <th scope="col">Tool</th>
                      <th scope="col">Kind</th>
                      <th scope="col">Duration</th>
                      <th scope="col">% of category</th>
                      <th scope="col">% of total</th>
                      <th scope="col">Intervals</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeOtherGroup.groupedChildren.map((leaf) => {
                      const isSelected = selectedTileKey === leaf.tileKey;
                      return (
                        <tr key={leaf.tileKey} data-selected={isSelected}>
                          <td className={styles.wrapCell}>
                            <strong>{leaf.label}</strong>
                            {leaf.viaApps.length > 0 && (
                              <div className={styles.metaText}>via {leaf.viaApps.join(", ")}</div>
                            )}
                          </td>
                          <td>
                            <span className={styles.kindTag}>
                              {formatAttributionKindBadge(leaf.attributionKind)}
                            </span>
                          </td>
                          <td>{formatDurationMs(leaf.durationMs)}</td>
                          <td>{String(leaf.shareOfCategoryPercent)}%</td>
                          <td>{String(leaf.shareOfTotalPercent)}%</td>
                          <td>
                            <button
                              type="button"
                              className={styles.compactButton}
                              aria-pressed={isSelected}
                              onClick={() =>
                                onChangeSelectedTileKey(isSelected ? null : leaf.tileKey)
                              }
                            >
                              {isSelected ? "Hide intervals" : "Inspect intervals"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSelection !== null && (
            <div
              className={styles.heatmapDetailBox}
              role="region"
              aria-labelledby={detailHeadingId}
              data-testid="treemap-tile-detail"
            >
              <div className={styles.sectionHeader}>
                <div>
                  <h3 id={detailHeadingId} className={styles.detailHeading}>
                    {activeSelection.kind === "leaf"
                      ? `${activeSelection.leaf.categoryName} → ${activeSelection.leaf.label}`
                      : activeSelection.kind === "other"
                        ? `${activeSelection.group.categoryName} → ${activeSelection.group.label}`
                        : `Category: ${activeSelection.category.name}`}
                  </h3>
                  <p className={styles.metaText}>
                    {activeSelection.kind === "leaf"
                      ? `${formatDurationMs(activeSelection.leaf.durationMs)} · ${String(activeSelection.leaf.shareOfCategoryPercent)}% of ${activeSelection.leaf.categoryName} · ${String(activeSelection.leaf.shareOfTotalPercent)}% of filtered active (${String(activeIntervals.length)} ${activeIntervals.length === 1 ? "interval" : "intervals"})`
                      : activeSelection.kind === "other"
                        ? `${formatDurationMs(activeSelection.group.durationMs)} across ${String(activeSelection.group.groupedCount)} grouped tools (${String(activeIntervals.length)} ${activeIntervals.length === 1 ? "interval" : "intervals"})`
                        : `${formatDurationMs(activeSelection.category.durationMs)} · ${String(activeSelection.category.shareOfTotalPercent)}% of filtered active across ${String(activeSelection.category.allChildren.length)} ${activeSelection.category.allChildren.length === 1 ? "tool" : "tools"}`}
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => onChangeSelectedTileKey(null)}
                >
                  Close tile details
                </button>
              </div>

              <ReportIntervalsTable
                pageKey={`treemap:${selectedTileKey}`}
                ariaLabel="Supporting intervals for selected treemap tile"
                intervals={activeIntervals}
                reportingTimeZone={report.reportingTimeZone}
                projectMap={projectMap}
                categoryMap={categoryMap}
                onOpenIntervalInDayView={onOpenIntervalInDayView}
              />
            </div>
          )}

          {showAccessibleTable && (
            <div className={styles.tableScroll}>
              <table
                className={styles.reportTable}
                aria-label="Accessible nested category and tool treemap table"
                data-testid="treemap-accessible-table"
              >
                <thead>
                  <tr>
                    <th scope="col">Category / Tool</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Duration</th>
                    <th scope="col">% of category</th>
                    <th scope="col">% of total</th>
                    <th scope="col">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {treemap.visibleCategories.map((cat) => {
                    const catKey = `cat:${cat.filterValue}`;
                    const catSelected = selectedTileKey === catKey;
                    const isOtherOpen = activeOtherGroup?.categoryFilterValue === cat.filterValue;
                    return (
                      <Fragment key={cat.filterValue}>
                        <tr className={styles.treemapParentRow} data-selected={catSelected}>
                          <td className={styles.wrapCell}>
                            <span className={styles.labelCell}>
                              <span
                                className={styles.swatch}
                                style={
                                  {
                                    "--row-tone": `var(${colorVarForCategoryColor(cat.categoryId, cat.color)})`,
                                  } as CSSProperties
                                }
                                aria-hidden="true"
                              />
                              <strong>{cat.name}</strong>
                            </span>
                          </td>
                          <td className={styles.metaText}>
                            Category ({String(cat.allChildren.length)}{" "}
                            {cat.allChildren.length === 1 ? "tool" : "tools"})
                          </td>
                          <td>
                            <strong>{formatDurationMs(cat.durationMs)}</strong>
                          </td>
                          <td>100%</td>
                          <td>{String(cat.shareOfTotalPercent)}%</td>
                          <td>
                            <button
                              type="button"
                              className={styles.compactButton}
                              aria-pressed={catSelected}
                              onClick={() => handleSelectCategoryNode(cat)}
                            >
                              {catSelected ? "Hide category" : "Inspect category"}
                            </button>
                          </td>
                        </tr>

                        {cat.visibleChildren.map((tile) => {
                          const isSelected = selectedTileKey === tile.tileKey;
                          if (tile.isOther) {
                            const visibleLeafKeys = new Set(
                              cat.visibleChildren
                                .filter((child) => !child.isOther)
                                .map((child) => child.tileKey),
                            );
                            const groupedStackItems: ToolIconStackItem[] = cat.allChildren
                              .filter(
                                (child) =>
                                  !visibleLeafKeys.has(child.tileKey) &&
                                  (child.attributionKind === "site" ||
                                    child.attributionKind === "app"),
                              )
                              .map((child) => ({
                                key: child.tileKey,
                                label: child.label,
                                kind: child.attributionKind === "site" ? "site" : "app",
                              }));
                            return (
                              <tr key={tile.tileKey} data-selected={isSelected}>
                                <td className={`${styles.treemapChildCell} ${styles.wrapCell}`}>
                                  <span className={styles.labelCell}>
                                    {groupedStackItems.length > 0 && (
                                      <ToolIconStack items={groupedStackItems} />
                                    )}
                                    <span>{tile.label}</span>
                                  </span>
                                </td>
                                <td>
                                  <span className={styles.kindTag}>Grouped</span>
                                </td>
                                <td>{formatDurationMs(tile.durationMs)}</td>
                                <td>{String(tile.shareOfCategoryPercent)}%</td>
                                <td>{String(tile.shareOfTotalPercent)}%</td>
                                <td>
                                  <button
                                    type="button"
                                    className={styles.compactButton}
                                    aria-expanded={isOtherOpen}
                                    onClick={() => {
                                      if (isOtherOpen) {
                                        setExpandedOtherCategory(null);
                                        if (selectedTileKey === tile.tileKey) {
                                          onChangeSelectedTileKey(null);
                                        }
                                      } else {
                                        setExpandedOtherCategory(cat.filterValue);
                                        onChangeSelectedTileKey(tile.tileKey);
                                      }
                                    }}
                                  >
                                    {isOtherOpen
                                      ? "Collapse remainder"
                                      : `Expand ${String(tile.groupedCount)} tools`}
                                  </button>
                                </td>
                              </tr>
                            );
                          }
                          return (
                            <tr key={tile.tileKey} data-selected={isSelected}>
                              <td className={`${styles.treemapChildCell} ${styles.wrapCell}`}>
                                <span className={styles.labelCell}>
                                  {(tile.attributionKind === "site" ||
                                    tile.attributionKind === "app") && (
                                    <ToolIcon
                                      label={tile.label}
                                      kind={tile.attributionKind}
                                      size="compact"
                                    />
                                  )}
                                  <span>{tile.label}</span>
                                </span>
                                {tile.viaApps.length > 0 && (
                                  <div className={styles.metaText}>
                                    via {tile.viaApps.join(", ")}
                                  </div>
                                )}
                              </td>
                              <td>
                                <span className={styles.kindTag}>
                                  {formatAttributionKindBadge(tile.attributionKind)}
                                </span>
                              </td>
                              <td>{formatDurationMs(tile.durationMs)}</td>
                              <td>{String(tile.shareOfCategoryPercent)}%</td>
                              <td>{String(tile.shareOfTotalPercent)}%</td>
                              <td>
                                <button
                                  type="button"
                                  className={styles.compactButton}
                                  aria-pressed={isSelected}
                                  onClick={() => handleSelectTile(tile)}
                                >
                                  {isSelected ? "Hide intervals" : "Inspect intervals"}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
