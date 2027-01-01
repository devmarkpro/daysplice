import { usePhoneLayout } from "../ui/usePhoneLayout.ts";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import { ToolIconStack, type ToolIconStackItem } from "../ui/ToolIconStack.tsx";
import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import {
  ROLLUP_MAX_SAFE_YEAR,
  ROLLUP_MIN_SAFE_YEAR,
  type OrganizationColorV1,
  type RollupDayBucketV1,
  type RollupGranularityV1,
  type RollupSummaryResponseV1,
} from "../../contracts/index.ts";
import {
  formatDurationMs,
  formatLocalMonthLabel,
  formatShortLocalDateLabel,
  groupDenseReportItems,
  type DurationAxisScale,
  type MonthLegendItem,
  type RollupColorBy,
  type StackedRollupSegment,
} from "../../domain/index.ts";
import { getOrganizationToneVar } from "../day-review/organizationColors.ts";
import styles from "./HorizonRollupFoundation.module.css";

export function segmentColorVar(segment: {
  readonly isUnassigned: boolean;
  readonly color: OrganizationColorV1;
}): string {
  return segment.isUnassigned ? "var(--ds-category-unassigned)" : getOrganizationToneVar(segment.color);
}

export function HorizonStackedStrip({
  segments,
  intensityRatio,
}: {
  readonly segments: readonly StackedRollupSegment[];
  readonly intensityRatio: number;
}) {
  const widthPct = segments.length > 0 ? Math.min(100, intensityRatio * 100) : 0;
  return (
    <div className={styles.stackedBarTrack} aria-hidden="true">
      {segments.length > 0 && (
        <div className={styles.stackedBarFill} style={{ width: `${String(widthPct)}%` }}>
          {segments.map((segment) => (
            <span
              key={segment.key}
              className={styles.stackedSegment}
              style={{
                flexGrow: segment.durationMs,
                backgroundColor: segmentColorVar(segment),
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function HorizonSegmentList({
  title,
  kind,
  segments,
  maxItems,
}: {
  readonly title?: string;
  readonly kind: RollupColorBy;
  readonly segments: readonly StackedRollupSegment[];
  readonly maxItems?: number;
}) {
  const visible = maxItems !== undefined ? segments.slice(0, maxItems) : segments;
  const swatchClass = kind === "category" ? styles.categoryDot : styles.projectSquare;
  return (
    <div>
      {title !== undefined && <h4 className={styles.segmentListTitle}>{title}</h4>}
      <ul className={styles.segmentList}>
        {visible.map((seg) => (
          <li key={seg.key} className={styles.segmentListItem}>
            <span className={styles.nameCell}>
              <span
                className={swatchClass}
                style={{ backgroundColor: segmentColorVar(seg) }}
                aria-hidden="true"
              />
              <span>{seg.name}</span>
            </span>
            <span>
              {formatDurationMs(seg.durationMs)} ({String(seg.percent)}%)
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HorizonColorLegend({
  legend,
  colorBy,
  showCoverageGapKey,
}: {
  readonly legend: readonly MonthLegendItem[];
  readonly colorBy: RollupColorBy;
  readonly showCoverageGapKey: boolean;
}) {
  if (legend.length === 0 && !showCoverageGapKey) {
    return null;
  }
  const swatchClass = colorBy === "category" ? styles.categoryDot : styles.projectSquare;
  return (
    <div className={styles.colorLegend} aria-label="Trend color legend">
      {legend.map((item) => (
        <span key={item.key} className={styles.legendItem}>
          <span
            className={swatchClass}
            style={{ backgroundColor: segmentColorVar(item) }}
            aria-hidden="true"
          />
          <span>
            {item.name} ({formatDurationMs(item.durationMs)})
          </span>
        </span>
      ))}
      {showCoverageGapKey && (
        <span className={styles.legendItem}>
          <span className={styles.legendHatchSwatch} aria-hidden="true" />
          <span>Partial / unknown coverage</span>
        </span>
      )}
    </div>
  );
}

export function parseSafeFourDigitYear(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d{4}$/.test(trimmed)) {
    return null;
  }
  const year = Number(trimmed);
  if (year < ROLLUP_MIN_SAFE_YEAR || year > ROLLUP_MAX_SAFE_YEAR) {
    return null;
  }
  return year;
}

export function HorizonPresentationSwitches({
  labelPrefix,
  visualLabel,
  colorBy,
  displayMode,
  onChangeColorBy,
  onChangeDisplayMode,
}: {
  readonly labelPrefix: string;
  readonly visualLabel: string;
  readonly colorBy: RollupColorBy;
  readonly displayMode: "visual" | "table";
  readonly onChangeColorBy: (colorBy: RollupColorBy) => void;
  readonly onChangeDisplayMode: (mode: "visual" | "table") => void;
}) {
  return (
    <div className={styles.controlsSwitchGroup}>
      <div className={styles.modeSwitch} role="group" aria-label={`${labelPrefix} color key`}>
        {(["category", "project"] as const).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={colorBy === key}
            onClick={() => onChangeColorBy(key)}
          >
            {key === "category" ? "Category" : "Project"}
          </button>
        ))}
      </div>

      <div className={styles.modeSwitch} role="group" aria-label={`${labelPrefix} display mode`}>
        <button
          type="button"
          aria-pressed={displayMode === "visual"}
          onClick={() => onChangeDisplayMode("visual")}
        >
          {visualLabel}
        </button>
        <button
          type="button"
          aria-pressed={displayMode === "table"}
          onClick={() => onChangeDisplayMode("table")}
        >
          Table only
        </button>
      </div>
    </div>
  );
}

export function formatSignedDurationDelta(deltaMs: number): string {
  if (deltaMs === 0) return "0m";
  const prefix = deltaMs > 0 ? "+" : "−";
  return `${prefix}${formatDurationMs(Math.abs(deltaMs))}`;
}

export interface StackedBarChartItem {
  readonly key: string;
  readonly tickLabel: string;
  readonly isMajorTick: boolean;
  readonly filteredActiveMs: number;
  readonly hasCoverageGap: boolean;
  readonly segments: readonly StackedRollupSegment[];
  readonly ariaLabel: string;
  readonly testId: string;
}

export function HorizonStackedBarChart({
  items,
  axis,
  selectedKey,
  onSelectKey,
  groupLabel,
  dense = false,
  scrollableDense = false,
}: {
  readonly items: readonly StackedBarChartItem[];
  readonly axis: DurationAxisScale;
  readonly selectedKey: string | null;
  readonly onSelectKey: (key: string) => void;
  readonly groupLabel: string;
  readonly dense?: boolean;
  readonly scrollableDense?: boolean;
}) {
  const barRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  function selectAndFocus(key: string): void {
    onSelectKey(key);
    barRefs.current.get(key)?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, idx: number): void {
    if (items.length === 0) return;
    let targetKey: string | null;
    if (event.key === "ArrowRight") {
      targetKey = items[Math.min(items.length - 1, idx + 1)]?.key ?? null;
    } else if (event.key === "ArrowLeft") {
      targetKey = items[Math.max(0, idx - 1)]?.key ?? null;
    } else if (event.key === "Home") {
      targetKey = items[0]?.key ?? null;
    } else if (event.key === "End") {
      targetKey = items[items.length - 1]?.key ?? null;
    } else {
      return;
    }
    if (targetKey !== null) {
      event.preventDefault();
      selectAndFocus(targetKey);
    }
  }

  const colTemplate = `repeat(${String(Math.max(1, items.length))}, minmax(0, 1fr))`;
  const scrollVarStyle = scrollableDense
    ? ({ "--ds-chart-bar-count": String(Math.max(1, items.length)) } as CSSProperties)
    : undefined;

  return (
    <div className={styles.sharedChartWrap}>
      <div className={styles.sharedChartYAxis} aria-hidden="true">
        {[...axis.ticksMs].reverse().map((tickMs) => (
          <span key={tickMs}>{tickMs === 0 ? "0m" : formatDurationMs(tickMs)}</span>
        ))}
      </div>
      <div className={styles.sharedChartPlotArea}>
        <div
          className={styles.sharedChartGridLines}
          data-scrollable-dense={scrollableDense ? "true" : "false"}
          style={scrollVarStyle}
        >
          <div
            className={styles.sharedChartBarsGrid}
            data-dense={dense ? "true" : "false"}
            style={{ gridTemplateColumns: colTemplate }}
            role="group"
            aria-label={groupLabel}
          >
            {items.map((item, idx) => {
              const isSelected = item.key === selectedKey;
              const heightPct =
                item.filteredActiveMs > 0
                  ? Math.min(100, (item.filteredActiveMs / axis.axisMaxMs) * 100)
                  : 0;
              return (
                <button
                  key={item.key}
                  ref={(node) => {
                    if (node !== null) {
                      barRefs.current.set(item.key, node);
                    } else {
                      barRefs.current.delete(item.key);
                    }
                  }}
                  type="button"
                  className={styles.sharedBarButton}
                  data-testid={item.testId}
                  data-selected={isSelected ? "true" : "false"}
                  aria-pressed={isSelected}
                  aria-label={item.ariaLabel}
                  tabIndex={isSelected || (selectedKey === null && idx === 0) ? 0 : -1}
                  onClick={() => onSelectKey(item.key)}
                  onKeyDown={(event) => handleKeyDown(event, idx)}
                >
                  {item.hasCoverageGap && (
                    <span
                      className={styles.sharedCoverageCap}
                      style={{
                        bottom: `calc(${String(heightPct)}% + var(--ds-space-half))`,
                      }}
                      aria-hidden="true"
                    />
                  )}
                  {item.filteredActiveMs > 0 && (
                    <span
                      className={styles.sharedStackColumn}
                      style={{ height: `${String(heightPct)}%` }}
                      aria-hidden="true"
                    >
                      {item.segments.map((seg) => (
                        <span
                          key={seg.key}
                          className={styles.sharedStackSegment}
                          style={{
                            flexGrow: seg.durationMs,
                            backgroundColor: segmentColorVar(seg),
                          }}
                        />
                      ))}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div
          className={styles.sharedChartXAxis}
          data-dense={dense ? "true" : "false"}
          data-scrollable-dense={scrollableDense ? "true" : "false"}
          style={{
            gridTemplateColumns: colTemplate,
            ...scrollVarStyle,
          }}
          aria-hidden="true"
        >
          {items.map((item) => {
            const isSelected = item.key === selectedKey;
            return (
              <span
                key={item.key}
                className={`${styles.sharedChartXTick}${
                  !item.isMajorTick ? ` ${styles.sharedChartXTickMinor}` : ""
                }${isSelected ? ` ${styles.sharedChartXTickSelected}` : ""}`}
              >
                {item.tickLabel}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function HorizonPeriodTableSection({
  sectionLabel,
  groupAriaLabel,
  tabs,
  activeTab,
  onChangeTab,
  rollup,
  onOpenDay,
  onOpenWeek,
  onOpenMonth,
}: {
  readonly sectionLabel: string;
  readonly groupAriaLabel: string;
  readonly tabs: readonly RollupGranularityV1[];
  readonly activeTab: RollupGranularityV1;
  readonly onChangeTab: (tab: RollupGranularityV1) => void;
  readonly rollup: RollupSummaryResponseV1;
  readonly onOpenDay: (localDate: string) => void;
  readonly onOpenWeek: (localDate: string) => void;
  readonly onOpenMonth: (monthKey: string) => void;
}) {
  return (
    <section className={styles.sectionCard} aria-label={sectionLabel}>
      <div className={styles.sectionHeader}>
        <div>
          <h2 className={styles.sectionTitle}>
            {activeTab === "month"
              ? "Monthly totals"
              : activeTab === "week"
                ? "Weekly totals"
                : "Daily totals"}
          </h2>
          <p className={styles.metaText}>
            Accessible tabular summary reconciling every{" "}
            {activeTab === "month"
              ? "calendar month"
              : activeTab === "week"
                ? "clipped ISO week"
                : "local calendar day"}{" "}
            in this horizon.
          </p>
        </div>
        <div className={styles.modeSwitch} role="group" aria-label={groupAriaLabel}>
          {tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={activeTab === tab}
              onClick={() => onChangeTab(tab)}
            >
              {tab === "month" ? "Monthly" : tab === "week" ? "Weekly" : "Daily"}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.tableWrap}>
        {activeTab === "month" ? (
          <HorizonGroupedPeriodTable
            tableLabel="Monthly rollup summary"
            periodColumnLabel="Month"
            rows={buildMonthlyTableRows(rollup, onOpenMonth)}
          />
        ) : activeTab === "week" ? (
          <HorizonGroupedPeriodTable
            tableLabel="Weekly rollup summary"
            periodColumnLabel="Week"
            rows={buildWeeklyTableRows(rollup, onOpenWeek)}
          />
        ) : (
          <HorizonDailyTable
            days={rollup.byDay}
            reportingTimeZone={rollup.reportingTimeZone}
            onOpenDay={onOpenDay}
          />
        )}
      </div>
    </section>
  );
}

export function formatCoverageGapLabel(params: {
  readonly partialDays: number;
  readonly missingWatcherDays: number;
  readonly unknownMs: number;
}): string | null {
  if (params.partialDays > 0) {
    return `${String(params.partialDays)} partial`;
  }
  if (params.missingWatcherDays > 0) {
    return `${String(params.missingWatcherDays)} no watcher`;
  }
  if (params.unknownMs > 0) {
    return `${formatDurationMs(params.unknownMs)} unknown`;
  }
  return null;
}

export function HorizonInspectorMetricsAndBreakdowns({
  basis,
  filteredActiveMs,
  idleMs,
  unknownMs,
  manualEntryMs,
  hiddenMs,
  categorySegments,
  projectSegments,
}: {
  readonly basis: "edited" | "observed";
  readonly filteredActiveMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly manualEntryMs: number;
  readonly hiddenMs: number;
  readonly categorySegments: readonly StackedRollupSegment[];
  readonly projectSegments: readonly StackedRollupSegment[];
}) {
  return (
    <>
      <div className={styles.inspectorMetrics}>
        <div className={styles.inspectorMetric}>
          <span className={styles.inspectorMetricLabel}>Active</span>
          <strong className={styles.inspectorMetricValue}>
            {formatDurationMs(filteredActiveMs)}
          </strong>
        </div>
        <div className={styles.inspectorMetric}>
          <span className={styles.inspectorMetricLabel}>Idle</span>
          <strong className={styles.inspectorMetricValue}>{formatDurationMs(idleMs)}</strong>
        </div>
        <div className={styles.inspectorMetric}>
          <span className={styles.inspectorMetricLabel}>Unknown</span>
          <strong className={styles.inspectorMetricValue}>{formatDurationMs(unknownMs)}</strong>
        </div>
        {basis === "edited" && manualEntryMs > 0 && (
          <div className={styles.inspectorMetric}>
            <span className={styles.inspectorMetricLabel}>Manual</span>
            <strong className={styles.inspectorMetricValue}>
              {formatDurationMs(manualEntryMs)}
            </strong>
          </div>
        )}
        {basis === "edited" && hiddenMs > 0 && (
          <div className={styles.inspectorMetric}>
            <span className={styles.inspectorMetricLabel}>Hidden</span>
            <strong className={styles.inspectorMetricValue}>{formatDurationMs(hiddenMs)}</strong>
          </div>
        )}
      </div>

      {filteredActiveMs > 0 && (
        <div className={styles.inspectorBreakdowns}>
          <HorizonSegmentList title="Categories" kind="category" segments={categorySegments} />
          <HorizonSegmentList title="Projects" kind="project" segments={projectSegments} />
        </div>
      )}
    </>
  );
}

export function formatCoverageStateLabel(
  state: "complete" | "partial" | "empty" | "missing-watcher",
): string {
  switch (state) {
    case "complete":
      return "Complete";
    case "partial":
      return "Partial";
    case "empty":
      return "Empty";
    case "missing-watcher":
      return "No window watcher";
  }
}

export function HorizonCoverageBanner({
  rollup,
  onRetry,
}: {
  readonly rollup: RollupSummaryResponseV1;
  readonly onRetry: () => void;
}) {
  const showBanner =
    rollup.truncated ||
    rollup.coverage.partialDays > 0 ||
    rollup.coverage.missingWatcherDays > 0 ||
    rollup.state === "missing-watcher" ||
    (rollup.webIncompleteRanges?.length ?? 0) > 0 ||
    rollup.coverage.emptyDays > 0;

  if (!showBanner) {
    return null;
  }

  return (
    <div className={styles.coverageBanner} role="status" data-testid="rollup-coverage-banner">
      <div>
        <strong>Coverage summary:</strong> {String(rollup.coverage.completeDays)} complete ·{" "}
        {String(rollup.coverage.emptyDays)} empty
        {rollup.coverage.partialDays > 0
          ? ` · ${String(rollup.coverage.partialDays)} partial${
              rollup.coverage.incompleteRangeCount > 0
                ? ` (${String(rollup.coverage.incompleteRangeCount)} incomplete read ${
                    rollup.coverage.incompleteRangeCount === 1 ? "range" : "ranges"
                  })`
                : ""
            }`
          : ""}
        {rollup.coverage.missingWatcherDays > 0
          ? ` · ${String(rollup.coverage.missingWatcherDays)} missing window watcher`
          : ""}
        {rollup.coverage.webIncompleteRangeCount > 0
          ? ` · ${String(rollup.coverage.webIncompleteRangeCount)} partial website attribution ${
              rollup.coverage.webIncompleteRangeCount === 1 ? "range" : "ranges"
            }`
          : ""}
        .
      </div>
      {rollup.truncated && (
        <button type="button" className={styles.compactButton} onClick={onRetry}>
          Retry incomplete reads
        </button>
      )}
    </div>
  );
}

export function HorizonSummaryStrip({
  rollup,
  extraActiveMeta,
}: {
  readonly rollup: RollupSummaryResponseV1;
  readonly extraActiveMeta?: string | null;
}) {
  const phone = usePhoneLayout();
  return (
    <section className={styles.summaryGrid} aria-label="Horizon rollup totals">
      <div className={`${styles.summaryCard} ${styles.summaryCardPrimary}`}>
        <div className={styles.summaryLabelRow}>
          <span className={styles.summaryLabel}>
            {rollup.filter.projectId !== null || rollup.filter.categoryId !== null
              ? "Filtered active"
              : "Total active"}
          </span>
          <span className={styles.basisPill} data-testid="rollup-basis-pill">
            {rollup.basis === "edited" ? "Edited" : "Observed"}
          </span>
        </div>
        <strong className={styles.summaryValue} data-testid="rollup-filtered-active-total">
          {formatDurationMs(rollup.totals.filteredActiveMs)}
        </strong>
        <span className={styles.metaText}>
          {String(rollup.coverage.activeDays)} of {String(rollup.coverage.totalDays)} active{" "}
          {rollup.coverage.totalDays === 1 ? "day" : "days"}
          {rollup.basis === "edited" && rollup.totals.manualEntryMs > 0
            ? ` · ${formatDurationMs(rollup.totals.manualEntryMs)} manual`
            : ""}
          {extraActiveMeta ? ` · ${extraActiveMeta}` : ""}
        </span>
      </div>

      {!phone && <HorizonCoverageMetrics rollup={rollup} />}
    </section>
  );
}

export function HorizonCoverageMetrics({ rollup }: { readonly rollup: RollupSummaryResponseV1 }) {
  return (
    <>
      <div className={styles.summaryCard}>
        <span className={styles.summaryLabel}>Unassigned active</span>
        <strong className={styles.summaryValue} data-testid="rollup-unassigned-total">
          {formatDurationMs(rollup.totals.unassignedAnyMs)}
        </strong>
        <span className={styles.metaText}>
          Missing project ({formatDurationMs(rollup.totals.unassignedProjectMs)}) or category (
          {formatDurationMs(rollup.totals.unassignedCategoryMs)})
        </span>
      </div>

      <div className={styles.summaryCard}>
        <span className={styles.summaryLabel}>Unattributed active</span>
        <strong className={styles.summaryValue} data-testid="rollup-unattributed-total">
          {formatDurationMs(rollup.totals.unattributedMs)}
        </strong>
        <span className={styles.metaText}>Manual entries or spans without app/site</span>
      </div>

      <div className={styles.summaryCard}>
        <span className={styles.summaryLabel}>Idle</span>
        <strong className={styles.summaryValue} data-testid="rollup-idle-total">
          {formatDurationMs(rollup.totals.idleMs)}
        </strong>
        <span className={styles.metaText}>Confirmed AFK time</span>
      </div>

      <div className={`${styles.summaryCard} ${styles.summaryCardUnknown}`}>
        <span className={styles.summaryLabel}>Unknown coverage</span>
        <strong className={styles.summaryValue} data-testid="rollup-unknown-total">
          {formatDurationMs(rollup.totals.unknownMs)}
        </strong>
        <span className={styles.metaText}>
          Missing or unconfirmed watcher coverage
          {rollup.basis === "edited" && rollup.totals.hiddenMs > 0
            ? ` · ${formatDurationMs(rollup.totals.hiddenMs)} hidden`
            : ""}
        </span>
      </div>
    </>
  );
}

export function HorizonDailyTable({
  days,
  reportingTimeZone,
  onOpenDay,
}: {
  readonly days: readonly RollupDayBucketV1[];
  readonly reportingTimeZone: string;
  readonly onOpenDay: (localDate: string) => void;
}) {
  return (
    <table className={styles.dataTable} aria-label="Daily rollup summary">
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col" className={styles.numericCell}>
            Active
          </th>
          <th scope="col" className={styles.numericCell}>
            Share
          </th>
          <th scope="col" className={styles.numericCell}>
            Idle
          </th>
          <th scope="col" className={styles.numericCell}>
            Unknown
          </th>
          <th scope="col">Coverage</th>
          <th scope="col">Drill down</th>
        </tr>
      </thead>
      <tbody>
        {days.map((row) => (
          <tr key={row.localDate}>
            <th scope="row">
              {formatShortLocalDateLabel(row.localDate, reportingTimeZone)} ({row.localDate})
            </th>
            <td className={styles.numericCell}>{formatDurationMs(row.filteredActiveMs)}</td>
            <td className={styles.numericCell}>{String(row.percent)}%</td>
            <td className={styles.numericCell}>{formatDurationMs(row.idleMs)}</td>
            <td className={styles.numericCell}>{formatDurationMs(row.unknownMs)}</td>
            <td>
              <span className={styles.statusBadge} data-coverage={row.coverageState}>
                {formatCoverageStateLabel(row.coverageState)}
              </span>
            </td>
            <td>
              <button
                type="button"
                className={styles.compactButton}
                aria-label={`Open day ${row.localDate}`}
                onClick={() => onOpenDay(row.localDate)}
              >
                Open day
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface GroupedPeriodRow {
  readonly key: string;
  readonly primaryLabel: string;
  readonly spanText: string;
  readonly filteredActiveMs: number;
  readonly percent: number;
  readonly activeDaysText: string;
  readonly actionText: string;
  readonly actionAriaLabel: string;
  readonly onOpen: () => void;
}

export function HorizonGroupedPeriodTable({
  tableLabel,
  periodColumnLabel,
  rows,
}: {
  readonly tableLabel: string;
  readonly periodColumnLabel: string;
  readonly rows: readonly GroupedPeriodRow[];
}) {
  return (
    <table className={styles.dataTable} aria-label={tableLabel}>
      <thead>
        <tr>
          <th scope="col">{periodColumnLabel}</th>
          <th scope="col">Span</th>
          <th scope="col" className={styles.numericCell}>
            Active
          </th>
          <th scope="col" className={styles.numericCell}>
            Share
          </th>
          <th scope="col" className={styles.numericCell}>
            Active days
          </th>
          <th scope="col">Drill down</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <th scope="row">{row.primaryLabel}</th>
            <td>{row.spanText}</td>
            <td className={styles.numericCell}>{formatDurationMs(row.filteredActiveMs)}</td>
            <td className={styles.numericCell}>{String(row.percent)}%</td>
            <td className={styles.numericCell}>{row.activeDaysText}</td>
            <td>
              <button
                type="button"
                className={styles.compactButton}
                aria-label={row.actionAriaLabel}
                onClick={row.onOpen}
              >
                {row.actionText}
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function buildWeeklyTableRows(
  rollup: RollupSummaryResponseV1,
  onOpenWeek: (localDate: string) => void,
): GroupedPeriodRow[] {
  return rollup.byWeek.map((row) => {
    const gap = formatCoverageGapLabel(row);
    return {
      key: row.weekKey,
      primaryLabel: row.weekKey,
      spanText: `${row.clippedStartDate} – ${row.clippedEndDate}${gap !== null ? ` (${gap})` : ""}`,
      filteredActiveMs: row.filteredActiveMs,
      percent: row.percent,
      activeDaysText: `${String(row.activeDays)} / ${String(row.dayCount)}`,
      actionText: "Open week",
      actionAriaLabel: `Open week ${row.weekKey} (${row.clippedStartDate} to ${row.clippedEndDate})`,
      onOpen: () => onOpenWeek(row.clippedStartDate),
    };
  });
}

export function buildMonthlyTableRows(
  rollup: RollupSummaryResponseV1,
  onOpenMonth: (monthKey: string) => void,
): GroupedPeriodRow[] {
  return rollup.byMonth.map((row) => {
    const monthLabel = formatLocalMonthLabel(row.monthKey, rollup.reportingTimeZone);
    const gap = formatCoverageGapLabel(row);
    return {
      key: row.monthKey,
      primaryLabel: monthLabel,
      spanText: `${row.clippedStartDate} – ${row.clippedEndDate}${gap !== null ? ` (${gap})` : ""}`,
      filteredActiveMs: row.filteredActiveMs,
      percent: row.percent,
      activeDaysText: `${String(row.activeDays)} / ${String(row.dayCount)}`,
      actionText: "Open month",
      actionAriaLabel: `Open month ${monthLabel}`,
      onOpen: () => onOpenMonth(row.monthKey),
    };
  });
}

interface OrgBreakdownCardProps {
  readonly title: string;
  readonly columnLabel: string;
  readonly sectionLabel: string;
  readonly tableLabel: string;
  readonly swatchClass: string | undefined;
  readonly rows: readonly {
    readonly filterValue: string;
    readonly name: string;
    readonly color: OrganizationColorV1;
    readonly durationMs: number;
    readonly shareRatio: number;
    readonly percent: number;
    readonly activeDays: number;
  }[];
}

function OrgBreakdownCard({
  title,
  columnLabel,
  sectionLabel,
  tableLabel,
  swatchClass,
  rows,
}: OrgBreakdownCardProps) {
  return (
    <section className={styles.sectionCard} aria-label={sectionLabel}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      {rows.length === 0 ? (
        <p className={styles.metaText}>No matching active time in this horizon.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.dataTable} aria-label={tableLabel}>
            <thead>
              <tr>
                <th scope="col">{columnLabel}</th>
                <th scope="col" className={styles.numericCell}>
                  Duration
                </th>
                <th scope="col" className={styles.numericCell}>
                  Share
                </th>
                <th scope="col" className={styles.numericCell}>
                  Days
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.filterValue}>
                  <th scope="row">
                    <div className={styles.nameCellStack}>
                      <span className={styles.nameCell}>
                        <span
                          className={swatchClass}
                          style={{ backgroundColor: getOrganizationToneVar(row.color) }}
                          aria-hidden="true"
                        />
                        <span>{row.name}</span>
                      </span>
                      <span className={styles.shareBarTrack} aria-hidden="true">
                        <span
                          className={styles.shareBarFill}
                          style={{
                            width: `${String(Math.max(4, Math.round(row.shareRatio * 100)))}%`,
                            backgroundColor: getOrganizationToneVar(row.color),
                          }}
                        />
                      </span>
                    </div>
                  </th>
                  <td className={styles.numericCell}>{formatDurationMs(row.durationMs)}</td>
                  <td className={styles.numericCell}>{String(row.percent)}%</td>
                  <td className={styles.numericCell}>{String(row.activeDays)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function HorizonBreakdownSection({
  rollup,
  scope,
}: {
  readonly rollup: RollupSummaryResponseV1;
  readonly scope: string;
}) {
  const [expandedOtherScope, setExpandedOtherScope] = useState<string | null>(null);
  const [showTailNoteScope, setShowTailNoteScope] = useState<string | null>(null);

  const otherRowsExpanded = expandedOtherScope === scope;
  const showTailNote = showTailNoteScope === scope;

  const groupedAttributions = groupDenseReportItems(
    rollup.byAttribution,
    rollup.totals.filteredActiveMs,
    { maxVisible: 10, expanded: otherRowsExpanded },
  );

  return (
    <div className={styles.breakdownGrid}>
      <OrgBreakdownCard
        title="Categories"
        columnLabel="Category"
        sectionLabel="Categories breakdown"
        tableLabel="Rollup categories"
        swatchClass={styles.categoryDot}
        rows={rollup.byCategory}
      />
      <OrgBreakdownCard
        title="Projects"
        columnLabel="Project"
        sectionLabel="Projects breakdown"
        tableLabel="Rollup projects"
        swatchClass={styles.projectSquare}
        rows={rollup.byProject}
      />

      <section className={styles.sectionCard} aria-label="Top apps and sites">
        <h2 className={styles.sectionTitle}>Apps &amp; sites</h2>
        {rollup.byAttribution.length === 0 ? (
          <p className={styles.metaText}>No matching active time in this horizon.</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.dataTable} aria-label="Rollup apps and sites">
              <thead>
                <tr>
                  <th scope="col">App or site</th>
                  <th scope="col" className={styles.numericCell}>
                    Duration
                  </th>
                  <th scope="col" className={styles.numericCell}>
                    Share
                  </th>
                  <th scope="col" className={styles.numericCell}>
                    Days
                  </th>
                </tr>
              </thead>
              <tbody>
                {groupedAttributions.map((entry) => {
                  if (entry.isOther) {
                    const visibleKeys = new Set(
                      groupedAttributions
                        .filter((item) => !item.isOther && item.item !== null)
                        .map((item) => item.key),
                    );
                    const hiddenStackItems: ToolIconStackItem[] = rollup.byAttribution
                      .filter(
                        (row) => !visibleKeys.has(row.key) && row.kind !== "unattributed",
                      )
                      .map((row) => ({
                        key: row.key,
                        label: row.label,
                        kind: row.kind === "site" ? "site" : "app",
                      }));
                    return (
                      <tr key={entry.key}>
                        <td>
                          <span className={styles.nameCell}>
                            {hiddenStackItems.length > 0 && (
                              <ToolIconStack items={hiddenStackItems} />
                            )}
                            <button
                              type="button"
                              className={styles.compactButton}
                              aria-expanded={false}
                              onClick={() => setExpandedOtherScope(scope)}
                            >
                              Expand {entry.label}
                            </button>
                          </span>
                        </td>
                        <td className={styles.numericCell}>{formatDurationMs(entry.durationMs)}</td>
                        <td className={styles.numericCell}>{String(entry.percent)}%</td>
                        <td className={styles.numericCell}>—</td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={entry.key}>
                      <td>
                        <span className={styles.nameCell}>
                          {entry.item !== null && entry.item.kind !== "unattributed" && (
                            <ToolIcon
                              label={entry.label}
                              kind={entry.item.kind === "site" ? "site" : "app"}
                              size="compact"
                            />
                          )}
                          <span>{entry.label}</span>
                          {entry.item !== null &&
                          entry.item.kind === "site" &&
                          entry.item.viaApps.length > 0 ? (
                            <span className={styles.metaText}>
                              via {entry.item.viaApps.join(", ")}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td className={styles.numericCell}>{formatDurationMs(entry.durationMs)}</td>
                      <td className={styles.numericCell}>{String(entry.percent)}%</td>
                      <td className={styles.numericCell}>
                        {entry.item !== null ? String(entry.item.activeDays) : "—"}
                      </td>
                    </tr>
                  );
                })}
                {otherRowsExpanded && rollup.byAttribution.length > 11 && (
                  <tr>
                    <td colSpan={4}>
                      <button
                        type="button"
                        className={styles.compactButton}
                        aria-expanded={true}
                        onClick={() => setExpandedOtherScope(null)}
                      >
                        Collapse extra tools
                      </button>
                    </td>
                  </tr>
                )}
                {rollup.otherAttribution.itemCount > 0 && (
                  <>
                    <tr>
                      <td>
                        <button
                          type="button"
                          className={styles.compactButton}
                          aria-expanded={showTailNote}
                          onClick={() => setShowTailNoteScope(showTailNote ? null : scope)}
                        >
                          Other beyond top {String(rollup.byAttribution.length)} (
                          {String(rollup.otherAttribution.itemCount)} tools)
                        </button>
                      </td>
                      <td className={styles.numericCell}>
                        {formatDurationMs(rollup.otherAttribution.durationMs)}
                      </td>
                      <td className={styles.numericCell}>
                        {String(rollup.otherAttribution.percent)}%
                      </td>
                      <td className={styles.numericCell}>—</td>
                    </tr>
                    {showTailNote && (
                      <tr>
                        <td colSpan={4} className={styles.metaText}>
                          Long-range rollups keep the top {String(rollup.byAttribution.length)}{" "}
                          ranked apps and sites (plus Unattributed) to keep multi-month payloads
                          fast. Drill down into a Week or Day above to inspect the remaining{" "}
                          {String(rollup.otherAttribution.itemCount)} lower-duration tools.
                        </td>
                      </tr>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
