import { lazy, Suspense, useId, useMemo, useState, type CSSProperties } from "react";
import type { ReportSummaryResponseV1 } from "../../contracts/index.ts";
import {
  buildCategoryDistribution,
  formatDurationMs,
  type CategoryDistributionSlice,
} from "../../domain/index.ts";
import { colorVarForCategoryColor } from "./echartsTheme.ts";
import styles from "./ReportsWorkspace.module.css";

const LazyEChartsDistributionRing = lazy(() => import("./EChartsDistributionRing.tsx"));

export interface CategoryDistributionRingProps {
  readonly report: ReportSummaryResponseV1;
  readonly showChart: boolean;
  readonly otherExpanded: boolean;
  readonly onExploreTools: (() => void) | undefined;
  readonly selectedCategoryKey: string | null;
  readonly onChangeOtherExpanded: (expanded: boolean) => void;
  readonly onSelectCategory: (categoryId: string | null, label: string, key: string) => void;
}

export function CategoryDistributionRing({
  report,
  showChart,
  otherExpanded,
  selectedCategoryKey,
  onExploreTools,
  onChangeOtherExpanded,
  onSelectCategory,
}: CategoryDistributionRingProps) {
  const headingId = useId();
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);

  const slices = useMemo(
    () =>
      buildCategoryDistribution(report.byCategory, report.totals.filteredActiveMs, {
        maxVisible: 6,
        expanded: otherExpanded,
      }),
    [report.byCategory, report.totals.filteredActiveMs, otherExpanded],
  );

  const canToggleOther = report.byCategory.length > 7;
  const totalLabel = formatDurationMs(report.totals.filteredActiveMs);
  const basisLabel = report.basis === "edited" ? "Edited" : "Observed";

  function handleActivateSlice(slice: CategoryDistributionSlice): void {
    if (slice.isOther) {
      onChangeOtherExpanded(true);
      return;
    }
    onSelectCategory(slice.categoryId, slice.name, slice.key);
  }

  return (
    <section
      id="distribution"
      className={styles.sectionPanel}
      aria-labelledby={headingId}
      data-testid="category-distribution-section"
    >
      <div className={styles.sectionHeader}>
        <div>
          <h2 id={headingId} className={styles.sectionTitle}>
            Where did time go?
          </h2>
          <p className={styles.metaText}>
            Category distribution across {totalLabel} of {basisLabel.toLowerCase()} active time.
            Percentages are computed from exact milliseconds before rounding; Unknown coverage is
            shown separately in coverage.
          </p>
        </div>

        {onExploreTools && (
          <div className={styles.controlsGroup}>
            <span className={styles.metaText}>No categories assigned in this selection.</span>
            <button type="button" className={styles.secondaryButton} onClick={onExploreTools}>View apps and sites</button>
          </div>
        )}
        {canToggleOther && (
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => onChangeOtherExpanded(!otherExpanded)}
          >
            {otherExpanded
              ? "Group remaining into Other"
              : `Expand Other (${String(report.byCategory.length - 6)} more)`}
          </button>
        )}
      </div>

      {report.totals.filteredActiveMs === 0 ? (
        <div className={styles.emptyState} data-testid="distribution-empty-state">
          No active category time recorded for this range and filter selection.
        </div>
      ) : (
        <div
          className={showChart ? styles.distributionLayout : styles.distributionTableOnly}
        >
          {showChart && (
            <Suspense
              fallback={
                <p className={`${styles.loadingChart} ${styles.ringStage}`} role="status">
                  Loading distribution ring…
                </p>
              }
            >
              <LazyEChartsDistributionRing
                ariaLabel={`Category distribution donut ring totaling ${totalLabel} in ${basisLabel} view.`}
                slices={slices}
                totalDurationLabel={totalLabel}
                basisLabel={basisLabel}
                highlightedKey={highlightedKey}
                selectedKey={selectedCategoryKey}
                onSelectSlice={handleActivateSlice}
              />
            </Suspense>
          )}

          <div className={styles.distributionLegendWrap}>
            <table
              className={styles.reportTable}
              aria-label="Ranked category distribution legend"
              data-testid="category-distribution-legend"
            >
              <thead>
                <tr>
                  <th scope="col">Category</th>
                  <th scope="col">Duration</th>
                  <th scope="col">Share</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {slices.map((slice) => {
                  const colorVar = slice.isOther
                    ? "--ds-category-unassigned"
                    : colorVarForCategoryColor(slice.categoryId, slice.color);
                  const isSelected = !slice.isOther && selectedCategoryKey === slice.key;
                  return (
                    <tr
                      key={slice.key}
                      data-selected={isSelected}
                      onMouseEnter={() => setHighlightedKey(slice.key)}
                      onMouseLeave={() =>
                        setHighlightedKey((current) => (current === slice.key ? null : current))
                      }
                    >
                      <td>
                        <span className={styles.labelCell}>
                          <span
                            className={styles.swatch}
                            style={{ "--row-tone": `var(${colorVar})` } as CSSProperties}
                            aria-hidden="true"
                          />
                          <strong>{slice.name}</strong>
                          {slice.isOther && <span className={styles.kindTag}>Grouped</span>}
                          {!slice.isOther && slice.categoryId === null && (
                            <span className={styles.kindTag}>Unassigned</span>
                          )}
                        </span>
                      </td>
                      <td>{formatDurationMs(slice.durationMs)}</td>
                      <td>{String(slice.percent)}%</td>
                      <td>
                        <button
                          type="button"
                          className={styles.compactButton}
                          aria-pressed={isSelected}
                          onFocus={() => setHighlightedKey(slice.key)}
                          onBlur={() =>
                            setHighlightedKey((current) =>
                              current === slice.key ? null : current,
                            )
                          }
                          onClick={() => handleActivateSlice(slice)}
                        >
                          {slice.isOther
                            ? "Expand Other"
                            : isSelected
                              ? "Hide intervals"
                              : "Inspect intervals"}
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
    </section>
  );
}
