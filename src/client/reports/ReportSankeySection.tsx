import { lazy, Suspense, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import type {
  CategoryV1,
  ProjectV1,
  ReportSourceIntervalV1,
  ReportSummaryResponseV1,
} from "../../contracts/index.ts";
import {
  buildReportSankeyFlow,
  formatDurationMs,
  SANKEY_OTHER_TOOL_NODE_ID,
  SANKEY_ROOT_NODE_ID,
  type ReportRangePreset,
  type ReportSankeyLink,
  type ReportSankeyNode,
} from "../../domain/index.ts";
import { colorVarForCategoryColor, isCanvas2dAvailable } from "./echartsTheme.ts";
import { formatAttributionKindBadge, ReportIntervalsTable } from "./ReportIntervalsTable.tsx";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import styles from "./ReportsWorkspace.module.css";

const LazyEChartsSankeyFlow = lazy(() => import("./EChartsSankeyFlow.tsx"));

export interface ReportSankeySectionProps {
  readonly report: ReportSummaryResponseV1;
  readonly preset: ReportRangePreset;
  readonly showChart: boolean;
  readonly projectMap: ReadonlyMap<string, ProjectV1>;
  readonly categoryMap: ReadonlyMap<string, CategoryV1>;
  readonly selectedId: string | null;
  readonly otherExpanded: boolean;
  readonly onChangeSelectedId: (id: string | null) => void;
  readonly onChangeOtherExpanded: (expanded: boolean) => void;
  readonly onOpenIntervalInDayView: (interval: ReportSourceIntervalV1) => void;
}

type SankeySelection =
  | { readonly kind: "link"; readonly link: ReportSankeyLink }
  | { readonly kind: "node"; readonly node: ReportSankeyNode };

function resolveSankeySelection(
  nodes: readonly ReportSankeyNode[],
  links: readonly ReportSankeyLink[],
  selectedId: string | null,
): SankeySelection | null {
  if (selectedId === null) {
    return null;
  }
  const link = links.find((l) => l.id === selectedId);
  if (link !== undefined) {
    return { kind: "link", link };
  }
  const node = nodes.find((n) => n.id === selectedId && n.kind !== "range");
  if (node !== undefined) {
    return { kind: "node", node };
  }
  return null;
}

function formatRangeRootLabel(preset: ReportRangePreset): string {
  if (preset === "day") {
    return "Selected day";
  }
  if (preset === "week") {
    return "Selected week";
  }
  return "Custom range";
}

export function ReportSankeySection({
  report,
  preset,
  showChart,
  projectMap,
  categoryMap,
  selectedId,
  otherExpanded,
  onChangeSelectedId,
  onChangeOtherExpanded,
  onOpenIntervalInDayView,
}: ReportSankeySectionProps) {
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const detailHeadingId = `${baseId}-detail`;

  const otherToggleBtnRef = useRef<HTMLButtonElement>(null);
  const [showTableInChartMode, setShowTableInChartMode] = useState(false);
  const [canvasUnavailable, setCanvasUnavailable] = useState(() => !isCanvas2dAvailable());
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const rangeLabel = formatRangeRootLabel(preset);
  const sankey = useMemo(
    () =>
      buildReportSankeyFlow({
        rangeLabel,
        intervals: report.intervals,
        byCategory: report.byCategory,
        categories: report.categories,
        expandedOther: otherExpanded,
      }),
    [rangeLabel, report.intervals, report.byCategory, report.categories, otherExpanded],
  );

  const intervalById = useMemo(
    () => new Map(report.intervals.map((item) => [item.id, item])),
    [report.intervals],
  );

  const activeSelection = useMemo(
    () => resolveSankeySelection(sankey.nodes, sankey.links, selectedId),
    [sankey, selectedId],
  );

  const activeIntervals = useMemo(() => {
    if (activeSelection === null) {
      return [];
    }
    const ids =
      activeSelection.kind === "link"
        ? activeSelection.link.intervalIds
        : activeSelection.node.intervalIds;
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

  function handleToggleOther(nextExpanded: boolean, restoreFocusToHeaderToggle = false): void {
    onChangeOtherExpanded(nextExpanded);
    // Clear selections tied to nodes/links that disappear across Other expand/collapse so no stale ID lingers
    if (selectedId !== null) {
      if (nextExpanded && selectedId.includes(SANKEY_OTHER_TOOL_NODE_ID)) {
        onChangeSelectedId(null);
      } else if (!nextExpanded) {
        const nextModel = buildReportSankeyFlow({
          rangeLabel,
          intervals: report.intervals,
          byCategory: report.byCategory,
          categories: report.categories,
          expandedOther: false,
        });
        if (resolveSankeySelection(nextModel.nodes, nextModel.links, selectedId) === null) {
          onChangeSelectedId(null);
        }
      }
    }
    if (restoreFocusToHeaderToggle) {
      queueMicrotask(() => otherToggleBtnRef.current?.focus());
    }
  }

  const selectionTitle =
    activeSelection === null
      ? ""
      : activeSelection.kind === "link"
        ? activeSelection.link.sourceId === SANKEY_ROOT_NODE_ID
          ? `${activeSelection.link.sourceLabel} → ${activeSelection.link.targetLabel}`
          : `${sankey.rangeLabel} → ${activeSelection.link.sourceLabel} → ${activeSelection.link.targetLabel}`
        : activeSelection.node.kind === "category"
          ? `${sankey.rangeLabel} → ${activeSelection.node.label}`
          : `Tool path: ${activeSelection.node.label}`;

  return (
    <section
      id="flow"
      className={styles.sectionPanel}
      aria-labelledby={headingId}
      data-testid="report-sankey-section"
    >
      <div className={styles.sectionHeader}>
        <div>
          <h2 id={headingId} className={styles.sectionTitle}>
            How did time divide across categories and tools?
          </h2>
          <p className={styles.metaText} data-testid="sankey-meta">
            {basisLabel} · {formatDurationMs(sankey.totalActiveMs)} flowing through{" "}
            {String(sankey.categoryNodes.length)}{" "}
            {sankey.categoryNodes.length === 1 ? "category" : "categories"} to{" "}
            {String(sankey.toolNodes.length)}{" "}
            {sankey.toolNodes.length === 1 ? "tool node" : "tool nodes"}
            {sankey.groupedToolCount > 0
              ? ` (${String(sankey.groupedToolCount)} tail tools grouped in Other)`
              : ""}
          </p>
        </div>

        <div className={styles.controlsGroup}>
          {sankey.canToggleOther && (
            <button
              ref={otherToggleBtnRef}
              type="button"
              className={styles.secondaryButton}
              aria-expanded={sankey.otherExpanded}
              onClick={() => handleToggleOther(!sankey.otherExpanded)}
            >
              {sankey.otherExpanded
                ? "Collapse Other flows"
                : `Expand Other (${String(sankey.groupedToolCount)} tools)`}
            </button>
          )}
          {showChart && !canvasUnavailable && sankey.nodes.length > 0 && (
            <button
              type="button"
              className={styles.secondaryButton}
              aria-expanded={showTableInChartMode}
              onClick={() => setShowTableInChartMode((current) => !current)}
            >
              {showTableInChartMode ? "Hide flow table" : "Show flow table"}
            </button>
          )}
        </div>
      </div>

      {sankey.nodes.length === 0 ? (
        <div className={styles.emptyState} data-testid="sankey-empty-state">
          No active category-to-tool flows match this report range and filter.
        </div>
      ) : (
        <>
          <div
            className={styles.treemapCategoryBar}
            role="group"
            aria-label="Highlight a Sankey path"
            data-testid="sankey-path-pills"
          >
            <button
              type="button"
              className={styles.treemapCategoryPill}
              aria-pressed={activeSelection === null}
              onClick={() => onChangeSelectedId(null)}
            >
              <span>All flows</span>
              <span className={styles.metaText}>{formatDurationMs(sankey.totalActiveMs)}</span>
            </button>

            {sankey.categoryNodes.map((catNode) => {
              const isSelected = selectedId === catNode.id;
              return (
                <button
                  key={catNode.id}
                  type="button"
                  className={styles.treemapCategoryPill}
                  aria-pressed={isSelected}
                  onMouseEnter={() => setHoveredId(catNode.id)}
                  onMouseLeave={() => setHoveredId((cur) => (cur === catNode.id ? null : cur))}
                  onFocus={() => setHoveredId(catNode.id)}
                  onBlur={() => setHoveredId((cur) => (cur === catNode.id ? null : cur))}
                  onClick={() => onChangeSelectedId(isSelected ? null : catNode.id)}
                >
                  <span
                    className={styles.swatch}
                    style={
                      {
                        "--row-tone": `var(${colorVarForCategoryColor(catNode.categoryId, catNode.color)})`,
                      } as CSSProperties
                    }
                    aria-hidden="true"
                  />
                  <span>{catNode.label}</span>
                  <span className={styles.metaText}>
                    {formatDurationMs(catNode.durationMs)} ({String(catNode.shareOfTotalPercent)}%)
                  </span>
                </button>
              );
            })}

            {sankey.toolNodes.map((toolNode) => {
              const isSelected = selectedId === toolNode.id;
              return (
                <button
                  key={toolNode.id}
                  type="button"
                  className={styles.treemapCategoryPill}
                  aria-pressed={isSelected}
                  onMouseEnter={() => setHoveredId(toolNode.id)}
                  onMouseLeave={() => setHoveredId((cur) => (cur === toolNode.id ? null : cur))}
                  onFocus={() => setHoveredId(toolNode.id)}
                  onBlur={() => setHoveredId((cur) => (cur === toolNode.id ? null : cur))}
                  onClick={() => onChangeSelectedId(isSelected ? null : toolNode.id)}
                >
                  <span>{toolNode.label}</span>
                  <span className={styles.metaText}>
                    {formatDurationMs(toolNode.durationMs)} ({String(toolNode.shareOfTotalPercent)}
                    %)
                  </span>
                </button>
              );
            })}
          </div>

          {showChart && (
            <Suspense
              fallback={
                <p className={`${styles.loadingChart} ${styles.sankeyCanvasHost}`} role="status">
                  Loading Sankey flow diagram…
                </p>
              }
            >
              <LazyEChartsSankeyFlow
                ariaLabel={`Sankey flow diagram from ${sankey.rangeLabel} through ${String(sankey.categoryNodes.length)} categories to ${String(sankey.toolNodes.length)} tools totaling ${formatDurationMs(sankey.totalActiveMs)} (${basisLabel}).`}
                model={sankey}
                selectedId={selectedId}
                hoveredId={hoveredId}
                onSelectId={onChangeSelectedId}
                onRenderFailed={() => setCanvasUnavailable(true)}
              />
            </Suspense>
          )}

          {activeSelection !== null && (
            <div
              className={styles.heatmapDetailBox}
              role="region"
              aria-labelledby={detailHeadingId}
              data-testid="sankey-selection-detail"
            >
              <div className={styles.sectionHeader}>
                <div>
                  <h3 id={detailHeadingId} className={styles.detailHeading}>
                    {selectionTitle}
                  </h3>
                  <p className={styles.metaText}>
                    {activeSelection.kind === "link" &&
                    activeSelection.link.sourceId !== SANKEY_ROOT_NODE_ID
                      ? `${formatDurationMs(activeSelection.link.durationMs)} · ${String(activeSelection.link.shareOfCategoryPercent)}% of ${activeSelection.link.categoryName} · ${String(activeSelection.link.shareOfTotalPercent)}% of filtered active (${String(activeIntervals.length)} ${activeIntervals.length === 1 ? "interval" : "intervals"})`
                      : `${formatDurationMs(activeSelection.kind === "link" ? activeSelection.link.durationMs : activeSelection.node.durationMs)} · ${String(activeSelection.kind === "link" ? activeSelection.link.shareOfTotalPercent : activeSelection.node.shareOfTotalPercent)}% of filtered active (${String(activeIntervals.length)} ${activeIntervals.length === 1 ? "interval" : "intervals"})`}
                  </p>
                </div>
                <div className={styles.controlsGroup}>
                  {activeSelection.kind === "node" &&
                    activeSelection.node.kind === "other" &&
                    sankey.canToggleOther && (
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() => handleToggleOther(true, true)}
                      >
                        Expand all {String(activeSelection.node.groupedCount)} tools
                      </button>
                    )}
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => onChangeSelectedId(null)}
                  >
                    Clear path
                  </button>
                </div>
              </div>

              {activeSelection.kind === "node" && activeSelection.node.groupedTools.length > 0 && (
                <div className={styles.cellCategoryList} data-testid="sankey-grouped-tools-list">
                  {activeSelection.node.groupedTools.map((gt) => (
                    <span key={gt.attributionKey} className={styles.heatmapLegendItem}>
                      <ToolIcon
                        label={gt.label}
                        kind={gt.attributionKey.startsWith("site:") ? "site" : "app"}
                        size="compact"
                      />
                      <strong>{gt.label}</strong>
                      <span className={styles.metaText}>
                        {formatDurationMs(gt.durationMs)} ({String(gt.shareOfTotalPercent)}%)
                      </span>
                    </span>
                  ))}
                </div>
              )}

              <ReportIntervalsTable
                pageKey={`sankey:${selectedId}`}
                ariaLabel={`Supporting intervals for ${selectionTitle}`}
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
                aria-label="Accessible Sankey flow table"
                data-testid="sankey-accessible-table"
              >
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">Tool / Flow</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Duration</th>
                    <th scope="col">% of category</th>
                    <th scope="col">% of total</th>
                    <th scope="col">Path</th>
                  </tr>
                </thead>
                <tbody>
                  {sankey.categoryToToolLinks.map((link) => {
                    const isSelected = selectedId === link.id;
                    return (
                      <tr
                        key={link.id}
                        data-selected={isSelected}
                        onMouseEnter={() => setHoveredId(link.id)}
                        onMouseLeave={() => setHoveredId((cur) => (cur === link.id ? null : cur))}
                      >
                        <td className={styles.wrapCell}>
                          <span className={styles.labelCell}>
                            <span
                              className={styles.swatch}
                              style={
                                {
                                  "--row-tone": `var(${colorVarForCategoryColor(link.categoryId, link.categoryColor)})`,
                                } as CSSProperties
                              }
                              aria-hidden="true"
                            />
                            <span>{link.categoryName}</span>
                          </span>
                        </td>
                        <td className={styles.wrapCell}>
                          <strong>{link.targetLabel}</strong>
                          {link.viaApps.length > 0 && (
                            <div className={styles.metaText}>via {link.viaApps.join(", ")}</div>
                          )}
                        </td>
                        <td>
                          <span className={styles.kindTag}>
                            {link.attributionKind === "grouped"
                              ? "Grouped"
                              : link.attributionKind !== null
                                ? formatAttributionKindBadge(link.attributionKind)
                                : "Flow"}
                          </span>
                        </td>
                        <td>{formatDurationMs(link.durationMs)}</td>
                        <td>{String(link.shareOfCategoryPercent)}%</td>
                        <td>{String(link.shareOfTotalPercent)}%</td>
                        <td>
                          <button
                            type="button"
                            className={styles.compactButton}
                            aria-pressed={isSelected}
                            onFocus={() => setHoveredId(link.id)}
                            onBlur={() =>
                              setHoveredId((cur) => (cur === link.id ? null : cur))
                            }
                            onClick={() => onChangeSelectedId(isSelected ? null : link.id)}
                          >
                            {isSelected ? "Clear path" : "Trace path"}
                          </button>
                        </td>
                      </tr>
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
