import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { RollupGranularityV1, RollupSummaryResponseV1 } from "../../contracts/index.ts";
import {
  buildYearViewModel,
  formatDurationMs,
  formatLocalDateLabel,
  formatLocalMonthLabel,
  type RollupColorBy,
  type YearHeatmapDayCell,
  type YearMonthColumnModel,
} from "../../domain/index.ts";
import baseStyles from "./HorizonRollupFoundation.module.css";
import {
  HorizonBreakdownSection,
  HorizonColorLegend,
  HorizonCoverageBanner,
  HorizonInspectorMetricsAndBreakdowns,
  HorizonPeriodTableSection,
  HorizonPresentationSwitches,
  HorizonStackedBarChart,
  HorizonStackedStrip,
  HorizonSummaryStrip,
  formatCoverageGapLabel,
  formatCoverageStateLabel,
  formatSignedDurationDelta,
  parseSafeFourDigitYear,
  type StackedBarChartItem,
} from "./HorizonRollupShared.tsx";
import styles from "./YearHorizonView.module.css";

export type YearDisplayMode = "visual" | "table";
export type YearTableTab = RollupGranularityV1;

export interface YearHorizonViewProps {
  readonly rollup: RollupSummaryResponseV1;
  readonly colorBy: RollupColorBy;
  readonly displayMode: YearDisplayMode;
  readonly tableTab: YearTableTab;
  readonly onChangeColorBy: (colorBy: RollupColorBy) => void;
  readonly onChangeDisplayMode: (mode: YearDisplayMode) => void;
  readonly onChangeTableTab: (tab: YearTableTab) => void;
  readonly onRetry: () => void;
  readonly onOpenDay: (localDate: string) => void;
  readonly onOpenWeek: (localDate: string) => void;
  readonly onOpenMonth: (monthKey: string) => void;
  readonly onOpenQuarter: (quarterKey: string) => void;
  readonly onOpenYear: (yearKey: string) => void;
}

export function YearHorizonView({
  rollup,
  colorBy,
  displayMode,
  tableTab,
  onChangeColorBy,
  onChangeDisplayMode,
  onChangeTableTab,
  onRetry,
  onOpenDay,
  onOpenWeek,
  onOpenMonth,
  onOpenQuarter,
  onOpenYear,
}: YearHorizonViewProps) {
  const [selectedMonthState, setSelectedMonthState] = useState<{
    readonly scope: string;
    readonly monthKey: string;
  } | null>(null);
  const [selectedDayState, setSelectedDayState] = useState<{
    readonly scope: string;
    readonly localDate: string;
  } | null>(null);
  const [yearDraftState, setYearDraftState] = useState<{
    readonly syncedKey: string;
    readonly value: string;
  } | null>(null);
  const heatmapRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const yearKey =
    rollup.query.horizon === "year" ? rollup.query.year : rollup.range.startDate.slice(0, 4);

  const scope = `year:${yearKey}:${rollup.basis}:${rollup.filter.projectId ?? ""}:${rollup.filter.categoryId ?? ""}`;

  const model = useMemo(
    () =>
      buildYearViewModel({
        yearKey,
        colorBy,
        byDay: rollup.byDay,
        byMonth: rollup.byMonth,
        categories: rollup.categories,
        projects: rollup.projects,
      }),
    [yearKey, colorBy, rollup.byDay, rollup.byMonth, rollup.categories, rollup.projects],
  );

  const yearDraft =
    yearDraftState !== null && yearDraftState.syncedKey === yearKey
      ? yearDraftState.value
      : yearKey;

  function commitYearDraft(): void {
    const parsed = parseSafeFourDigitYear(yearDraft);
    if (parsed === null) {
      setYearDraftState(null);
      return;
    }
    const normalized = String(parsed).padStart(4, "0");
    if (normalized !== yearKey) {
      onOpenYear(normalized);
    }
  }

  const defaultMonthKey = model.busiestMonth?.monthKey ?? model.months[0]?.monthKey ?? null;
  const selectedMonthKey =
    selectedMonthState !== null &&
    selectedMonthState.scope === scope &&
    model.months.some((m) => m.monthKey === selectedMonthState.monthKey)
      ? selectedMonthState.monthKey
      : defaultMonthKey;

  const selectedMonth: YearMonthColumnModel | null =
    selectedMonthKey !== null
      ? (model.months.find((m) => m.monthKey === selectedMonthKey) ?? null)
      : null;

  const defaultDayDate = model.peakDay?.localDate ?? model.heatmapDays[0]?.localDate ?? null;
  const selectedHeatmapDate =
    selectedDayState !== null &&
    selectedDayState.scope === scope &&
    model.heatmapDays.some((d) => d.localDate === selectedDayState.localDate)
      ? selectedDayState.localDate
      : defaultDayDate;

  const selectedHeatmapDay: YearHeatmapDayCell | null =
    selectedHeatmapDate !== null
      ? (model.heatmapDays.find((d) => d.localDate === selectedHeatmapDate) ?? null)
      : null;

  const heatmapIndexByDate = useMemo(
    () => new Map(model.heatmapDays.map((day, idx) => [day.localDate, idx])),
    [model.heatmapDays],
  );

  function selectHeatmapDay(localDate: string, focusCell = false): void {
    setSelectedDayState({ scope, localDate });
    if (focusCell) {
      heatmapRefs.current.get(localDate)?.focus();
    }
  }

  function handleHeatmapKeyDown(event: KeyboardEvent<HTMLButtonElement>, dayIdx: number): void {
    const days = model.heatmapDays;
    if (days.length === 0) return;
    let targetDate: string | null;
    if (event.key === "ArrowDown") {
      targetDate = days[Math.min(days.length - 1, dayIdx + 1)]?.localDate ?? null;
    } else if (event.key === "ArrowUp") {
      targetDate = days[Math.max(0, dayIdx - 1)]?.localDate ?? null;
    } else if (event.key === "ArrowRight") {
      targetDate = days[Math.min(days.length - 1, dayIdx + 7)]?.localDate ?? null;
    } else if (event.key === "ArrowLeft") {
      targetDate = days[Math.max(0, dayIdx - 7)]?.localDate ?? null;
    } else if (event.key === "Home") {
      targetDate = days[0]?.localDate ?? null;
    } else if (event.key === "End") {
      targetDate = days[days.length - 1]?.localDate ?? null;
    } else {
      return;
    }
    if (targetDate !== null) {
      event.preventDefault();
      selectHeatmapDay(targetDate, true);
    }
  }

  const monthChartItems: StackedBarChartItem[] = model.months.map((month, idx) => {
    const monthLabel = formatLocalMonthLabel(month.monthKey, rollup.reportingTimeZone);
    const topSeg = month.dominantSegment;
    return {
      key: month.monthKey,
      tickLabel: month.shortLabel,
      isMajorTick: idx % 2 === 0,
      filteredActiveMs: month.filteredActiveMs,
      hasCoverageGap: month.hasCoverageGap,
      segments: month.segments,
      testId: `year-month-bar-${month.monthKey}`,
      ariaLabel: `${monthLabel}: ${
        month.filteredActiveMs > 0
          ? `${formatDurationMs(month.filteredActiveMs)} active${
              topSeg !== null ? `, top ${topSeg.name}` : ""
            }`
          : "no active time"
      }${month.hasCoverageGap ? ", partial or unknown coverage" : ""}`,
    };
  });

  const hasMonthlyGap = model.months.some((m) => m.hasCoverageGap);
  const hasHeatmapGap = model.heatmapDays.some((d) => d.hasCoverageGap);
  const activeMetaParts: string[] = [];
  if (model.averageActiveMonthMs !== null) {
    activeMetaParts.push(`Avg ${formatDurationMs(model.averageActiveMonthMs)}/active month`);
  }
  if (model.longestActiveStreakDays > 0) {
    activeMetaParts.push(`Longest streak ${String(model.longestActiveStreakDays)}d`);
  }
  const extraActiveMeta = activeMetaParts.length > 0 ? activeMetaParts.join(" · ") : null;

  const colCount = model.heatmapColumns.length;
  const colTemplate = `repeat(${String(Math.max(1, colCount))}, var(--ds-year-heatmap-cell))`;
  const markerByColumn = new Map(model.monthMarkers.map((m) => [m.columnIndex, m.shortLabel]));

  return (
    <>
      <div className={baseStyles.controlsPanel}>
        <div className={baseStyles.controlsRow}>
          <div className={baseStyles.controlsMetaGroup}>
            <p className={baseStyles.metaText}>
              {rollup.range.startDate} to {rollup.range.endDate} · {String(rollup.range.dayCount)}{" "}
              days · {rollup.reportingTimeZone}
            </p>
            <form
              className={baseStyles.pickerForm}
              onSubmit={(event) => {
                event.preventDefault();
                commitYearDraft();
              }}
            >
              <label className={baseStyles.pickerLabel}>
                <span>Year</span>
                <input
                  type="text"
                  inputMode="numeric"
                  className={baseStyles.yearInput}
                  aria-label="Jump to year"
                  value={yearDraft}
                  onChange={(event) =>
                    setYearDraftState({ syncedKey: yearKey, value: event.target.value })
                  }
                />
              </label>
              <button type="submit" className={baseStyles.compactButton}>
                Go
              </button>
            </form>
            {model.isLeapYear && (
              <span className={baseStyles.dstChip} data-testid="year-leap-chip">
                366-day leap year
              </span>
            )}
            {model.dstTransitionDays.length > 0 && (
              <span className={baseStyles.dstChip} data-testid="year-dst-chip">
                {String(model.dstTransitionDays.length)} DST{" "}
                {model.dstTransitionDays.length === 1 ? "day" : "days"} (
                {model.dstTransitionDays.map((d) => `${String(d.hours)}h`).join(" / ")})
              </span>
            )}
          </div>

          <HorizonPresentationSwitches
            labelPrefix="Year"
            visualLabel="Charts + table"
            colorBy={colorBy}
            displayMode={displayMode}
            onChangeColorBy={onChangeColorBy}
            onChangeDisplayMode={onChangeDisplayMode}
          />
        </div>
      </div>

      <HorizonCoverageBanner rollup={rollup} onRetry={onRetry} />
      <HorizonSummaryStrip rollup={rollup} extraActiveMeta={extraActiveMeta} />

      {displayMode === "visual" && (
        <>
          <section
            className={baseStyles.sectionCard}
            aria-label="Four-quarter overview"
            data-testid="year-quarters-section"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>Quarterly pace</h2>
                <p className={baseStyles.metaText}>
                  Four calendar quarters across {yearKey} with quarter-over-quarter change and
                  direct Quarter drill-down.
                </p>
              </div>
              {(model.busiestQuarter !== null || model.busiestMonth !== null) && (
                <div className={baseStyles.rhythmPills}>
                  {model.busiestQuarter !== null && (
                    <span className={baseStyles.rhythmStat}>
                      <span>Busiest quarter:</span>
                      <strong>
                        {model.busiestQuarter.quarterKey} (
                        {formatDurationMs(model.busiestQuarter.filteredActiveMs)})
                      </strong>
                    </span>
                  )}
                  {model.busiestMonth !== null && (
                    <span className={baseStyles.rhythmStat}>
                      <span>Busiest month:</span>
                      <strong>
                        {formatLocalMonthLabel(
                          model.busiestMonth.monthKey,
                          rollup.reportingTimeZone,
                        )}{" "}
                        ({formatDurationMs(model.busiestMonth.filteredActiveMs)})
                      </strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className={styles.quartersGrid}>
              {model.quarters.map((q) => {
                const gapLabel = formatCoverageGapLabel(q);
                const qoqText =
                  q.deltaFromPrevQuarterMs === null
                    ? null
                    : `${formatSignedDurationDelta(q.deltaFromPrevQuarterMs)}${
                        q.deltaFromPrevQuarterPercent !== null
                          ? ` (${q.deltaFromPrevQuarterPercent > 0 ? "+" : ""}${String(
                              q.deltaFromPrevQuarterPercent,
                            )}%)`
                          : ""
                      } vs Q${String(q.quarter - 1)}`;

                return (
                  <article
                    key={q.quarterKey}
                    className={baseStyles.periodCard}
                    data-testid={`year-quarter-card-${q.quarterKey}`}
                    data-busiest={q.isBusiestQuarter ? "true" : "false"}
                    data-coverage-gap={q.hasCoverageGap ? "true" : "false"}
                  >
                    <div className={baseStyles.periodCardTop}>
                      <div>
                        <h3 className={baseStyles.periodCardTitle}>
                          {q.label} {yearKey}
                        </h3>
                        <p className={baseStyles.metaText}>
                          {q.startDate} – {q.endDate}
                        </p>
                      </div>
                      {gapLabel !== null && (
                        <span className={baseStyles.statusBadge} data-coverage="partial">
                          {gapLabel}
                        </span>
                      )}
                    </div>

                    <div className={baseStyles.periodCardValueRow}>
                      <strong className={styles.quarterCardTotal}>
                        {formatDurationMs(q.filteredActiveMs)}
                      </strong>
                      <span className={baseStyles.metaText}>{String(q.percent)}%</span>
                    </div>

                    {qoqText !== null && <span className={baseStyles.deltaChip}>{qoqText}</span>}

                    <HorizonStackedStrip
                      segments={q.segments}
                      intensityRatio={q.intensityRatio}
                    />

                    <div className={baseStyles.periodCardFooter}>
                      <span className={baseStyles.metaText}>
                        {String(q.activeDays)}/{String(q.dayCount)} active days
                      </span>
                      <button
                        type="button"
                        className={baseStyles.compactButton}
                        aria-label={`Open quarter ${q.quarterKey}`}
                        onClick={() => onOpenQuarter(q.quarterKey)}
                      >
                        Open quarter
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section
            className={baseStyles.sectionCard}
            aria-label="Twelve-month stacked trend"
            data-testid="year-monthly-trend-section"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>12-month trend</h2>
                <p className={baseStyles.metaText}>
                  Monthly active totals stacked by{" "}
                  {colorBy === "category" ? "category" : "project"}. Use arrow keys to inspect any
                  month and drill down.
                </p>
              </div>
              <span className={baseStyles.metaText}>
                Scale: <strong>0m – {formatDurationMs(model.monthlyAxis.axisMaxMs)}</strong>
              </span>
            </div>

            <HorizonColorLegend
              legend={model.legend}
              colorBy={colorBy}
              showCoverageGapKey={hasMonthlyGap}
            />

            <HorizonStackedBarChart
              groupLabel="Twelve-month active duration trend"
              items={monthChartItems}
              axis={model.monthlyAxis}
              selectedKey={selectedMonthKey}
              onSelectKey={(monthKey) => setSelectedMonthState({ scope, monthKey })}
            />

            {selectedMonth !== null && (
              <section
                className={baseStyles.inspectorPanel}
                aria-label="Selected month details"
                data-testid="year-month-inspector"
              >
                <div className={baseStyles.inspectorHeader}>
                  <div>
                    <div className={baseStyles.inspectorTitleRow}>
                      <h3 className={baseStyles.inspectorTitle}>
                        {formatLocalMonthLabel(selectedMonth.monthKey, rollup.reportingTimeZone)}
                      </h3>
                      <span className={baseStyles.basisPill}>
                        {rollup.basis === "edited" ? "Edited" : "Observed"}
                      </span>
                      {(() => {
                        const gapLabel = formatCoverageGapLabel(selectedMonth);
                        return gapLabel !== null ? (
                          <span className={baseStyles.statusBadge} data-coverage="partial">
                            {gapLabel}
                          </span>
                        ) : null;
                      })()}
                    </div>
                    <p className={baseStyles.metaText}>
                      {selectedMonth.clippedStartDate} – {selectedMonth.clippedEndDate} ·{" "}
                      {String(selectedMonth.activeDays)} / {String(selectedMonth.dayCount)} active
                      days · {String(selectedMonth.percent)}% of annual active time
                    </p>
                  </div>
                  <div className={baseStyles.inspectorActions}>
                    <button
                      type="button"
                      className={baseStyles.primaryActionButton}
                      onClick={() => onOpenMonth(selectedMonth.monthKey)}
                    >
                      Open month in Month view
                    </button>
                    <button
                      type="button"
                      className={baseStyles.compactButton}
                      onClick={() => onOpenQuarter(selectedMonth.quarterKey)}
                    >
                      Open {selectedMonth.quarterKey}
                    </button>
                    <button
                      type="button"
                      className={baseStyles.compactButton}
                      onClick={() => onOpenWeek(selectedMonth.clippedStartDate)}
                    >
                      Open first week
                    </button>
                  </div>
                </div>

                <HorizonInspectorMetricsAndBreakdowns
                  basis={rollup.basis}
                  filteredActiveMs={selectedMonth.filteredActiveMs}
                  idleMs={selectedMonth.idleMs}
                  unknownMs={selectedMonth.unknownMs}
                  manualEntryMs={selectedMonth.manualEntryMs}
                  hiddenMs={selectedMonth.hiddenMs}
                  categorySegments={selectedMonth.categorySegments}
                  projectSegments={selectedMonth.projectSegments}
                />
              </section>
            )}
          </section>

          <section
            className={baseStyles.sectionCard}
            aria-label="Annual activity heatmap"
            data-testid="year-heatmap-section"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>
                  Annual activity density ({String(model.totalDays)} days)
                </h2>
                <p className={baseStyles.metaText}>
                  Each square represents one local calendar day across Monday–Sunday weeks. Diagonal
                  hatching marks partial, unknown, or missing-watcher coverage separately from quiet
                  days.
                </p>
              </div>
              <div className={styles.heatmapLegend} aria-label="Heatmap density legend">
                <span className={styles.intensityScale}>
                  <span>Empty</span>
                  {([0, 1, 2, 3, 4] as const).map((lvl) => (
                    <span
                      key={lvl}
                      className={styles.heatmapSwatch}
                      data-level={String(lvl)}
                      aria-hidden="true"
                    />
                  ))}
                  <span>Peak ({formatDurationMs(model.maxDayActiveMs)})</span>
                </span>
                {hasHeatmapGap && (
                  <span className={baseStyles.legendItem}>
                    <span className={baseStyles.legendHatchSwatch} aria-hidden="true" />
                    <span>Partial / unknown</span>
                  </span>
                )}
              </div>
            </div>

            <div className={styles.heatmapScrollWrap}>
              <div className={styles.heatmapInner}>
                <div
                  className={styles.heatmapMonthRow}
                  style={{ gridTemplateColumns: colTemplate }}
                  aria-hidden="true"
                >
                  {model.heatmapColumns.map((col) => (
                    <span key={col.columnIndex} className={styles.heatmapMonthLabel}>
                      {markerByColumn.get(col.columnIndex) ?? ""}
                    </span>
                  ))}
                </div>

                <div className={styles.heatmapMatrixRow}>
                  <div className={styles.heatmapWeekdayRail} aria-hidden="true">
                    <span>Mon</span>
                    <span />
                    <span>Wed</span>
                    <span />
                    <span>Fri</span>
                    <span />
                    <span />
                  </div>

                  <div
                    className={styles.heatmapColumns}
                    style={{ gridTemplateColumns: colTemplate }}
                    role="group"
                    aria-label={`Daily activity heatmap for ${yearKey}`}
                  >
                    {model.heatmapColumns.map((col) => (
                      <div key={col.columnIndex} className={styles.heatmapColumn}>
                        {col.cells.map((slot) => {
                          if (!slot.inYear) {
                            return (
                              <span
                                key={slot.slotKey}
                                className={styles.heatmapPad}
                                aria-hidden="true"
                              />
                            );
                          }
                          const isSelected = slot.localDate === selectedHeatmapDate;
                          const dayIdx = heatmapIndexByDate.get(slot.localDate) ?? 0;
                          const cellLabel = `${formatLocalDateLabel(
                            slot.localDate,
                            rollup.reportingTimeZone,
                          )}: ${
                            slot.filteredActiveMs > 0
                              ? `${formatDurationMs(slot.filteredActiveMs)} active`
                              : "no active time"
                          }, ${formatCoverageStateLabel(slot.coverageState)}${
                            slot.unknownMs > 0
                              ? `, ${formatDurationMs(slot.unknownMs)} unknown`
                              : ""
                          }`;

                          return (
                            <button
                              key={slot.localDate}
                              ref={(node) => {
                                if (node !== null) {
                                  heatmapRefs.current.set(slot.localDate, node);
                                } else {
                                  heatmapRefs.current.delete(slot.localDate);
                                }
                              }}
                              type="button"
                              className={styles.heatmapCell}
                              data-testid={`year-heatmap-day-${slot.localDate}`}
                              data-level={String(slot.intensityLevel)}
                              data-coverage-gap={slot.hasCoverageGap ? "true" : "false"}
                              data-selected={isSelected ? "true" : "false"}
                              aria-pressed={isSelected}
                              aria-label={cellLabel}
                              tabIndex={isSelected ? 0 : -1}
                              onClick={() => selectHeatmapDay(slot.localDate)}
                              onKeyDown={(event) => handleHeatmapKeyDown(event, dayIdx)}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {selectedHeatmapDay !== null && (
              <div
                className={styles.heatmapDayStrip}
                role="region"
                aria-label="Selected heatmap day"
                data-testid="year-heatmap-day-strip"
              >
                <div>
                  <div className={baseStyles.inspectorTitleRow}>
                    <strong>
                      {formatLocalDateLabel(
                        selectedHeatmapDay.localDate,
                        rollup.reportingTimeZone,
                      )}
                    </strong>
                    <span
                      className={baseStyles.statusBadge}
                      data-coverage={selectedHeatmapDay.coverageState}
                    >
                      {formatCoverageStateLabel(selectedHeatmapDay.coverageState)}
                    </span>
                  </div>
                  <p className={baseStyles.metaText}>
                    {selectedHeatmapDay.localDate} ({selectedHeatmapDay.weekKey}) · Active:{" "}
                    <strong>{formatDurationMs(selectedHeatmapDay.filteredActiveMs)}</strong> · Idle:{" "}
                    {formatDurationMs(selectedHeatmapDay.idleMs)} · Unknown:{" "}
                    {formatDurationMs(selectedHeatmapDay.unknownMs)}
                  </p>
                </div>
                <div className={baseStyles.inspectorActions}>
                  <button
                    type="button"
                    className={baseStyles.primaryActionButton}
                    onClick={() => onOpenDay(selectedHeatmapDay.localDate)}
                  >
                    Open day
                  </button>
                  <button
                    type="button"
                    className={baseStyles.compactButton}
                    onClick={() => onOpenWeek(selectedHeatmapDay.localDate)}
                  >
                    Open week
                  </button>
                  <button
                    type="button"
                    className={baseStyles.compactButton}
                    onClick={() => onOpenMonth(selectedHeatmapDay.monthKey)}
                  >
                    Open month
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      <HorizonPeriodTableSection
        sectionLabel="Yearly summary table"
        groupAriaLabel="Yearly table grouping"
        tabs={["month", "week", "day"]}
        activeTab={tableTab}
        onChangeTab={onChangeTableTab}
        rollup={rollup}
        onOpenDay={onOpenDay}
        onOpenWeek={onOpenWeek}
        onOpenMonth={onOpenMonth}
      />

      <HorizonBreakdownSection rollup={rollup} scope={scope} />
    </>
  );
}
