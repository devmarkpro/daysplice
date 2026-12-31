import { useMemo, useState } from "react";
import type { RollupGranularityV1, RollupSummaryResponseV1 } from "../../contracts/index.ts";
import {
  buildQuarterViewModel,
  formatDurationMs,
  formatIsoQuarterKey,
  formatLocalMonthLabel,
  type QuarterWeekColumnModel,
  type RollupColorBy,
} from "../../domain/index.ts";
import baseStyles from "./HorizonRollupFoundation.module.css";
import {
  HorizonBreakdownSection,
  HorizonColorLegend,
  HorizonCoverageBanner,
  HorizonInspectorMetricsAndBreakdowns,
  HorizonPeriodTableSection,
  HorizonPresentationSwitches,
  HorizonSegmentList,
  HorizonStackedBarChart,
  HorizonStackedStrip,
  HorizonSummaryStrip,
  formatCoverageGapLabel,
  formatSignedDurationDelta,
  parseSafeFourDigitYear,
  segmentColorVar,
  type StackedBarChartItem,
} from "./HorizonRollupShared.tsx";
import styles from "./QuarterHorizonView.module.css";

export type QuarterDisplayMode = "visual" | "table";
export type QuarterTableTab = RollupGranularityV1;

export interface QuarterHorizonViewProps {
  readonly rollup: RollupSummaryResponseV1;
  readonly colorBy: RollupColorBy;
  readonly displayMode: QuarterDisplayMode;
  readonly tableTab: QuarterTableTab;
  readonly onChangeColorBy: (colorBy: RollupColorBy) => void;
  readonly onChangeDisplayMode: (mode: QuarterDisplayMode) => void;
  readonly onChangeTableTab: (tab: QuarterTableTab) => void;
  readonly onRetry: () => void;
  readonly onOpenDay: (localDate: string) => void;
  readonly onOpenWeek: (localDate: string) => void;
  readonly onOpenMonth: (monthKey: string) => void;
  readonly onOpenQuarter: (quarterKey: string) => void;
}

export function QuarterHorizonView({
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
}: QuarterHorizonViewProps) {
  const [selectionState, setSelectionState] = useState<{
    readonly scope: string;
    readonly weekKey: string;
  } | null>(null);
  const [pickerDraft, setPickerDraft] = useState<{
    readonly syncedKey: string;
    readonly yearText: string;
    readonly quarterNum: 1 | 2 | 3 | 4;
  } | null>(null);

  const quarterKey =
    rollup.query.horizon === "quarter"
      ? rollup.query.quarter
      : `${rollup.range.startDate.slice(0, 4)}-Q1`;

  const scope = `quarter:${quarterKey}:${rollup.basis}:${rollup.filter.projectId ?? ""}:${rollup.filter.categoryId ?? ""}`;

  const model = useMemo(
    () =>
      buildQuarterViewModel({
        quarterKey,
        colorBy,
        byDay: rollup.byDay,
        byWeek: rollup.byWeek,
        byMonth: rollup.byMonth,
        categories: rollup.categories,
        projects: rollup.projects,
      }),
    [
      quarterKey,
      colorBy,
      rollup.byDay,
      rollup.byWeek,
      rollup.byMonth,
      rollup.categories,
      rollup.projects,
    ],
  );

  const yearDraft =
    pickerDraft !== null && pickerDraft.syncedKey === quarterKey
      ? pickerDraft.yearText
      : String(model.year).padStart(4, "0");
  const quarterNumDraft: 1 | 2 | 3 | 4 =
    pickerDraft !== null && pickerDraft.syncedKey === quarterKey
      ? pickerDraft.quarterNum
      : model.quarter;

  function commitQuarterDraft(): void {
    const parsedYear = parseSafeFourDigitYear(yearDraft);
    if (parsedYear === null) {
      setPickerDraft(null);
      return;
    }
    const nextKey = formatIsoQuarterKey(parsedYear, quarterNumDraft);
    if (nextKey !== quarterKey) {
      onOpenQuarter(nextKey);
    }
  }

  const defaultWeekKey = model.busiestWeek?.weekKey ?? model.weeks[0]?.weekKey ?? null;
  const selectedWeekKey =
    selectionState !== null &&
    selectionState.scope === scope &&
    model.weeks.some((w) => w.weekKey === selectionState.weekKey)
      ? selectionState.weekKey
      : defaultWeekKey;

  const selectedWeek: QuarterWeekColumnModel | null =
    selectedWeekKey !== null
      ? (model.weeks.find((w) => w.weekKey === selectedWeekKey) ?? null)
      : null;

  const weekChartItems: StackedBarChartItem[] = model.weeks.map((week, idx) => {
    const topSeg = week.dominantSegment;
    return {
      key: week.weekKey,
      tickLabel: week.weekKey.slice(5),
      isMajorTick: idx % 2 === 0,
      filteredActiveMs: week.filteredActiveMs,
      hasCoverageGap: week.hasCoverageGap,
      segments: week.segments,
      testId: `quarter-week-bar-${week.weekKey}`,
      ariaLabel: `${week.weekKey} (${week.clippedStartDate} to ${week.clippedEndDate}): ${
        week.filteredActiveMs > 0
          ? `${formatDurationMs(week.filteredActiveMs)} active${
              topSeg !== null ? `, top ${topSeg.name}` : ""
            }`
          : "no active time"
      }${week.hasCoverageGap ? ", partial or unknown coverage" : ""}`,
    };
  });

  const hasCoverageGap = model.weeks.some((w) => w.hasCoverageGap);
  const averageWeekMeta =
    model.averageActiveWeekMs !== null
      ? `Avg ${formatDurationMs(model.averageActiveWeekMs)}/active week`
      : null;
  const busiestMonth = model.busiestMonth;
  const busiestWeek = model.busiestWeek;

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
                commitQuarterDraft();
              }}
            >
              <label className={baseStyles.pickerLabel}>
                <span>Year</span>
                <input
                  type="text"
                  inputMode="numeric"
                  className={baseStyles.yearInput}
                  aria-label="Jump to quarter year"
                  value={yearDraft}
                  onChange={(event) =>
                    setPickerDraft({
                      syncedKey: quarterKey,
                      yearText: event.target.value,
                      quarterNum: quarterNumDraft,
                    })
                  }
                />
              </label>
              <label className={baseStyles.pickerLabel}>
                <span>Quarter</span>
                <select
                  className={baseStyles.periodSelect}
                  aria-label="Jump to quarter"
                  value={String(quarterNumDraft)}
                  onChange={(event) =>
                    setPickerDraft({
                      syncedKey: quarterKey,
                      yearText: yearDraft,
                      quarterNum: Number(event.target.value) as 1 | 2 | 3 | 4,
                    })
                  }
                >
                  <option value="1">Q1</option>
                  <option value="2">Q2</option>
                  <option value="3">Q3</option>
                  <option value="4">Q4</option>
                </select>
              </label>
              <button type="submit" className={baseStyles.compactButton}>
                Go
              </button>
            </form>
            {model.dstTransitionDays.map((dst) => (
              <span key={dst.localDate} className={baseStyles.dstChip} data-testid="quarter-dst-chip">
                {String(dst.hours)}h DST day ({dst.localDate})
              </span>
            ))}
          </div>

          <HorizonPresentationSwitches
            labelPrefix="Quarter"
            visualLabel="Charts + table"
            colorBy={colorBy}
            displayMode={displayMode}
            onChangeColorBy={onChangeColorBy}
            onChangeDisplayMode={onChangeDisplayMode}
          />
        </div>
      </div>

      <HorizonCoverageBanner rollup={rollup} onRetry={onRetry} />
      <HorizonSummaryStrip rollup={rollup} extraActiveMeta={averageWeekMeta} />

      {displayMode === "visual" && (
        <>
          <section
            className={baseStyles.sectionCard}
            aria-label="Three-month comparison"
            data-testid="quarter-months-section"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>3-month comparison</h2>
                <p className={baseStyles.metaText}>
                  Side-by-side totals, month-over-month change, and leading{" "}
                  {colorBy === "category" ? "categories" : "projects"} across the quarter.
                </p>
              </div>
              {(busiestMonth !== null || busiestWeek !== null) && (
                <div className={baseStyles.rhythmPills}>
                  {busiestMonth !== null && (
                    <span className={baseStyles.rhythmStat}>
                      <span>Busiest month:</span>
                      <strong>
                        {formatLocalMonthLabel(busiestMonth.monthKey, rollup.reportingTimeZone)} (
                        {formatDurationMs(busiestMonth.filteredActiveMs)})
                      </strong>
                    </span>
                  )}
                  {busiestWeek !== null && (
                    <span className={baseStyles.rhythmStat}>
                      <span>Peak week:</span>
                      <strong>
                        {busiestWeek.weekKey} ({formatDurationMs(busiestWeek.filteredActiveMs)})
                      </strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className={styles.monthColumnsGrid}>
              {model.months.map((month) => {
                const monthLabel = formatLocalMonthLabel(month.monthKey, rollup.reportingTimeZone);
                const gapLabel = formatCoverageGapLabel(month);
                const momText =
                  month.deltaFromPrevMonthMs === null
                    ? null
                    : `${formatSignedDurationDelta(month.deltaFromPrevMonthMs)}${
                        month.deltaFromPrevMonthPercent !== null
                          ? ` (${month.deltaFromPrevMonthPercent > 0 ? "+" : ""}${String(
                              month.deltaFromPrevMonthPercent,
                            )}%)`
                          : ""
                      } vs prev`;

                return (
                  <article
                    key={month.monthKey}
                    className={baseStyles.periodCard}
                    data-testid={`quarter-month-card-${month.monthKey}`}
                    data-busiest={month.isBusiestMonth ? "true" : "false"}
                    data-coverage-gap={month.hasCoverageGap ? "true" : "false"}
                  >
                    <div className={baseStyles.periodCardTop}>
                      <div>
                        <h3 className={baseStyles.periodCardTitle}>{monthLabel}</h3>
                        <p className={baseStyles.metaText}>
                          {month.clippedStartDate} – {month.clippedEndDate}
                        </p>
                      </div>
                      {gapLabel !== null && (
                        <span className={baseStyles.statusBadge} data-coverage="partial">
                          {gapLabel}
                        </span>
                      )}
                    </div>

                    <div className={baseStyles.periodCardValueRow}>
                      <strong className={styles.monthCardTotal}>
                        {formatDurationMs(month.filteredActiveMs)}
                      </strong>
                      <span className={baseStyles.metaText}>
                        {String(month.percent)}% of quarter
                      </span>
                    </div>

                    {momText !== null && <span className={baseStyles.deltaChip}>{momText}</span>}

                    <HorizonStackedStrip
                      segments={month.segments}
                      intensityRatio={month.intensityRatio}
                    />

                    {month.segments.length > 0 ? (
                      <HorizonSegmentList kind={colorBy} segments={month.segments} maxItems={3} />
                    ) : (
                      <p className={baseStyles.metaText}>No matching active time in this month.</p>
                    )}

                    <div className={baseStyles.periodCardFooter}>
                      <span className={baseStyles.metaText}>
                        {String(month.activeDays)} / {String(month.dayCount)} active days
                      </span>
                      <button
                        type="button"
                        className={baseStyles.compactButton}
                        aria-label={`Open month ${monthLabel}`}
                        onClick={() => onOpenMonth(month.monthKey)}
                      >
                        Open month
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section
            className={baseStyles.sectionCard}
            aria-label="Weekly momentum trend"
            data-testid="quarter-weekly-trend-section"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>Weekly momentum</h2>
                <p className={baseStyles.metaText}>
                  Each column stacks clipped ISO weekly active duration by{" "}
                  {colorBy === "category" ? "category" : "project"}. Use arrow keys to inspect any
                  week and drill down.
                </p>
              </div>
              <span className={baseStyles.metaText}>
                Scale: <strong>0m – {formatDurationMs(model.weeklyAxis.axisMaxMs)}</strong>
              </span>
            </div>

            <HorizonColorLegend
              legend={model.legend}
              colorBy={colorBy}
              showCoverageGapKey={hasCoverageGap}
            />

            <HorizonStackedBarChart
              groupLabel="Weekly active duration momentum"
              items={weekChartItems}
              axis={model.weeklyAxis}
              selectedKey={selectedWeekKey}
              onSelectKey={(weekKey) => setSelectionState({ scope, weekKey })}
            />

            {selectedWeek !== null && (
              <section
                className={baseStyles.inspectorPanel}
                aria-label="Selected week details"
                data-testid="quarter-week-inspector"
              >
                <div className={baseStyles.inspectorHeader}>
                  <div>
                    <div className={baseStyles.inspectorTitleRow}>
                      <h3 className={baseStyles.inspectorTitle}>
                        {selectedWeek.weekKey} ({selectedWeek.clippedStartDate} –{" "}
                        {selectedWeek.clippedEndDate})
                      </h3>
                      <span className={baseStyles.basisPill}>
                        {rollup.basis === "edited" ? "Edited" : "Observed"}
                      </span>
                      {(() => {
                        const gapLabel = formatCoverageGapLabel(selectedWeek);
                        return gapLabel !== null ? (
                          <span className={baseStyles.statusBadge} data-coverage="partial">
                            {gapLabel}
                          </span>
                        ) : null;
                      })()}
                    </div>
                    <p className={baseStyles.metaText}>
                      {String(selectedWeek.activeDays)} / {String(selectedWeek.dayCount)} active
                      days · {String(selectedWeek.percent)}% of quarterly active time
                    </p>
                  </div>
                  <div className={baseStyles.inspectorActions}>
                    <button
                      type="button"
                      className={baseStyles.primaryActionButton}
                      onClick={() => onOpenWeek(selectedWeek.clippedStartDate)}
                    >
                      Open week in Week view
                    </button>
                    <button
                      type="button"
                      className={baseStyles.compactButton}
                      onClick={() => onOpenMonth(selectedWeek.anchorMonthKey)}
                    >
                      Open month
                    </button>
                    <button
                      type="button"
                      className={baseStyles.compactButton}
                      onClick={() => onOpenDay(selectedWeek.clippedStartDate)}
                    >
                      Open start day
                    </button>
                  </div>
                </div>

                <HorizonInspectorMetricsAndBreakdowns
                  basis={rollup.basis}
                  filteredActiveMs={selectedWeek.filteredActiveMs}
                  idleMs={selectedWeek.idleMs}
                  unknownMs={selectedWeek.unknownMs}
                  manualEntryMs={selectedWeek.manualEntryMs}
                  hiddenMs={selectedWeek.hiddenMs}
                  categorySegments={selectedWeek.categorySegments}
                  projectSegments={selectedWeek.projectSegments}
                />
              </section>
            )}
          </section>

          <section
            className={baseStyles.sectionCard}
            aria-label="Quarterly allocation shift"
            data-testid="quarter-allocation-shift"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>
                  {colorBy === "category" ? "Category" : "Project"} allocation across months
                </h2>
                <p className={baseStyles.metaText}>
                  Exact duration and share evolution from Month 1 to Month 3.
                </p>
              </div>
            </div>

            {model.allocationShift.length === 0 ? (
              <p className={baseStyles.metaText}>No matching active time in this quarter.</p>
            ) : (
              <div className={baseStyles.tableWrap}>
                <table
                  className={baseStyles.dataTable}
                  aria-label="Quarterly allocation shift table"
                >
                  <thead>
                    <tr>
                      <th scope="col">{colorBy === "category" ? "Category" : "Project"}</th>
                      {model.months.map((m) => (
                        <th key={m.monthKey} scope="col" className={baseStyles.numericCell}>
                          {formatLocalMonthLabel(m.monthKey, rollup.reportingTimeZone)}
                        </th>
                      ))}
                      <th scope="col" className={baseStyles.numericCell}>
                        Quarter
                      </th>
                      <th scope="col" className={baseStyles.numericCell}>
                        M1 → M3
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.allocationShift.map((row) => (
                      <tr key={row.key}>
                        <th scope="row" className={styles.shiftNameCell}>
                          <span className={baseStyles.nameCell}>
                            <span
                              className={
                                colorBy === "category"
                                  ? baseStyles.categoryDot
                                  : baseStyles.projectSquare
                              }
                              style={{ backgroundColor: segmentColorVar(row) }}
                              aria-hidden="true"
                            />
                            <span>{row.name}</span>
                          </span>
                        </th>
                        {row.byMonth.map((cell) => (
                          <td key={cell.monthKey} className={baseStyles.numericCell}>
                            <div className={styles.shiftCellStack}>
                              <span>
                                {formatDurationMs(cell.durationMs)} ({String(cell.percent)}%)
                              </span>
                              <span className={styles.shiftBarTrack} aria-hidden="true">
                                <span
                                  className={styles.shiftBarFill}
                                  style={{
                                    width: `${String(Math.round(cell.shareRatio * 100))}%`,
                                    backgroundColor: segmentColorVar(row),
                                  }}
                                />
                              </span>
                            </div>
                          </td>
                        ))}
                        <td className={baseStyles.numericCell}>
                          {formatDurationMs(row.totalDurationMs)} ({String(row.totalPercent)}%)
                        </td>
                        <td className={baseStyles.numericCell}>
                          {row.shiftPoints === null ? (
                            "—"
                          ) : row.shiftPoints === 0 ? (
                            "0 pp"
                          ) : (
                            <span
                              className={
                                row.shiftPoints > 0
                                  ? styles.shiftDeltaPositive
                                  : styles.shiftDeltaNegative
                              }
                            >
                              {row.shiftPoints > 0 ? "+" : "−"}
                              {String(Math.abs(row.shiftPoints))} pp
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <HorizonPeriodTableSection
        sectionLabel="Quarterly summary table"
        groupAriaLabel="Quarterly table grouping"
        tabs={["week", "month", "day"]}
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
