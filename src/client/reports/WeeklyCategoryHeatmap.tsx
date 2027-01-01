import { lazy, Suspense, useId, useMemo, useState, type CSSProperties } from "react";
import type {
  CategoryV1,
  ProjectV1,
  ReportSourceIntervalV1,
  ReportSummaryResponseV1,
} from "../../contracts/index.ts";
import {
  computeCategoryHeatmap,
  formatDurationMs,
  formatShortLocalDateLabel,
  type HeatmapBinMinutes,
  type HeatmapCell,
} from "../../domain/index.ts";
import { colorVarForCategoryColor } from "./echartsTheme.ts";
import { ReportIntervalsTable } from "./ReportIntervalsTable.tsx";
import styles from "./ReportsWorkspace.module.css";

const LazyEChartsCategoryHeatmap = lazy(() => import("./EChartsCategoryHeatmap.tsx"));

export interface WeeklyCategoryHeatmapProps {
  readonly report: ReportSummaryResponseV1;
  readonly showChart: boolean;
  readonly projectMap: ReadonlyMap<string, ProjectV1>;
  readonly categoryMap: ReadonlyMap<string, CategoryV1>;
  readonly binMinutes: HeatmapBinMinutes;
  readonly selectedCellKey: string | null;
  readonly onChangeBinMinutes: (next: HeatmapBinMinutes) => void;
  readonly onChangeSelectedCellKey: (cellKey: string | null) => void;
  readonly onOpenIntervalInDayView: (interval: ReportSourceIntervalV1) => void;
}

export function WeeklyCategoryHeatmap({
  report,
  showChart,
  projectMap,
  categoryMap,
  binMinutes,
  selectedCellKey,
  onChangeBinMinutes,
  onChangeSelectedCellKey,
  onOpenIntervalInDayView,
}: WeeklyCategoryHeatmapProps) {
  const headingId = useId();
  const detailHeadingId = useId();

  const [highlightedCellKey, setHighlightedCellKey] = useState<string | null>(null);
  const [showTableInChartMode, setShowTableInChartMode] = useState(false);

  const heatmap = useMemo(
    () =>
      computeCategoryHeatmap({
        reportingTimeZone: report.reportingTimeZone,
        rangeStart: report.range.start,
        rangeEnd: report.range.end,
        byDay: report.byDay,
        intervals: report.intervals,
        ...(report.coverageSpans !== undefined ? { coverageSpans: report.coverageSpans } : {}),
        incompleteRanges: report.incompleteRanges,
        categories: report.categories,
        binMinutes,
      }),
    [
      report.reportingTimeZone,
      report.range.start,
      report.range.end,
      report.byDay,
      report.intervals,
      report.coverageSpans,
      report.incompleteRanges,
      report.categories,
      binMinutes,
    ],
  );

  const intervalById = useMemo(
    () => new Map(report.intervals.map((item) => [item.id, item])),
    [report.intervals],
  );

  const activeCell = useMemo<HeatmapCell | null>(() => {
    if (selectedCellKey === null) {
      return null;
    }
    const found = heatmap.cells.find((cell) => cell.cellKey === selectedCellKey);
    return found !== undefined && found.status !== "empty" ? found : null;
  }, [heatmap.cells, selectedCellKey]);

  const activeCellIntervals = useMemo(() => {
    if (activeCell === null) {
      return [];
    }
    const resolved: ReportSourceIntervalV1[] = [];
    for (const id of activeCell.intervalIds) {
      const interval = intervalById.get(id);
      if (interval !== undefined) {
        resolved.push(interval);
      }
    }
    return resolved;
  }, [activeCell, intervalById]);

  const showAccessibleTable = !showChart || showTableInChartMode;

  function handleChangeBinMinutes(next: HeatmapBinMinutes): void {
    onChangeBinMinutes(next);
    onChangeSelectedCellKey(null);
    setHighlightedCellKey(null);
  }

  return (
    <section
      id="patterns"
      className={styles.sectionPanel}
      aria-labelledby={headingId}
      data-testid="weekly-category-heatmap-section"
    >
      <div className={styles.sectionHeader}>
        <div>
          <h2 id={headingId} className={styles.sectionTitle}>
            When did each kind of work happen?
          </h2>
          <p className={styles.metaText} data-testid="heatmap-bin-meta">
            Bin size: {String(binMinutes)} minutes ({binMinutes === 60 ? "1 hour" : "half-hour"}) ·{" "}
            {report.reportingTimeZone} ·{" "}
            {heatmap.mixedCellCount > 0
              ? `${String(heatmap.mixedCellCount)} mixed-category ${heatmap.mixedCellCount === 1 ? "cell" : "cells"} marked with +`
              : "Dominant category color per bin"}
          </p>
        </div>

        <div className={styles.controlsGroup}>
          <div className={styles.modeSwitch} role="group" aria-label="Heatmap bin size">
            <button
              type="button"
              aria-pressed={binMinutes === 60}
              onClick={() => handleChangeBinMinutes(60)}
            >
              60m bins
            </button>
            <button
              type="button"
              aria-pressed={binMinutes === 30}
              onClick={() => handleChangeBinMinutes(30)}
            >
              30m bins
            </button>
          </div>

          {showChart && (
            <button
              type="button"
              className={styles.secondaryButton}
              aria-expanded={showTableInChartMode}
              onClick={() => setShowTableInChartMode((current) => !current)}
            >
              {showTableInChartMode ? "Hide time-bin table" : "Show time-bin table"}
            </button>
          )}
        </div>
      </div>

      <div className={styles.heatmapLegendRow} aria-label="Heatmap key">
        {report.byCategory.map((cat) => (
          <span key={cat.filterValue} className={styles.heatmapLegendItem}>
            <span
              className={styles.swatch}
              style={
                {
                  "--row-tone": `var(${colorVarForCategoryColor(cat.categoryId, cat.color)})`,
                } as CSSProperties
              }
              aria-hidden="true"
            />
            <span>{cat.archived ? `${cat.name} (Archived)` : cat.name}</span>
          </span>
        ))}
        <span className={styles.heatmapLegendItem}>
          <span className={styles.mixedGlyph} aria-hidden="true">
            +
          </span>
          <span>Mixed categories</span>
        </span>
        <span className={styles.heatmapLegendItem}>
          <span className={styles.unknownSwatch} aria-hidden="true" />
          <span>Unknown coverage</span>
        </span>
        <span className={styles.heatmapLegendItem}>
          <span className={styles.idleSwatch} aria-hidden="true" />
          <span>Idle</span>
        </span>
      </div>

      {heatmap.populatedCells.length === 0 ? (
        <div className={styles.emptyState} data-testid="heatmap-empty-state">
          No active, idle, or unknown intervals recorded across this range.
        </div>
      ) : (
        <>
          {showChart && (
            <Suspense
              fallback={
                <p className={`${styles.loadingChart} ${styles.heatmapCanvasHost}`} role="status">
                  Loading weekly category heatmap…
                </p>
              }
            >
              <LazyEChartsCategoryHeatmap
                ariaLabel={`Weekly category heatmap in ${String(binMinutes)}-minute bins across ${String(heatmap.days.length)} days in ${report.reportingTimeZone}.`}
                model={heatmap}
                highlightedCellKey={highlightedCellKey}
                selectedCellKey={activeCell?.cellKey ?? null}
                onSelectCell={(cell) =>
                  onChangeSelectedCellKey(selectedCellKey === cell.cellKey ? null : cell.cellKey)
                }
              />
            </Suspense>
          )}

          {activeCell !== null && (
            <div
              className={styles.heatmapDetailBox}
              role="region"
              aria-labelledby={detailHeadingId}
              data-testid="heatmap-cell-detail"
            >
              <div className={styles.sectionHeader}>
                <div>
                  <h3 id={detailHeadingId} className={styles.detailHeading}>
                    {formatShortLocalDateLabel(activeCell.localDate, report.reportingTimeZone)} ·{" "}
                    {activeCell.rangeLabel} ({String(binMinutes)}m bin)
                  </h3>
                  <p className={styles.metaText}>
                    Active {formatDurationMs(activeCell.activeMs)} · Idle{" "}
                    {formatDurationMs(activeCell.idleMs)} · Unknown{" "}
                    {formatDurationMs(activeCell.unknownMs)}
                    {activeCell.dstRepeated
                      ? ` · Repeated DST ${binMinutes === 60 ? "hour" : "time bin"} (${formatDurationMs(activeCell.binDurationMs)} capacity)`
                      : ""}
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => onChangeSelectedCellKey(null)}
                >
                  Close bin details
                </button>
              </div>

              {activeCell.categories.length > 0 && (
                <div className={styles.cellCategoryList} data-testid="heatmap-cell-categories">
                  {activeCell.isMixed && (
                    <span className={styles.kindTag}>
                      Mixed cell ({String(activeCell.categories.length)} categories)
                    </span>
                  )}
                  {activeCell.categories.map((cat) => (
                    <span
                      key={cat.categoryId ?? "__unassigned__"}
                      className={styles.heatmapLegendItem}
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
                      <strong>{cat.archived ? `${cat.name} (Archived)` : cat.name}</strong>
                      <span className={styles.metaText}>
                        {formatDurationMs(cat.durationMs)} ({String(cat.cellPercent)}%)
                      </span>
                    </span>
                  ))}
                </div>
              )}

              {activeCellIntervals.length > 0 ? (
                <ReportIntervalsTable
                  pageKey={`heatmap:${binMinutes}:${activeCell.cellKey}`}
                  ariaLabel={`Supporting intervals inside ${activeCell.rangeLabel}`}
                  intervals={activeCellIntervals}
                  reportingTimeZone={report.reportingTimeZone}
                  projectMap={projectMap}
                  categoryMap={categoryMap}
                  includeDatePrefix={false}
                  onOpenIntervalInDayView={onOpenIntervalInDayView}
                />
              ) : (
                <p className={styles.metaText}>
                  No filtered active intervals fall inside this bin (only coverage status recorded).
                </p>
              )}
            </div>
          )}

          {showAccessibleTable && (
            <div className={styles.tableScroll}>
              <table
                className={styles.reportTable}
                aria-label={`Accessible ${String(binMinutes)}-minute heatmap time-bin table`}
                data-testid="heatmap-accessible-table"
              >
                <thead>
                  <tr>
                    <th scope="col">Day</th>
                    <th scope="col">Time bin</th>
                    <th scope="col">Categories</th>
                    <th scope="col">Active</th>
                    <th scope="col">Coverage</th>
                    <th scope="col">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {heatmap.populatedCells.map((cell) => {
                    const isSelected = activeCell?.cellKey === cell.cellKey;
                    const categorySummary =
                      cell.categories.length > 0
                        ? cell.categories
                            .map((cat) => `${cat.name} ${formatDurationMs(cat.durationMs)}`)
                            .join(", ")
                        : cell.status === "unknown"
                          ? "Unknown coverage"
                          : "Idle";
                    const coverageParts: string[] = [];
                    if (cell.idleMs > 0) {
                      coverageParts.push(`Idle ${formatDurationMs(cell.idleMs)}`);
                    }
                    if (cell.unknownMs > 0) {
                      coverageParts.push(`Unknown ${formatDurationMs(cell.unknownMs)}`);
                    }
                    return (
                      <tr
                        key={cell.cellKey}
                        data-selected={isSelected}
                        onMouseEnter={() => setHighlightedCellKey(cell.cellKey)}
                        onMouseLeave={() =>
                          setHighlightedCellKey((current) =>
                            current === cell.cellKey ? null : current,
                          )
                        }
                      >
                        <td>{formatShortLocalDateLabel(cell.localDate, report.reportingTimeZone)}</td>
                        <td>{cell.rangeLabel}</td>
                        <td>
                          <span className={styles.labelCell}>
                            {cell.dominantCategory !== null ? (
                              <span
                                className={styles.swatch}
                                style={
                                  {
                                    "--row-tone": `var(${colorVarForCategoryColor(cell.dominantCategory.categoryId, cell.dominantCategory.color)})`,
                                  } as CSSProperties
                                }
                                aria-hidden="true"
                              />
                            ) : cell.status === "unknown" ? (
                              <span className={styles.unknownSwatch} aria-hidden="true" />
                            ) : (
                              <span className={styles.idleSwatch} aria-hidden="true" />
                            )}
                            <span>{categorySummary}</span>
                            {cell.isMixed && <span className={styles.kindTag}>Mixed</span>}
                          </span>
                        </td>
                        <td>{formatDurationMs(cell.activeMs)}</td>
                        <td className={styles.metaText}>
                          {coverageParts.length > 0 ? coverageParts.join(" · ") : "Active only"}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={styles.compactButton}
                            aria-pressed={isSelected}
                            onFocus={() => setHighlightedCellKey(cell.cellKey)}
                            onBlur={() =>
                              setHighlightedCellKey((current) =>
                                current === cell.cellKey ? null : current,
                              )
                            }
                            onClick={() =>
                              onChangeSelectedCellKey(
                                selectedCellKey === cell.cellKey ? null : cell.cellKey,
                              )
                            }
                          >
                            {isSelected ? "Hide bin" : "Inspect bin"}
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
